// Tests for the payment company's message signing (lib/gateway/signing-core.ts).
//
// Run with:  npm test
//
// Every key here is made up for the test. The real secret is never read.

import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { describe, it } from "node:test";

import {
  MAX_BODY_BYTES,
  SIGNATURE_HEADER,
  SIGNATURE_WINDOW_SECONDS,
  readGatewaySecret,
  signMessage,
  verifySignature,
} from "./gateway/signing-core.ts";

// A made-up test key: the bytes 0 to 31, written as 64 hex characters.
const TEST_SECRET_TEXT = "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f";
const TEST_KEY = readGatewaySecret(TEST_SECRET_TEXT) as Buffer;
const OTHER_KEY = Buffer.alloc(32, 7);

// The pinned vector: this key, time and body give exactly this signature.
const T = 1795000000;
const BODY = '{"id":"evt_0000000000000000000000000A","type":"payment.succeeded"}';
const PINNED = "50333d33a7c4b804bc80eeff5f33bb471fa106b43da7d7a1c8210d74f973824a";

describe("the settings and constants", () => {
  it("are the plan's: 5 minutes, 10 KB, and the header name", () => {
    assert.equal(SIGNATURE_WINDOW_SECONDS, 300);
    assert.equal(MAX_BODY_BYTES, 10240);
    assert.equal(SIGNATURE_HEADER, "FamilyFi-Gateway-Signature");
  });
});

describe("readGatewaySecret", () => {
  it("turns 64 hex characters into the 32 bytes they stand for", () => {
    const key = readGatewaySecret(TEST_SECRET_TEXT);
    assert.ok(key !== null);
    assert.equal(key.length, 32);
    assert.equal(key.toString("hex"), TEST_SECRET_TEXT);
  });

  it("gives null for a missing, short, long or non-hex secret", () => {
    for (const value of [undefined, null, "", "abc", TEST_SECRET_TEXT + "0", TEST_SECRET_TEXT.slice(1) + "g", ` ${TEST_SECRET_TEXT}`, 42]) {
      assert.equal(readGatewaySecret(value), null);
    }
  });
});

describe("signMessage", () => {
  it("gives the pinned signature for the pinned key, time and body", () => {
    assert.equal(signMessage(TEST_KEY, T, BODY), `t=${T},v1=${PINNED}`);
  });

  it("uses the 32 bytes as the key, not the 64 characters as text", () => {
    const withText = createHmac("sha256", TEST_SECRET_TEXT).update(`${T}.${BODY}`).digest("hex");
    assert.notEqual(withText, PINNED);
    const withBytes = createHmac("sha256", Buffer.from(TEST_SECRET_TEXT, "hex")).update(`${T}.${BODY}`).digest("hex");
    assert.equal(withBytes, PINNED);
  });

  it("refuses a key that is not 32 bytes, a bad time or an oversized body, without the key in the message", () => {
    assert.throws(() => signMessage(Buffer.alloc(16), T, BODY), (error: Error) => !error.message.includes(TEST_SECRET_TEXT));
    assert.throws(() => signMessage(TEST_KEY, -1, BODY));
    assert.throws(() => signMessage(TEST_KEY, 1.5, BODY));
    assert.throws(() => signMessage(TEST_KEY, T, "x".repeat(MAX_BODY_BYTES + 1)), (error: Error) => !error.message.includes(TEST_SECRET_TEXT));
  });
});

describe("verifySignature", () => {
  const header = `t=${T},v1=${PINNED}`;

  it("accepts the pinned header with its exact body", () => {
    assert.deepEqual(verifySignature(TEST_KEY, header, BODY, T), { status: "ok", timestamp: T });
  });

  it("round-trips a freshly signed random body", () => {
    const body = JSON.stringify({ note: randomBytes(64).toString("hex") });
    assert.equal(verifySignature(TEST_KEY, signMessage(TEST_KEY, T, body), body, T).status, "ok");
  });

  it("refuses the wrong key", () => {
    assert.deepEqual(verifySignature(OTHER_KEY, header, BODY, T), { status: "refused", code: "bad_signature" });
  });

  it("refuses a changed body, even by one character or a trailing space", () => {
    assert.equal(verifySignature(TEST_KEY, header, BODY.replace("succeeded", "succeedex"), T).status, "refused");
    assert.deepEqual(verifySignature(TEST_KEY, header, BODY + " ", T), { status: "refused", code: "bad_signature" });
  });

  it("refuses a changed timestamp", () => {
    assert.deepEqual(verifySignature(TEST_KEY, `t=${T + 1},v1=${PINNED}`, BODY, T), { status: "refused", code: "bad_signature" });
  });

  it("accepts exactly 5 minutes either side, and refuses one second more", () => {
    assert.equal(verifySignature(TEST_KEY, header, BODY, T + SIGNATURE_WINDOW_SECONDS).status, "ok");
    assert.equal(verifySignature(TEST_KEY, header, BODY, T - SIGNATURE_WINDOW_SECONDS).status, "ok");
    assert.deepEqual(verifySignature(TEST_KEY, header, BODY, T + SIGNATURE_WINDOW_SECONDS + 1), { status: "refused", code: "too_old" });
    assert.deepEqual(verifySignature(TEST_KEY, header, BODY, T - SIGNATURE_WINDOW_SECONDS - 1), { status: "refused", code: "too_new" });
  });

  it("refuses a missing or empty header", () => {
    for (const missing of [undefined, null, ""]) {
      assert.deepEqual(verifySignature(TEST_KEY, missing, BODY, T), { status: "refused", code: "missing_header" });
    }
  });

  it("refuses odd header forms", () => {
    for (const odd of [
      `v1=${PINNED},t=${T}`,
      `t=${T}, v1=${PINNED}`,
      ` t=${T},v1=${PINNED}`,
      `t=${T},v1=${PINNED} `,
      `t=${T},v1=${PINNED.toUpperCase()}`,
      `t=${T},v1=${PINNED.slice(1)}`,
      `t=${T},v1=${PINNED}0`,
      `t=${T},v1=${PINNED},v0=${PINNED}`,
      `t=-${T},v1=${PINNED}`,
      `t=${T}.5,v1=${PINNED}`,
      `t=,v1=${PINNED}`,
      `v1=${PINNED}`,
      `t=${T}`,
      "garbage",
    ]) {
      assert.deepEqual(verifySignature(TEST_KEY, odd, BODY, T), { status: "refused", code: "bad_header" }, odd);
    }
  });

  it("accepts a body of exactly 10 KB and refuses one byte more, before looking at the signature", () => {
    const largest = "x".repeat(MAX_BODY_BYTES);
    assert.equal(verifySignature(TEST_KEY, signMessage(TEST_KEY, T, largest), largest, T).status, "ok");
    assert.deepEqual(verifySignature(TEST_KEY, header, largest + "x", T), { status: "refused", code: "too_large" });
    // Counted in bytes, not characters: "₦" is three bytes.
    assert.deepEqual(verifySignature(TEST_KEY, header, "₦".repeat(3414), T), { status: "refused", code: "too_large" });
  });

  it("refuses a body that is not text", () => {
    assert.deepEqual(verifySignature(TEST_KEY, header, Buffer.from(BODY), T), { status: "refused", code: "too_large" });
  });

  it("never gives back the key or the expected signature", () => {
    const answer = JSON.stringify(verifySignature(TEST_KEY, `t=${T},v1=${"0".repeat(64)}`, BODY, T));
    assert.ok(!answer.includes(TEST_SECRET_TEXT));
    assert.ok(!answer.includes(PINNED));
  });
});
