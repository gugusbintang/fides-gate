use soroban_sdk::contracterror;

/// Why the contract refused. The command line tool shows these explanations to its users.
#[contracterror]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[repr(u32)]
pub enum Error {
    /// There is no job with this number.
    JobNotFound = 1,
    /// The job is in another state than this call needs, for example it is paid already.
    WrongStatus = 2,
    /// The amount must be above zero.
    AmountNotPositive = 3,
    /// The deadline is in the past, or so far away that it cannot be stored.
    InvalidDeadline = 4,
    /// There are no keys, too many, or one that is not RSA-2048.
    InvalidKeys = 5,
    /// The deadline of this job is over.
    DeadlinePassed = 6,
    /// The deadline and the grace period are over, so only a refund is possible.
    ClaimPeriodOver = 7,
    /// The deadline and the grace period are not over yet.
    RefundTooEarly = 8,

    /// The token cannot be read, or a claim is missing or repeated.
    MalformedToken = 20,
    /// The token is longer than 8192 characters.
    TokenTooLarge = 21,
    /// The token is not signed with RS256.
    UnsupportedAlgorithm = 22,
    /// The token is signed with a key that this job does not list.
    UnknownKey = 23,
    /// The signature does not match the token, so GitHub did not sign this text.
    SignatureInvalid = 24,
    /// The token was not issued by GitHub Actions.
    IssuerMismatch = 25,
    /// The token was requested for another job, contract or commit.
    AudienceMismatch = 26,
    /// The tests come from another commit than the agreed one.
    TestCommitMismatch = 27,
    /// The token comes from another workflow file than `accept.yml`.
    WorkflowMismatch = 28,
    /// The token comes from another repository than the developer registered.
    RepositoryMismatch = 29,
    /// The work repository is not public.
    RepositoryNotPublic = 30,
    /// The proof was not made on a machine of GitHub.
    RunnerNotAllowed = 31,
    /// The token was issued before the developer accepted the job.
    TokenTooOld = 32,
    /// The token was issued in the future.
    TokenNotYetValid = 33,
    /// The token has expired.
    TokenExpired = 34,
}
