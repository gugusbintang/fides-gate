# fides-gate

[![CI](https://github.com/gugusbintang/fides-gate/actions/workflows/ci.yml/badge.svg)](https://github.com/gugusbintang/fides-gate/actions/workflows/ci.yml)

**Lock the payment for one small task. The contributor gets paid when the agreed tests pass. No one to trust but GitHub, and no key of ours that can move the money.**

[![A payment that arrives after the tests pass. Click to watch the video.](docs/demo.png)](docs/demo.mp4)

[Watch the video](docs/demo.mp4) (1 minute, no sound). It retells a real job on the test network.

See it for yourself:

- [A cheating attempt that failed](https://github.com/gugusbintang/fides-gate-example/actions/runs/52248567541): the developer sent wrong code and emptied the test file. The agreed tests ran anyway, and nobody was paid.
- [A payment that worked](https://stellar.expert/explorer/testnet/tx/058407acdc512b63736a41935262549faa49d4045c7b4aec54a6e8515374fd9c): the code passed, GitHub signed the proof, and the contract paid 100 XLM of test money.

## Who is it for, and why would they use it?

fides-gate is for maintainers of Stellar projects who pay a contributor they chose for a small task that tests can check.

Paid contributions are already common on Stellar. By April 2026, the Stellar Wave Program reported [more than 30,000 merged pull requests](https://community.radworks.org/t/drips-org-q1-2026-update/3721). The Stellar Community Fund has also funded bounty, freelance and escrow projects, such as [Trustless Work](https://stellarlight.xyz/project/trustless-work) ($150,000) and [Stallion](https://stellarlight.xyz/project/stallion) ($50,000).

In Drips Wave, [the payout per issue is not a fixed amount](https://docs.drips.network/wave/points-and-rewards). Other tools lock a fixed amount, but a person still approves the work before the money moves. With fides-gate, the amount is locked before the work starts, and GitHub's proof that the agreed tests passed releases it.

This is an early version. We have not interviewed maintainers yet. Today it runs Node.js programs without npm packages, in public repositories, on testnet. Soroban contract tests are the next step and do not work yet.

In the rest of this page, the maintainer is called the **client** and the contributor is called the **developer**.

"Fides" is Latin for "trust".

> This is an early version. It uses **test money only**, and no security expert has checked it yet.

## What problem does it solve?

A client hires a freelance developer to write some code. Both sides take a risk:

- **The developer** may deliver the work and never get paid.
- **The client** may pay for code that does not work.

Usually the client, or a website in the middle, decides when the money is released. The developer has to wait and hope.

## Why did we make this?

For many small coding jobs, a computer can check if the work is done. You write a list of checks, called **tests**. For example: "if I type *Hello World*, the program must answer *hello-world*". The code passes or it does not.

If a computer can check the work, the payment does not have to wait for a person.

## How does it work?

Think of a locked glass box with money inside. Everyone can see the money, but nobody can take it out by hand. The box opens only when it sees a certificate that says "this code passed the tests".

1. **The client writes the tests** and puts them on GitHub, a website where people store code.
2. **The client locks the payment** in the box.
3. **The developer reads the tests and accepts the job.** From now on, the client cannot cancel.
4. **The developer writes the code** and presses a button on GitHub to run the tests.
5. **If the tests pass, GitHub signs a certificate.** If they fail, nothing happens. The developer can fix the code and try again.
6. **The box checks GitHub's signature and pays the developer.**

If nobody delivers in time, the client can take the money back: 24 hours after the deadline.

The box is a *smart contract*: a small program on the Stellar network that follows its rules and has no owner. We cannot open it either. You do still have to trust GitHub, because GitHub runs the tests and signs the certificate.

## Key features

- **The money is there before the work starts.** The developer can check it first.
- **Automatic payment.** No approval and no invoice.
- **No backing out.** After the developer accepts, the client has to wait until the time is over.
- **Money back if nothing is delivered.**
- **Fake certificates are refused.** So are changed ones, used ones, and ones for another job.
- **The tests cannot be swapped.** Both sides agree on one exact version.
- **Weak tests are caught early.** Before the money is locked, we try the tests with a program that does nothing. If that passes, no money is locked. This finds two known tricks, not every trick.
- **Nobody holds a master key.** There is no company server that can release the money.

## How to run

### See the demo (about two minutes)

You need [Node.js](https://nodejs.org) 22.13 or newer and an internet connection. You do not need a GitHub account, a wallet or real money.

Open a terminal and type:

```bash
git clone https://github.com/gugusbintang/fides-gate.git
cd fides-gate
npm install
npm run demo
```

You will see one job that gets paid, one job that is refunded, and a few attempts to cheat that are refused. One of them is a program that only knows the answers of the examples by heart. Each payment has a link where you can see it on the Stellar network.

**The two new jobs use a practice key instead of GitHub's key**, so that you do not need a GitHub account. Everything else is the real contract on Stellar's test network. At the end, the demo looks up an earlier payment that was made with a certificate from GitHub itself, and checks GitHub's signature again.

### Try it with your own job

The client and the developer each need a copy of this project on their own computer. Get it with the first three commands above.

**Both:** make an account with free test money.

```bash
npm run fides-gate -- account
```

**Client:**

1. Make a new **public** GitHub repository with the files from [`template`](template). Replace the example task and tests with your own. Keep two things from the example tests: they start the program in a separate process, and they also use random input. Do not change `accept.yml`.
2. Copy the full id of your last commit (40 letters and numbers).
3. Ask the developer for their address (`G...`), then lock the payment. This example locks 100 XLM, the currency of Stellar, for 7 days. `--file` is the program that the developer must write:

```bash
npm run fides-gate -- create --repo your-name/your-repository --file src/slugify.mjs --developer G... --amount 100 --commit YOUR_COMMIT_ID --days 7
```

   Before it locks any money, it checks that the repository is public and that the tests and the original `accept.yml` are in that commit. Then it downloads your tests and runs them on your computer twice: once with no program, and once with a program that stops right away. If either one passes, it locks no money. Use `create` only with your own repository, because the tests are code that runs on your computer.

4. Send the developer the message that appears.

**Developer:**

1. Read the tests. The link is in the message from the client. Then fork the repository and keep the fork public.
2. Look at the job with the name of the client's repository, then accept it with the name of your fork:

```bash
npm run fides-gate -- show --job 1 --repo client-name/repository
npm run fides-gate -- accept --job 1 --repo your-name/your-fork
```

3. Save the text that appears as `.github/workflows/submit.yml` in your fork, add your code, and push.
4. On GitHub, open the **Actions** tab of your fork. If GitHub asks, enable workflows.
5. Choose **Submit work** and press **Run workflow**.

After the payment, `show` gives links to the transaction and to the exact code that was paid for. Stellar keeps the payment link for 7 days.

Type `npm run fides-gate` to see all commands, including `cancel` and `refund`.

## Tech stack

| Tool | What it does here |
| --- | --- |
| [Stellar](https://stellar.org) (test network) | Holds and moves the money |
| [Soroban](https://developers.stellar.org/docs/build/smart-contracts) and Rust | The "box": the smart contract with the rules |
| [GitHub Actions](https://docs.github.com/actions) | Runs the tests and signs the certificate |
| Node.js and the [Stellar SDK](https://github.com/stellar/js-stellar-sdk) | The commands and the demo |

## What works today

We tried a complete job with certificates from GitHub itself. The [example repository](https://github.com/gugusbintang/fides-gate-example) is public, so you can check every step. One GitHub account played both roles:

| What happened | Proof |
| --- | --- |
| The client locked 100 XLM | [Transaction](https://stellar.expert/explorer/testnet/tx/36840949cf3d5efaaa45a19a11d3b259aa0e2e657e773fa02601ee4dfd67789f) |
| The developer accepted | [Transaction](https://stellar.expert/explorer/testnet/tx/bdef6c7c47d24fe48692b69351c048ff9044239e8576b53caf32838ec7f5302a) |
| First attempt: wrong code, and the developer emptied the test file. The agreed tests ran anyway and failed. No payment | [GitHub run](https://github.com/gugusbintang/fides-gate-example/actions/runs/52248567541) |
| Second attempt: correct code. GitHub signed, and the contract paid | [GitHub run](https://github.com/gugusbintang/fides-gate-example/actions/runs/52248641827), [payment](https://stellar.expert/explorer/testnet/tx/058407acdc512b63736a41935262549faa49d4045c7b4aec54a6e8515374fd9c) |

Also tried on the test network, with practice certificates: a [refund](https://stellar.expert/explorer/testnet/tx/4a22ca95d05d8399ba3f33a15cb45ad9d2806dfa813d194f75cb50243669163c), and refusing changed, reused and wrong certificates. This is the [contract](https://stellar.expert/explorer/testnet/contract/CDQGNJRTU2GESKKFOFT42RM2CJ56ND67E7HY5MXDNVGZOBGXZOIJSSOS).

### An example from Stellar

[`examples/stroops-to-xlm`](examples/stroops-to-xlm) is a small task that a Stellar project could give: change stroops, the smallest unit of XLM, to XLM without rounding. It has the task, the tests, a correct solution, and a solution that rounds large amounts and fails. We ran this example only on a computer. It has not been paid through GitHub yet.

## Know the risks

- **Tests can miss bad code.** Code that passes gets paid, even if the client does not like it. Everyone can see the tests, so someone could write code that only tricks them. Random input makes that harder: a program cannot know all the answers in advance. Our check before locking finds only two simple tricks.
- **Tests can be impossible to pass.** The developer must read them before accepting.
- **The code is public before it is paid.** The money is already locked for the developer by then.
- **GitHub can have problems.** The extra 24 hours help with a short outage. If GitHub replaces all its signing keys during a job, the developer cannot be paid and the client can take the money back after the deadline.
- **Test money only.** There is no way to handle disagreements between people.

## Similar projects

- [PassGate](https://github.com/17291856/passgate) also pays when tests pass. There, attestors chosen by the funder run a hidden test and sign the result. fides-gate has no attestors: the contract checks GitHub's own signature. The price is that our tests are public, and you have to trust GitHub.
- [Nilkey](https://github.com/lidxgoesgiri/Nilkey) checks GitHub signatures to upgrade contracts without a stored key. We adapted its signature check (MIT) and use it for something else: releasing a payment.

## For developers

```
contract/     the smart contract in Rust, with its tests
template/     the files a client copies: accept.yml and example tests
lib/          code that talks to GitHub and Stellar
scripts/      the commands and the demo
examples/     correct, wrong, memorized and cheating solutions, and the stroops task
deployments/  the address of the contract
docs/         the video
```

- `npm test` checks the JavaScript code and the example tests.
- `cargo test`, inside `contract`, checks the rules of the contract. You need [Rust](https://rustup.rs) 1.91 or newer.
- `stellar contract build`, inside `contract`, builds it. You need the [Stellar CLI](https://developers.stellar.org/docs/tools/cli) 30.
- [`github_token.rs`](contract/src/github_token.rs) lists everything the contract checks in a certificate.
- [`accept.yml`](template/.github/workflows/accept.yml) runs the tests and asks for the certificate in two separate jobs, so the developer's code can never ask for one.

## Credits and license

The signature check is adapted from [Nilkey](https://github.com/lidxgoesgiri/Nilkey) (MIT). See [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md).

fides-gate is available under the [MIT license](LICENSE).
