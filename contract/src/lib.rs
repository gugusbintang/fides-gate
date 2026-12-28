//! Holds the payment for a coding job and releases it when GitHub proves that the agreed tests
//! passed. There is no admin and no upgrade function, so nobody can move the money another way.
#![no_std]

mod base64url;
mod error;
mod github_token;
mod rsa;
#[cfg(test)]
mod test;

use soroban_sdk::{
    contract, contractevent, contractimpl, contracttype, token::TokenClient, Address, Bytes,
    BytesN, Env, Vec,
};

pub use error::Error;

const MAX_KEYS: u32 = 16;
const DAY_IN_LEDGERS: u32 = 17_280;
/// Unused jobs are archived after this time. They can be restored, so no money is lost.
const LIFETIME: u32 = 90 * DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Status {
    /// The money is locked and the developer has not accepted yet.
    Funded = 0,
    /// The developer accepted, so the client can no longer cancel.
    Active = 1,
    /// Final: the developer was paid.
    Paid = 2,
    /// Final: the client got the money back.
    Returned = 3,
}

/// A public key that GitHub signs tokens with.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct GithubKey {
    pub kid: Bytes,
    pub modulus: BytesN<256>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Job {
    pub client: Address,
    pub developer: Address,
    pub token: Address,
    pub amount: i128,
    /// The commit that holds the tests and `accept.yml`. This is what both sides agree on.
    pub test_commit: BytesN<20>,
    pub deadline: u64,
    /// Extra seconds after the deadline to deliver a proof, in case GitHub is down.
    pub grace_period: u64,
    /// Copied when the job is created, so nobody can swap them later.
    pub keys: Vec<GithubKey>,
    pub status: Status,
    /// 0 until the developer accepts.
    pub work_repository_id: u64,
    /// 0 until the developer accepts.
    pub accepted_at: u64,
}

impl Job {
    /// Before this moment only a claim is possible, from this moment on only a refund.
    fn claim_period_end(&self) -> u64 {
        self.deadline + self.grace_period
    }
}

#[contracttype]
enum DataKey {
    JobCount,
    Job(u64),
}

#[contractevent]
pub struct JobCreated {
    #[topic]
    pub job_id: u64,
    pub client: Address,
    pub developer: Address,
    pub amount: i128,
}

#[contractevent]
pub struct JobAccepted {
    #[topic]
    pub job_id: u64,
    pub work_repository_id: u64,
}

/// Tells the client exactly which code they paid for.
#[contractevent]
pub struct JobPaid {
    #[topic]
    pub job_id: u64,
    pub work_repository_id: u64,
    pub work_commit: BytesN<20>,
}

#[contractevent]
pub struct JobReturned {
    #[topic]
    pub job_id: u64,
}

#[contract]
pub struct FidesGate;

#[contractimpl]
impl FidesGate {
    /// Locks the payment of the client and returns the number of the job.
    #[allow(clippy::too_many_arguments)]
    pub fn create(
        e: &Env,
        client: Address,
        developer: Address,
        token: Address,
        amount: i128,
        test_commit: BytesN<20>,
        deadline: u64,
        grace_period: u64,
        keys: Vec<GithubKey>,
    ) -> Result<u64, Error> {
        client.require_auth();
        if amount <= 0 {
            return Err(Error::AmountNotPositive);
        }
        if deadline <= e.ledger().timestamp() || deadline.checked_add(grace_period).is_none() {
            return Err(Error::InvalidDeadline);
        }
        let usable = |key: GithubKey| rsa::is_usable(&key.modulus.to_array());
        if keys.is_empty() || keys.len() > MAX_KEYS || !keys.iter().all(usable) {
            return Err(Error::InvalidKeys);
        }

        let instance = e.storage().instance();
        let job_id = instance.get(&DataKey::JobCount).unwrap_or(0_u64) + 1;
        instance.set(&DataKey::JobCount, &job_id);
        instance.extend_ttl(LIFETIME - DAY_IN_LEDGERS, LIFETIME);
        let job = Job {
            client,
            developer,
            token,
            amount,
            test_commit,
            deadline,
            grace_period,
            keys,
            status: Status::Funded,
            work_repository_id: 0,
            accepted_at: 0,
        };
        save(e, job_id, &job);
        TokenClient::new(e, &job.token).transfer(
            &job.client,
            e.current_contract_address(),
            &amount,
        );
        JobCreated {
            job_id,
            client: job.client,
            developer: job.developer,
            amount,
        }
        .publish(e);
        Ok(job_id)
    }

    /// Gives the money back to the client, as long as the developer has not accepted.
    pub fn cancel(e: &Env, job_id: u64) -> Result<(), Error> {
        let job = load(e, job_id)?;
        job.client.require_auth();
        if job.status != Status::Funded {
            return Err(Error::WrongStatus);
        }
        return_to_client(e, job_id, job);
        Ok(())
    }

    /// The developer agrees to the tests and names the GitHub repository they will work in.
    pub fn accept(e: &Env, job_id: u64, work_repository_id: u64) -> Result<(), Error> {
        let mut job = load(e, job_id)?;
        job.developer.require_auth();
        if job.status != Status::Funded {
            return Err(Error::WrongStatus);
        }
        let now = e.ledger().timestamp();
        if now >= job.deadline {
            return Err(Error::DeadlinePassed);
        }
        job.status = Status::Active;
        job.work_repository_id = work_repository_id;
        job.accepted_at = now;
        save(e, job_id, &job);
        JobAccepted {
            job_id,
            work_repository_id,
        }
        .publish(e);
        Ok(())
    }

    /// Pays the developer if `github_token` proves that the tests passed. Anyone can call this,
    /// because the money can only go to the developer.
    pub fn claim(e: &Env, job_id: u64, github_token: Bytes) -> Result<(), Error> {
        let mut job = load(e, job_id)?;
        if job.status != Status::Active {
            return Err(Error::WrongStatus);
        }
        if e.ledger().timestamp() >= job.claim_period_end() {
            return Err(Error::ClaimPeriodOver);
        }
        let work_commit = github_token::verify(e, job_id, &job, &github_token)?;
        job.status = Status::Paid;
        save(e, job_id, &job);
        pay_out(e, &job, &job.developer);
        JobPaid {
            job_id,
            work_repository_id: job.work_repository_id,
            work_commit,
        }
        .publish(e);
        Ok(())
    }

    /// Gives the money back to the client when no proof arrived in time.
    pub fn refund(e: &Env, job_id: u64) -> Result<(), Error> {
        let job = load(e, job_id)?;
        job.client.require_auth();
        if !matches!(job.status, Status::Funded | Status::Active) {
            return Err(Error::WrongStatus);
        }
        if e.ledger().timestamp() < job.claim_period_end() {
            return Err(Error::RefundTooEarly);
        }
        return_to_client(e, job_id, job);
        Ok(())
    }

    pub fn get_job(e: &Env, job_id: u64) -> Result<Job, Error> {
        load(e, job_id)
    }
}

fn load(e: &Env, job_id: u64) -> Result<Job, Error> {
    let job = e.storage().persistent().get(&DataKey::Job(job_id));
    job.ok_or(Error::JobNotFound)
}

fn save(e: &Env, job_id: u64, job: &Job) {
    let key = DataKey::Job(job_id);
    let storage = e.storage().persistent();
    storage.set(&key, job);
    storage.extend_ttl(&key, LIFETIME - DAY_IN_LEDGERS, LIFETIME);
}

/// The final status is saved before the money moves, so it cannot leave twice.
fn return_to_client(e: &Env, job_id: u64, mut job: Job) {
    job.status = Status::Returned;
    save(e, job_id, &job);
    pay_out(e, &job, &job.client);
    JobReturned { job_id }.publish(e);
}

fn pay_out(e: &Env, job: &Job, to: &Address) {
    TokenClient::new(e, &job.token).transfer(&e.current_contract_address(), to, &job.amount);
}
