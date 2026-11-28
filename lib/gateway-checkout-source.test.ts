// Source checks on the simulated payment company's checkout page, its
// store and its deliveries (Slice 7, step 7b).
//
// Run with:  npm test
//
// These read the files and fail if a separation rule or a step 7 answer
// has gone missing. The general rules for every payment company file are
// in lib/payments-source.test.ts.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
const stripComments = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const PAGE_DIR = "app/gateway/checkout/[token]";
const PAGE_FILES = [`${PAGE_DIR}/page.tsx`, `${PAGE_DIR}/actions.ts`, `${PAGE_DIR}/pending-button.tsx`];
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

function importsOf(text: string): string[] {
  return [...text.matchAll(/(?:import|export)[^;]*?from\s+"([^"]+)"/g), ...text.matchAll(/import\s+"([^"]+)"/g)].map((m) => m[1]);
}

const page = stripComments(read(`${PAGE_DIR}/page.tsx`));
const actions = stripComments(read(`${PAGE_DIR}/actions.ts`));
const button = stripComments(read(`${PAGE_DIR}/pending-button.tsx`));
const storeCore = stripComments(read("lib/gateway/store-core.ts"));
const store = stripComments(read("lib/gateway/store.ts"));
const delivery = stripComments(read("lib/gateway/delivery-core.ts"));
const checkoutCore = stripComments(read("lib/gateway/checkout-core.ts"));
const checkout = stripComments(read("lib/gateway/checkout.ts"));

describe("the checkout page stays on the payment company's side", () => {
  it("the page's files import only Next, React, each other and the payment company's checkout code", () => {
    const allowed = new Set([
      "next",
      "next/navigation",
      "next/server",
      "react-dom",
      "./actions",
      "./page.module.css",
      "./pending-button",
      "../../../../lib/gateway/checkout",
      "../../../../lib/gateway/checkout-core",
    ]);
    for (const path of PAGE_FILES) {
      for (const target of importsOf(read(path))) {
        assert.ok(allowed.has(target), `${path} imports ${target}`);
      }
    }
  });

  it("reads no FamilyFi session, cookie or request header, so never the request's host", () => {
    for (const code of [page, actions, button, checkout, checkoutCore, delivery]) {
      assert.ok(!/requireSession|getSession|cookies\(|headers\(|x-forwarded|\bhost\b/i.test(code));
    }
  });

  it("neither of FamilyFi's switches applies to the payment company", () => {
    for (const path of [...GATEWAY_FILES, ...PAGE_FILES]) {
      assert.ok(!/WRITES_ENABLED|SIGNUPS_ENABLED|writesEnabled|signupsEnabled|settings/.test(stripComments(read(path))), path);
    }
  });

  it("reads no setting itself: APP_BASE_URL comes from its checked reader in checkout.ts", () => {
    for (const code of [checkoutCore, delivery, page, actions, button, checkout]) {
      assert.ok(!/process\.env/.test(code));
    }
    assert.match(checkout, /appBaseUrl: readAppBaseUrl\(\),/);
  });
});

describe("the payment company's store", () => {
  it("calls only the six gw_ functions", () => {
    const called = [...storeCore.matchAll(/call\(rpc, "([a-z_]+)"/g)].map((m) => m[1]).sort();
    assert.deepEqual(called, ["gw_complete_payment", "gw_create_payment", "gw_get_checkout", "gw_get_event", "gw_get_payment", "gw_record_delivery"]);
    assert.equal([...storeCore.matchAll(/"gw_[a-z_]+"/g)].length, 6);
  });

  it("gives gw_complete_payment three values: token, outcome and message id", () => {
    assert.match(storeCore, /call\(rpc, "gw_complete_payment", \{\s+p_checkout_token: checkoutToken,\s+p_outcome: outcome,\s+p_event_id: eventId,\s+\}\)/);
  });

  it("names the database only in store.ts, as an ordinary call with a 10 second limit", () => {
    assert.match(store, /\.rpc\(functionName, args\)\s+\.abortSignal\(AbortSignal\.timeout\(DATABASE_TIMEOUT_MS\)\)/);
    assert.match(store, /const DATABASE_TIMEOUT_MS = 10000;/);
    assert.ok(!/get: true/.test(store));
    for (const path of [...GATEWAY_FILES, ...PAGE_FILES].filter((p) => p !== "lib/gateway/store.ts")) {
      assert.ok(!/supabase/i.test(stripComments(read(path))), path);
    }
  });

  it("client.ts plugs it in: createPayment(request) and getPaymentStatus(id) take no store", () => {
    const client = stripComments(read("lib/gateway/client.ts"));
    assert.match(client, /export function createPayment\(request: CreatePaymentRequest\): Promise<CreatePaymentResult> \{\s+return createPaymentWith\(request, gatewayStore,/);
    assert.match(client, /export function getPaymentStatus\(gatewayPaymentId: string\): Promise<PaymentStatusResult> \{\s+return getPaymentStatusWith\(gatewayPaymentId, gatewayStore\);/);
    assert.ok(!/GatewayStore/.test(client));
  });
});

describe("one delivery", () => {
  it("signs with signWebhook, the only reader of the signing secret", () => {
    assert.match(checkout, /sign: \(rawBody\) => signWebhook\(rawBody\),/);
    assert.match(checkout, /import \{ signWebhook \} from "\.\/signing\.ts";/);
  });

  it("goes only to APP_BASE_URL + /api/payments/webhook", () => {
    assert.match(delivery, /export const WEBHOOK_PATH = "\/api\/payments\/webhook";/);
    assert.match(delivery, /return `\$\{appBaseUrl\}\$\{WEBHOOK_PATH\}`;/);
    assert.match(delivery, /deps\.send\(webhookUrl\(deps\.appBaseUrl\), message\.body, signed\.header\)/);
  });

  it("is a POST with a 5 second limit, following no redirect, never cached", () => {
    assert.match(delivery, /export const DELIVERY_TIMEOUT_MS = 5000;/);
    assert.match(delivery, /method: "POST",/);
    assert.match(delivery, /redirect: "manual",/);
    assert.match(delivery, /cache: "no-store",/);
    assert.match(delivery, /signal: AbortSignal\.timeout\(DELIVERY_TIMEOUT_MS\),/);
  });

  it("records every attempt, with null for no answer", () => {
    assert.match(delivery, /const httpStatus = answer\.status === "answered" \? answer\.httpStatus : null;/);
    assert.match(delivery, /await deps\.record\(message\.eventId, httpStatus\);/);
    assert.match(checkoutCore, /record: \(eventId, httpStatus\) => deps\.store\.recordDelivery\(eventId, httpStatus\),/);
  });

  it("message ids are made in the payment company's own code", () => {
    assert.match(checkout, /newEventId: \(\) => newEventId\(randomBytes\),/);
    assert.match(stripComments(read("lib/gateway/client-core.ts")), /return `evt_\$\{crockford26\(random\)\}`;/);
  });
});

describe("the checkout page", () => {
  it("is never cached, waits for its params, and shows not-found for an unknown token", () => {
    assert.match(page, /await connection\(\);/);
    assert.match(page, /params: Promise<\{ token: string \}>/);
    assert.match(page, /const \{ token \} = await params;/);
    assert.match(page, /if \(view\.kind === "not_found"\) \{\s+notFound\(\);/);
  });

  it("shows only the approved sentences, and never a reference, status code, reason or body", () => {
    assert.ok(!/merchantReference|reference|httpStatus|status code|\.body\b|sends/i.test(page));
    // Every visible sentence comes from CHECKOUT_TEXT: no other words sit
    // between tags.
    // (Text between a tag's end and the next closing tag.)
    for (const match of page.matchAll(/>([^<>{}();=]*[A-Za-z][^<>{}();=]*)<\//g)) {
      assert.fail(`words outside CHECKOUT_TEXT: ${match[1].trim()}`);
    }
    assert.match(page, /href=\{view\.returnUrl\}/);
    assert.match(button, /\{label\}/);
  });

  it("the actions redirect outside any try block, to a path built only from a checked token and a fixed word", () => {
    assert.ok(!/\btry\b/.test(actions));
    assert.match(actions, /^"use server";/);
    assert.equal([...actions.matchAll(/redirect\(checkoutPagePath\(token, result\)\);/g)].length, 2);
    assert.match(checkoutCore, /\$\{CHECKOUT_PATH\}\$\{isCheckoutToken\(token\) \? token : "unknown"\}/);
  });

  it("signing and APP_BASE_URL are checked before any button is shown or any choice saved", () => {
    const load = checkoutCore.slice(checkoutCore.indexOf("export async function loadCheckout"));
    assert.ok(load.indexOf("setUpBaseUrl(deps)") !== -1 && load.indexOf("setUpBaseUrl(deps)") < load.indexOf("deps.store.getCheckout"));
    const choose = checkoutCore.slice(checkoutCore.indexOf("export async function chooseOutcome"));
    assert.ok(choose.indexOf("setUpBaseUrl(deps)") !== -1 && choose.indexOf("setUpBaseUrl(deps)") < choose.indexOf("deps.store.completePayment"));
    const again = checkoutCore.slice(checkoutCore.indexOf("export async function sendAgain"));
    assert.ok(again.indexOf("setUpBaseUrl(deps)") !== -1 && again.indexOf("setUpBaseUrl(deps)") < again.indexOf("sendStored("));
  });

  it("at most 10 sends per message, counted from the store", () => {
    assert.match(checkoutCore, /export const MAX_SENDS_PER_EVENT = 10;/);
    assert.match(checkoutCore, /if \(event\.sends >= MAX_SENDS_PER_EVENT\) \{\s+return "limit";/);
    assert.match(checkoutCore, /canSendAgain = event\.status === "found" && event\.sends < MAX_SENDS_PER_EVENT;/);
  });

  it("a 480 px column, with every button and link at least 52 px tall", () => {
    const css = read(`${PAGE_DIR}/page.module.css`);
    assert.match(css, /max-width: 480px;/);
    assert.match(css, /\.primary,\s+\.secondary,\s+\.link \{[^}]*min-height: 52px;/);
    // Its words are checked in lib/payments-source.test.ts.
  });
});
