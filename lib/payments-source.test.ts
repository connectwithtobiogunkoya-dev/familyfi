// Source checks on the Slice 7 step 5 library: the payment company's code
// (lib/gateway/), FamilyFi's payment code (lib/payments*.ts) and
// APP_BASE_URL (lib/app-base-url.ts).
//
// Run with:  npm test
//
// These read the files and fail if a boundary or a rule from
// docs/slice-7-plan.md has gone missing.

import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const GATEWAY_FILES = ["lib/gateway/signing-core.ts", "lib/gateway/signing.ts", "lib/gateway/client-core.ts", "lib/gateway/client.ts"];
const PAYMENT_FILES = ["lib/payments-core.ts", "lib/payments-db-core.ts", "lib/payments.ts"];
const ALL_NEW = [...GATEWAY_FILES, ...PAYMENT_FILES, "lib/app-base-url.ts"];
const NEW_TESTS = ["lib/gateway-signing.test.ts", "lib/gateway-client.test.ts", "lib/payments-core.test.ts", "lib/payments-source.test.ts"];

// Every .ts and .tsx file under a folder.
function filesUnder(folder: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(join(ROOT, folder))) {
    const path = `${folder}/${name}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      found.push(...filesUnder(path));
    } else if (/\.tsx?$/.test(name)) {
      found.push(path);
    }
  }
  return found;
}

function importsOf(text: string): string[] {
  return [...text.matchAll(/(?:import|export)[^;]*?from\s+"([^"]+)"/g), ...text.matchAll(/import\s+"([^"]+)"/g)].map((m) => m[1]);
}

describe("the payment company's code (lib/gateway/)", () => {
  it("imports nothing from FamilyFi except APP_BASE_URL in client.ts", () => {
    for (const path of GATEWAY_FILES) {
      for (const target of importsOf(read(path))) {
        const allowed =
          target.startsWith("node:") ||
          target === "server-only" ||
          target.startsWith("./") ||
          (path === "lib/gateway/client.ts" && target === "../app-base-url.ts");
        assert.ok(allowed, `${path} imports ${target}`);
      }
    }
  });

  it("the signing module imports only node:crypto", () => {
    assert.deepEqual(importsOf(read("lib/gateway/signing-core.ts")), ["node:crypto"]);
  });

  it("never mentions the ledger, sessions or FamilyFi's payment tables in its code", () => {
    for (const path of GATEWAY_FILES) {
      const code = stripComments(read(path));
      assert.ok(!/payment_intents|payment_webhook|post_transaction|entries|household|session|supabase/i.test(code), path);
    }
  });

  it("compares signatures with timingSafeEqual, on bytes of equal length", () => {
    const code = stripComments(read("lib/gateway/signing-core.ts"));
    assert.match(code, /given\.length !== expected\.length \|\| !timingSafeEqual\(given, expected\)/);
    assert.ok(!/given === expected|expected === given|\.toString\("hex"\) ===/.test(code));
  });

  it("signs over \"<timestamp>.<raw body>\" with HMAC-SHA256", () => {
    assert.match(read("lib/gateway/signing-core.ts"), /createHmac\("sha256", key\)\.update\(`\$\{timestamp\}\.\$\{rawBody\}`, "utf8"\)/);
  });

  it("the gateway makes no network call", () => {
    for (const path of GATEWAY_FILES) {
      assert.ok(!/\bfetch\(|node:http|XMLHttpRequest/.test(stripComments(read(path))), path);
    }
  });
});

describe("the signing secret", () => {
  it("GATEWAY_WEBHOOK_SECRET is read in exactly one file: lib/gateway/signing.ts", () => {
    const readers = [...filesUnder("lib"), ...filesUnder("app")].filter((path) => !NEW_TESTS.includes(path) && /process\.env[.[]["']?GATEWAY_WEBHOOK_SECRET/.test(read(path)));
    assert.deepEqual(readers, ["lib/gateway/signing.ts"]);
  });

  it("the key never leaves signing.ts: only signWebhook and verifyWebhook are exported, and neither returns the key", () => {
    const code = stripComments(read("lib/gateway/signing.ts"));
    const exported = [...code.matchAll(/export function ([a-zA-Z]+)/g)].map((m) => m[1]);
    assert.deepEqual(exported, ["signWebhook", "verifyWebhook"]);
    assert.ok(!/export (const|let|default)/.test(code));
    assert.ok(!/return key|key:|\{ key|console\.|throw new Error\(`/.test(code));
  });

  it("no new file logs or prints anything", () => {
    for (const path of [...ALL_NEW, ...NEW_TESTS]) {
      assert.ok(!/\bconsole\./.test(read(path)), path);
    }
  });
});

describe("FamilyFi reaches the payment company only through lib/gateway/client.ts", () => {
  it("no file outside lib/gateway/ imports any other gateway file", () => {
    const outside = [...filesUnder("lib"), ...filesUnder("app")].filter((path) => !path.startsWith("lib/gateway/") && !NEW_TESTS.includes(path));
    for (const path of outside) {
      for (const target of importsOf(read(path))) {
        if (target.includes("gateway/")) {
          assert.ok(/(^|\/)gateway\/client\.ts$/.test(target), `${path} imports ${target}`);
        }
      }
    }
  });

  it("client.ts offers createPayment, getPaymentStatus and verifyWebhook", () => {
    const code = read("lib/gateway/client.ts");
    assert.match(code, /export function createPayment\(/);
    assert.match(code, /export function getPaymentStatus\(/);
    assert.match(code, /export \{ verifyWebhook, type VerifyResult \} from "\.\/signing\.ts";/);
  });
});

describe("FamilyFi's payment code", () => {
  it("every limit is passed from PAYMENT_LIMITS; no limit number is written into the calls", () => {
    const code = stripComments(read("lib/payments-db-core.ts"));
    for (const name of ["p_ceiling_kobo", "p_max_per_payment_kobo", "p_max_attempts_per_day", "p_max_pending", "p_expire_after_hours", "p_older_than_hours"]) {
      for (const match of code.matchAll(new RegExp(`${name}: ([^,\\n]+)`, "g"))) {
        assert.match(match[1], /PAYMENT_LIMITS\./, `${name}: ${match[1]}`);
      }
    }
    assert.ok(!/\b(20|24|100000000|200000000)\b/.test(code), "a limit number");
  });

  it("the limits are written in one place, lib/payments-core.ts", () => {
    const code = stripComments(read("lib/payments-core.ts"));
    assert.match(code, /maxAttemptsPerDay: 20,/);
    assert.match(code, /maxPending: 3,/);
    assert.match(code, /expireAfterHours: 24,/);
    assert.match(code, /maxPerPaymentKobo: MAX_AMOUNT_KOBO,/);
    assert.match(code, /ceilingKobo: HOUSEHOLD_CEILING_KOBO,/);
  });

  it("no household id is accepted: no argument, field or database argument names a household", () => {
    for (const path of ["lib/payments-db-core.ts", "lib/payments.ts"]) {
      const code = stripComments(read(path));
      assert.ok(!/household/i.test(code), path);
    }
  });

  it("release_held_payment is not called by the app (the SQL editor only, decision 3)", () => {
    for (const path of PAYMENT_FILES) {
      assert.ok(!/release_held_payment/.test(stripComments(read(path))), path);
    }
  });

  it("payments.ts reads the write switch itself and passes no raw database answer on", () => {
    const code = stripComments(read("lib/payments.ts"));
    assert.match(code, /settlePaymentCall\(args, writesEnabled\(\), realRpc\)/);
    assert.ok(!/return \{ data, error, status \};[\s\S]*export async function [a-zA-Z]+\([^)]*\)[^{]*\{\s*return realRpc/.test(code));
    for (const match of code.matchAll(/export async function [a-zA-Z]+\([^)]*\): Promise<([^>]+)>/g)) {
      assert.ok(!/RpcAnswer|unknown/.test(match[1]), match[1]);
    }
  });

  it("every database call goes as an ordinary call (POST) with a timeout", () => {
    const code = stripComments(read("lib/payments.ts"));
    assert.match(code, /\.rpc\(functionName, args\)\s+\.abortSignal\(AbortSignal\.timeout\(DATABASE_TIMEOUT_MS\)\)/);
    assert.ok(!/get: true/.test(code));
  });
});

describe("every new file", () => {
  it("server-only files say so on their own line", () => {
    for (const path of ["lib/gateway/signing.ts", "lib/gateway/client.ts", "lib/payments.ts"]) {
      assert.match(read(path), /^import "server-only";$/m, path);
    }
  });

  it("the testable files are not server-only", () => {
    for (const path of ["lib/gateway/signing-core.ts", "lib/gateway/client-core.ts", "lib/payments-core.ts", "lib/payments-db-core.ts", "lib/app-base-url.ts"]) {
      assert.ok(!/import "server-only";/.test(read(path)), path);
    }
  });

  it("has no forbidden words and no em dashes", () => {
    // This file is left out: it holds the two words as search patterns.
    for (const path of [...ALL_NEW, ...NEW_TESTS].filter((p) => p !== "lib/payments-source.test.ts")) {
      const text = read(path);
      assert.ok(!/fake/i.test(text), `${path}: forbidden word 1`);
      assert.ok(!/demo/i.test(text), `${path}: forbidden word 2`);
      assert.ok(!text.includes("—"), `${path}: em dash`);
    }
  });

  it("no route, page or Add money file was added or changed for this step", () => {
    for (const path of filesUnder("app")) {
      const code = read(path);
      assert.ok(!/payments(-core|-db-core)?\.ts|gateway\//.test(code), path);
    }
  });
});
