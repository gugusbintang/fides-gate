// Checks a GitHub proof outside the contract, so that anyone can repeat the check.

import { createPublicKey, verify } from "node:crypto";

/** Returns what a proof says, or null when none of the keys signed it. */
export function readProof(proof, keys) {
  const [header, payload, signature] = proof.split(".");
  const { kid } = decode(header);
  const key = keys.find((candidate) => Buffer.from(candidate.kid).toString() === kid);
  if (!key) return null;
  const n = Buffer.from(key.modulus).toString("base64url");
  const publicKey = createPublicKey({ key: { kty: "RSA", n, e: "AQAB" }, format: "jwk" });
  const signed = Buffer.from(`${header}.${payload}`);
  const isSigned = verify("sha256", signed, publicKey, Buffer.from(signature, "base64url"));
  return isSigned ? decode(payload) : null;
}

/** Changes the first letter of the signature. */
export function tamper(proof) {
  const start = proof.lastIndexOf(".") + 1;
  return proof.slice(0, start) + (proof[start] === "A" ? "B" : "A") + proof.slice(start + 1);
}

const decode = (part) => JSON.parse(Buffer.from(part, "base64url").toString());
