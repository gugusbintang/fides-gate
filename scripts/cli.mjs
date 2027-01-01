// The commands for clients and developers. Run `npm run fides-gate` to see them.

import { existsSync, writeFileSync } from "node:fs";
import { posix } from "node:path";
import { parseArgs } from "node:util";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { refuseEasyTests } from "../lib/agreed-tests.mjs";
import { areAllFromGithub, fetchGithubKeys, findTestRepository, submitWorkflow } from "../lib/github.mjs";
import { commitOf, describeJob, describeLinks, invitation } from "../lib/messages.mjs";
import {
  CONTRACT_ID, XLM_TOKEN,
  connect, fund, getJob, networkTime, send, toStroops, transactionUrl,
} from "../lib/stellar.mjs";

const HELP = `Lock the payment for one small task. The contributor gets paid when the agreed tests pass.
Testnet only.

First, for everyone:
  npm run fides-gate -- account

Client:
  npm run fides-gate -- create --repo owner/name --file src/slugify.mjs --developer G... --amount 100 --commit <test commit> --days 7
      --repo is your own repository: this runs its tests on your computer, to see if they are too easy
      --file is the program that the developer must write
  npm run fides-gate -- cancel --job 1     before the developer accepts
  npm run fides-gate -- refund --job 1     when the time is over (deadline plus 24 hours)

Developer:
  npm run fides-gate -- show --job 1 --repo owner/name     the repository of the client
  npm run fides-gate -- accept --job 1 --repo owner/name   your own fork`;

const DAY = 86_400;
const ENV_FILE = ".env";

const { positionals: [command], values: options } = parseArgs({
  allowPositionals: true,
  options: {
    developer: { type: "string" },
    amount: { type: "string" },
    commit: { type: "string" },
    days: { type: "string" },
    file: { type: "string" },
    job: { type: "string" },
    repo: { type: "string" },
  },
});

const commands = { account, create, show, accept, cancel, refund };

async function account() {
  if (existsSync(ENV_FILE)) {
    console.log(`Your address is ${loadKeys().publicKey()}`);
    return;
  }
  const keys = Keypair.random();
  await fund(keys);
  writeFileSync(ENV_FILE, `FIDES_GATE_SECRET=${keys.secret()}\n`, { flag: "wx" });
  console.log(`Your new address is ${keys.publicKey()}`);
  console.log(`It has free test money. The secret key is in ${ENV_FILE}. Do not share that file.`);
}

async function create() {
  const repositoryName = required("repo");
  const file = programFile();
  const developer = required("developer");
  if (!StrKey.isValidEd25519PublicKey(developer)) throw new Error("--developer must be a G... address.");
  const commit = required("commit");
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("--commit must be the full commit id, 40 characters.");
  const amount = toStroops(required("amount"));
  const days = Number(required("days"));
  if (!(days > 0)) throw new Error("--days must be a number above zero.");

  const keys = loadKeys();
  const repository = await findTestRepository(repositoryName, commit);
  console.log(`Trying the tests of ${repository.name} on this computer with a program that does nothing...`);
  await refuseEasyTests({ repository: repository.name, testCommit: commit, file });
  console.log(`Good: they fail without ${file}, and with a ${file} that does nothing.`);
  const [client, githubKeys, now] = await Promise.all([connect(keys), fetchGithubKeys(), networkTime()]);
  const deadline = BigInt(now + Math.round(days * DAY));
  const { value: jobId, hash } = await send(() => client.create({
    client: keys.publicKey(),
    developer,
    token: XLM_TOKEN,
    amount,
    test_commit: Buffer.from(commit, "hex"),
    deadline,
    grace_period: BigInt(DAY),
    keys: githubKeys,
  }));
  console.log(`Job ${jobId} is ready and the money is locked. ${transactionUrl(hash)}\n`);
  console.log(invitation({ jobId, amount, repository: repository.name, testCommit: commit, deadline }));
}

async function show() {
  const jobId = jobNumber();
  const { job, githubKeys } = await readJob(await connect(loadKeys()), jobId);
  console.log(describeJob(jobId, job, githubKeys));
  const links = await describeLinks(jobId, job, options.repo);
  if (links) console.log(links);
}

async function accept() {
  const jobId = jobNumber();
  const repositoryName = required("repo");
  const keys = loadKeys();
  const client = await connect(keys);
  const { job, githubKeys } = await readJob(client, jobId);
  if (job.developer !== keys.publicKey()) throw new Error("This job is for another developer.");
  if (!areAllFromGithub(job.keys, githubKeys)) throw new Error("The keys in this job are not the keys of GitHub. Do not accept it.");
  if (job.token !== XLM_TOKEN) throw new Error("This job does not pay in XLM. Do not accept it.");
  const testCommit = commitOf(job);
  const repository = await findTestRepository(repositoryName, testCommit);
  const { hash } = await send(() => client.accept({ job_id: jobId, work_repository_id: BigInt(repository.id) }));

  console.log(`You accepted job ${jobId}. ${transactionUrl(hash)}
Save the text below as .github/workflows/submit.yml in ${repository.name}. Push your work, open the
Actions tab on GitHub, choose "Submit work" and press "Run workflow".
`);
  console.log(submitWorkflow({ repository: repository.name, testCommit, contract: CONTRACT_ID, jobId }));
}

async function cancel() {
  await returnMoney("cancel");
}

async function refund() {
  await returnMoney("refund");
}

async function returnMoney(method) {
  const jobId = jobNumber();
  const keys = loadKeys();
  const client = await connect(keys);
  const job = await getJob(client, jobId);
  if (job.client !== keys.publicKey()) throw new Error("Only the client of this job can do this.");
  const { hash } = await send(() => client[method]({ job_id: jobId }));
  console.log(`The money of job ${jobId} is back with the client. ${transactionUrl(hash)}`);
}

async function readJob(client, jobId) {
  const [job, githubKeys] = await Promise.all([getJob(client, jobId), fetchGithubKeys()]);
  return { job, githubKeys };
}

function required(name) {
  if (!options[name]) throw new Error(`--${name} is missing. Run "npm run fides-gate" for examples.`);
  return options[name];
}

/** The path of the program inside the repository, so that it cannot point anywhere else. */
function programFile() {
  const file = posix.normalize(required("file").replaceAll("\\", "/"));
  if (/^(\.\.?(\/|$)|\/|[a-z]:)/i.test(file) || !/\.[cm]?js$/.test(file)) {
    throw new Error("--file must be a path inside the repository, such as src/slugify.mjs.");
  }
  return file;
}

function jobNumber() {
  const job = required("job");
  if (!/^\d+$/.test(job)) throw new Error("--job must be a number.");
  return BigInt(job);
}

function loadKeys() {
  if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
  if (!process.env.FIDES_GATE_SECRET) throw new Error('You have no account yet. Run "npm run fides-gate -- account" first.');
  return Keypair.fromSecret(process.env.FIDES_GATE_SECRET);
}

if (!Object.hasOwn(commands, command ?? "")) {
  console.log(HELP);
  process.exitCode = command ? 1 : 0;
} else {
  await commands[command]().catch((error) => {
    console.error(`Error: ${error.message}`);
    process.exitCode = 1;
  });
}
