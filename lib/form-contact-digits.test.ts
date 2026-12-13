// Tests for the test email and phone shown on the sign-up and Join forms:
// the browser's copy of the email rules, the migration and its grants, the
// SQL test file, and how the forms send the 4 digits.
//
// Plain source checks: no database and no browser are used.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import {
  isContactDigits,
  randomContactDigits,
  readTestContactDigits,
  TEST_PHONE_LABEL,
  testEmailFor,
  testPhoneFor,
} from "./test-contact-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const STEP_1 = read("supabase/migrations/20261214120000_test_contact.sql");
const MIGRATION = read("supabase/migrations/20261214150000_form_contact_digits.sql");
const GRANTS = read("supabase/migrations/20261214150100_form_contact_digits_grants.sql");
const SQL_TESTS = read("supabase/tests/form_contact_digits_tests.sql");

const CREATE_SIGNATURE =
  "text, date, text, text, text, text, boolean, text, text, integer, text,\n  integer, integer, integer, text, integer, integer";
const JOIN_SIGNATURE =
  "text, date, text, text, text, boolean, text, text, text, integer, text,\n  integer, integer, integer, integer, integer, text, integer, integer";

describe("the email the form shows: the same rules as test_email_for", () => {
  for (const [name, expected] of [
    ["Ada Okafor", "ada.okafor.1234@familyfi.test"],
    ["Ada Ngozi Okafor", "ada.okafor.1234@familyfi.test"],
    ["  ADA   okafor  ", "ada.okafor.1234@familyfi.test"],
    ["Adé Ọ̀kàfọ̀r", "ade.okafor.1234@familyfi.test"],
    ["Mary-Jane O'Neil", "maryjane.oneil.1234@familyfi.test"],
    ["Ada", "ada.1234@familyfi.test"],
    ["Ada 123", "ada.1234@familyfi.test"],
    ["", "member.1234@familyfi.test"],
    ["123 456", "member.1234@familyfi.test"],
    [`${"a".repeat(40)} ${"b".repeat(35)}`, `${"a".repeat(30)}.${"b".repeat(30)}.1234@familyfi.test`],
  ] as const) {
    it(`${JSON.stringify(name)} gives ${expected}`, () => {
      assert.equal(testEmailFor(name, "1234"), expected);
    });
  }

  it("the accented letters are the very ones the database translates", () => {
    const translate = STEP_1.match(/translate\(\s*lower\(v_word\),\s*'([^']+)',\s*'([^']+)'\s*\)/);
    assert.ok(translate, "translate() was not found in test_email_for");
    const core = read("lib/test-contact-core.ts");
    assert.ok(core.includes(`Array.from("${translate[1]}")`), "the accented letters differ");
    assert.ok(core.includes(`Array.from("${translate[2]}")`), "the plain letters differ");
  });

  it("every email fits the database's rule for the column", () => {
    for (const name of ["Ada Okafor", "", "Ọlá Ṣẹ́gun", `${"z".repeat(80)} ${"y".repeat(80)}`]) {
      assert.match(testEmailFor(name, "0007"), /^[a-z]{1,30}(\.[a-z]{1,30})?\.[0-9]{4}@familyfi\.test$/);
    }
  });
});

describe("the phone and the 4 digits", () => {
  it("the phone is shown as on the success page", () => {
    assert.equal(testPhoneFor("0042"), "+234 000 000 0042");
    assert.equal(TEST_PHONE_LABEL, "Phone");
  });

  it("random digits are always 4 digits, from 0000 to 9999", () => {
    assert.equal(randomContactDigits(() => 0), "0000");
    assert.equal(randomContactDigits(() => 0.0042), "0042");
    assert.equal(randomContactDigits(() => 0.99999999), "9999");
    for (let n = 0; n < 200; n += 1) {
      assert.ok(isContactDigits(randomContactDigits(Math.random)));
    }
  });

  it("only exactly 4 digits are read from the form; anything else is null", () => {
    assert.equal(readTestContactDigits("0042"), "0042");
    for (const value of [undefined, null, "", "042", "00420", "0o42", " 0042", "0042\n", "٠٠٤٢", 42, {}]) {
      assert.equal(readTestContactDigits(value), null, JSON.stringify(value));
    }
  });
});

describe("the migration", () => {
  it("drops the old create_household and join_household, so only one of each is left", () => {
    assert.ok(MIGRATION.includes(`drop function public.create_household(\n  ${CREATE_SIGNATURE}\n);`));
    assert.ok(MIGRATION.includes(`drop function public.join_household(\n  ${JOIN_SIGNATURE}\n);`));
    assert.equal(MIGRATION.match(/^create function public\.create_household\(/gm)?.length, 1);
    assert.equal(MIGRATION.match(/^create function public\.join_household\(/gm)?.length, 1);
  });

  it("both take p_test_contact_digits last, and it may be left out", () => {
    assert.equal(MIGRATION.match(/  p_absolute_days integer,\n  p_test_contact_digits text default null\n\)\nreturns jsonb/g)?.length, 2);
  });

  it("both choose the digits with the helper after the sign-up lock, and make the email from the name", () => {
    for (const name of ["create_household", "join_household"]) {
      const start = MIGRATION.indexOf(`create function public.${name}(`);
      const end = MIGRATION.indexOf("\n$$;", start);
      const body = MIGRATION.slice(start, end);
      const lock = body.indexOf("pg_advisory_xact_lock(4207100)");
      const choose = body.indexOf("v_digits := public.choose_test_contact_digits(p_test_contact_digits);");
      assert.ok(lock > 0 && choose > lock, name);
      assert.ok(!body.includes("pick_test_contact_digits()"), name);
      assert.ok(body.includes("public.test_email_for(v_full_name, v_digits)"), name);
      assert.ok(body.includes("'0000000' || v_digits"), name);
    }
  });

  it("is otherwise the same as step 1's create_household and join_household", () => {
    const strip = (text: string) =>
      text
        .split("\n")
        .filter((line) => !/^\s*--/.test(line))
        .join("\n")
        .replace(",\n  p_test_contact_digits text default null", "")
        .replace("public.choose_test_contact_digits(p_test_contact_digits)", "public.pick_test_contact_digits()");
    for (const name of ["create_household", "join_household"]) {
      const body = (sql: string) => {
        const start = sql.indexOf(`create function public.${name}(`);
        return strip(sql.slice(start, sql.indexOf("\n$$;", start)));
      };
      assert.equal(body(MIGRATION), body(STEP_1), name);
    }
  });

  it("the helper keeps only free, well-formed digits, and otherwise picks new ones", () => {
    const start = MIGRATION.indexOf("create function public.choose_test_contact_digits(p_digits text)");
    const helper = MIGRATION.slice(start, MIGRATION.indexOf("\n$$;", start));
    assert.ok(helper.includes("set search_path = ''"));
    assert.ok(helper.includes("p_digits ~ '^[0-9]{4}$'"));
    assert.ok(helper.includes("c.test_contact_digits = p_digits"));
    assert.ok(helper.includes("c.phone ~ '^0000000[0-9]{4}$' and right(c.phone, 4) = p_digits"));
    assert.ok(helper.includes("return public.pick_test_contact_digits();"));
    assert.ok(!/security definer/.test(helper));
  });

  it("grants: the two functions for the service role only; the helper for nobody", () => {
    const create = `public.create_household(\n  ${CREATE_SIGNATURE}, text\n)`;
    const join = `public.join_household(\n  ${JOIN_SIGNATURE}, text\n)`;
    for (const fn of [create, join]) {
      assert.ok(GRANTS.includes(`revoke execute on function ${fn} from public, anon, authenticated;`), fn);
      assert.ok(GRANTS.includes(`grant execute on function ${fn} to service_role;`), fn);
    }
    assert.ok(GRANTS.includes("revoke execute on function public.choose_test_contact_digits(text)\n  from public, anon, authenticated, service_role;"));
    assert.ok(!/grant execute on function public\.choose_test_contact_digits/.test(GRANTS));
  });
});

describe("the SQL test file", () => {
  it("runs in one transaction and expects 12 tests, numbered 1 to 12", () => {
    assert.match(SQL_TESTS, /^begin;$/m);
    assert.match(SQL_TESTS, /12 expected\)/);
    assert.match(SQL_TESTS, /v_total = 12/);
    for (let n = 1; n <= 12; n += 1) {
      assert.ok(SQL_TESTS.includes(`'${n}. `), `test ${n}`);
    }
  });

  it("checks both functions with and without the digits, and the grants", () => {
    assert.match(SQL_TESTS, /p_absolute_days => 180\);/);
    assert.match(SQL_TESTS, /public\.create_household\([\s\S]*?p_digits\);/);
    assert.match(SQL_TESTS, /public\.join_household\([\s\S]*?p_digits\);/);
    assert.match(SQL_TESTS, /has_function_privilege\(v_role, 'public\.choose_test_contact_digits\(text\)', 'execute'\)/);
  });

  it("uses no seed family, and no file has fake or demo wording or an em dash", () => {
    assert.doesNotMatch(SQL_TESTS, /Adeyemi/);
    for (const text of [SQL_TESTS, MIGRATION, GRANTS]) {
      assert.doesNotMatch(text, /\bfake\b|\bdemo\b|—/i);
    }
  });
});

describe("the forms", () => {
  const fields = read("app/sign-up/identity-fields.tsx");

  it("the email and phone boxes are read only, have no name, and are labelled as on the success page", () => {
    for (const id of ["test_email", "test_phone"]) {
      const box = fields.slice(fields.indexOf(`id="${id}"`), fields.indexOf("/>", fields.indexOf(`id="${id}"`)));
      assert.match(box, /\breadOnly\b/, id);
      assert.doesNotMatch(box, /\bname=/, id);
    }
    assert.match(fields, /<label htmlFor="test_email" className=\{styles\.label\}>\s*\{TEST_EMAIL_LABEL\}\s*<\/label>/);
    assert.match(fields, /<label htmlFor="test_phone" className=\{styles\.label\}>\s*\{TEST_PHONE_LABEL\}\s*<\/label>/);
  });

  it("focusing the email box picks the digits once, from the secure random source", () => {
    assert.match(fields, /onFocus=\{\(\) => \{\s*if \(digits === null\) \{\s*setDigits\(randomContactDigits\(secureRandom\)\);/);
  });

  it("the email follows the names; the phone follows the digits", () => {
    assert.match(fields, /value=\{digits === null \? "" : testEmailFor\(fullName, digits\)\}/);
    assert.match(fields, /value=\{digits === null \? "" : testPhoneFor\(digits\)\}/);
  });

  it("only the 4 digits are sent, in one hidden field", () => {
    assert.match(fields, /<input type="hidden" name="test_contact_digits" value=\{digits \?\? ""\} \/>/);
  });

  it("sign-up and Join both use these fields", () => {
    assert.match(read("app/sign-up/sign-up-form.tsx"), /<PersonFields /);
    assert.match(read("app/join/join-form.tsx"), /<PersonFields /);
  });
});
