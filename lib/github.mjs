// What fides-gate reads from GitHub. Everything here is public, so no GitHub login is needed.

import { readFile } from "node:fs/promises";

const API = "https://api.github.com";
const KEYS_URL = "https://token.actions.githubusercontent.com/.well-known/jwks";
const WORKFLOW_PATH = ".github/workflows/accept.yml";
const TESTS_FOLDER = "acceptance";
const TEMPLATE_WORKFLOW = new URL(`../template/${WORKFLOW_PATH}`, import.meta.url);

/** The public keys that GitHub signs with today, in the form the contract stores them. */
export async function fetchGithubKeys() {
  const keys = await getJson(KEYS_URL);
  if (!keys) throw new Error("GitHub did not publish its keys. Try again later.");
  return toContractKeys(keys);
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

/**
 * Finds a public repository that can run the agreed tests, and returns its id and name.
 * The client needs this before locking money, the developer before accepting.
 */
export async function findTestRepository(name, testCommit) {
  if (!/^[\w-]+\/(?!\.{1,2}$)[\w.-]+$/.test(name)) throw new Error("Write the repository as owner/name.");
  const repository = await getJson(`${API}/repos/${name}`);
  if (!repository || repository.private) {
    throw new Error(`${name} does not exist or is not public. Check the name, or make it public on GitHub.`);
  }
  const readAtCommit = (path) => getJson(`${API}/repos/${name}/contents/${path}?ref=${testCommit}`);

  const workflow = await readAtCommit(WORKFLOW_PATH);
  if (!workflow) {
    throw new Error(`${name} has no ${WORKFLOW_PATH} at commit ${testCommit}. Check the commit id, and push the files from the template folder.`);
  }
  const text = Buffer.from(workflow.content ?? "", "base64").toString();
  if (withUnixLines(text) !== withUnixLines(await readFile(TEMPLATE_WORKFLOW, "utf8"))) {
    throw new Error(`${WORKFLOW_PATH} in ${name} was changed. Copy it again from the template folder, push, and use the new commit id.`);
  }
  const files = await readAtCommit(TESTS_FOLDER);
  if (!Array.isArray(files) || !files.some((file) => file.type === "file" && file.name.endsWith(".test.mjs"))) {
    throw new Error(`${name} has no tests at commit ${testCommit}. Add a file such as ${TESTS_FOLDER}/task.test.mjs, push, and use the new commit id.`);
  }
  return { id: repository.id, name: repository.full_name };
}

/** The name of a repository today, or null when it is deleted or private. */
export async function findRepositoryName(id) {
  const repository = await getJson(`${API}/repositories/${id}`);
  return repository && !repository.private ? repository.full_name : null;
}

export const repositoryUrl = (name) => `https://github.com/${name}`;
export const codeUrl = (name, commit) => `${repositoryUrl(name)}/tree/${commit}`;
export const testsUrl = (name, commit) => `${codeUrl(name, commit)}/${TESTS_FOLDER}`;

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

const withUnixLines = (text) => text.replaceAll("\r\n", "\n");

/** Returns null when GitHub does not have the page. */
async function getJson(url) {
  const response = await fetch(url, {
    headers: { "user-agent": "fides-gate-cli" },
    signal: AbortSignal.timeout(20_000),
  });
  if (response.status === 404) return null;
  if (response.status === 403 || response.status === 429) {
    throw new Error(`GitHub refused to answer (${response.status}). It allows 60 requests per hour without a login, and that limit may be used up. Try again later.`);
  }
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${url}. Try again later.`);
  return response.json();
}
