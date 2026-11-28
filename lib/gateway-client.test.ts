// Tests for the payment company's own logic (lib/gateway/client-core.ts)
// and for APP_BASE_URL (lib/app-base-url.ts).
//
// Run with:  npm test
//
// The payment company's store is a stand-in kept in memory. Nothing here
// reaches a database or the network.

import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { readAppBaseUrl } from "./app-base-url.ts";
import {
  CHECKOUT_MINUTES,
  CHECKOUT_PATH,
  createPayment,
  getPaymentStatus,
  newCheckoutToken,
  type GatewayPayment,
  type GatewayStore,
} from "./gateway/client-core.ts";

const BASE = "https://familyfi.example.test";
const ID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const TOKEN_FORM = /^ct_[0-9ABCDEFGHJKMNPQRSTVWXYZ]{26}$/;

function standInStore(): GatewayStore & { rows: Array<Record<string, unknown>> } {
  const rows: Array<Record<string, unknown>> = [];
  return {
    rows,
    async insertPayment(row) {
      if (rows.some((r) => r.merchantReference === row.merchantReference)) {
        return { status: "duplicate_reference" };
      }
      rows.push({ ...row, id: ID, status: "pending" });
      return { status: "created", id: ID };
    },
    async findPayment(id) {
      const row = rows.find((r) => r.id === id);
      if (!row) {
        return { status: "not_found" };
      }
      return { status: "found", payment: row as unknown as GatewayPayment };
    },
  };
}

const REQUEST = { merchantReference: "fp_0123456789ABCDEFGHJKMNPQRS", amountKobo: 500000, currency: "NGN" as const };

describe("newCheckoutToken", () => {
  it("is ct_ and 26 Crockford base-32 characters, different each time", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 2000; i += 1) {
      const token = newCheckoutToken();
      assert.match(token, TOKEN_FORM);
      seen.add(token);
    }
    assert.equal(seen.size, 2000);
  });

  it("refuses a random source giving the wrong number of bytes", () => {
    assert.throws(() => newCheckoutToken(() => new Uint8Array(16)));
  });
});

describe("createPayment", () => {
  it("adds one pending payment and gives back its id and a checkout address under APP_BASE_URL", async () => {
    const store = standInStore();
    const result = await createPayment(REQUEST, store, { appBaseUrl: BASE });
    assert.equal(result.status, "created");
    if (result.status !== "created") return;
    assert.equal(result.gatewayPaymentId, ID);
    assert.ok(result.checkoutUrl.startsWith(`${BASE}${CHECKOUT_PATH}`));
    const token = result.checkoutUrl.slice(`${BASE}${CHECKOUT_PATH}`.length);
    assert.match(token, TOKEN_FORM);
    assert.equal(store.rows.length, 1);
    assert.equal(store.rows[0].checkoutToken, token);
    assert.equal(store.rows[0].amountKobo, 500000);
    assert.equal(CHECKOUT_MINUTES, 30);
  });

  it("the checkout address carries only the random token, never the merchant's reference", async () => {
    const result = await createPayment(REQUEST, standInStore(), { appBaseUrl: BASE });
    assert.ok(result.status === "created" && !result.checkoutUrl.includes(REQUEST.merchantReference));
  });

  it("refuses a bad reference, amount or currency without touching the store", async () => {
    const store = standInStore();
    for (const bad of [
      { ...REQUEST, merchantReference: "" },
      { ...REQUEST, merchantReference: "has space" },
      { ...REQUEST, amountKobo: 0 },
      { ...REQUEST, amountKobo: 1.5 },
      { ...REQUEST, amountKobo: -100 },
      { ...REQUEST, currency: "USD" },
    ]) {
      assert.deepEqual(await createPayment(bad as typeof REQUEST, store, { appBaseUrl: BASE }), { status: "refused", code: "bad_request" });
    }
    assert.equal(store.rows.length, 0);
  });

  it("refuses when APP_BASE_URL is missing (fail closed)", async () => {
    const store = standInStore();
    assert.deepEqual(await createPayment(REQUEST, store, { appBaseUrl: null }), { status: "refused", code: "not_set_up" });
    assert.equal(store.rows.length, 0);
  });

  it("refuses a second payment with the same merchant reference", async () => {
    const store = standInStore();
    await createPayment(REQUEST, store, { appBaseUrl: BASE });
    assert.deepEqual(await createPayment(REQUEST, store, { appBaseUrl: BASE }), { status: "refused", code: "duplicate_reference" });
  });

  it("a store that fails or answers oddly gives unavailable", async () => {
    const throwing: GatewayStore = {
      insertPayment: async () => {
        throw new Error("no connection");
      },
      findPayment: async () => ({ status: "not_found" }),
    };
    assert.deepEqual(await createPayment(REQUEST, throwing, { appBaseUrl: BASE }), { status: "refused", code: "unavailable" });
    const odd: GatewayStore = {
      insertPayment: async () => ({ status: "created", id: "not-a-uuid" }),
      findPayment: async () => ({ status: "not_found" }),
    };
    assert.deepEqual(await createPayment(REQUEST, odd, { appBaseUrl: BASE }), { status: "refused", code: "unavailable" });
  });
});

describe("getPaymentStatus", () => {
  it("gives back a payment the store holds", async () => {
    const store = standInStore();
    await createPayment(REQUEST, store, { appBaseUrl: BASE });
    const result = await getPaymentStatus(ID, store);
    assert.equal(result.status, "found");
    assert.ok(result.status === "found" && result.payment.status === "pending" && result.payment.amountKobo === 500000);
  });

  it("an unknown or malformed id is not found", async () => {
    const store = standInStore();
    assert.deepEqual(await getPaymentStatus(ID, store), { status: "not_found" });
    assert.deepEqual(await getPaymentStatus("nope", store), { status: "not_found" });
  });

  it("a row in the wrong shape, or for another id, gives unavailable", async () => {
    const odd: GatewayStore = {
      insertPayment: async () => ({ status: "unavailable" }),
      findPayment: async () => ({ status: "found", payment: { id: ID, merchantReference: "x", amountKobo: 1, currency: "NGN", status: "lost" } as unknown as GatewayPayment }),
    };
    assert.deepEqual(await getPaymentStatus(ID, odd), { status: "unavailable" });
    const other: GatewayStore = {
      insertPayment: async () => ({ status: "unavailable" }),
      findPayment: async () => ({ status: "found", payment: { id: "1f0e0d0c-0b0a-4908-8706-050403020100", merchantReference: "x", amountKobo: 1, currency: "NGN", status: "pending" } }),
    };
    assert.deepEqual(await getPaymentStatus(ID, other), { status: "unavailable" });
  });
});

describe("readAppBaseUrl", () => {
  it("accepts an https host or http://localhost with a port, and removes one trailing slash", () => {
    assert.equal(readAppBaseUrl({ APP_BASE_URL: "https://familyfi-eight.vercel.app" }), "https://familyfi-eight.vercel.app");
    assert.equal(readAppBaseUrl({ APP_BASE_URL: "https://familyfi-eight.vercel.app/" }), "https://familyfi-eight.vercel.app");
    assert.equal(readAppBaseUrl({ APP_BASE_URL: "http://localhost:3000" }), "http://localhost:3000");
  });

  it("reads anything else as missing", () => {
    for (const value of [
      undefined,
      "",
      "familyfi-eight.vercel.app",
      "http://familyfi-eight.vercel.app",
      "https://familyfi-eight.vercel.app/app",
      "https://familyfi-eight.vercel.app?x=1",
      "https://user@familyfi-eight.vercel.app",
      " https://familyfi-eight.vercel.app",
      "https://FamilyFi.example",
      "http://localhost",
      "http://127.0.0.1:3000",
      "javascript:alert(1)",
    ]) {
      assert.equal(readAppBaseUrl({ APP_BASE_URL: value }), null, String(value));
    }
  });
});
