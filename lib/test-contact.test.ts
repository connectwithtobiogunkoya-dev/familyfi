// Source checks for identity step 1: the test email and test phone.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the migration, its grants and its
// real-database test file, and the forms and pages, and fails if a rule
// the plan depends on has gone missing. The real-database test file is run
// by hand, on a copy of the database.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { TEST_EMAIL_EXAMPLE, TEST_EMAIL_LABEL } from "./test-contact-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const flat = (text: string) => text.replace(/\s+/g, " ").trim();

const MIGRATION = read("supabase/migrations/20261214120000_test_contact.sql");
const GRANTS = read("supabase/migrations/20261214120100_test_contact_grants.sql");
const TESTS = read("supabase/tests/test_contact_tests.sql");
const CODE = stripComments(MIGRATION);

// The text of one "create ... function" up to its closing "$$;".
function functionText(sql: string, name: string): string {
  const start = sql.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
  assert.ok(start !== -1, `${name} not found`);
  return sql.slice(start, sql.indexOf("\n$$;", start) + 4);
}

describe("migration 1: the columns and their rules", () => {
  it("adds both columns, fills them, then makes them required", () => {
    assert.match(flat(CODE), /add column test_contact_digits text, add column test_email text;/);
    const fill = CODE.indexOf("update public.customers");
    assert.ok(fill > 0);
    assert.ok(CODE.indexOf("set not null") > fill);
  });

  it("the digits and the email are each unique, in shape, and match each other", () => {
    const code = flat(CODE);
    assert.match(code, /customers_test_contact_digits_unique unique \(test_contact_digits\)/);
    assert.match(code, /customers_test_email_unique unique \(test_email\)/);
    assert.ok(code.includes("check (test_contact_digits ~ '^[0-9]{4}$')"));
    assert.ok(code.includes("check (test_email ~ '^[a-z]{1,30}(\\.[a-z]{1,30})?\\.[0-9]{4}@familyfi\\.test$')"));
    assert.match(code, /customers_test_email_matches_digits check \(right\(test_email, 18\) = test_contact_digits \|\| '@familyfi\.test'/);
  });

  it("the guard against changing customers is off only around the fill, under the sign-up lock", () => {
    const lock = CODE.indexOf("select pg_advisory_xact_lock(4207100);");
    const off = CODE.indexOf("alter table public.customers disable trigger customers_no_update_or_delete;");
    const fill = CODE.indexOf("update public.customers");
    const on = CODE.indexOf("alter table public.customers enable trigger customers_no_update_or_delete;");
    assert.ok(lock > 0 && lock < off && off < fill && fill < on, `${lock} ${off} ${fill} ${on}`);
    assert.equal((CODE.match(/disable trigger/g) ?? []).length, 1);
    assert.equal((CODE.match(/enable trigger/g) ?? []).length, 1);
  });

  it("picking skips other customers' digits and the end of any typed phone 0000000dddd", () => {
    const pick = flat(functionText(CODE, "pick_test_contact_digits"));
    assert.match(pick, /select c\.test_contact_digits from public\.customers c/);
    assert.match(pick, /select right\(c\.phone, 4\) from public\.customers c where c\.phone ~ '\^0000000\[0-9\]\{4\}\$'/);
    assert.match(pick, /order by random\(\) limit 1/);
    assert.match(pick, /raise exception 'contacts_exhausted: /);
  });

  it("the email is first and last words, a to z only; one word alone; member when no letters", () => {
    const email = functionText(CODE, "test_email_for");
    assert.match(email, /regexp_replace\(v_clean, '\[\^a-z\]', '', 'g'\), 30\)/);
    assert.match(email, /v_local := 'member';/);
    assert.match(email, /v_local := v_parts\[1\];/);
    assert.match(email, /v_local := v_parts\[1\] \|\| '\.' \|\| v_parts\[cardinality\(v_parts\)\];/);
    assert.match(email, /return v_local \|\| '\.' \|\| p_digits \|\| '@familyfi\.test';/);
  });
});

describe("migration 1: sign-up and join make the email and phone themselves", () => {
  const removePhone = (text: string) =>
    text
      .replace("  p_full_name text,\n  p_phone text,\n", "  p_full_name text,\n")
      .replace(/  if p_phone is null or p_phone !~ '\^000\[0-9\]\{8\}\$' then\n[\s\S]*?end if;\n\n/, "");

  for (const [name, original] of [
    ["create_household", functionText(read("supabase/migrations/20261213120000_payments_out_account.sql"), "create_household")],
    ["join_household", functionText(read("supabase/migrations/20261127130000_invite_functions.sql"), "join_household")],
  ] as const) {
    it(`${name}: takes no phone, and picks the digits after the sign-up lock`, () => {
      const body = functionText(MIGRATION, name);
      assert.doesNotMatch(body, /p_phone/);
      const lock = body.indexOf("perform pg_advisory_xact_lock(4207100);");
      const pick = body.indexOf("v_digits := public.pick_test_contact_digits();");
      const insert = body.indexOf("insert into public.customers (");
      assert.ok(lock > 0 && lock < pick && pick < insert);
      assert.match(body, /'0000000' \|\| v_digits,/);
      assert.match(body, /v_digits, public\.test_email_for\(v_full_name, v_digits\)/);
    });

    it(`${name}: otherwise exactly as before`, () => {
      const body = functionText(MIGRATION, name)
        .replace("  v_digits text;\n", "")
        .replace(/  -- The test email and phone \(identity step 1\)[\s\S]*?v_digits := public\.pick_test_contact_digits\(\);\n\n/, "")
        .replace(",\n    test_contact_digits, test_email\n", "\n")
        .replace("'0000000' || v_digits,", "p_phone,")
        .replace(",\n    v_digits, public.test_email_for(v_full_name, v_digits)\n", "\n");
      const before = removePhone(original.replace("create or replace function", "create function")).replace(
        "v_full_name, p_phone,",
        "v_full_name, p_phone,",
      );
      assert.equal(body, before.replace(/(insert into public\.customers \([\s\S]*?values \(\n    v_full_name, )p_phone,/, "$1p_phone,"));
    });
  }

  it("the old versions, which took a phone, are dropped", () => {
    assert.match(flat(CODE), /drop function public\.create_household\( text, text, date, text, text, text, text, boolean,/);
    assert.match(flat(CODE), /drop function public\.join_household\( text, text, date, text, text, text, boolean, text,/);
  });

  it("get_profile also gives the test email and whether the phone was made from the digits", () => {
    const profile = functionText(MIGRATION, "get_profile");
    assert.match(profile, /'test_email', v_test_email,/);
    assert.match(profile, /'phone_is_test_contact', v_phone_is_test_contact,/);
    assert.match(profile, /c\.phone = '0000000' \|\| c\.test_contact_digits/);
    for (const hidden of ["'nin', ", "'bvn', ", "'date_of_birth'", "'test_contact_digits'"]) {
      assert.ok(!profile.includes(hidden), hidden);
    }
  });
});

describe("migration 1: grants", () => {
  const grants = flat(stripComments(GRANTS));

  it("the new sign-up and join, and the profile, are for the service role only", () => {
    assert.match(grants, /revoke execute on function public\.create_household\( text, date,[^)]*\) from public, anon, authenticated;/);
    assert.match(grants, /grant execute on function public\.create_household\( text, date,[^)]*\) to service_role;/);
    assert.match(grants, /revoke execute on function public\.join_household\( text, date,[^)]*\) from public, anon, authenticated;/);
    assert.match(grants, /grant execute on function public\.join_household\( text, date,[^)]*\) to service_role;/);
    assert.match(grants, /grant execute on function public\.get_profile\(uuid\) to service_role;/);
  });

  it("the two helpers are for nobody the app uses", () => {
    assert.match(grants, /revoke execute on function public\.test_email_for\(text, text\) from public, anon, authenticated, service_role;/);
    assert.match(grants, /revoke execute on function public\.pick_test_contact_digits\(\) from public, anon, authenticated, service_role;/);
  });
});

describe("the real-database test file", () => {
  it("one transaction, 14 numbered tests, ending with the report", () => {
    assert.match(TESTS, /^begin;$/m);
    const numbers = new Set([...TESTS.matchAll(/(?:record|refusal)\('([0-9]+)\. /g)].map((match) => Number(match[1])));
    assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: 14 }, (_, index) => index + 1));
    assert.ok(TESTS.includes("14 expected). Nothing was saved."));
    assert.ok(TESTS.includes("v_total = 14 then 'ALL PASSED'"));
    assert.ok(TESTS.trimEnd().endsWith("end $$;"));
    assert.doesNotMatch(TESTS, /Adeyemi/);
  });
});

describe("the forms and pages", () => {
  it("sign-up and Join have no phone box to type in, and show the example email", () => {
    const fields = read("app/sign-up/identity-fields.tsx");
    assert.doesNotMatch(fields, /name="phone"|id="phone"|values\.phone/);
    assert.match(fields, /<p id="test_contact_note" className=\{styles\.identityNote\}>\s*\{TEST_EMAIL_EXAMPLE\}\s*<\/p>/);
    assert.equal(TEST_EMAIL_EXAMPLE, "Your test email will look like ada.okafor.1234@familyfi.test");
    assert.doesNotMatch(read("app/join/join-form.tsx"), /phone/);
  });

  it("no form reader reads a phone", () => {
    for (const path of ["lib/signup-action-core.ts", "lib/join-action-core.ts", "lib/identity.ts", "lib/person-form-core.ts"]) {
      const code = read(path).replace(/^\s*(\/\/|\*|\/\*\*).*$/gm, "");
      assert.doesNotMatch(code, /form\.get\("phone"\)|"phone",|phone: /, path);
    }
  });

  it("the success page and Profile show the test email and phone, for the signed-in person only", () => {
    const welcome = read("app/welcome/page.tsx");
    assert.match(welcome, /const person = await requirePin\("welcome"\);/);
    assert.match(welcome, /getProfile\(person\.customerId\)/);
    assert.match(welcome, /<dt>\{TEST_EMAIL_LABEL\}<\/dt>\s*<dd>\{shown\.testEmail\}<\/dd>/);
    assert.match(welcome, /<dd>\{shown\.phone\}<\/dd>/);
    const profile = read("app/app/profile/page.tsx");
    assert.match(profile, /<dt>\{TEST_EMAIL_LABEL\}<\/dt>\s*<dd className=\{styles\.email\}>\{shown\.testEmail\}<\/dd>/);
    assert.equal(TEST_EMAIL_LABEL, "Test email");
  });

  it("CLAUDE.md has the two approved rules", () => {
    const rules = read("CLAUDE.md");
    assert.doesNotMatch(rules, /There are no passwords or emails\./);
    assert.doesNotMatch(rules, /The sign-in screen has one box to enter that code/);
    assert.match(rules, /first\.last\.dddd@familyfi\.test/);
    assert.match(rules, /"Use my access code instead"/);
  });

  it("no new or changed file uses an em dash, \"fake\" or \"demo\"", () => {
    for (const path of [
      "supabase/migrations/20261214120000_test_contact.sql",
      "supabase/migrations/20261214120100_test_contact_grants.sql",
      "supabase/tests/test_contact_tests.sql",
      "lib/test-contact-core.ts",
      "app/welcome/page.tsx",
      "app/sign-up/identity-fields.tsx",
    ]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});

describe("every SQL test file that adds customers gives them a test email and digits", () => {
  const folder = new URL("../supabase/tests/", import.meta.url);
  const files = readdirSync(folder).filter((name) => name.endsWith(".sql"));

  it("each insert into public.customers lists both columns, and every row supplies them", () => {
    let inserts = 0;
    for (const name of files) {
      const sql = readFileSync(new URL(name, folder), "utf8");
      for (const match of sql.matchAll(/insert into public\.customers \(([^)]*)\)([\s\S]*?);\n/g)) {
        inserts += 1;
        assert.match(match[1], /test_contact_digits, test_email/, name);
        if (name === "test_contact_tests.sql") {
          continue; // It builds its own digits and emails, to test the rules themselves.
        }
        const rows = match[2].split("\n").filter((row) => row.trim().startsWith("('"));
        assert.ok(rows.length > 0, name);
        for (const row of rows) {
          assert.match(row, /pg_temp\.contact_digits\(([0-9]+)\), pg_temp\.contact_email\(\1\)\)[,;]?$/, `${name}: ${row.trim().slice(0, 40)}`);
        }
      }
    }
    assert.ok(inserts >= 9, String(inserts));
  });

  it("the shared helper picks free digits at run time, never fixed ones", () => {
    for (const name of files.filter((file) => file !== "test_contact_tests.sql")) {
      const sql = readFileSync(new URL(name, folder), "utf8");
      if (!sql.includes("insert into public.customers")) {
        continue;
      }
      assert.equal((sql.match(/create function pg_temp\.contact_digits\(p_n integer\)/g) ?? []).length, 1, name);
      assert.ok(sql.indexOf("create function pg_temp.contact_digits") < sql.indexOf("insert into public.customers"), name);
      assert.match(sql, /where not exists \(select 1 from public\.customers c where c\.test_contact_digits = d\.digits\)/, name);
      assert.match(sql, /c\.phone ~ '\^0000000\[0-9\]\{4\}\$' and right\(c\.phone, 4\) = d\.digits/, name);
      assert.match(sql, /select 'test\.customer\.' \|\| pg_temp\.contact_digits\(p_n\) \|\| '@familyfi\.test';/, name);
      assert.doesNotMatch(sql, /'[0-9]{4}', '[a-z.]+\.[0-9]{4}@familyfi\.test'/, name);
    }
  });
});
