// Hashing a PIN (testable; never imported by browser code).
//
// scrypt, with a salt that is different for every person: HMAC-SHA256 of
// their test email under the secret PIN_HASH_KEY. Sign-in with the test
// email (identity step 3) can therefore work out the salt without first
// asking the database whether the email exists.
//
// A 4-digit PIN has only 10,000 values, so this hash alone could never
// protect it: anyone with the hash and the key could try them all. What
// protects it is that the key never leaves the server, and that the
// database locks PIN entry after 5 wrong tries.
//
// The result is 64 lowercase hexadecimal characters. Nothing here logs.

import { createHmac, scrypt } from "node:crypto";

// scrypt's work settings: the Node.js defaults (N 16384, r 8, p 1).
const SCRYPT = { N: 16384, r: 8, p: 1 } as const;

/** The salt for one person: HMAC-SHA256(key, their test email). */
export function pinSalt(testEmail: string, key: Buffer): Buffer {
  return createHmac("sha256", key).update(testEmail.toLowerCase(), "utf8").digest();
}

/** The PIN's hash, as 64 hexadecimal characters. */
export function hashPin(pin: string, testEmail: string, key: Buffer): Promise<string> {
  return new Promise((resolve, reject) => {
    scrypt(pin, pinSalt(testEmail, key), 32, SCRYPT, (error, derived) => {
      if (error) {
        reject(error);
      } else {
        resolve(derived.toString("hex"));
      }
    });
  });
}
