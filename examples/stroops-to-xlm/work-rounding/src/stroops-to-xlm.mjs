// Right for small amounts. Number cannot hold large ones exactly, so those are rounded.
const xlm = Number(process.argv[2]) / 10_000_000;
console.log(xlm.toLocaleString("en-US", { maximumFractionDigits: 7, useGrouping: false }));
