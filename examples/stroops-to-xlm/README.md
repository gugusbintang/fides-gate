# Task: change stroops to XLM without rounding

A stroop is the smallest unit of XLM, the currency of Stellar. One XLM is 10,000,000 stroops.

Write `src/stroops-to-xlm.mjs`. It gets a number of stroops and prints the amount in XLM, without
commas and without zeros at the end:

```bash
node src/stroops-to-xlm.mjs 15000000              # prints 1.5
node src/stroops-to-xlm.mjs 9223372036854775807   # prints 922337203685.4775807
```

The work is done when the tests in [`acceptance`](acceptance) pass. They also use random amounts, so
a program cannot know all the answers in advance.

This folder has two solutions:

- [`work-correct`](work-correct/src/stroops-to-xlm.mjs) passes.
- [`work-rounding`](work-rounding/src/stroops-to-xlm.mjs) fails. It is right for small amounts, but
  it rounds large ones. fides-gate made this same mistake when it showed amounts.

`npm test`, in the main folder, runs the tests on both. We ran this example only on a computer. It
has not been paid through GitHub yet.
