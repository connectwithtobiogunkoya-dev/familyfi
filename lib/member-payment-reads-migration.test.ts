// Source checks on the Slice 7 step 8a migration (a member reads their own
// household's payments), its grants and its real-database checks, in the
// same style as the other migration checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const read = (path: string) => readFileSync(new URL(`../supabase/${path}`, import.meta.url), "utf8");
const SQL = read("migrations/20261128160000_member_payment_reads.sql");
const GRANTS = read("migrations/20261128160100_member_payment_reads_grants.sql");
const TESTS = read("tests/payment_tests.sql");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const CODE = stripComments(SQL);
const GRANTS_CODE = stripComments(GRANTS);
const flat = (text: string) => text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");
const withoutStrings = (text: string) => text.replace(/'(?:[^']|'')*'/g, "''");

const FUNCTIONS: Record<string, string> = {
  get_member_payment: "uuid, text",
  recent_member_payments: "uuid, integer",
};

function bodyOf(name: string): string {
  const start = CODE.indexOf(`create function public.${name}(`);
  const end = CODE.indexOf("$$;", start);
  assert.ok(start !== -1 && end > start, `${name} body not found`);
  return CODE.slice(start, end);
}

describe("the member payment reads migration", () => {
  it("creates exactly the two functions, and changes nothing else", () => {
    const created = [...CODE.matchAll(/create function public\.([a-z_]+)\(/g)].map((m) => m[1]).sort();
    assert.deepEqual(created, Object.keys(FUNCTIONS).sort());
    assert.ok(!/create or replace|alter (function|table)|drop |create table|create trigger|create view/i.test(CODE));
  });

  for (const [name, types] of Object.entries(FUNCTIONS)) {
    it(`${name}: stable, security definer, with an empty search_path`, () => {
      assert.match(bodyOf(name), /returns jsonb\s+language plpgsql\s+stable\s+security definer\s+set search_path = ''/);
    });

    it(`${name}: takes the person, never a household id, with the types (${types})`, () => {
      const header = flat(bodyOf(name).slice(0, bodyOf(name).indexOf("returns jsonb")));
      assert.equal([...header.matchAll(/p_[a-z_]+ ([a-z]+)/g)].map((m) => m[1]).join(", "), types);
      assert.match(header, /\(p_customer_id uuid,/);
      assert.ok(!/p_household/.test(header));
    });

    it(`${name}: finds the household from the person, inside the database`, () => {
      assert.match(bodyOf(name), /select m\.household_id into v_household_id\s+from public\.household_members m\s+where m\.customer_id = p_customer_id;/);
    });

    it(`${name}: writes nothing, takes no lock, touches no gw_ table, and names every table as public.<name>`, () => {
      const body = withoutStrings(bodyOf(name));
      assert.ok(!/\b(insert|update|delete|truncate|perform)\b/i.test(body));
      assert.ok(!/advisory|for update|for share/i.test(body));
      assert.ok(!/\bgw_/.test(body));
      for (const match of body.matchAll(/\b(from|join)\s+([a-z_."]+)/gi)) {
        if (/^(jsonb_array_elements|v_)/.test(match[2])) continue;
        assert.ok(match[2].startsWith("public."), `${match[1]} ${match[2]}`);
      }
    });
  }

  it("get_member_payment reads by the reference AND the person's household", () => {
    const body = bodyOf("get_member_payment");
    assert.match(body, /where p\.reference = p_reference\s+and p\.household_id = v_household_id;/);
    assert.match(body, /p_reference !~ '\^fp_\[0-9ABCDEFGHJKMNPQRSTVWXYZ\]\{26\}\$'/);
  });

  it("get_member_payment gives one not_found for no household, unknown and another household's", () => {
    const body = bodyOf("get_member_payment");
    assert.equal([...body.matchAll(/return jsonb_build_object\('status', 'not_found'\);/g)].length, 2);
    assert.match(body, /if v_household_id is null then\s+return jsonb_build_object\('status', 'not_found'\);/);
    assert.match(body, /if v_payment\.id is null then\s+return jsonb_build_object\('status', 'not_found'\);/);
  });

  it("get_member_payment gives the status, the held reason and the amount only", () => {
    assert.match(
      bodyOf("get_member_payment"),
      /return jsonb_build_object\(\s+'status', 'found',\s+'payment_status', v_payment\.status,\s+'held_reason', v_payment\.held_reason,\s+'amount_kobo', v_payment\.amount_kobo\s+\);/,
    );
  });

  it("recent_member_payments: 1 to 20, newest first, reference, amount and status only, empty with no household", () => {
    const body = bodyOf("recent_member_payments");
    assert.match(body, /if p_limit is null or p_limit < 1 or p_limit > 20 then\s+raise exception 'bad_request: /);
    assert.match(body, /if v_household_id is null then\s+return '\[\]'::jsonb;/);
    assert.match(body, /jsonb_build_object\('reference', r\.reference, 'amount_kobo', r\.amount_kobo, 'status', r\.status\)/);
    assert.ok(!/held_reason|created_by|household_id', |gateway_payment_id|transaction_id/.test(body.replace("where p.household_id = v_household_id", "")));
    assert.equal([...body.matchAll(/order by (?:p|r)\.created_at desc, (?:p|r)\.reference desc/g)].length, 2);
    assert.match(body, /where p\.household_id = v_household_id\s+order by p\.created_at desc, p\.reference desc\s+limit p_limit/);
  });

  it("has no forbidden words, no em dashes and no single-dollar bodies", () => {
    for (const text of [SQL, GRANTS]) {
      assert.ok(!/fake/i.test(text), "forbidden word 1");
      assert.ok(!/demo/i.test(text), "forbidden word 2");
      assert.ok(!text.includes("—"), "em dash");
      assert.ok(!/\b(as|do|end) \$(?!\$)/.test(text), "single dollar sign");
    }
  });
});

describe("the member payment reads grants", () => {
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

describe("the real-database checks for the member reads", () => {
  it("cover each case the order names", () => {
    for (const name of [
      "48. member read: the owner and the partner each find their household''s payment, with its held reason",
      "49. member read: a waiting payment is found with no held reason",
      "50. member read: another household''s payment gives not_found",
      "51. member read: an unknown reference gives not_found",
      "52. member read: a person with no household gets not_found and an empty list",
      "53. recent: the limit is kept, newest first, each with exactly reference, amount and status",
      "54. recent: only the person''s own household''s payments, all of them below the limit",
      "55. recent: a held payment shows as held, with no held reason (only the single read gives it)",
      "56. recent: a limit of 0 is refused (bad_request)",
      "57. recent: a limit of 21 is refused (bad_request)",
      "58. member read: a reference not in the expected form is refused (bad_request)",
      "59. member read: only service_role may run the two reads; anon and authenticated may not",
      "60. member read: both reads are stable and write nothing; every table holds the same rows",
    ]) {
      assert.ok(TESTS.includes(name), name);
    }
  });

  it("come after check 39 and never read the day's totals or the exceptions view", () => {
    const start = TESTS.indexOf("-- A member reads their own household's payments (step 8a)");
    assert.ok(start > TESTS.indexOf("perform pg_temp.record('39. "));
    const section = TESTS.slice(start, TESTS.indexOf("-- RESULTS"));
    assert.ok(!section.includes("reconciliation_totals"));
    assert.ok(!section.includes("reconciliation_exceptions"));
  });

  it("the report expects 60 tests, and the file names the new grants as its last migration", () => {
    assert.match(TESTS, /% recorded, 60 expected\)/);
    assert.match(TESTS, /v_total = 60 then/);
    assert.match(TESTS, /including 20261128160100_member_payment_reads_grants\.sql/);
  });

  it("the test file has no single-dollar bodies", () => {
    assert.ok(!/\b(as|do|end) \$(?!\$)/.test(TESTS));
  });
});
