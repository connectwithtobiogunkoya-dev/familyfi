// Tests for UI Batch B: the receipt after a send (lib/receipt-core.ts and
// its migration), History showing a move once, and source checks for the
// sign-up and Join buttons, Home, Card and the Hearth Pay checkout.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { Rpc } from "./auth-db-core.ts";
import { mergeHistory } from "./history-core.ts";
import { getPaymentReceiptCall, receiptDisplay } from "./receipt-core.ts";
import type { StatementLine } from "./statement.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const CUSTOMER = "c1111111-1111-4111-8111-111111111111";
const TX = "e2222222-2222-4222-8222-222222222222";

function good(): Record<string, unknown> {
  return {
    amount_kobo: "250000",
    purpose: "school_fees",
    payee_name: "Ada Bello",
    bank: "savannah",
    account_ending: "4567",
    narration: "Term 2 fees",
    created_at: "2026-12-13T09:05:00.123456+00:00",
    statement_line: "School fees: sent to Ada Bello, Savannah Bank ••••4567",
  };
}

function standIn(answer: unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => {
    calls.push({ name, args });
    if (answer === "throw") {
      throw new Error("down");
    }
    return answer as Awaited<ReturnType<Rpc>>;
  };
  return { rpc, calls };
}

async function readReceipt(data: unknown) {
  return getPaymentReceiptCall(CUSTOMER, TX, standIn({ data, error: null, status: 200 }).rpc);
}

describe("getPaymentReceiptCall", () => {
  it("calls get_payment_receipt with only the person and the transaction", async () => {
    const { rpc, calls } = standIn({ data: good(), error: null, status: 200 });
    await getPaymentReceiptCall(CUSTOMER, TX, rpc);
    assert.deepEqual(calls, [{ name: "get_payment_receipt", args: { p_customer_id: CUSTOMER, p_transaction_id: TX } }]);
  });

  it("a good answer gives the checked receipt, and drops anything extra", async () => {
    assert.deepEqual(await readReceipt({ ...good(), household_id: CUSTOMER }), {
      amountKobo: "250000",
      purpose: "school_fees",
      payeeName: "Ada Bello",
      bank: "savannah",
      accountEnding: "4567",
      narration: "Term 2 fees",
      createdAt: "2026-12-13T09:05:00.123456+00:00",
      statementLine: "School fees: sent to Ada Bello, Savannah Bank ••••4567",
    });
  });

  it("ids not in shape give null without calling the database", async () => {
    const { rpc, calls } = standIn({ data: good(), error: null, status: 200 });
    assert.equal(await getPaymentReceiptCall(CUSTOMER, "../x", rpc), null);
    assert.equal(await getPaymentReceiptCall("x", TX, rpc), null);
    assert.equal(calls.length, 0);
  });

  it("not this household's (null), an error, or a failed call gives null", async () => {
    assert.equal(await readReceipt(null), null);
    assert.equal(await getPaymentReceiptCall(CUSTOMER, TX, standIn({ data: null, error: { message: "bad_request: x" }, status: 400 }).rpc), null);
    assert.equal(await getPaymentReceiptCall(CUSTOMER, TX, standIn("throw").rpc), null);
  });

  for (const [label, change] of [
    ["a zero amount", { amount_kobo: "0" }],
    ["an amount as a number", { amount_kobo: 250000 }],
    ["an unknown purpose", { purpose: "travel" }],
    ["an unknown bank", { bank: "realbank" }],
    ["a full account number as the ending", { account_ending: "0001234567" }],
    ["a full account number in the statement line", { statement_line: "sent to 0001234567" }],
    ["a full account number in the payee name", { payee_name: "0001234567" }],
    ["no narration field", { narration: undefined }],
    ["a time that is not a time", { created_at: "soon" }],
    ["an empty payee", { payee_name: "  " }],
  ] as const) {
    it(`${label}: the whole answer is null`, async () => {
      assert.equal(await readReceipt({ ...good(), ...change }), null);
    });
  }
});

describe("receiptDisplay", () => {
  it("shows the amount and every row, in order, with the bank marked (test)", async () => {
    const receipt = (await readReceipt(good()))!;
    const shown = receiptDisplay(receipt);
    assert.equal(shown.amount, "₦2,500.00");
    assert.deepEqual(shown.rows.map((row) => row.label), ["Purpose", "Payee", "Bank", "Account ending", "Narration", "Date and time", "Statement line"]);
    assert.equal(shown.rows[0].value, "School fees");
    assert.equal(shown.rows[2].value, "Savannah Bank (test)");
    assert.equal(shown.rows[3].value, "4567");
    assert.equal(shown.rows[5].value, "13 Dec 2026, 10:05");
  });

  it("leaves the narration row out when there was none", async () => {
    const shown = receiptDisplay((await readReceipt({ ...good(), narration: "" }))!);
    assert.ok(!shown.rows.some((row) => row.label === "Narration"));
  });
});

describe("Send ends on the receipt", () => {
  it("the redirect is the receipt for the transaction the database gave back", () => {
    const core = read("lib/send-core.ts");
    assert.match(core, /return \{ kind: "redirect", path: receiptPath\(result\.transactionId\) \};/);
    assert.match(core, /return `\/app\/pay\/receipt\/\$\{encodeURIComponent\(transactionId\)\}`;/);
  });

  it("the page checks the session, reads by the person's own customer id, and Done goes Home", () => {
    const page = read("app/app/pay/receipt/[transactionId]/page.tsx");
    assert.match(page, /await connection\(\);/);
    assert.match(page, /const person = await requireSession\(\);/);
    assert.match(page, /getPaymentReceipt\(person\.customerId, transactionId\)/);
    assert.match(page, /<a href="\/app" className=\{styles\.button\}>\s*Done\s*<\/a>/);
    assert.match(page, /<circle className=\{styles\.tickCircle\}/);
    assert.ok(read("lib/receipts.ts").startsWith("// The receipt") && /import "server-only";/.test(read("lib/receipts.ts")));
  });
});

describe("the receipt migration", () => {
  const sql = read("supabase/migrations/20261214130000_payment_receipt.sql").replace(/--.*$/gm, "");
  const grants = read("supabase/migrations/20261214130100_payment_receipt_grants.sql").replace(/--.*$/gm, "");
  const tests = read("supabase/tests/payment_receipt_tests.sql");

  it("finds the household from the person's own membership, and reads only that household's payments", () => {
    assert.match(sql, /from public\.household_members m\s+where m\.customer_id = p_customer_id;/);
    assert.match(sql, /and p\.household_id = v_household_id\s+and t\.household_id = v_household_id;/);
    assert.match(sql, /'account_ending', right\(p\.account_number, 4\)/);
    assert.doesNotMatch(sql, /'account_number'|'id'|household_id',|'created_by'/);
    assert.match(sql, /stable\s+security definer\s+set search_path = ''/);
    assert.doesNotMatch(sql, /\binsert\b|\bupdate\b|\bdelete\b/i);
  });

  it("is for the service role only", () => {
    assert.match(grants, /revoke execute on function public\.get_payment_receipt\(uuid, uuid\) from public, anon, authenticated;/);
    assert.match(grants, /grant execute on function public\.get_payment_receipt\(uuid, uuid\) to service_role;/);
  });

  it("its test file is one transaction with 13 numbered tests and the report", () => {
    assert.match(tests, /^begin;$/m);
    const numbers = new Set([...tests.matchAll(/(?:record|refusal)\('([0-9]+)\. /g)].map((match) => Number(match[1])));
    assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: 13 }, (_, index) => index + 1));
    assert.ok(tests.includes("13 expected). Nothing was saved."));
    assert.ok(tests.includes("v_total = 13 then 'ALL PASSED'"));
  });
});

function line(description: string, createdAt: string, amount: string, madeBy?: string): StatementLine {
  return { description, created_at: createdAt, amount_kobo: amount, balance_after_kobo: "0", ...(madeBy ? { made_by_name: madeBy } : {}) };
}

describe("History shows a move once", () => {
  const AT = "2026-12-13T10:00:00.123456+00:00";
  const MOVE = "Move money from Family Wallet to Rent";

  it("the wallet's out line and the pot's in line become one: Family Wallet → Rent", () => {
    const merged = mergeHistory([
      { accountName: "Family Wallet", lines: [line(MOVE, AT, "-300000", "Ada Okafor"), line("Added money", "2026-12-12T10:00:00+00:00", "500000")] },
      { accountName: "Rent", lines: [line(MOVE, AT, "300000", "Ada Okafor")] },
    ]);
    assert.equal(merged.length, 2);
    assert.equal(merged[0].accountName, "Family Wallet → Rent");
    assert.equal(merged[0].amount_kobo, "300000");
    assert.equal(merged[0].isMove, true);
    assert.equal(merged[1].description, "Added money");
  });

  it("it works whichever account is read first", () => {
    const merged = mergeHistory([
      { accountName: "Rent", lines: [line(MOVE, AT, "300000")] },
      { accountName: "Family Wallet", lines: [line(MOVE, AT, "-300000")] },
    ]);
    assert.deepEqual(merged.map((entry) => entry.accountName), ["Family Wallet → Rent"]);
  });

  it("lines that only look alike stay apart", () => {
    for (const [out, into] of [
      [line(MOVE, AT, "-300000"), line(MOVE, AT, "200000")],
      [line(MOVE, AT, "-300000"), line(MOVE, "2026-12-13T10:00:01+00:00", "300000")],
      [line(MOVE, AT, "-300000", "Ada"), line(MOVE, AT, "300000", "Tunde")],
      [line("Something else", AT, "-300000"), line("Something else", AT, "300000")],
    ]) {
      const merged = mergeHistory([
        { accountName: "Family Wallet", lines: [out] },
        { accountName: "Rent", lines: [into] },
      ]);
      assert.equal(merged.length, 2);
      assert.ok(merged.every((entry) => !entry.isMove));
    }
  });

  it("two moves at different times stay two moves", () => {
    const later = "2026-12-13T11:00:00+00:00";
    const merged = mergeHistory([
      { accountName: "Family Wallet", lines: [line(MOVE, later, "-100"), line(MOVE, AT, "-300000")] },
      { accountName: "Rent", lines: [line(MOVE, later, "100"), line(MOVE, AT, "300000")] },
    ]);
    assert.deepEqual(merged.map((entry) => entry.amount_kobo), ["100", "300000"]);
  });

  it("the page shows a move's amount with no In or Out", () => {
    const page = read("app/app/history/page.tsx");
    assert.match(page, /const amount = line\.isMove \? null : describeAmount\(line\.amount_kobo, formatNaira\);/);
  });
});

describe("the other Batch B screens", () => {
  it("the buttons wait with Creating your account... and Joining household...", () => {
    assert.match(read("app/sign-up/submit-button.tsx"), /\{pending \? "Creating your account\.\.\." : "Create my account"\}/);
    assert.match(read("app/join/submit-button.tsx"), /\{pending \? "Joining household\.\.\." : "Join household"\}/);
  });

  it("Home: the greeting waves in light orange, and Add money alone has the orange tint", () => {
    const page = read("app/app/page.tsx");
    const css = read("app/app/page.module.css");
    assert.match(page, /\{greeting\(person\.fullName\)\} <span aria-hidden="true">👋<\/span>/);
    assert.match(css, /\.greeting \{[^}]*color: var\(--ff-secondary-light\);/);
    assert.match(css, /\.tileWarm \{[^}]*background: var\(--ff-secondary-tint\);/);
    assert.equal((page.match(/warm: true/g) ?? []).length, 1);
    assert.match(page, /title: "Add money", hint: "Bring money in", warm: true/);
  });

  it("Card: Request is its own deep orange button under the cards, not on a card", () => {
    const offers = read("app/app/card/card-offers.tsx");
    const css = read("app/app/card/page.module.css");
    assert.ok(offers.indexOf("<div className={styles.requestBelow}>") > offers.indexOf("</ul>"));
    assert.equal((offers.match(/>\s*Request\s*</g) ?? []).length, 1);
    assert.match(css, /\.requestBelow \{[^}]*align-items: center;/);
    assert.match(css, /\.cardRequest \{[^}]*background: var\(--ff-secondary\);[^}]*color: var\(--ff-card\);/);
  });

  it("the new colours are used: badge, the active tab's bar, the tick rings", () => {
    assert.match(read("app/app/pay/page.module.css"), /\.badge \{[^}]*background: var\(--ff-secondary\);[^}]*color: var\(--ff-card\);/);
    assert.match(read("app/app/bottom-nav.module.css"), /\.current \.pill::after \{[^}]*background: var\(--ff-mustard\);/);
    assert.match(read("app/welcome/page.module.css"), /\.tickCircle \{\s*stroke: var\(--ff-mustard\);/);
    assert.match(read("app/app/pay/receipt/[transactionId]/page.module.css"), /\.tickCircle \{\s*stroke: var\(--ff-mustard\);/);
  });

  it("Hearth Pay: its own header and line, its own colours, no FamilyFi imports", () => {
    // Read as text: FamilyFi's tests do not import the payment company's code.
    const text = read("lib/gateway/checkout-core.ts");
    assert.match(text, /  header: "Hearth Pay · test checkout",/);
    assert.match(text, /  leftFamilyFi: "You have left FamilyFi to pay with Hearth Pay\.",/);
    const page = read("app/gateway/checkout/[token]/page.tsx");
    assert.match(page, /<p className=\{styles\.brand\}>\{CHECKOUT_TEXT\.header\}<\/p>/);
    assert.match(page, /<p className=\{styles\.left\}>\{CHECKOUT_TEXT\.leftFamilyFi\}<\/p>/);
    for (const match of page.matchAll(/from "([^"]+)"/g)) {
      assert.ok(/^(next|\.\/|\.\.\/\.\.\/\.\.\/\.\.\/lib\/gateway\/)/.test(match[1]), match[1]);
    }
    const css = read("app/gateway/checkout/[token]/page.module.css");
    assert.ok(!/var\(--ff-/.test(css));
    assert.match(css, /\.band \{[^}]*background: #1e3a8a;[^}]*color: #ffffff;/);
  });

  it("no em dash, fake or demo in the new files", () => {
    for (const path of [
      "lib/receipt-core.ts",
      "lib/receipts.ts",
      "app/app/pay/receipt/[transactionId]/page.tsx",
      "app/app/pay/receipt/[transactionId]/page.module.css",
      "supabase/migrations/20261214130000_payment_receipt.sql",
      "supabase/migrations/20261214130100_payment_receipt_grants.sql",
      "supabase/tests/payment_receipt_tests.sql",
      "lib/history-core.ts",
    ]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});
