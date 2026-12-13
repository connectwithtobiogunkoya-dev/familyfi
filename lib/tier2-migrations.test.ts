// Source checks on the Tier 2 migrations (money out): the Payments out
// account (M2), the outgoing_payments table (M3), send_payment_by (M4) and
// reconciliation (M5), with their grants and their real-database test
// files, in the same style as the other migration checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing. The real-database test files are run
// by hand, on a copy of the database.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { PURPOSES, TEST_BANKS } from "./pay-core.ts";

const read = (path: string) => readFileSync(new URL(`../supabase/${path}`, import.meta.url), "utf8");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

const M2 = read("migrations/20261213120000_payments_out_account.sql");
const M2_GRANTS = read("migrations/20261213120100_payments_out_account_grants.sql");
const M3 = read("migrations/20261213130000_outgoing_payments.sql");
const M3_GRANTS = read("migrations/20261213130100_outgoing_payments_grants.sql");
const M4 = read("migrations/20261213140000_send_payment_function.sql");
const M4_GRANTS = read("migrations/20261213140100_send_payment_function_grants.sql");
const M5 = read("migrations/20261213150000_payment_out_reconciliation.sql");
const M5_GRANTS = read("migrations/20261213150100_payment_out_reconciliation_grants.sql");

const TEST_FILES = {
  "tests/payments_out_account_tests.sql": 13,
  "tests/outgoing_payments_tests.sql": 23,
  "tests/send_payment_tests.sql": 31,
  "tests/payment_out_reconciliation_tests.sql": 10,
} as const;

// The text of one "create ... function" up to its closing "$$;".
function functionText(sql: string, name: string): string {
  const start = sql.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  assert.ok(start !== -1, `${name} not found`);
  const end = sql.indexOf("\n$$;", start);
  return sql.slice(start, end + 4);
}

describe("M2: the Payments out account", () => {
  const code = stripComments(M2);

  it("allows the new kind, one per household, and no other new kind", () => {
    assert.match(flat(code), /check \(kind in \('wallet', 'pot', 'bank_source', 'payments_out'\)\)/);
    assert.match(flat(code), /create unique index accounts_one_payments_out_per_household on public\.accounts \(household_id\) where kind = 'payments_out';/);
  });

  it("teaches the account-number trigger that only a wallet or a pot has a number", () => {
    const trigger = functionText(code, "account_number_not_for_bank_source");
    assert.match(trigger, /if v_kind not in \('wallet', 'pot'\) then/);
    assert.match(trigger, /A bank_source account cannot have an account number\./);
  });

  it("adds the account to every household that has none, after refusing a clashing name", () => {
    assert.match(flat(code), /insert into public\.accounts \(household_id, name, kind\) select h\.id, 'Payments out', 'payments_out' from public\.households h where not exists/);
    assert.ok(code.indexOf("a.name = 'Payments out' and a.kind <> 'payments_out'") < code.indexOf("select h.id, 'Payments out'"));
  });

  it("create_household is exactly the original, plus the one Payments out block", () => {
    const original = functionText(read("migrations/20261126120100_create_household.sql"), "create_household");
    const replaced = functionText(M2, "create_household");
    const block = replaced.slice(replaced.indexOf("\n  -- The household's Payments out account"), replaced.indexOf("'payments_out');\n") + "'payments_out');\n".length);
    assert.match(block, /values \(v_household_id, 'Payments out', 'payments_out'\);/);
    assert.equal(replaced.replace(block, "").replace("create or replace function", "create function"), original);
  });

  it("states create_household's grants again: the service role only", () => {
    const grants = flat(stripComments(M2_GRANTS));
    assert.match(grants, /revoke execute on function public\.create_household\([^)]*\) from public, anon, authenticated;/);
    assert.match(grants, /grant execute on function public\.create_household\([^)]*\) to service_role;/);
  });
});

describe("M3: the outgoing_payments table", () => {
  const code = flat(stripComments(M3));

  it("has every rule the order lists", () => {
    assert.match(code, /transaction_id uuid not null references public\.transactions \(id\)/);
    assert.match(code, /unique \(transaction_id\)/);
    assert.match(code, /check \(account_number ~ '\^000\[0-9\]\{7\}\$'\)/);
    assert.match(code, /char_length\(account_name\) between 1 and 60/);
    assert.match(code, /check \(char_length\(narration\) <= 40 and narration ~ '\^\[A-Za-z0-9 \.,-\]\*\$'\)/);
    assert.match(code, /check \(amount_kobo > 0\)/);
  });

  it("allows exactly the app's five purposes and six test banks", () => {
    const purposes = PURPOSES.map((purpose) => `'${purpose.id}'`).join(", ");
    const banks = TEST_BANKS.map((bank) => `'${bank.id}'`).join(", ");
    assert.ok(code.includes(`check (purpose in (${purposes}))`), purposes);
    assert.ok(code.includes(`check (bank in (${banks}))`), banks);
  });

  it("is never edited or deleted, and each row must match its transaction", () => {
    assert.match(code, /before update or delete on public\.outgoing_payments for each row execute function public\.row_change_is_not_allowed\(\)/);
    assert.match(code, /before truncate on public\.outgoing_payments/);
    assert.match(code, /before insert on public\.outgoing_payments for each row execute function public\.outgoing_payment_matches_transaction\(\)/);
  });

  it("takes every right from anon and authenticated; the service role may only read", () => {
    const grants = flat(stripComments(M3_GRANTS));
    assert.match(grants, /revoke all on table public\.outgoing_payments from public, anon, authenticated;/);
    assert.match(grants, /grant select on table public\.outgoing_payments to service_role;/);
    assert.doesNotMatch(grants, /grant (insert|update|delete|all)/);
  });
});

describe("M4: send_payment_by", () => {
  const body = functionText(stripComments(M4), "send_payment_by");
  const CODES = [
    "bad_request", "writes_off", "not_member", "bad_source", "familyfi_number", "too_large",
    "limit_count", "limit_amount", "not_enough", "key_conflict", "broken_household",
  ];

  it("takes the person, never a household id", () => {
    const parameters = body.slice(0, body.indexOf(")\nreturns"));
    assert.match(parameters, /p_customer_id uuid/);
    assert.doesNotMatch(parameters, /household/);
    assert.match(flat(body), /select m\.household_id into v_household_id from public\.household_members m where m\.customer_id = p_customer_id;/);
  });

  it("posts only through post_transaction_by, then records the row in the same save", () => {
    assert.match(body, /public\.post_transaction_by\(/);
    assert.doesNotMatch(body, /public\.post_transaction\(/);
    assert.ok(body.indexOf("public.post_transaction_by(") < body.indexOf("insert into public.outgoing_payments"));
    assert.match(flat(body), /jsonb_build_object\('account_id', p_from_account_id, 'amount_kobo', -p_amount_kobo\), jsonb_build_object\('account_id', v_out_id, 'amount_kobo', p_amount_kobo\)/);
  });

  it("takes the household lock 42075 before the key, the limits and the posting", () => {
    const lock = body.indexOf("pg_advisory_xact_lock(42075, hashtext(v_household_id::text))");
    assert.ok(lock > 0);
    for (const later of ["p_idempotency_key;", "limit_count", "public.post_transaction_by("]) {
      assert.ok(body.indexOf(later) > lock, later);
    }
  });

  it("refuses with each fixed code, and every code is tested in the database tests", () => {
    const tests = read("tests/send_payment_tests.sql");
    for (const code of CODES) {
      assert.match(body, new RegExp(`raise exception '${code}: `), code);
      assert.ok(tests.includes(`'${code}')`), `${code} is not tested`);
    }
    const raised = [...body.matchAll(/raise exception '([a-z_]+):/g)].map((match) => match[1]);
    assert.deepEqual([...new Set(raised)].sort(), [...CODES].sort());
  });

  it("checks the key form, the wallet or pot, FamilyFi numbers and the 24-hour limits", () => {
    const code = flat(body);
    assert.ok(code.includes("p_idempotency_key !~ '^out:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'"));
    assert.match(code, /a\.household_id = v_household_id and a\.kind in \('wallet', 'pot'\)/);
    assert.match(code, /from public\.account_numbers n where n\.account_number = p_account_number/);
    assert.match(code, /op\.household_id = v_household_id and op\.created_at > now\(\) - interval '24 hours'/);
  });

  it("builds the description from the purpose, name, bank and last 4 digits", () => {
    for (const purpose of PURPOSES) {
      assert.ok(body.includes(`when '${purpose.id}' then '${purpose.label}'`), purpose.id);
    }
    for (const bank of TEST_BANKS) {
      assert.ok(body.includes(`when '${bank.id}' then '${bank.name}'`), bank.id);
    }
    assert.match(flat(body), /v_purpose_label \|\| ': sent to ' \|\| v_name \|\| ', ' \|\| v_bank_name \|\| ' ' \|\| U&'\\2022\\2022\\2022\\2022' \|\| right\(p_account_number, 4\)/);
  });

  it("is given to the service role only", () => {
    const grants = flat(stripComments(M4_GRANTS));
    assert.match(grants, /revoke execute on function public\.send_payment_by\([^)]*\) from public, anon, authenticated;/);
    assert.match(grants, /grant execute on function public\.send_payment_by\([^)]*\) to service_role;/);
  });
});

describe("M5: reconciliation", () => {
  const original = read("migrations/20261128130000_payment_reconciliation.sql");

  it("the view is the original, with only the two untraced_payment_out parts added at the end", () => {
    const viewOf = (sql: string) => {
      const start = sql.search(/create (or replace )?view public\.reconciliation_exceptions/);
      return sql.slice(start, sql.indexOf(";", sql.indexOf("where ev.outcome = 'received'", start)) + 1);
    };
    const before = viewOf(original).replace("create view", "create or replace view");
    const after = viewOf(M5);
    const stem = before.slice(0, -1);
    assert.ok(after.startsWith(stem), "the original view text is not kept");
    const added = after.slice(stem.length);
    assert.equal((added.match(/union all/g) ?? []).length, 2);
    assert.equal((added.match(/select 'untraced_payment_out'/g) ?? []).length, 2);
  });

  it("the totals function is the original, plus payments_out", () => {
    const before = functionText(original, "reconciliation_totals");
    const after = functionText(M5, "reconciliation_totals");
    assert.match(after, /'payments_out', v_payments_out/);
    assert.match(flat(after), /from public\.outgoing_payments op where op\.created_at >= v_start and op\.created_at < v_end;/);
    const removed = after
      .replace("create or replace function", "create function")
      .replace("\n  v_payments_out jsonb;", "")
      .replace(/\n  -- New in Tier 2: payments sent out that day[\s\S]*?op\.created_at < v_end;\n/, "")
      .replace("'legacy_add_money', v_legacy,\n    'payments_out', v_payments_out", "'legacy_add_money', v_legacy");
    assert.equal(removed, before);
  });

  it("keeps both tools away from every role the app uses", () => {
    const grants = flat(stripComments(M5_GRANTS));
    assert.match(grants, /revoke all on public\.reconciliation_exceptions from public, anon, authenticated, service_role;/);
    assert.match(grants, /revoke execute on function public\.reconciliation_totals\(date\) from public, anon, authenticated, service_role;/);
  });
});

describe("the Tier 2 real-database test files", () => {
  for (const [path, expected] of Object.entries(TEST_FILES)) {
    it(`${path}: one transaction, ${expected} numbered tests, ending with the report`, () => {
      const sql = read(path);
      assert.match(sql, /^begin;$/m);
      const numbers = new Set([...sql.matchAll(/(?:record|refusal)\('([0-9]+)\. /g)].map((match) => Number(match[1])));
      assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: expected }, (_, index) => index + 1));
      assert.ok(sql.includes(`${expected} expected). Nothing was saved.`));
      assert.ok(sql.includes(`v_total = ${expected} then 'ALL PASSED'`));
      assert.ok(sql.trimEnd().endsWith("end $$;"));
    });
  }

  it("together they cover everything the order lists", () => {
    const all = Object.keys(TEST_FILES).map(read).join("\n");
    for (const topic of [
      "sums to zero",
      "overdraft",
      "another household''s pot is refused",
      "non-member",
      "too large",
      "count limit",
      "amount limit",
      "replay",
      "FamilyFi number",
      "writes off",
      "is not an exception",
      "no payment record is flagged",
      "Add money books and Move money moves",
    ]) {
      assert.ok(all.includes(topic), topic);
    }
  });

  it("use only made-up households and never the seed family", () => {
    for (const path of Object.keys(TEST_FILES)) {
      assert.doesNotMatch(read(path), /Adeyemi/, path);
    }
  });
});
