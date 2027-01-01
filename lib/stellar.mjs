// Calls the fides-gate contract on Stellar testnet.

import { readFile } from "node:fs/promises";
import { Asset, Networks, TransactionBuilder, contract, nativeToScVal, rpc, scValToNative } from "@stellar/stellar-sdk";

const RPC_URL = "https://soroban-testnet.stellar.org";
const HISTORY_URL = "https://horizon-testnet.stellar.org";
const STROOPS_PER_XLM = 10_000_000n;

export const STATUS = ["Funded", "Active", "Paid", "Returned"];
export const XLM_TOKEN = Asset.native().contractId(Networks.TESTNET);

const deployment = new URL("../deployments/testnet.json", import.meta.url);
export const { contract: CONTRACT_ID, githubPayment: GITHUB_PAYMENT } = JSON.parse(await readFile(deployment, "utf8"));

const server = new rpc.Server(RPC_URL, { timeout: 20_000 });
// A ledger takes about 5 seconds. Counting with 4 starts a search a little early, never too late.
const SHORTEST_SECONDS_PER_LEDGER = 4;
const SECONDS_TO_CONFIRM = 60;
const ATTEMPTS = 5;

/** The contract, used by the owner of `keypair`. */
export function connect(keypair) {
  return contract.Client.from({
    contractId: CONTRACT_ID,
    rpcUrl: RPC_URL,
    server,
    timeoutInSeconds: SECONDS_TO_CONFIRM,
    networkPassphrase: Networks.TESTNET,
    publicKey: keypair.publicKey(),
    ...contract.basicNodeSigner(keypair, Networks.TESTNET),
  });
}

/**
 * Sends the call that `prepare` makes. Fails with the explanation of the contract if it refuses.
 *
 * Two jobs that are created at the same moment get the same number, and then the network fails one
 * of them. A failed transaction changes nothing, so it is safe to prepare it again.
 */
export async function send(prepare) {
  for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
    const prepared = await prepare();
    prepared.result.unwrap();
    const sent = await prepared.signAndSend();
    const hash = sent.sendTransactionResponse.hash;
    const status = sent.getTransactionResponse?.status;
    if (status === "SUCCESS") return { value: sent.result.unwrap(), hash };
    if (status !== "FAILED") {
      throw new Error(`Stellar did not confirm in time. Check ${transactionUrl(hash)} before you try again.`);
    }
  }
  throw new Error("Stellar is busy and nothing was changed. Try again in a minute.");
}

export async function getJob(client, jobId) {
  return (await client.get_job({ job_id: jobId })).result.unwrap();
}

/**
 * Finds the transaction that paid a job and the commit it paid for. Returns null when it is gone:
 * the network keeps events for 7 days.
 */
export async function findPayment(jobId, acceptedAt) {
  if (jobId === BigInt(GITHUB_PAYMENT.jobId)) {
    return { hash: GITHUB_PAYMENT.transaction, workCommit: GITHUB_PAYMENT.workCommit };
  }
  const { latestLedger, oldestLedger, latestLedgerCloseTime } = await server.getHealth();
  const age = Math.ceil((Number(latestLedgerCloseTime) - Number(acceptedAt)) / SHORTEST_SECONDS_PER_LEDGER);
  // The oldest ledgers can disappear between two requests, so stay a few away from the edge.
  const startLedger = Math.max(latestLedger - age, oldestLedger + 10);
  const topics = [[nativeToScVal("job_paid", { type: "symbol" }), nativeToScVal(jobId, { type: "u64" })]
    .map((topic) => topic.toXDR("base64"))];
  const filters = [{ type: "contract", contractIds: [CONTRACT_ID], topics }];

  let position = { startLedger };
  while (true) {
    const page = await server.getEvents({ ...position, filters });
    const [payment] = page.events;
    if (payment) {
      const { work_commit: workCommit } = scValToNative(payment.value);
      return { hash: payment.txHash, workCommit: Buffer.from(workCommit).toString("hex") };
    }
    // A page can be empty before the end. The first half of a cursor holds the ledger number.
    const searchedUntil = Number(BigInt(page.cursor.split("-")[0]) >> 32n);
    if (searchedUntil >= page.latestLedger) return null;
    position = { cursor: page.cursor };
  }
}

/** Reads the proof that a past payment was made with. */
export async function readPaymentProof(hash) {
  const response = await fetch(`${HISTORY_URL}/transactions/${hash}`, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Stellar answered ${response.status} for transaction ${hash}`);
  const { envelope_xdr: envelope, successful } = await response.json();
  if (!successful) throw new Error(`Transaction ${hash} failed.`);
  const [operation] = TransactionBuilder.fromXDR(envelope, Networks.TESTNET).operations;
  const call = operation.func.value;
  const [, proof] = call.args.map(scValToNative);
  return Buffer.from(proof).toString();
}

/** Free test money from the Stellar testnet faucet. */
export async function fund(keypair) {
  await server.fundAddress(keypair.publicKey());
}

/** The clock of the network. The clock of this computer may be wrong. */
export async function networkTime() {
  return Number((await server.getLatestLedger()).closeTime);
}

export async function xlmBalance(keypair) {
  const account = await server.getAccountEntry(keypair.publicKey());
  return BigInt(account.balance.toString());
}

export function toStroops(xlm) {
  if (!/^\d+(\.\d{1,7})?$/.test(xlm)) throw new Error(`"${xlm}" is not an amount of XLM.`);
  const [whole, fraction = ""] = xlm.split(".");
  return BigInt(whole) * STROOPS_PER_XLM + BigInt(fraction.padEnd(7, "0"));
}

export function toXlm(stroops) {
  // No Number here: it cannot hold large amounts exactly.
  const whole = (stroops / STROOPS_PER_XLM).toLocaleString("en-US");
  const fraction = String(stroops % STROOPS_PER_XLM).padStart(7, "0").replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
}

export const transactionUrl = (hash) => `https://stellar.expert/explorer/testnet/tx/${hash}`;
