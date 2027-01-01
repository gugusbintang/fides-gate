// Answers instead of GitHub and Stellar, so that the tests need no network.

import { readFileSync } from "node:fs";

export const REPOSITORY = "client/task";
export const TEST_COMMIT = "ab".repeat(20);
const template = readFileSync(new URL("../template/.github/workflows/accept.yml", import.meta.url), "utf8");

/** GitHub with one public repository. `changes` replaces answers, by the end of the address. */
export function fakeGithub(changes = {}, commit = TEST_COMMIT) {
  const pages = {
    [`/repos/${REPOSITORY}`]: { id: 7, full_name: REPOSITORY, private: false },
    "/repositories/7": { id: 7, full_name: "dev/fork", private: false },
    [workflowPage(commit)]: workflow(template),
    [testsPage(commit)]: [{ type: "file", name: "task.test.mjs" }],
    ...changes,
  };
  return (url) => {
    const page = pages[url.replace("https://api.github.com", "")];
    if (page === undefined) return new Response("{}", { status: 404 });
    return typeof page === "number" ? new Response("{}", { status: page }) : Response.json(page);
  };
}

export const workflow = (text) => ({ content: Buffer.from(text).toString("base64") });
export const workflowPage = (commit) => `/repos/${REPOSITORY}/contents/.github/workflows/accept.yml?ref=${commit}`;
export const testsPage = (commit) => `/repos/${REPOSITORY}/contents/acceptance?ref=${commit}`;
export const windowsTemplate = template.replaceAll("\n", "\r\n");
export const changedTemplate = template.replace("needs: test", "needs: []");

// Loaded with `node --import` in front of the command line tool. GITHUB_CHANGES holds `changes`,
// and GITHUB_COMMIT the commit with the tests.
if (process.env.GITHUB_CHANGES) {
  const github = fakeGithub(JSON.parse(process.env.GITHUB_CHANGES), process.env.GITHUB_COMMIT);
  globalThis.fetch = async (input) => {
    const url = String(input.url ?? input);
    if (url.startsWith("https://api.github.com/")) return github(url);
    console.error(`CALLED ${new URL(url).host}`);
    throw new Error("This test has no network.");
  };
}
