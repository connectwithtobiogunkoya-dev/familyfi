// Tests for Pay and Send money (Tier 1): purposes, the simulated banks,
// the account number and narration checks, the simulated name lookup,
// the review behind the Confirm screen, and source checks on the pages.
//
// Stand-ins only: nothing here reaches a database or the network.
//
// Run with: npm test

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { errorSentence } from "./errors.ts";
import {
  INITIAL_REVIEW_STATE,
  PURPOSES,
  SEND_REFUSALS,
  TEST_BANKS,
  TEST_PAYEE_NAMES,
  bankLabel,
  lookUpPayee,
  lookUpTestName,
  maskedAccountNumber,
  moveMoneyIntoPath,
  purposeLabel,
  readAccountNumber,
  readBank,
  readNarration,
  readPurpose,
  reviewSend,
  sendPath,
  sendRefusalSentence,
  type PayFromAccount,
} from "./pay-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

// A test account number: 000, then a 7-digit serial.
function payeeNumber(serial: number): string {
  return `000${String(serial).padStart(7, "0")}`;
}

const GOOD_NUMBER = payeeNumber(1234567);

const WALLET = "a0000000-0000-4000-8000-000000000001";
const RENT = "a0000000-0000-4000-8000-000000000002";
const OTHER = "a0000000-0000-4000-8000-000000000099";

const ACCOUNTS: PayFromAccount[] = [
  { account_id: WALLET, name: "Family Wallet", kind: "wallet", balance_kobo: "500000" },
  { account_id: RENT, name: "Rent", kind: "pot", balance_kobo: "100000" },
];

function form(fields: Record<string, string | undefined>): FormData {
  const data = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (value !== undefined) {
      data.set(name, value);
    }
  }
  return data;
}

const GOOD = {
  purpose: "rent",
  bank: "harmattan",
  accountNumber: GOOD_NUMBER,
  narration: "March rent",
  amount: "2,500",
  payFrom: WALLET,
};

describe("purposes", () => {
  it("are Rent, School fees, Groceries, Utility and Giving, with the approved hints", () => {
    assert.deepEqual(
      PURPOSES.map((p) => [p.id, p.label, p.hint]),
      [
        ["rent", "Rent", null],
        ["school_fees", "School fees", null],
        ["groceries", "Groceries", null],
        ["utility", "Utility", "Power, fuel, laundry and similar"],
        ["giving", "Giving", "Offerings, charity and gifts"],
      ],
    );
  });

  it("only a purpose on the list is read", () => {
    assert.equal(readPurpose("school_fees"), "school_fees");
    for (const value of ["", "Rent", "holm", "rent ", ["rent"], null, undefined, 1]) {
      assert.equal(readPurpose(value), null);
    }
    assert.equal(purposeLabel("giving"), "Giving");
    assert.equal(sendPath("utility"), "/app/pay/send?purpose=utility");
  });
});

describe("the simulated banks", () => {
  it("are the six approved invented names, each shown as a test bank", () => {
    assert.deepEqual(
      TEST_BANKS.map((b) => b.name),
      ["Harmattan Bank", "Savannah Bank", "Lagoon Bank", "Baobab Bank", "Kola Bank", "Delta Mutual"],
    );
    assert.equal(bankLabel("kola"), "Kola Bank (test)");
    assert.equal(readBank("delta_mutual"), "delta_mutual");
    assert.equal(readBank("Kola Bank"), null);
    assert.equal(readBank(""), null);
  });
});

describe("the account number", () => {
  it("must be exactly 10 plain digits starting with 000", () => {
    assert.deepEqual(readAccountNumber(GOOD_NUMBER), { ok: true, accountNumber: GOOD_NUMBER });
    for (const value of ["", "123456789", "0001234567890", "1001234567", "0011234567", "000123456a", " 0001234567", "０００1234567", 1234567890, null]) {
      assert.deepEqual(readAccountNumber(value), { ok: false, code: "bad_account_number" }, String(value));
    }
  });

  it("has no check digit rule: every ending passes (Tier 2 refuses an exact FamilyFi match in the database)", () => {
    for (let last = 0; last < 10; last += 1) {
      assert.deepEqual(readAccountNumber(`000123456${last}`), { ok: true, accountNumber: `000123456${last}` });
    }
  });

  it("shows only the last four digits", () => {
    assert.equal(maskedAccountNumber("0001234567"), "••••4567");
  });
});

describe("the simulated name lookup", () => {
  it("has 24 different invented names", () => {
    assert.equal(TEST_PAYEE_NAMES.length, 24);
    assert.equal(new Set(TEST_PAYEE_NAMES).size, 24);
  });

  it("gives the same name for the same number, always one from the list", () => {
    assert.equal(lookUpTestName(GOOD_NUMBER), lookUpTestName(GOOD_NUMBER));
    const seen = new Set<string>();
    for (let serial = 0; serial < 2000; serial += 1) {
      const name = lookUpTestName(payeeNumber(serial));
      assert.ok((TEST_PAYEE_NAMES as readonly string[]).includes(name));
      seen.add(name);
    }
    // Spread across the whole list.
    assert.equal(seen.size, 24);
    // And fairly evenly: no name more than twice as often as an even share.
    const counts = new Map<string, number>();
    for (let serial = 0; serial < 2400; serial += 1) {
      const name = lookUpTestName(payeeNumber(serial));
      counts.set(name, (counts.get(name) ?? 0) + 1);
    }
    assert.ok(Math.max(...counts.values()) < 200);
  });

  it("needs a bank and a good number", () => {
    assert.deepEqual(lookUpPayee("lagoon", GOOD_NUMBER), { ok: true, name: lookUpTestName(GOOD_NUMBER) });
    assert.deepEqual(lookUpPayee("", GOOD_NUMBER), { ok: false, code: "bad_bank" });
    assert.deepEqual(lookUpPayee("lagoon", "123"), { ok: false, code: "bad_account_number" });
  });
});

describe("the narration", () => {
  it("is optional, trimmed, up to 40 letters, digits, spaces and . , -", () => {
    assert.equal(readNarration(null), "");
    assert.equal(readNarration(""), "");
    assert.equal(readNarration("  March rent, flat 2.  "), "March rent, flat 2.");
    assert.equal(readNarration("a".repeat(40)), "a".repeat(40));
    assert.equal(readNarration("a".repeat(41)), null);
    for (const bad of ["rent!", "<b>", "naïve", "50%", "a/b", "line\nbreak", "₦500"]) {
      assert.equal(readNarration(bad), null, bad);
    }
  });
});

describe("refusal sentences", () => {
  it("are the approved sentences, one per code", () => {
    assert.equal(sendRefusalSentence("bad_bank"), "Choose a bank from the list.");
    assert.equal(sendRefusalSentence("bad_account_number"), "Enter a 10-digit test account number starting with 000.");
    assert.equal(sendRefusalSentence("bad_source"), "Choose the wallet or one of your pots to pay from.");
    assert.equal(sendRefusalSentence("unknown"), "We could not load this right now. Please try again.");
    assert.equal(sendRefusalSentence("too_large"), "The most you can send at once is ₦1,000,000.");
    assert.equal(sendRefusalSentence("not_enough"), "There isn't enough money there to send that amount.");
    assert.ok(!SEND_REFUSALS.includes("familyfi_account" as never));
    for (const code of SEND_REFUSALS) {
      const sentence = sendRefusalSentence(code);
      assert.ok(sentence.length > 0);
      assert.ok(!sentence.includes("—"));
    }
  });
});

describe("reviewSend: from the form to the Confirm screen", () => {
  it("gives the summary for a good form, with only the last four digits and the looked-up name", () => {
    const state = reviewSend(form(GOOD), ACCOUNTS);
    assert.deepEqual(state, {
      kind: "review",
      summary: {
        purpose: "Rent",
        bank: "Harmattan Bank (test)",
        account: maskedAccountNumber(GOOD_NUMBER),
        name: lookUpTestName(GOOD_NUMBER),
        narration: "March rent",
        amount: "₦2,500.00",
        payFrom: "Family Wallet",
      },
    });
    assert.ok(!JSON.stringify(state).includes(GOOD_NUMBER));
  });

  it("never takes the account name from the form", () => {
    const state = reviewSend(form({ ...GOOD, accountName: "Someone Else", name: "Someone Else" }), ACCOUNTS);
    assert.equal(state.kind, "review");
    assert.equal(state.kind === "review" && state.summary.name, lookUpTestName(GOOD_NUMBER));
  });

  it("an empty narration is allowed", () => {
    const state = reviewSend(form({ ...GOOD, narration: "" }), ACCOUNTS);
    assert.equal(state.kind === "review" && state.summary.narration, "");
  });

  const refusals: [string, Record<string, string | undefined>, string][] = [
    ["no purpose", { ...GOOD, purpose: undefined }, "bad_purpose"],
    ["unknown purpose", { ...GOOD, purpose: "holm" }, "bad_purpose"],
    ["no bank", { ...GOOD, bank: "" }, "bad_bank"],
    ["bad number", { ...GOOD, accountNumber: "1234567890" }, "bad_account_number"],
    ["bad narration", { ...GOOD, narration: "rent!" }, "bad_narration"],
    ["bad amount", { ...GOOD, amount: "abc" }, "bad_amount"],
    ["zero amount", { ...GOOD, amount: "0" }, "bad_amount"],
    ["too large", { ...GOOD, amount: "1,000,000.01" }, "too_large"],
    ["no source", { ...GOOD, payFrom: undefined }, "bad_source"],
    ["another household's account", { ...GOOD, payFrom: OTHER }, "bad_source"],
  ];
  it("refuses: more than the pot holds, offering to move money into that pot", () => {
    assert.deepEqual(reviewSend(form({ ...GOOD, payFrom: RENT, amount: "1,000.01" }), ACCOUNTS), {
      kind: "refused",
      message: sendRefusalSentence("not_enough"),
      topUp: { accountId: RENT, name: "Rent" },
    });
  });

  it("refuses: more than the wallet holds, with no top-up link", () => {
    assert.deepEqual(reviewSend(form({ ...GOOD, payFrom: WALLET, amount: "5,000.01" }), ACCOUNTS), {
      kind: "refused",
      message: sendRefusalSentence("not_enough"),
    });
  });

  it("the Move money address names the pot, encoded", () => {
    assert.equal(moveMoneyIntoPath(RENT), `/app/move-money?to=${RENT}`);
    assert.equal(moveMoneyIntoPath("a b&c"), "/app/move-money?to=a%20b%26c");
  });

  for (const [name, fields, code] of refusals) {
    it(`refuses: ${name}`, () => {
      assert.deepEqual(reviewSend(form(fields), ACCOUNTS), {
        kind: "refused",
        message: sendRefusalSentence(code as (typeof SEND_REFUSALS)[number]),
      });
    });
  }

  it("exactly the whole balance is allowed", () => {
    assert.equal(reviewSend(form({ ...GOOD, payFrom: RENT, amount: "1,000" }), ACCOUNTS).kind, "review");
  });

  it("starts idle", () => {
    assert.deepEqual(INITIAL_REVIEW_STATE, { kind: "idle" });
  });
});

describe("Move money keeps its own sentences", () => {
  it("the move sentences are unchanged", () => {
    assert.equal(errorSentence("too_large"), "The most you can move at once is ₦1,000,000.");
    assert.equal(errorSentence("not_enough"), "There isn't enough money there to move that amount.");
  });

  it("no Send file mentions the removed FamilyFi-number rule (Tier 2's database check is in lib/send-core.ts)", () => {
    for (const path of ["lib/pay-core.ts", "app/app/pay/send/page.tsx", "app/app/pay/send/send-form.tsx", "app/app/pay/send/actions.ts"]) {
      const source = read(path);
      assert.ok(!/familyfi_account|couldBeFamilyFiNumber|isValidAccountNumber|Sending to another FamilyFi household/.test(source), path);
    }
  });
});

describe("Pay, Send and the coming-soon pages (source checks)", () => {
  const pay = read("app/app/pay/page.tsx");
  const send = read("app/app/pay/send/page.tsx");
  const sendForm = read("app/app/pay/send/send-form.tsx");
  const actions = read("app/app/pay/send/actions.ts");
  const home = read("app/app/page.tsx");
  const code = (source: string) => source.replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

  it("Home has three round actions: Add money, Send (opening Pay) and Move", () => {
    assert.match(home, /\{ href: "\/app\/add-money", icon: "add", title: "Add money"/);
    assert.match(home, /\{ href: "\/app\/pay", icon: "send", title: "Send"/);
    assert.match(home, /\{ href: "\/app\/move-money", icon: "move", title: "Move"/);
    assert.match(home, /<a href=\{action\.href\} className=\{action\.warm \? `\$\{styles\.tile\} \$\{styles\.tileWarm\}` : styles\.tile\}>/);
  });

  it("Pay is one white card of six tiles in three columns; Holm App is marked Soon and has no link", () => {
    const css = read("app/app/pay/page.module.css");
    assert.match(css, /\.grid \{[^}]*grid-template-columns: repeat\(3, 1fr\);/);
    assert.match(css, /\.card \{[^}]*background: var\(--ff-card\);[^}]*box-shadow: var\(--ff-shadow\);/);
    for (const id of ["rent", "school_fees", "groceries", "utility", "giving", "holm"]) {
      assert.match(css, new RegExp(`\\.${id} \\{\\s*background: var\\(--ff-([a-z-]*tint|divider)\\);`), id);
    }
    const holm = pay.slice(pay.indexOf("Holm App: no link yet."));
    assert.match(holm, /Holm App<\/span>/);
    assert.match(holm, /<span className=\{styles\.badge\}>Soon<\/span>/);
    assert.ok(!/href=|target=/.test(holm));
  });

  it("the actions check the session themselves, take the household from it, and send only through confirmSend", () => {
    assert.match(actions, /^"use server";/);
    assert.equal((actions.match(/await getSession\(\)/g) ?? []).length, 2);
    assert.match(actions, /getHouseholdBalances\(person\.householdId\)/);
    assert.ok(!/post_transaction|moveMoney|runMoveMoney|rpc\(|writesEnabled/.test(code(actions)));
    assert.ok(!/form\.get\(/.test(actions));
    assert.match(actions, /const outcome = await confirmSend\(form\);/);
  });

  it("the review makes the one-time key on the server; Confirm sends it hidden, with Sending... while pending", () => {
    assert.match(actions, /review\.kind === "review" \? \{ \.\.\.review, sendKey: randomUUID\(\) \} : review/);
    const confirm = sendForm.slice(sendForm.indexOf("function ConfirmScreen("));
    assert.match(confirm, /useActionState\(confirmSendAction, INITIAL_CONFIRM_STATE\)/);
    assert.match(confirm, /<form action=\{confirmAction\}/);
    assert.match(confirm, /<input type="hidden" name="sendKey" value=\{sendKey\} \/>/);
    assert.match(confirm, /\{pending \? "Sending\.\.\." : "Confirm"\}/);
    assert.match(sendForm, /key=\{state\.sendKey\}/);
  });

  it("\"Sending opens soon.\" is gone", () => {
    for (const path of ["app/app/pay/send/send-form.tsx", "app/app/pay/send/page.tsx", "lib/pay-core.ts", "app/app/pay/send/page.module.css"]) {
      assert.ok(!/opens soon|\.soon\b/.test(read(path)), path);
    }
  });

  it("the success redirect is outside any try block", () => {
    const confirmAction = actions.slice(actions.indexOf("export async function confirmSendAction"));
    assert.ok(!/\btry\b/.test(code(confirmAction)));
    assert.match(confirmAction, /redirect\(outcome\.path\);/);
  });

  it("the account name cannot be typed: it is shown from the lookup", () => {
    assert.ok(!/name="accountName"/.test(sendForm));
    assert.match(sendForm, /<output className=\{styles\.lookup\}/);
  });

  it("the Send page reads the purpose from a fixed list and starts Pay from on the matching pot, else the wallet", () => {
    assert.match(send, /readPurpose\(\(await searchParams\)\.purpose\)/);
    assert.match(send, /redirect\("\/app\/pay"\)/);
    assert.match(send, /\[wallet, \.\.\.pots\]/);
    assert.match(send, /const matchingPot = pots\.find\(\(pot\) => pot\.name === purposePotName\(purpose\)\);/);
    assert.match(send, /startOn=\{\(matchingPot \?\? wallet\)\.account_id\}/);
    assert.match(sendForm, /useState\(startOn\)/);
  });

  it("a short pot offers Move money into <pot>, and Move money picks it only if it is the household's own", () => {
    assert.match(sendForm, /<a href=\{moveMoneyIntoPath\(state\.topUp\.accountId\)\} className=\{styles\.topUp\}>\s*Move money into \{state\.topUp\.name\}/);
    const move = read("app/app/move-money/page.tsx");
    assert.match(move, /const startTo = pots\.find\(\(pot\) => pot\.account_id === to\) \?\? pots\[0\];/);
    assert.match(move, /defaultValue=\{startTo\.account_id\}/);
  });

  it("the coming-soon pages say the approved words, and Invest reads Investment on its page", () => {
    const pages: [string, string, string][] = [
      ["investment", "Investment", "Grow your family's savings together, with simulated test investments."],
      ["credits", "Credits", "Credits open once your household's history qualifies."],
    ];
    for (const [folder, title, sentence] of pages) {
      const source = read(`app/app/${folder}/page.tsx`);
      assert.match(source, /await requirePin\(\);/);
      assert.ok(source.includes(`title="${title}"`), folder);
      assert.ok(source.includes(`sentence="${sentence}"`), folder);
    }
    assert.match(read("app/app/coming-soon.tsx"), /status = "Coming soon\."/);
    assert.match(read("app/app/credits/page.tsx"), /status="Locked for now\."/);
    assert.match(read("app/app/coming-soon.module.css"), /\.screen \{[^}]*justify-content: center;[^}]*min-height: calc\(100dvh/);
  });

  it("Card: a round Request a card button, then three swipeable simulated cards with the FamilyFi mark", () => {
    const offers = read("app/app/card/card-offers.tsx");
    const css = read("app/app/card/page.module.css");
    assert.match(read("app/app/card/page.tsx"), /await requirePin\(\);/);
    assert.match(offers, /^"use client";/);
    assert.match(offers, /Request a card/);
    for (const [name, status] of [["Regular debit card", "Available for your tier"], ["Virtual credit card", "Not available yet"], ["Virtual debit card", "Not available yet"]]) {
      assert.ok(offers.includes(`name: "${name}", status: "${status}"`), name);
    }
    assert.match(offers, /<InfoNote>All cards here are simulated: this is product thinking\.<\/InfoNote>/);
    assert.equal((offers.match(/<FamilyFiMark \/>/g) ?? []).length, 1);
    assert.match(css, /\.requestButton \{[^}]*border-radius: 50%;[^}]*background: var\(--ff-primary\);[^}]*color: var\(--ff-card\);/);
    assert.match(css, /\.cards \{[^}]*overflow-x: auto;[^}]*scroll-snap-type: x mandatory;/);
    assert.match(css, /\.card \{[^}]*scroll-snap-align: start;/);
  });

  it("new files: no console calls, no forbidden words, no em dashes, no hard-coded colours", () => {
    const files = [
      "lib/pay-core.ts",
      "app/app/pay/page.tsx",
      "app/app/pay/page.module.css",
      "app/app/pay/send/page.tsx",
      "app/app/pay/send/page.module.css",
      "app/app/pay/send/send-form.tsx",
      "app/app/pay/send/review-button.tsx",
      "app/app/pay/send/actions.ts",
      "app/app/coming-soon.tsx",
      "app/app/coming-soon.module.css",
      "app/app/investment/page.tsx",
      "app/app/card/page.tsx",
      "app/app/credits/page.tsx",
    ];
    for (const path of files) {
      const source = read(path);
      assert.ok(!/console\s*\./.test(source), `${path}: console`);
      assert.ok(!/fake/i.test(source), `${path}: forbidden word 1`);
      assert.ok(!/demo/i.test(source), `${path}: forbidden word 2`);
      assert.ok(!source.includes("—"), `${path}: em dash`);
      if (path.endsWith(".css")) {
        assert.ok(!/#[0-9a-f]{3,8}\b/i.test(source), `${path}: colour`);
        assert.ok(!/(^|[^-])color: var\(--ff-gold\)/m.test(source), `${path}: gold text`);
      }
    }
  });

  it("the browser form imports nothing that needs the server", () => {
    const imports = [...read("lib/pay-core.ts").matchAll(/from "([^"]+)"/g)].map((m) => m[1]);
    assert.deepEqual(imports.sort(), ["./amount.ts", "./money.ts"]);
    for (const path of ["lib/amount.ts", "lib/money.ts"]) {
      assert.ok(!/^import /m.test(read(path).replace(/^import \{[^}]*\} from "\.\/amount\.ts";$/m, "")), path);
    }
  });
});
