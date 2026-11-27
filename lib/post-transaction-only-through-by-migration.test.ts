// Source checks on the migration that closes the direct door to the old
// post_transaction, in the same style as the other migration checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the file and fails if it does
// anything but the one revoke.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const SQL = readFileSync(new URL("../supabase/migrations/20261127150000_post_transaction_only_through_by.sql", import.meta.url), "utf8");
const CODE = SQL.replace(/--.*$/gm, "");
const STATEMENTS = CODE.split(";")
  .map((statement) => statement.replace(/\s+/g, " ").trim())
  .filter((statement) => statement.length > 0);

describe("the post_transaction-only-through-by migration", () => {
  it("has exactly one statement: the revoke from service_role", () => {
    assert.deepEqual(STATEMENTS, ["revoke execute on function public.post_transaction(uuid, text, text, jsonb) from service_role"]);
  });

  it("drops, alters, replaces and grants nothing", () => {
    assert.ok(!/\bdrop\b/i.test(CODE));
    assert.ok(!/\balter\b/i.test(CODE));
    assert.ok(!/create (or replace )?function/i.test(CODE));
    assert.ok(!/\bgrant\b/i.test(CODE));
  });

  it("never touches post_transaction_by", () => {
    assert.ok(!/post_transaction_by/.test(CODE));
  });

  it("says in its comments how to reverse it", () => {
    assert.match(SQL, /--\s+grant execute on function public\.post_transaction\(uuid, text, text, jsonb\) to service_role;/);
  });

  it("has no forbidden words and no em dashes", () => {
    assert.ok(!/fake/i.test(SQL), "forbidden word 1");
    assert.ok(!/demo/i.test(SQL), "forbidden word 2");
    assert.ok(!SQL.includes("—"), "em dash");
  });
});
