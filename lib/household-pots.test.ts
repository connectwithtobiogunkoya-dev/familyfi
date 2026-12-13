// Tests for Profile's Household section and Add a pot: the words, the pot
// name rules, the database call, the action steps, the migration and its
// grants, the SQL test file, and the pages and actions.
//
// No database and no browser are used: the database is a stand-in.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { Rpc, RpcAnswer } from "./auth-db-core.ts";
import { atPotLimit, checkPotName, createPotCall, POT_LIMITS, POT_TEXT, runAddPotAction, tidyPotName, type CreatePotResult } from "./pots-core.ts";
import { createInviteState, familyRoleLabel, HOUSEHOLD_SECTION_TEXT, inviteView } from "./profile-household.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "").replace(/\{\/\*[\s\S]*?\*\/\}/g, "");

const CUSTOMER = "c1111111-1111-4111-8111-111111111111";

function rpcAnswering(answer: RpcAnswer | (() => never)) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => {
    calls.push({ name, args });
    if (typeof answer === "function") {
      return answer();
    }
    return answer;
  };
  return { rpc, calls };
}

const form = (values: Record<string, string>) => ({ get: (name: string) => values[name] ?? null });

describe("the approved words", () => {
  it("Add a pot", () => {
    assert.deepEqual(POT_TEXT, {
      addCard: "Add a pot",
      label: "Pot name",
      button: "Add pot",
      atLimit: "You have the most pots allowed (6).",
      invalid: "Use 1 to 24 letters, digits and spaces.",
      taken: "You already have a pot with that name.",
      failed: "We could not add the pot right now. Please try again.",
    });
    assert.deepEqual(POT_LIMITS, { maxPots: 6, maxNameLength: 24 });
  });

  it("the Household section and the pop-up", () => {
    assert.equal(HOUSEHOLD_SECTION_TEXT.heading, "Household");
    assert.equal(HOUSEHOLD_SECTION_TEXT.addPartner, "Add your partner");
    assert.equal(HOUSEHOLD_SECTION_TEXT.title, "Invite your partner");
    assert.equal(HOUSEHOLD_SECTION_TEXT.copy, "Copy code");
    assert.equal(HOUSEHOLD_SECTION_TEXT.copied, "Copied");
    assert.equal(HOUSEHOLD_SECTION_TEXT.close, "Close");
    // The Household page's own approved sentence and button, unchanged.
    const household = read("app/app/household/page.tsx");
    assert.ok(household.includes(HOUSEHOLD_SECTION_TEXT.sendNote));
    assert.ok(household.includes(`label="${HOUSEHOLD_SECTION_TEXT.create}"`));
    assert.equal(familyRoleLabel("husband"), "Husband");
    assert.equal(familyRoleLabel("wife"), "Wife");
  });

  it("no em dashes, and no fake or demo", () => {
    for (const path of [
      "lib/pots-core.ts",
      "lib/profile-household.ts",
      "app/app/add-pot-card.tsx",
      "app/app/add-pot/actions.ts",
      "app/app/profile/invite-partner.tsx",
      "app/app/profile/actions.ts",
      "supabase/migrations/20261214180000_add_a_pot.sql",
      "supabase/migrations/20261214180100_add_a_pot_grants.sql",
      "supabase/tests/add_a_pot_tests.sql",
    ]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});

describe("pot names", () => {
  it("are trimmed, with runs of spaces made one, as the database does", () => {
    assert.equal(tidyPotName("  School   run "), "School run");
    assert.equal(tidyPotName(null), null);
  });

  it("are 1 to 24 letters A to Z, digits and spaces", () => {
    for (const good of ["Holiday", "Car 2", "a", "Abcdefghij 0123456789 XY", "  Gifts  "]) {
      assert.equal(checkPotName(good).ok, true, good);
    }
    for (const bad of ["", "   ", "Ọja", "Rent!", "a".repeat(25), "a\tb", "Café", null, 7]) {
      assert.deepEqual(checkPotName(bad), { ok: false, message: POT_TEXT.invalid }, String(bad));
    }
  });

  it("at 6 pots, no more", () => {
    assert.equal(atPotLimit(5), false);
    assert.equal(atPotLimit(6), true);
    assert.equal(atPotLimit(7), true);
  });
});

describe("create_pot", () => {
  it("is called with the person, the name and the limit of 6, never a household", async () => {
    const { rpc, calls } = rpcAnswering({ data: { status: "added" }, error: null, status: 200 });
    assert.equal(await createPotCall(CUSTOMER, "Holiday", rpc), "added");
    assert.deepEqual(calls, [{ name: "create_pot", args: { p_customer_id: CUSTOMER, p_name: "Holiday", p_max_pots: 6 } }]);
  });

  it("reads every answer", async () => {
    const answers: Array<[RpcAnswer, CreatePotResult]> = [
      [{ data: { status: "limit" }, error: null }, "limit"],
      [{ data: { status: "name_taken" }, error: null }, "name_taken"],
      [{ data: null, error: { message: "pot_name_invalid: A pot name is 1 to 24 letters, digits and spaces." } }, "invalid"],
      [{ data: null, error: { message: "not_member: This person is not in a household." } }, "unknown"],
      [{ data: { status: "ok" }, error: null }, "unknown"],
    ];
    for (const [answer, expected] of answers) {
      assert.equal(await createPotCall(CUSTOMER, "Holiday", rpcAnswering(answer).rpc), expected);
    }
    const thrown = rpcAnswering(() => {
      throw new Error("down");
    });
    assert.equal(await createPotCall(CUSTOMER, "Holiday", thrown.rpc), "unknown");
    const { rpc, calls } = rpcAnswering({ data: { status: "added" }, error: null });
    assert.equal(await createPotCall("not-an-id", "Holiday", rpc), "unknown");
    assert.equal(calls.length, 0);
  });
});

describe("the Add a pot action", () => {
  function deps(result: CreatePotResult | "throws", writes = true) {
    const sent: Array<[string, string]> = [];
    return {
      sent,
      d: {
        writesEnabled: () => writes,
        createPot: async (customerId: string, name: string) => {
          sent.push([customerId, name]);
          if (result === "throws") {
            throw new Error("x");
          }
          return result;
        },
      },
    };
  }

  it("adds the tidied name for the session's person", async () => {
    const s = deps("added");
    assert.deepEqual(await runAddPotAction(CUSTOMER, form({ potName: "  School   run " }), s.d), { status: "added", message: null });
    assert.deepEqual(s.sent, [[CUSTOMER, "School run"]]);
  });

  it("each refusal is one fixed sentence, and never the name", async () => {
    for (const [result, message] of [
      ["limit", POT_TEXT.atLimit],
      ["name_taken", POT_TEXT.taken],
      ["invalid", POT_TEXT.invalid],
      ["unknown", POT_TEXT.failed],
      ["throws", POT_TEXT.failed],
    ] as const) {
      const state = await runAddPotAction(CUSTOMER, form({ potName: "Holiday" }), deps(result).d);
      assert.deepEqual(state, { status: "refused", message }, result);
      assert.ok(!JSON.stringify(state).includes("Holiday"));
    }
  });

  it("a bad name, or writes off, never reaches the database", async () => {
    const bad = deps("added");
    assert.deepEqual(await runAddPotAction(CUSTOMER, form({ potName: "Rent!" }), bad.d), { status: "refused", message: POT_TEXT.invalid });
    const off = deps("added", false);
    assert.deepEqual(await runAddPotAction(CUSTOMER, form({ potName: "Holiday" }), off.d), { status: "refused", message: POT_TEXT.failed });
    assert.equal(bad.sent.length + off.sent.length, 0);
  });

  it("reads only the potName field", () => {
    assert.deepEqual([...code(read("lib/pots-core.ts")).matchAll(/form\.get\("(\w+)"\)/g)].map((m) => m[1]), ["potName"]);
  });
});

describe("the invite pop-up's state", () => {
  it("passes on only the code and its stop line, or a sentence", () => {
    assert.deepEqual(inviteView({ status: "active", code: "ABCD-EFGH-JKLM-NPQR", stopsWorking: "Stops working at 9:00 on 16 Dec" }), {
      status: "active",
      code: "ABCD-EFGH-JKLM-NPQR",
      stopsWorking: "Stops working at 9:00 on 16 Dec",
    });
    assert.deepEqual(inviteView({ status: "none" }), { status: "none" });
    assert.deepEqual(inviteView({ status: "signed_out" }), { status: "none" });
    assert.deepEqual(inviteView({ status: "failed", message: "x" }), { status: "failed", message: "x" });
  });

  it("a created invite gives no message; a refusal its sentence", () => {
    assert.deepEqual(createInviteState({ status: "created" }), { message: null });
    assert.deepEqual(createInviteState({ status: "paused", message: "p" }), { message: "p" });
    assert.deepEqual(createInviteState({ status: "refused", code: "household_full", message: "f" }), { message: "f" });
  });
});

describe("the migration", () => {
  const MIGRATION = read("supabase/migrations/20261214180000_add_a_pot.sql");
  const GRANTS = read("supabase/migrations/20261214180100_add_a_pot_grants.sql");
  const fn = (name: string) => {
    const start = MIGRATION.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
    return MIGRATION.slice(start, MIGRATION.indexOf("\n$$;", start));
  };

  it("create_pot takes the person, the name and the limit, never a household", () => {
    const body = fn("create_pot");
    assert.match(body, /^create function public\.create_pot\(\n  p_customer_id uuid,\n  p_name text,\n  p_max_pots integer\n\)/);
    assert.doesNotMatch(body, /p_household/);
    assert.ok(body.includes("from public.household_members m\n  where m.customer_id = p_customer_id;"));
  });

  it("locks the household before counting and checking the name, then the number lock", () => {
    const body = fn("create_pot");
    const household = body.indexOf("pg_advisory_xact_lock(42076, hashtext(v_household_id::text))");
    const count = body.indexOf("select count(*) into v_count");
    const name = body.indexOf("lower(a.name) = lower(v_name)");
    const numbers = body.indexOf("pg_advisory_xact_lock(4207100)");
    const insert = body.indexOf("insert into public.accounts");
    assert.ok(household > 0 && household < count && count < name && name < numbers && numbers < insert);
    assert.ok(body.includes("values (v_account_id, public.new_account_number());"));
    assert.ok(body.includes("values (v_household_id, v_name, 'pot')"));
  });

  it("the name rule matches the app's", () => {
    const body = fn("create_pot");
    assert.ok(body.includes("v_name := regexp_replace(btrim(coalesce(p_name, ''), ' '), ' {2,}', ' ', 'g');"));
    assert.ok(body.includes("if v_name !~ '^[A-Za-z0-9 ]{1,24}$' then"));
    assert.match(body, /p_max_pots < 3 or p_max_pots > 20/);
  });

  it("the lock number is not used by any other function", () => {
    const others = ["20261127130000_invite_functions.sql", "20261128120000_payment_functions.sql", "20261213140000_send_payment_function.sql", "20261214170000_settings_and_feedback.sql"];
    for (const file of others) {
      assert.doesNotMatch(read(`supabase/migrations/${file}`), /pg_advisory_xact_lock\(42076/, file);
    }
  });

  it("get_household_members adds the family role and nothing else", () => {
    const body = fn("get_household_members");
    assert.match(body, /'full_name', c\.full_name,\s+'member_role', m\.member_role,\s+'family_role', c\.role,\s+'is_you', m\.customer_id = p_customer_id/);
    assert.doesNotMatch(body, /phone|nin|bvn|date_of_birth|access/i);
  });

  it("grants: the service role only", () => {
    for (const sig of ["public.create_pot(uuid, text, integer)", "public.get_household_members(uuid)"]) {
      assert.ok(GRANTS.includes(`revoke execute on function ${sig}\n  from public, anon, authenticated;`), sig);
      assert.ok(GRANTS.includes(`grant execute on function ${sig}\n  to service_role;`), sig);
    }
  });
});

describe("the SQL test file", () => {
  const SQL = read("supabase/tests/add_a_pot_tests.sql");

  it("runs in one transaction and expects 23 results", () => {
    assert.match(SQL, /^begin;$/m);
    assert.match(SQL, /23 expected\)/);
    assert.match(SQL, /v_total = 23/);
    const names = [...SQL.matchAll(/(?:record|expect_refusal)\('(\d+[a-z]?)\. /g)].map((m) => m[1]);
    assert.deepEqual(names, ["1", "2", "3", "4", "5", "6a", "6b", "6c", "6d", "6e", "6f", "6g", "7", "8a", "8b", "8c", "8d", "8e", "9", "10", "11", "12", "13"]);
  });

  it("checks Move money and reconciliation with a new pot", () => {
    assert.match(SQL, /public\.post_transaction_by\(/);
    assert.match(SQL, /from public\.reconciliation_exceptions x/);
    assert.match(SQL, /'Not enough money'/);
    assert.doesNotMatch(SQL, /Adeyemi/);
  });
});

describe("the pages and actions", () => {
  it("both new actions are server actions that call requirePin() first", () => {
    for (const path of ["app/app/add-pot/actions.ts", "app/app/profile/actions.ts"]) {
      const source = read(path);
      assert.match(source, /^"use server";/, path);
      assert.match(code(source), /export async function \w+\([^)]*\)[^{]*\{\s*await requirePin\(\);/, path);
      assert.doesNotMatch(code(source), /\btry\b/, path);
    }
  });

  it("Add a pot takes the customer from the session and obeys WRITES_ENABLED", () => {
    const action = code(read("app/app/add-pot/actions.ts"));
    assert.match(action, /runAddPotAction\(person\.customerId, form, \{ writesEnabled, createPot \}\)/);
    assert.match(action, /if \(state\.status === "added"\) \{\s*refresh\(\);/);
    const home = code(read("app/app/page.tsx"));
    assert.match(home, /\{canMoveMoney \? \(\s*<li>\s*\{atPotLimit\(pots\.length\) \? \(\s*<p className=\{`\$\{styles\.pot\} \$\{styles\.potLimit\}`\}>\{POT_TEXT\.atLimit\}<\/p>\s*\) : \(\s*<AddPotCard \/>/);
  });

  it("the invite action uses the existing invite functions and never returns the code", () => {
    const action = code(read("app/app/profile/actions.ts"));
    assert.match(action, /const outcome = await createMyInvite\(\);/);
    assert.match(action, /return createInviteState\(outcome\);/);
  });

  it("Profile shows each member's family role, and Add your partner only for an owner on their own", () => {
    const profile = code(read("app/app/profile/page.tsx"));
    assert.match(profile, /\{familyRoleLabel\(member\.familyRole\)\}/);
    assert.match(profile, /if \(view === "owner_alone"\) \{\s*invite = inviteView\(await readMyInvite\(\)\);/);
    assert.match(profile, /\{invite !== null \? \(\s*<li className=\{styles\.inviteRow\}>\s*<InvitePartner invite=\{invite\} \/>/);
  });

  it("the pop-up is a modal dialog that closes with Close or Escape and gives focus back", () => {
    const popup = code(read("app/app/profile/invite-partner.tsx"));
    assert.match(popup, /dialog\.current\?\.showModal\(\);/);
    assert.match(popup, /onClose=\{\(\) => opener\.current\?\.focus\(\)\}/);
    assert.match(popup, /onClick=\{\(\) => dialog\.current\?\.close\(\)\}/);
    // A code already sent keeps working: a new one only when there is none.
    assert.match(popup, /if \(invite\.status === "none"\) \{\s*create\(\);/);
    assert.match(popup, /navigator\.clipboard\.writeText\(code\)/);
  });
});
