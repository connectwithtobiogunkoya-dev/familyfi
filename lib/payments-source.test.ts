// Source checks on the Slice 7 library: the payment company's code
// (lib/gateway/ and, from step 7b, its checkout page in app/gateway/),
// FamilyFi's payment code (lib/payments*.ts) and APP_BASE_URL
// (lib/app-base-url.ts). The checkout page's own checks are in
// lib/gateway-checkout-source.test.ts.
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

const GATEWAY_FILES = [
  "lib/gateway/signing-core.ts",
  "lib/gateway/signing.ts",
  "lib/gateway/client-core.ts",
  "lib/gateway/client.ts",
  "lib/gateway/store-core.ts",
  "lib/gateway/store.ts",
  "lib/gateway/delivery-core.ts",
  "lib/gateway/checkout-core.ts",
  "lib/gateway/checkout.ts",
];
const CHECKOUT_PAGE_FILES = ["app/gateway/checkout/[token]/page.tsx", "app/gateway/checkout/[token]/actions.ts", "app/gateway/checkout/[token]/pending-button.tsx"];
const PAYMENT_FILES = ["lib/payments-core.ts", "lib/payments-db-core.ts", "lib/payments.ts"];
// Step 8b: starting a payment, the return page and the Recent payments list.
const ADD_MONEY_FILES = [
  "lib/start-payment-core.ts",
  "lib/start-payment.ts",
  "lib/return-page-core.ts",
  "lib/payment-screen-text.ts",
  "app/app/add-money/page.tsx",
  "app/app/add-money/actions.ts",
  "app/app/add-money/submit-button.tsx",
  "app/app/add-money/return/page.tsx",
];
const ALL_NEW = [...GATEWAY_FILES, ...CHECKOUT_PAGE_FILES, ...PAYMENT_FILES, ...ADD_MONEY_FILES, "lib/app-base-url.ts"];
const NEW_TESTS = [
  "lib/gateway-signing.test.ts",
  "lib/gateway-client.test.ts",
  "lib/gateway-checkout.test.ts",
  "lib/gateway-checkout-source.test.ts",
  "lib/payments-core.test.ts",
  "lib/payments-source.test.ts",
  "lib/payments-webhook.test.ts",
  "lib/start-payment.test.ts",
  "lib/return-page.test.ts",
];

// The payment company's code with its one allowed database part taken
// out: store.ts may import the database library and set its no-login
// options. Nothing else in the payment company's code may name either.
function gatewayCode(path: string): string {
  const code = stripComments(read(path));
  if (path !== "lib/gateway/store.ts") {
    return code;
  }
  return code
    .replace('import { createClient } from "@supabase/supabase-js";', "")
    .replace("auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },", "")
    .replace('name: "SUPABASE_URL" | "SUPABASE_SECRET_KEY"', "")
    .replace('requireSetting("SUPABASE_URL"), requireSetting("SUPABASE_SECRET_KEY")', "");
}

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
  it("imports nothing from FamilyFi except APP_BASE_URL (client.ts, checkout.ts), and the database library only in store.ts", () => {
    for (const path of GATEWAY_FILES) {
      for (const target of importsOf(read(path))) {
        const allowed =
          target.startsWith("node:") ||
          target === "server-only" ||
          target.startsWith("./") ||
          ((path === "lib/gateway/client.ts" || path === "lib/gateway/checkout.ts") && target === "../app-base-url.ts") ||
          (path === "lib/gateway/store.ts" && target === "@supabase/supabase-js");
        assert.ok(allowed, `${path} imports ${target}`);
      }
    }
  });

  it("the signing module imports only node:crypto", () => {
    assert.deepEqual(importsOf(read("lib/gateway/signing-core.ts")), ["node:crypto"]);
  });

  it("never mentions the ledger, sessions or FamilyFi's payment tables in its code", () => {
    for (const path of [...GATEWAY_FILES, ...CHECKOUT_PAGE_FILES]) {
      const code = gatewayCode(path);
      assert.ok(!/payment_intents|payment_webhook|post_transaction|entries|household|session|supabase|ledger|customer|access_code|transactions/i.test(code), path);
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

  it("the only network call is a delivery: fetch is handed in by checkout.ts and called only in delivery-core.ts", () => {
    for (const path of [...GATEWAY_FILES, ...CHECKOUT_PAGE_FILES]) {
      const code = stripComments(read(path));
      assert.ok(!/node:http|XMLHttpRequest|\bfetch\(/.test(code), path);
      if (path !== "lib/gateway/delivery-core.ts" && path !== "lib/gateway/checkout.ts") {
        assert.ok(!/\bfetch\b|fetchImpl/.test(code), path);
      }
    }
    assert.match(stripComments(read("lib/gateway/checkout.ts")), /sendWithFetch\(url, rawBody, signatureHeader, fetch\)/);
    assert.equal([...stripComments(read("lib/gateway/delivery-core.ts")).matchAll(/fetchImpl\(/g)].length, 1);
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
    // The checkout page is the payment company's own page, so it uses its
    // own code; every other file goes through client.ts.
    const outside = [...filesUnder("lib"), ...filesUnder("app")].filter(
      (path) => !path.startsWith("lib/gateway/") && !CHECKOUT_PAGE_FILES.includes(path) && !NEW_TESTS.includes(path),
    );
    for (const path of outside) {
      for (const target of importsOf(read(path))) {
        if (target.includes("gateway/")) {
          assert.ok(/(^|\/)gateway\/client(\.ts)?$/.test(target), `${path} imports ${target}`);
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
    for (const path of ["lib/gateway/signing.ts", "lib/gateway/client.ts", "lib/gateway/store.ts", "lib/gateway/checkout.ts", "lib/payments.ts", "lib/start-payment.ts"]) {
      assert.match(read(path), /^import "server-only";$/m, path);
    }
  });

  it("the testable files are not server-only", () => {
    for (const path of [
      "lib/gateway/signing-core.ts",
      "lib/gateway/client-core.ts",
      "lib/gateway/store-core.ts",
      "lib/gateway/delivery-core.ts",
      "lib/gateway/checkout-core.ts",
      "lib/payments-core.ts",
      "lib/payments-db-core.ts",
      "lib/start-payment-core.ts",
      "lib/return-page-core.ts",
      "lib/payment-screen-text.ts",
      "lib/app-base-url.ts",
    ]) {
      assert.ok(!/import "server-only";/.test(read(path)), path);
    }
  });

  it("has no forbidden words and no em dashes", () => {
    // This file is left out: it holds the two words as search patterns.
    for (const path of [
      ...ALL_NEW,
      ...NEW_TESTS,
      "app/gateway/checkout/[token]/page.module.css",
      "app/app/add-money/page.module.css",
      "app/app/add-money/return/page.module.css",
    ].filter((p) => p !== "lib/payments-source.test.ts")) {
      const text = read(path);
      assert.ok(!/fake/i.test(text), `${path}: forbidden word 1`);
      assert.ok(!/demo/i.test(text), `${path}: forbidden word 2`);
      assert.ok(!text.includes("—"), `${path}: em dash`);
    }
  });

  it("only the webhook route, the Add money page and the return page use FamilyFi's payment code", () => {
    const users = filesUnder("app").filter((path) => /lib\/payments/.test(read(path)));
    assert.deepEqual(users.sort(), ["app/api/payments/webhook/route.ts", "app/app/add-money/page.tsx", "app/app/add-money/return/page.tsx"]);
  });

  it("only starting a payment and the webhook use the payment company's door; no page does", () => {
    // Test files are skipped: they only read files (the restyle check in
    // lib/brand.test.ts reads the checkout page's styles by name).
    const doorUsers = [...filesUnder("lib"), ...filesUnder("app")].filter(
      (path) =>
        !path.startsWith("lib/gateway/") &&
        !CHECKOUT_PAGE_FILES.includes(path) &&
        !NEW_TESTS.includes(path) &&
        !path.endsWith(".test.ts") &&
        /gateway\//.test(stripComments(read(path))),
    );
    assert.deepEqual(doorUsers.sort(), ["app/api/payments/webhook/route.ts", "lib/start-payment-core.ts", "lib/start-payment.ts"]);
  });
});

describe("Add money through the payment company (step 8b)", () => {
  const action = read("app/app/add-money/actions.ts");
  const page = read("app/app/add-money/page.tsx");
  const returnPage = read("app/app/add-money/return/page.tsx");
  const startCore = stripComments(read("lib/start-payment-core.ts"));
  const returnCore = stripComments(read("lib/return-page-core.ts"));

  it("the action hands the form to startPayment and redirects outside any try block", () => {
    const code = stripComments(action);
    assert.match(code, /const address = await startPayment\(formData\);\s+redirect\(address\);/);
    assert.ok(!/\btry\b/.test(code));
    assert.ok(!/formData\.get/.test(code));
  });

  it("starting a payment reads only the amount from the form, and never a household", () => {
    assert.deepEqual([...startCore.matchAll(/form\.get\("([^"]+)"\)/g)].map((m) => m[1]), ["amount"]);
    assert.ok(!/household/i.test(startCore));
    assert.match(startCore, /customerId: person\.customerId/);
  });

  it("the steps run in the planned order", () => {
    const order = ["deps.writesEnabled()", "deps.getSession()", "readPaymentAmount(", "deps.newReference()", "deps.createPaymentIntent(", "deps.createPayment(", "deps.attachGatewayPayment(", "return payment.checkoutUrl;"];
    let last = -1;
    for (const step of order) {
      const at = startCore.indexOf(step);
      assert.ok(at > last, step);
      last = at;
    }
  });

  it("the return page and the list never ask the payment company, settle or post", () => {
    for (const code of [stripComments(returnPage), returnCore, stripComments(page)]) {
      assert.ok(!/getPaymentStatus|settlePayment|settle_payment|post_transaction|gateway\//.test(code));
    }
  });

  it("the return page checks the session first, waits for a visit, and gives the standard not-found outside any try", () => {
    const code = stripComments(returnPage);
    assert.ok(code.indexOf("await connection()") < code.indexOf("await requireSession()"));
    assert.ok(code.indexOf("await requireSession()") < code.indexOf("loadReturnView("));
    assert.match(code, /if \(view\.kind === "not_found"\) \{\s+notFound\(\);/);
    assert.ok(!/\btry\b/.test(code));
  });

  it("Check again is a plain GET to the same page, carrying only the reference", () => {
    assert.match(returnPage, /<form method="get" action="\/app\/add-money\/return">/);
    assert.deepEqual([...returnPage.matchAll(/name="([^"]+)"/g)].map((m) => m[1]), ["reference"]);
    assert.ok(!/"use client"|useEffect|setInterval|setTimeout|refresh/.test(returnPage));
  });

  it("the return page reads only get_member_payment, after expire", () => {
    assert.match(returnPage, /loadReturnView\(person\.customerId, reference, \{ expirePendingPayments, getMemberPayment \}\)/);
    assert.ok(returnCore.indexOf("expireQuietly(deps.expirePendingPayments)") < returnCore.indexOf("deps.getMemberPayment("));
  });

  it("the Add money page lists Recent payments for the session's person, even when writes are paused", () => {
    const code = stripComments(page);
    assert.match(code, /loadRecentLines\(person\.customerId, \{ expirePendingPayments, recentMemberPayments \}\)/);
    assert.ok(code.indexOf("loadRecentLines(") < code.indexOf("if (!writesEnabled())"));
    const paused = code.slice(code.indexOf("if (!writesEnabled())"), code.indexOf("const refusalCode"));
    assert.match(paused, /<RecentPayments lines=\{recentLines\} \/>/);
    assert.ok(!/<form/.test(paused));
  });

  it("no reference is shown as text: a line shows only its amount and word", () => {
    assert.ok(!/\{[^}]*\.reference\}/.test(page));
    assert.match(page, /<span className=\{styles\.recentAmount\}>\{line\.amount\}<\/span>/);
    assert.match(page, /<span className=\{styles\.recentWord\}>\{line\.word\}<\/span>/);
    assert.ok(!/>\s*\{reference\}\s*</.test(returnPage));
  });

  it("the form sends only the amount: no key, no household, no person", () => {
    const form = page.slice(page.indexOf("<form action={startPaymentAction}"), page.indexOf("</form>"));
    assert.deepEqual([...form.matchAll(/name="([^"]+)"/g)].map((m) => m[1]), ["amount"]);
  });

  it("the new words are the approved ones", () => {
    const text = read("lib/payment-screen-text.ts");
    for (const words of ["Continue to payment", "Starting payment...", "You will go to a simulated test payment page. No real money moves.", "Recent payments", "Check again", "Back to my household"]) {
      assert.ok(text.includes(`"${words}"`), words);
    }
  });
});

describe("the instant Add money is gone (section 3)", () => {
  const appCode = [...filesUnder("lib"), ...filesUnder("app")].filter((path) => !/\.test\.ts$/.test(path));

  it("nothing defines or calls addMoney, runAddMoney, runAddMoneyAction or pathAfterAddMoney", () => {
    for (const path of appCode) {
      assert.ok(!/\b(addMoney|runAddMoney|runAddMoneyAction|AddMoneyActionDeps|AddMoneyInput|pathAfterAddMoney)\b/.test(stripComments(read(path))), path);
    }
  });

  it("no app file posts from the bank to the wallet any more", () => {
    for (const path of appCode) {
      const code = stripComments(read(path));
      assert.ok(!/Add money to the wallet/.test(code), path);
      assert.ok(!/databaseKey\("add"/.test(code), path);
    }
    assert.match(stripComments(read("lib/moves-core.ts")), /export function databaseKey\(prefix: "move", value: unknown\)/);
  });

  it("the added notice is gone; moved and replayed stay (Send money adds sent)", () => {
    assert.match(read("lib/notices.ts"), /export const NOTICE_CODES = \["moved", "replayed", "sent"\] as const;/);
  });

  it("Move money and post_transaction_by are still there", () => {
    assert.match(read("lib/moves.ts"), /export async function moveMoney\(/);
    assert.match(read("lib/moves.ts"), /\.rpc\("post_transaction_by", \{/);
  });
});

describe("the webhook route (step 6b)", () => {
  const ROUTE = "app/api/payments/webhook/route.ts";
  const route = read(ROUTE);
  const routeCode = stripComments(route);
  const core = stripComments(read("lib/payments-webhook-core.ts"));

  it("imports only the payment company's door and FamilyFi's payments library", () => {
    assert.deepEqual(importsOf(route).sort(), ["../../../../lib/gateway/client", "../../../../lib/payments", "../../../../lib/payments-webhook-core"]);
  });

  it("offers POST only, never cached", () => {
    assert.deepEqual([...routeCode.matchAll(/export async function ([A-Z]+)\(/g)].map((m) => m[1]), ["POST"]);
    assert.match(routeCode, /export const dynamic = "force-dynamic";/);
    assert.match(routeCode, /"Cache-Control": "no-store"/);
  });

  it("never reads the signing secret or any setting, and logs nothing", () => {
    for (const code of [routeCode, core]) {
      assert.ok(!/process\.env|GATEWAY_WEBHOOK_SECRET/.test(code));
      assert.ok(!/\bconsole\./.test(code));
    }
  });

  it("answers only the two fixed bodies, never the outcome or a reason", () => {
    assert.match(routeCode, /Response\.json\(answer\.body, \{/);
    assert.match(core, /body: status === 200 \? ANSWER_OK : ANSWER_REFUSED/);
    assert.ok(!/Response\.json\((?!answer\.body)/.test(routeCode));
  });

  it("uses nothing from the message but the five checked fields, and takes no household or person from it", () => {
    assert.match(core, /return \{ eventId: id, eventType: type, reference, amountKobo, currency \};/);
    assert.match(core, /settled = await deps\.settle\(message\)/);
    assert.ok(!/household|customer|created_by|person_id|member/i.test(core.replace(/hasExactlyKeys\(parsed, \["id", "type", "created", "data"\]\)/, "")));
  });

  it("checks in the planned order: limit, body, signature, message, save", () => {
    const at = (text: string) => {
      const index = core.indexOf(text, core.indexOf("export async function handleWebhook"));
      assert.ok(index !== -1, text);
      return index;
    };
    const order = [
      at("deps.checkSender(hash)"),
      at("readCappedBody(request.body)"),
      at("deps.verify("),
      at("readWebhookMessage(body.text)"),
      at("deps.settle(message)"),
    ];
    assert.deepEqual([...order].sort((a, b) => a - b), order);
  });

  it("the body cap is counted while reading, never from Content-Length", () => {
    assert.match(core, /total \+= value\.byteLength;\s+if \(total > maxBytes\) \{/);
    assert.ok(!/content-length/i.test(core));
  });
});
