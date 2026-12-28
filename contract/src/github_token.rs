//! Checks that a token was signed by GitHub for a passing run of one job.
//!
//! Adapted from Nilkey (MIT), see THIRD_PARTY_LICENSES.md. No claim is read before the signature is
//! verified. The checks stop at the first rule that the token breaks.

extern crate alloc;

use alloc::format;

use serde::Deserialize;
use soroban_sdk::{Bytes, BytesN, Env};

use crate::{
    base64url,
    error::Error::{self, *},
    rsa, Job,
};

const MAX_LENGTH: usize = 8192;
const ISSUER: &str = "https://token.actions.githubusercontent.com";
const WORKFLOW_FILE: &str = "/.github/workflows/accept.yml";
/// How far the clock of GitHub may be ahead of the ledger, in seconds.
const CLOCK_TOLERANCE: u64 = 60;

#[derive(Deserialize)]
struct Header<'a> {
    alg: &'a str,
    kid: &'a str,
}

#[derive(Deserialize)]
struct Claims<'a> {
    iss: &'a str,
    aud: &'a str,
    sha: &'a str,
    job_workflow_sha: &'a str,
    job_workflow_ref: &'a str,
    repository_id: &'a str,
    repository_visibility: &'a str,
    runner_environment: &'a str,
    iat: u64,
    exp: u64,
}

/// Returns the commit with the work that passed the tests.
pub fn verify(e: &Env, job_id: u64, job: &Job, token: &Bytes) -> Result<BytesN<20>, Error> {
    let mut buffer = [0; MAX_LENGTH];
    let text = buffer
        .get_mut(..token.len() as usize)
        .ok_or(TokenTooLarge)?;
    token.copy_into_slice(text);

    let mut parts = text.split_mut(|byte| *byte == b'.');
    let (Some(header), Some(payload), Some(signature), None) =
        (parts.next(), parts.next(), parts.next(), parts.next())
    else {
        return Err(MalformedToken);
    };
    let signed_length = (header.len() + 1 + payload.len()) as u32;
    let header = base64url::decode(header).ok_or(MalformedToken)?;
    let payload = base64url::decode(payload).ok_or(MalformedToken)?;
    let signature = base64url::decode(signature).ok_or(MalformedToken)?;
    let signature = signature.try_into().map_err(|_| MalformedToken)?;

    let header: Header = parse(header)?;
    ensure(header.alg == "RS256", UnsupportedAlgorithm)?;
    let kid = Bytes::from_slice(e, header.kid.as_bytes());
    let key = job.keys.iter().find(|key| key.kid == kid);
    let modulus = key.ok_or(UnknownKey)?.modulus.to_array();
    let hash = e.crypto().sha256(&token.slice(..signed_length)).to_array();
    ensure(rsa::verify(&modulus, signature, &hash), SignatureInvalid)?;

    check_claims(e, job_id, job, &parse(payload)?)
}

fn check_claims(e: &Env, job_id: u64, job: &Job, claims: &Claims) -> Result<BytesN<20>, Error> {
    ensure(claims.iss == ISSUER, IssuerMismatch)?;

    let test_commit = hex(&job.test_commit.to_array());
    let test_commit = as_text(&test_commit)?;
    let mut contract = [0; 56];
    e.current_contract_address()
        .to_string()
        .copy_into_slice(&mut contract);
    let contract = as_text(&contract)?;
    let audience = format!(
        "fides-gate:v1:{contract}:{job_id}:{test_commit}:{}",
        claims.sha
    );
    ensure(claims.aud == audience, AudienceMismatch)?;

    ensure(claims.job_workflow_sha == test_commit, TestCommitMismatch)?;
    let workflow_file = claims.job_workflow_ref.split('@').next();
    ensure(
        workflow_file.is_some_and(|path| path.ends_with(WORKFLOW_FILE)),
        WorkflowMismatch,
    )?;
    ensure(
        claims.repository_id.parse() == Ok(job.work_repository_id),
        RepositoryMismatch,
    )?;
    ensure(
        claims.repository_visibility == "public",
        RepositoryNotPublic,
    )?;
    ensure(
        claims.runner_environment == "github-hosted",
        RunnerNotAllowed,
    )?;

    let now = e.ledger().timestamp();
    ensure(claims.iat > job.accepted_at, TokenTooOld)?;
    ensure(claims.iat <= now + CLOCK_TOLERANCE, TokenNotYetValid)?;
    ensure(now < claims.exp, TokenExpired)?;
    unhex(claims.sha)
        .map(|commit| BytesN::from_array(e, &commit))
        .ok_or(MalformedToken)
}

fn ensure(condition: bool, error: Error) -> Result<(), Error> {
    condition.then_some(()).ok_or(error)
}

fn parse<'a, T: Deserialize<'a>>(text: &'a [u8]) -> Result<T, Error> {
    serde_json_core::from_slice(text)
        .map(|(value, _)| value)
        .map_err(|_| MalformedToken)
}

fn as_text(ascii: &[u8]) -> Result<&str, Error> {
    core::str::from_utf8(ascii).map_err(|_| MalformedToken)
}

fn hex(bytes: &[u8; 20]) -> [u8; 40] {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    core::array::from_fn(|index| {
        let byte = bytes[index / 2];
        DIGITS[usize::from(if index % 2 == 0 { byte >> 4 } else { byte & 15 })]
    })
}

/// Reads a commit id the way GitHub writes it: 40 lowercase characters.
fn unhex(text: &str) -> Option<[u8; 20]> {
    let digit = |character: u8| match character {
        b'0'..=b'9' => Some(character - b'0'),
        b'a'..=b'f' => Some(character - b'a' + 10),
        _ => None,
    };
    let text: &[u8; 40] = text.as_bytes().try_into().ok()?;
    let mut bytes = [0; 20];
    for (byte, pair) in bytes.iter_mut().zip(text.as_chunks::<2>().0) {
        *byte = digit(pair[0])? << 4 | digit(pair[1])?;
    }
    Some(bytes)
}
