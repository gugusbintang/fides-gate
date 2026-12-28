// What fides-gate reads from GitHub. Everything here is public, so no GitHub login is needed.

const KEYS_URL = "https://token.actions.githubusercontent.com/.well-known/jwks";
const WORKFLOW_PATH = ".github/workflows/accept.yml";

/** The public keys that GitHub signs with today, in the form the contract stores them. */
export async function fetchGithubKeys() {
  return toContractKeys(await getJson(KEYS_URL));
}

export function toContractKeys({ keys }) {
  return keys
    .filter((key) => key.kty === "RSA" && key.e === "AQAB")
    .map((key) => ({ kid: Buffer.from(key.kid), modulus: Buffer.from(key.n, "base64url") }));
}

/** True when every key of the job is a key of GitHub. One false key could sign false proofs. */
export function areAllFromGithub(jobKeys, githubKeys) {
  const text = ({ kid, modulus }) => `${Buffer.from(kid)}:${Buffer.from(modulus).toString("hex")}`;
  const official = new Set(githubKeys.map(text));
  return jobKeys.length > 0 && jobKeys.every((key) => official.has(text(key)));
}

/** Finds the id of a public repository that contains the agreed tests. */
export async function findWorkRepository(name, testCommit) {
  if (!/^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(name)) throw new Error("Write the repository as owner/name.");
  const api = `https://api.github.com/repos/${name}`;
  const repository = await getJson(api);
  if (repository.private) throw new Error(`${name} must be public.`);
  await getJson(`${api}/contents/${WORKFLOW_PATH}?ref=${testCommit}`).catch((error) => {
    throw new Error(`${name} has no ${WORKFLOW_PATH} at commit ${testCommit}. ${error.message}`);
  });
  return repository.id;
}

/** The small workflow file that the developer adds to their repository. */
export function submitWorkflow({ repository, testCommit, contract, jobId }) {
  return `name: Submit work
on: workflow_dispatch
permissions:
  contents: read
  actions: read
  id-token: write
jobs:
  fides-gate:
    uses: ${repository}/${WORKFLOW_PATH}@${testCommit}
    with:
      contract: ${contract}
      job-id: "${jobId}"
      test-commit: ${testCommit}
`;
}

async function getJson(url) {
  const response = await fetch(url, { headers: { "user-agent": "fides-gate-cli" } });
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}`);
  return response.json();
}
