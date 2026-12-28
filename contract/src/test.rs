//! The numbers in the comments are the acceptance criteria of the product spec.

extern crate std;

use std::{
    string::{String, ToString},
    sync::LazyLock,
    vec::Vec,
};

use base64ct::{Base64UrlUnpadded, Encoding};
use rsa::{pkcs1v15::Pkcs1v15Sign, rand_core::OsRng, traits::PublicKeyParts, RsaPrivateKey};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use soroban_sdk::{
    testutils::{Address as _, EnvTestConfig, Ledger as _},
    token::{StellarAssetClient, TokenClient},
    vec, Address, Bytes, BytesN, Env,
};

use crate::{Error, FidesGate, FidesGateClient, GithubKey, Status};

static KEY: LazyLock<RsaPrivateKey> =
    LazyLock::new(|| RsaPrivateKey::new(&mut OsRng, 2048).unwrap());

const START: u64 = 1_800_000_000;
const DEADLINE: u64 = START + 10_000;
const GRACE_PERIOD: u64 = 1_000;
const AMOUNT: i128 = 500;
const REPOSITORY: u64 = 42;
const TEST_COMMIT: &str = "abababababababababababababababababababab";
const WORK_COMMIT: &str = "cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd";

struct Setup {
    env: Env,
    contract: FidesGateClient<'static>,
    money: TokenClient<'static>,
    client: Address,
    developer: Address,
}

impl Setup {
    fn new() -> Self {
        let env = Env::new_with_config(EnvTestConfig {
            capture_snapshot_at_drop: false,
        });
        env.mock_all_auths();
        env.ledger().set_timestamp(START);
        let issuer = Address::generate(&env);
        let asset = env.register_stellar_asset_contract_v2(issuer).address();
        let client = Address::generate(&env);
        StellarAssetClient::new(&env, &asset).mint(&client, &1_000);
        Self {
            contract: FidesGateClient::new(&env, &env.register(FidesGate, ())),
            money: TokenClient::new(&env, &asset),
            developer: Address::generate(&env),
            client,
            env,
        }
    }

    fn try_create(&self, amount: i128, deadline: u64, grace: u64) -> Result<u64, Error> {
        let key = GithubKey {
            kid: Bytes::from_slice(&self.env, b"practice"),
            modulus: BytesN::from_array(&self.env, &KEY.n().to_bytes_be().try_into().unwrap()),
        };
        let result = self.contract.try_create(
            &self.client,
            &self.developer,
            &self.money.address,
            &amount,
            &BytesN::from_array(&self.env, &[0xab; 20]),
            &deadline,
            &grace,
            &vec![&self.env, key],
        );
        result.map(Result::unwrap).map_err(Result::unwrap)
    }

    fn funded(&self) -> u64 {
        self.try_create(AMOUNT, DEADLINE, GRACE_PERIOD).unwrap()
    }

    fn active(&self) -> u64 {
        let job_id = self.funded();
        self.contract.accept(&job_id, &REPOSITORY);
        self.at(START + 100);
        job_id
    }

    fn at(&self, time: u64) {
        self.env.ledger().set_timestamp(time);
    }

    /// The claims of a token that pays the job, issued now.
    fn claims(&self, job_id: u64) -> Value {
        let contract = self.contract.address.to_string();
        let now = self.env.ledger().timestamp();
        json!({
            "iss": "https://token.actions.githubusercontent.com",
            "aud": std::format!("fides-gate:v1:{contract}:{job_id}:{TEST_COMMIT}:{WORK_COMMIT}"),
            "sha": WORK_COMMIT,
            "job_workflow_sha": TEST_COMMIT,
            "job_workflow_ref":
                std::format!("dev/work/.github/workflows/accept.yml@{TEST_COMMIT}"),
            "repository_id": "42",
            "repository_visibility": "public",
            "runner_environment": "github-hosted",
            "iat": now,
            "exp": now + 300,
            "actor": "a claim that the contract ignores",
        })
    }

    fn claim(&self, job_id: u64, token: &str) -> Result<(), Error> {
        let token = Bytes::from_slice(&self.env, token.as_bytes());
        let result = self.contract.try_claim(&job_id, &token);
        result.map(Result::unwrap).map_err(Result::unwrap)
    }

    /// Changes one claim of a good token and returns what the contract says about it.
    fn claim_with(&self, job_id: u64, name: &str, value: Value) -> Result<(), Error> {
        let mut claims = self.claims(job_id);
        claims[name] = value;
        let result = self.claim(job_id, &sign(&claims));
        assert_eq!(self.contract.get_job(&job_id).status, Status::Active);
        assert_eq!(self.balances(), (500, 0, AMOUNT));
        result
    }

    /// What the client, the developer and the contract have.
    fn balances(&self) -> (i128, i128, i128) {
        let balance = |of| self.money.balance(of);
        (
            balance(&self.client),
            balance(&self.developer),
            balance(&self.contract.address),
        )
    }
}

fn sign(claims: &Value) -> String {
    sign_with_header(
        &json!({ "alg": "RS256", "kid": "practice", "typ": "JWT" }),
        claims,
    )
}

fn sign_with_header(header: &Value, claims: &Value) -> String {
    let encode = |bytes: &[u8]| Base64UrlUnpadded::encode_string(bytes);
    let signed = std::format!(
        "{}.{}",
        encode(header.to_string().as_bytes()),
        encode(claims.to_string().as_bytes())
    );
    let hash = Sha256::digest(signed.as_bytes());
    let signature = KEY.sign(Pkcs1v15Sign::new::<Sha256>(), &hash).unwrap();
    std::format!("{signed}.{}", encode(&signature))
}

// 1
#[test]
fn passing_tests_pay_the_developer() {
    let setup = Setup::new();
    let job_id = setup.active();
    assert_eq!(setup.balances(), (500, 0, AMOUNT));

    assert_eq!(setup.claim(job_id, &sign(&setup.claims(job_id))), Ok(()));
    assert_eq!(setup.balances(), (500, AMOUNT, 0));
    assert_eq!(setup.contract.get_job(&job_id).status, Status::Paid);
}

// 3 and 10
#[test]
fn client_gets_a_refund_only_after_the_grace_period() {
    let setup = Setup::new();
    let job_id = setup.active();
    let refund = || setup.contract.try_refund(&job_id);

    setup.at(DEADLINE + GRACE_PERIOD - 1);
    assert_eq!(refund(), Err(Ok(Error::RefundTooEarly)));
    setup.at(DEADLINE + GRACE_PERIOD);
    assert_eq!(refund(), Ok(Ok(())));
    assert_eq!(setup.balances(), (1_000, 0, 0));
    assert_eq!(setup.contract.get_job(&job_id).status, Status::Returned);
    assert_eq!(refund(), Err(Ok(Error::WrongStatus)));
}

#[test]
fn client_gets_a_refund_when_nobody_accepted() {
    let setup = Setup::new();
    let job_id = setup.funded();
    setup.at(DEADLINE + GRACE_PERIOD);
    setup.contract.refund(&job_id);
    assert_eq!(setup.balances(), (1_000, 0, 0));
}

// 4
#[test]
fn refuses_a_changed_token() {
    let setup = Setup::new();
    let job_id = setup.active();
    let token = sign(&setup.claims(job_id));
    let payload_start = token.find('.').unwrap() + 1;
    let signature_start = token.rfind('.').unwrap() + 1;
    for (position, name) in [
        (payload_start + 20, "payload"),
        (signature_start, "signature"),
    ] {
        let mut changed: Vec<u8> = token.clone().into_bytes();
        changed[position] = if changed[position] == b'A' {
            b'B'
        } else {
            b'A'
        };
        let changed = String::from_utf8(changed).unwrap();
        assert_eq!(
            setup.claim(job_id, &changed),
            Err(Error::SignatureInvalid),
            "{name}"
        );
    }
    assert_eq!(setup.balances(), (500, 0, AMOUNT));
}

#[test]
fn refuses_text_that_is_not_a_github_token() {
    let setup = Setup::new();
    let job_id = setup.active();
    let good = setup.claims(job_id);
    for text in ["", "a.b", "a.b.c", "a.b.c.d", "...."] {
        assert_eq!(
            setup.claim(job_id, text),
            Err(Error::MalformedToken),
            "{text}"
        );
    }
    assert_eq!(
        setup.claim(job_id, &"a".repeat(8193)),
        Err(Error::TokenTooLarge)
    );

    let none = sign_with_header(&json!({ "alg": "none", "kid": "practice" }), &good);
    assert_eq!(setup.claim(job_id, &none), Err(Error::UnsupportedAlgorithm));
    let other_key = sign_with_header(&json!({ "alg": "RS256", "kid": "other" }), &good);
    assert_eq!(setup.claim(job_id, &other_key), Err(Error::UnknownKey));
    let mut incomplete = good.clone();
    incomplete.as_object_mut().unwrap().remove("exp");
    assert_eq!(
        setup.claim(job_id, &sign(&incomplete)),
        Err(Error::MalformedToken)
    );
}

// 5
#[test]
fn refuses_a_token_for_another_job() {
    let setup = Setup::new();
    let job_id = setup.active();
    for (name, audience) in [
        ("another job", setup.claims(job_id + 1)["aud"].clone()),
        (
            "another contract",
            Setup::new().claims(job_id + 7)["aud"].clone(),
        ),
        ("another use of GitHub tokens", json!("sts.amazonaws.com")),
    ] {
        let result = setup.claim_with(job_id, "aud", audience);
        assert_eq!(result, Err(Error::AudienceMismatch), "{name}");
    }
    let result = setup.claim_with(job_id, "sha", json!(TEST_COMMIT));
    assert_eq!(result, Err(Error::AudienceMismatch), "another work commit");
    let result = setup.claim_with(job_id, "iss", json!("https://example.com"));
    assert_eq!(result, Err(Error::IssuerMismatch));
}

// 6
#[test]
fn refuses_other_tests_and_other_workflows() {
    let setup = Setup::new();
    let job_id = setup.active();
    let result = setup.claim_with(job_id, "job_workflow_sha", json!(WORK_COMMIT));
    assert_eq!(result, Err(Error::TestCommitMismatch));
    for path in [
        "dev/work/.github/workflows/fake.yml@main",
        "dev/work/.github/workflows/fake.yml@x/.github/workflows/accept.yml@main",
    ] {
        let result = setup.claim_with(job_id, "job_workflow_ref", json!(path));
        assert_eq!(result, Err(Error::WorkflowMismatch), "{path}");
    }
}

// 7
#[test]
fn refuses_other_repositories_and_own_machines() {
    let setup = Setup::new();
    let job_id = setup.active();
    for (name, value, error) in [
        ("repository_id", "43", Error::RepositoryMismatch),
        (
            "repository_visibility",
            "private",
            Error::RepositoryNotPublic,
        ),
        ("runner_environment", "self-hosted", Error::RunnerNotAllowed),
    ] {
        assert_eq!(setup.claim_with(job_id, name, json!(value)), Err(error));
    }
}

// 8
#[test]
fn refuses_tokens_from_the_wrong_time() {
    let setup = Setup::new();
    let job_id = setup.active();
    let now = START + 100;
    for (name, time, error) in [
        ("iat", START, Error::TokenTooOld),
        ("iat", now + 61, Error::TokenNotYetValid),
        ("exp", now, Error::TokenExpired),
    ] {
        assert_eq!(setup.claim_with(job_id, name, json!(time)), Err(error));
    }
}

// 9
#[test]
fn pays_only_once() {
    let setup = Setup::new();
    let job_id = setup.active();
    setup.funded(); // The contract also holds money for another job.
    let token = sign(&setup.claims(job_id));
    assert_eq!(setup.claim(job_id, &token), Ok(()));
    assert_eq!(setup.claim(job_id, &token), Err(Error::WrongStatus));
    setup.at(DEADLINE + GRACE_PERIOD);
    assert_eq!(
        setup.contract.try_refund(&job_id),
        Err(Ok(Error::WrongStatus))
    );
    assert_eq!(setup.balances(), (0, AMOUNT, AMOUNT));
}

// 11
#[test]
fn refuses_a_claim_after_the_grace_period() {
    let setup = Setup::new();
    let job_id = setup.active();
    setup.at(DEADLINE + GRACE_PERIOD);
    let token = sign(&setup.claims(job_id));
    assert_eq!(setup.claim(job_id, &token), Err(Error::ClaimPeriodOver));
}

#[test]
fn accepts_a_claim_within_the_grace_period() {
    let setup = Setup::new();
    let job_id = setup.active();
    setup.at(DEADLINE + GRACE_PERIOD - 1);
    assert_eq!(setup.claim(job_id, &sign(&setup.claims(job_id))), Ok(()));
}

// 12
#[test]
fn client_can_cancel_only_before_the_developer_accepts() {
    let setup = Setup::new();
    let cancelled = setup.funded();
    setup.contract.cancel(&cancelled);
    assert_eq!(setup.balances(), (1_000, 0, 0));

    let accepted = setup.active();
    let result = setup.contract.try_cancel(&accepted);
    assert_eq!(result, Err(Ok(Error::WrongStatus)));
}

// 13
#[test]
fn refuses_jobs_with_impossible_terms() {
    let setup = Setup::new();
    for amount in [0, -1] {
        let result = setup.try_create(amount, DEADLINE, GRACE_PERIOD);
        assert_eq!(result, Err(Error::AmountNotPositive));
    }
    for (deadline, grace) in [(START, GRACE_PERIOD), (DEADLINE, u64::MAX)] {
        let result = setup.try_create(AMOUNT, deadline, grace);
        assert_eq!(result, Err(Error::InvalidDeadline));
    }
    assert_eq!(setup.balances(), (1_000, 0, 0));
}

#[test]
fn a_job_is_accepted_once_and_before_the_deadline() {
    let setup = Setup::new();
    let late = setup.funded();
    let accepted = setup.active();
    let accept = |job_id| setup.contract.try_accept(&job_id, &REPOSITORY);
    assert_eq!(accept(accepted), Err(Ok(Error::WrongStatus)));
    setup.at(DEADLINE);
    assert_eq!(accept(late), Err(Ok(Error::DeadlinePassed)));
    assert_eq!(accept(99), Err(Ok(Error::JobNotFound)));
}

#[test]
fn a_claim_needs_an_accepted_job() {
    let setup = Setup::new();
    let job_id = setup.funded();
    setup.at(START + 100);
    let token = sign(&setup.claims(job_id));
    assert_eq!(setup.claim(job_id, &token), Err(Error::WrongStatus));
}

#[test]
fn only_the_right_person_can_act() {
    let setup = Setup::new();
    let job_id = setup.funded();
    setup.env.set_auths(&[]);
    assert!(setup.contract.try_accept(&job_id, &REPOSITORY).is_err());
    assert!(setup.contract.try_cancel(&job_id).is_err());
    setup.at(DEADLINE + GRACE_PERIOD);
    assert!(setup.contract.try_refund(&job_id).is_err());
    assert_eq!(setup.balances(), (500, 0, AMOUNT));
}
