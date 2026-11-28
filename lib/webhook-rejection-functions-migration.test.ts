// Source checks on the Slice 7 webhook refusal functions migration, its
// grants and its real-database checks, in the same style as the other
// migration checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing.

import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../supabase/${path}`, import.meta.url), "utf8");
const SQL = read("migrations/20261128140000_webhook_rejection_functions.sql");
const GRANTS = read("migrations/20261128140100_webhook_rejection_functions_grants.sql");
const TESTS = read("tests/payment_tests.sql");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const CODE = stripComments(SQL);
const GRANTS_CODE = stripComments(GRANTS);
const flat = (text: string) => text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");

const FUNCTIONS: Record<string, string> = {
  check_webhook_sender: "text, integer",
  record_webhook_rejection: "text, text, integer",
};

function bodyOf(name: string): string {
  const start = CODE.indexOf(`create function public.${name}(`);
  const end = CODE.indexOf("$$;", start);
  assert.ok(start !== -1 && end > start, `${name} body not found`);
  return CODE.slice(start, end);
}

describe("the webhook refusal functions migration", () => {
  it("creates exactly the two functions, and changes nothing else", () => {
    const created = [...CODE.matchAll(/create function public\.([a-z_]+)\(/g)].map((m) => m[1]).sort();
    assert.deepEqual(created, Object.keys(FUNCTIONS).sort());
    assert.ok(!/create or replace|alter (function|table)|drop |create table|create trigger|create view/i.test(CODE));
  });

  for (const name of Object.keys(FUNCTIONS)) {
    it(`${name}: security definer with an empty search_path`, () => {
      assert.match(bodyOf(name), /security definer\s+set search_path = ''/);
    });

    it(`${name}: touches no gw_ table, and writes every table as public.<name>`, () => {
      const body = bodyOf(name);
      assert.ok(!/\bgw_/.test(body));
      for (const match of body.matchAll(/\b(from|into|update)\s+([a-z_."]+)/gi)) {
        if (/^v_/.test(match[2])) continue; // "into v_count": a variable
        assert.ok(match[2].startsWith("public."), `${match[1]} ${match[2]}`);
      }
    });

    it(`${name}: the maximum is an argument; only the 15 minutes is written in`, () => {
      const body = bodyOf(name);
      assert.match(body, /p_max_refused integer/);
      assert.match(body, />= p_max_refused/);
      assert.ok(!/\b30\b/.test(body), "the plan's 30 is passed in, never written");
      assert.match(body, /r\.created_at > now\(\) - interval '15 minutes'/);
    });

    it(`${name}: refuses a fingerprint not in the expected form with bad_request`, () => {
      assert.match(bodyOf(name), /p_visitor_hash !~ '\^\[0-9a-f\]\{64\}\$'[\s\S]*?raise exception 'bad_request: /);
    });
  }

  it("check_webhook_sender only reads", () => {
    const body = bodyOf("check_webhook_sender");
    assert.match(body, /\bstable\b/);
    assert.ok(!/\b(insert|update|delete|truncate)\b/i.test(body));
    assert.ok(!/pg_advisory/.test(body));
    assert.match(body, /'status', 'over_limit'/);
    assert.match(body, /'status', 'allowed'/);
  });

  it("record_webhook_rejection checks, locks, clears, records, then counts", () => {
    const body = bodyOf("record_webhook_rejection");
    const reasonAt = body.indexOf("p_reason not in ('missing_signature', 'bad_signature', 'outside_window', 'malformed')");
    const lockAt = body.indexOf("pg_advisory_xact_lock(42074, hashtext(p_visitor_hash))");
    const clearAt = body.indexOf("delete from public.payment_webhook_rejections r\n  where r.created_at < now() - interval '7 days'");
    const insertAt = body.indexOf("insert into public.payment_webhook_rejections (visitor_hash, reason)");
    const countAt = body.indexOf("select count(*) into v_count");
    assert.ok(reasonAt !== -1 && lockAt > reasonAt && clearAt > lockAt && insertAt > clearAt && countAt > insertAt);
    assert.match(body, /'status', 'recorded',\s+'over_limit', v_count >= p_max_refused/);
  });

  it("the only delete is of refusals older than 7 days", () => {
    const deletes = [...CODE.matchAll(/delete from ([^;]+);/g)].map((m) => flat(m[1]));
    assert.deepEqual(deletes, ["public.payment_webhook_rejections r where r.created_at < now() - interval '7 days'"]);
  });

  it("lock 42074 is used by no other migration", () => {
    const folder = new URL("../supabase/migrations/", import.meta.url);
    for (const name of readdirSync(folder)) {
      if (name === "20261128140000_webhook_rejection_functions.sql") continue;
      assert.ok(!readFileSync(new URL(name, folder), "utf8").includes("42074"), name);
    }
  });

  it("has no forbidden words, no em dashes and no single-dollar bodies", () => {
    for (const text of [SQL, GRANTS]) {
      assert.ok(!/fake/i.test(text), "forbidden word 1");
      assert.ok(!/demo/i.test(text), "forbidden word 2");
      assert.ok(!text.includes("—"), "em dash");
      // A body opened with "as $" or "do $", or closed with "end $;"
      // (one dollar sign), makes Postgres reject the whole file.
      assert.ok(!/\b(as|do|end) \$(?!\$)/.test(text), "single dollar sign");
    }
  });
});

describe("the webhook refusal functions grants", () => {
  const grants = flat(GRANTS_CODE);

  for (const [name, types] of Object.entries(FUNCTIONS)) {
    it(`${name}: revoked from public, anon and authenticated, granted to service_role, with its exact types`, () => {
      assert.ok(grants.includes(`revoke execute on function public.${name}(${types}) from public, anon, authenticated;`));
      assert.ok(grants.includes(`grant execute on function public.${name}(${types}) to service_role;`));
    });
  }

  it("never grants to anon, authenticated or public", () => {
    assert.ok(!/grant[^;]*to[^;]*(anon|authenticated|public)/i.test(GRANTS_CODE));
    const granted = [...GRANTS_CODE.matchAll(/grant execute on function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    assert.deepEqual(granted, Object.keys(FUNCTIONS));
  });
});

describe("the real-database checks for the sender limit", () => {
  it("cover each case the order names", () => {
    for (const name of [
      "40. sender limit: a sender with no refusals is allowed",
      "41. sender limit: recording counts, and says over_limit once the sender reaches the limit",
      "42. sender limit: a sender at the limit is over_limit",
      "43. sender limit: another sender is unaffected",
      "44. sender limit: a fingerprint not in the expected form is refused (bad_request)",
      "45. sender limit: a reason not on the list is refused (bad_request)",
      "46. sender limit: refusals older than 15 minutes do not count",
      "47. sender limit: recording clears refusals older than 7 days, and only those",
    ]) {
      assert.ok(TESTS.includes(name), name);
    }
  });

  it("the report expects 47 tests, and the file names the new grants as its last migration", () => {
    assert.match(TESTS, /% recorded, 47 expected\)/);
    assert.match(TESTS, /v_total = 47 then/);
    assert.match(TESTS, /including 20261128140100_webhook_rejection_functions_grants\.sql/);
  });
});
