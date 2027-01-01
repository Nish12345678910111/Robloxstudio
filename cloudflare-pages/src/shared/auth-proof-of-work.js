export const AUTH_PROOF_DIFFICULTY_BITS = 15;

function hasLeadingZeroBits(bytes, bitCount) {
  const wholeBytes = Math.floor(bitCount / 8);
  for (let index = 0; index < wholeBytes; index++) if (bytes[index] !== 0) return false;
  const remainingBits = bitCount % 8;
  return remainingBits === 0 || (bytes[wholeBytes] >>> (8 - remainingBits)) === 0;
}

/** Solve the signed first-party browser challenge without contacting a provider. */
export async function solveAuthProofOfWork(challenge, difficultyBits = AUTH_PROOF_DIFFICULTY_BITS, cryptoApi = globalThis.crypto) {
  if (typeof challenge !== "string" || !challenge || challenge.length > 1_024
    || difficultyBits !== AUTH_PROOF_DIFFICULTY_BITS || typeof cryptoApi?.subtle?.digest !== "function") {
    throw new Error("Security verification could not run in this browser.");
  }

  const encoder = new TextEncoder();
  const prefix = encoder.encode(`nish-auth-pow-v1:${challenge}:`);
  for (let counter = 0; counter <= Number.MAX_SAFE_INTEGER; counter++) {
    const suffix = encoder.encode(String(counter));
    const input = new Uint8Array(prefix.length + suffix.length);
    input.set(prefix);
    input.set(suffix, prefix.length);
    const digest = new Uint8Array(await cryptoApi.subtle.digest("SHA-256", input));
    if (hasLeadingZeroBits(digest, difficultyBits)) return String(counter);
    if ((counter & 511) === 511) await new Promise(resolve => setTimeout(resolve, 0));
  }
  throw new Error("Security verification could not be completed. Please try again.");
}
