const STROOPS_PER_XLM = 10_000_000n;
const stroops = BigInt(process.argv[2]);
const fraction = String(stroops % STROOPS_PER_XLM).padStart(7, "0").replace(/0+$/, "");
console.log(`${stroops / STROOPS_PER_XLM}${fraction && `.${fraction}`}`);
