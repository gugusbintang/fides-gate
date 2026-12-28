// The numbers in the comments are the acceptance criteria of the product spec, version 2.

import assert from "node:assert/strict";
import { test } from "node:test";
import { nativeToScVal } from "@stellar/stellar-sdk";
import { describeKeys, describeLinks } from "../lib/messages.mjs";
import { STATUS } from "../lib/stellar.mjs";
import { REPOSITORY, TEST_COMMIT, fakeGithub } from "./fake-network.mjs";

const LATEST = 200_000;
const OLDEST = 80_000;
const NOW = 1_800_000_000;
const WORK_COMMIT = "cd".repeat(20);

const job = (status, acceptedAt = NOW - 1000) => ({
  status: STATUS.indexOf(status),
  test_commit: Buffer.from(TEST_COMMIT, "hex"),
  work_repository_id: 7n,
  keys: [{ kid: Buffer.from("a"), modulus: Buffer.alloc(256, 1) }],
  accepted_at: BigInt(acceptedAt),
});

/** Replaces the network. `pages` are the answers to getEvents, in order. */
function useFakeNetwork(t, { pages = [], github = {} } = {}) {
  const eventRequests = [];
  const answerGithub = fakeGithub(github);
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const request = new Request(input, init);
    if (request.url.startsWith("https://api.github.com/")) return answerGithub(request.url);
    const { id, method, params } = await request.json();
    if (method === "getEvents") eventRequests.push(params);
    const result = method === "getEvents"
      ? { latestLedger: LATEST, oldestLedger: OLDEST, ...pages[eventRequests.length - 1] }
      : { status: "healthy", latestLedger: LATEST, oldestLedger: OLDEST, latestLedgerCloseTime: String(NOW) };
    return Response.json({ jsonrpc: "2.0", id, result });
  });
  return eventRequests;
}

const cursorAt = (ledger) => `${BigInt(ledger) << 32n}-0000000001`;
const emptyPage = (ledger) => ({ events: [], cursor: cursorAt(ledger) });
const paidPage = {
  cursor: cursorAt(LATEST),
  events: [{
    type: "contract", ledger: LATEST - 5, ledgerClosedAt: "2027-01-15T08:00:00Z", id: cursorAt(LATEST - 5),
    contractId: "CDQGNJRTU2GESKKFOFT42RM2CJ56ND67E7HY5MXDNVGZOBGXZOIJSSOS",
    operationIndex: 0, transactionIndex: 1, txHash: "ef".repeat(32), topic: [],
    value: nativeToScVal({ work_commit: Buffer.from(WORK_COMMIT, "hex") }).toXDR("base64"),
  }],
};

// 22
test("a funded job shows the tests, or how to find them", async (t) => {
  useFakeNetwork(t);
  assert.match(await describeLinks(12n, job("Funded")), /Ask the client for the repository, then add --repo owner\/name/);
  const links = await describeLinks(12n, job("Funded"), REPOSITORY);
  assert.ok(links.includes(`https://github.com/client/task/tree/${TEST_COMMIT}/acceptance`));
  await assert.rejects(describeLinks(12n, job("Funded"), "client/other"), /does not exist/);
});

test("an active job shows the tests in the repository of the developer", async (t) => {
  useFakeNetwork(t);
  assert.ok((await describeLinks(12n, job("Active"))).includes(`https://github.com/dev/fork/tree/${TEST_COMMIT}/acceptance`));
});

// 23
test("job 3 shows its payment without searching for it", async (t) => {
  const requests = useFakeNetwork(t);
  const links = await describeLinks(3n, job("Paid"));
  assert.match(links, /tx\/058407acdc512b63736a41935262549faa49d4045c7b4aec54a6e8515374fd9c/);
  assert.match(links, /tree\/22c78e7f0e8ec21b38c5fadd0e17a82a0b996ae6/);
  assert.equal(requests.length, 0);
});

test("a paid job shows its payment, also after empty pages", async (t) => {
  const requests = useFakeNetwork(t, { pages: [emptyPage(LATEST - 100), paidPage] });
  const links = await describeLinks(12n, job("Paid"));
  assert.ok(links.includes(`tx/${"ef".repeat(32)}`));
  assert.ok(links.includes(`https://github.com/dev/fork/tree/${WORK_COMMIT}`));
  assert.equal(requests[0].startLedger, LATEST - 250);
  assert.equal(requests[1].pagination.cursor, cursorAt(LATEST - 100));
});

test("a payment stays visible when the repository is gone", async (t) => {
  useFakeNetwork(t, { pages: [paidPage], github: { "/repositories/7": 404 } });
  const links = await describeLinks(12n, job("Paid"));
  assert.ok(links.includes(`tx/${"ef".repeat(32)}`));
  assert.match(links, /no longer public/);
});

test("a demo job shows its payment but no code, because the demo makes up its repository", async (t) => {
  useFakeNetwork(t, { pages: [paidPage] });
  const keys = [{ kid: Buffer.from("practice"), modulus: Buffer.alloc(256, 2) }];
  const links = await describeLinks(12n, { ...job("Paid"), keys });
  assert.ok(links.includes(`tx/${"ef".repeat(32)}`));
  assert.doesNotMatch(links, /github\.com/);
  assert.equal(await describeLinks(12n, { ...job("Active"), keys }), "");
});

// 24
test("an old payment is explained instead of failing", async (t) => {
  const requests = useFakeNetwork(t, { pages: [emptyPage(LATEST)] });
  const links = await describeLinks(12n, job("Paid", NOW - 30 * 86_400));
  assert.match(links, /no longer available/);
  assert.ok(requests[0].startLedger > OLDEST);
});

test("a returned job has no links", async () => {
  assert.equal(await describeLinks(12n, job("Returned")), "");
});

// 25
test("explains the practice key and still warns", () => {
  const key = (kid, byte) => ({ kid: Buffer.from(kid), modulus: Buffer.alloc(256, byte) });
  const official = [key("a", 1)];
  assert.equal(describeKeys(official, official), "match the official list");
  assert.match(describeKeys([key("practice", 2)], official), /practice key of the demo.*Do not accept it for real work/);
  assert.match(describeKeys([key("a", 2)], official), /DO NOT MATCH/);
});
