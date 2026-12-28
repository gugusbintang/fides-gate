// The commands for clients and developers. Run `npm run fides-gate` to see them.

import { existsSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { areAllFromGithub, fetchGithubKeys, findWorkRepository, submitWorkflow } from "../lib/github.mjs";
import {
  CONTRACT_ID, STATUS, XLM_TOKEN,
  connect, fund, getJob, networkTime, send, toStroops, toXlm, transactionUrl,
} from "../lib/stellar.mjs";

const HELP = `fides-gate pays a developer when the agreed tests pass. Testnet only.

First, for everyone:
  npm run fides-gate -- account

Client:
  npm run fides-gate -- create --developer G... --amount 100 --commit <test commit> --days 7
  npm run fides-gate -- cancel --job 1     before the developer accepts
  npm run fides-gate -- refund --job 1     when the time is over (deadline plus 24 hours)

Developer:
  npm run fides-gate -- show --job 1
  npm run fides-gate -- accept --job 1 --repo owner/name`;

const DAY = 86_400;
const ENV_FILE = ".env";

const { positionals: [command], values: options } = parseArgs({
  allowPositionals: true,
  options: {
    developer: { type: "string" },
    amount: { type: "string" },
    commit: { type: "string" },
    days: { type: "string" },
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
  const developer = required("developer");
  if (!StrKey.isValidEd25519PublicKey(developer)) throw new Error("--developer must be a G... address.");
  const commit = required("commit");
  if (!/^[0-9a-f]{40}$/.test(commit)) throw new Error("--commit must be the full commit id, 40 characters.");
  const amount = toStroops(required("amount"));
  const days = Number(required("days"));
  if (!(days > 0)) throw new Error("--days must be a number above zero.");

  const keys = loadKeys();
  const [client, githubKeys, now] = await Promise.all([connect(keys), fetchGithubKeys(), networkTime()]);
  const { value: jobId, hash } = await send(() => client.create({
    client: keys.publicKey(),
    developer,
    token: XLM_TOKEN,
    amount,
    test_commit: Buffer.from(commit, "hex"),
    deadline: BigInt(now + Math.round(days * DAY)),
    grace_period: BigInt(DAY),
    keys: githubKeys,
  }));
  console.log(`Job ${jobId} is ready and the money is locked. ${transactionUrl(hash)}`);
}

async function show() {
  const jobId = jobNumber();
  const { job, hasOfficialKeys } = await readJob(await connect(loadKeys()), jobId);
  const date = (seconds) => new Date(Number(seconds) * 1000).toLocaleString();
  console.log(`Job ${jobId}: ${STATUS[job.status]}
  Payment      ${toXlm(job.amount)} ${job.token === XLM_TOKEN ? "XLM" : `units of the UNKNOWN token ${job.token}`}
  Client       ${job.client}
  Developer    ${job.developer}
  Test commit  ${commitOf(job)}
  Deadline     ${date(job.deadline)}
  Refund from  ${date(job.deadline + job.grace_period)}
  GitHub keys  ${hasOfficialKeys ? "match the official list" : "DO NOT MATCH the official list. Do not accept this job."}`);
}

async function accept() {
  const jobId = jobNumber();
  const repository = required("repo");
  const keys = loadKeys();
  const client = await connect(keys);
  const { job, hasOfficialKeys } = await readJob(client, jobId);
  if (job.developer !== keys.publicKey()) throw new Error("This job is for another developer.");
  if (!hasOfficialKeys) throw new Error("The keys in this job are not the keys of GitHub. Do not accept it.");
  if (job.token !== XLM_TOKEN) throw new Error("This job does not pay in XLM. Do not accept it.");
  const testCommit = commitOf(job);
  const repositoryId = await findWorkRepository(repository, testCommit);
  const { hash } = await send(() => client.accept({ job_id: jobId, work_repository_id: BigInt(repositoryId) }));

  console.log(`You accepted job ${jobId}. ${transactionUrl(hash)}
Save the text below as .github/workflows/submit.yml in ${repository}. Push your work, open the
Actions tab on GitHub, choose "Submit work" and press "Run workflow".
`);
  console.log(submitWorkflow({ repository, testCommit, contract: CONTRACT_ID, jobId }));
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
  return { job, hasOfficialKeys: areAllFromGithub(job.keys, githubKeys) };
}

const commitOf = (job) => Buffer.from(job.test_commit).toString("hex");

function required(name) {
  if (!options[name]) throw new Error(`--${name} is missing. Run "npm run fides-gate" for examples.`);
  return options[name];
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
