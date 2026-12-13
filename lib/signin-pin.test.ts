// Tests for signing in with the test email and PIN (identity step 3): the
// rules, the database call, the form's action, the migration and its
// grants, the SQL test file and the sign-in screen.
//
// No database and no browser are used: the database is a stand-in.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { signInWithPinCall, type Rpc, type RpcAnswer, type SignInWithPinArgs, type SignInWithPinCallResult } from "./auth-db-core.ts";
import { hashPin } from "./pin-hash.ts";
import { sessionTokenFingerprint } from "./session-token.ts";
import { INITIAL_SIGN_IN_PIN_STATE, SIGN_IN_PIN_SENTENCE } from "./signin-form-state.ts";
import { runSignInWithPinAction, type SignInPinActionDeps } from "./signin-pin-action-core.ts";
import { runSignInWithPin, tidyTestEmail, tidyTypedPin, type SignInPinDeps } from "./signin-pin-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const VISITOR_KEY = "v".repeat(64);
const PIN_KEY = Buffer.alloc(32, 7);
const SESSION_TOKEN = "aTok_7Hn3k2LqP9sVwXyZ0aBcDeFgHiJkLmNoPqRsTuV";
const CUSTOMER = "c1111111-1111-4111-8111-111111111111";
const HOUSEHOLD = "a2222222-2222-4222-8222-222222222222";
const EMAIL = "ada.okafor.1234@familyfi.test";
const PIN = "4826";

function standIn(answer: SignInWithPinCallResult | (() => never), changes: Partial<SignInPinDeps> = {}) {
  const calls: SignInWithPinArgs[] = [];
  const hashed: Array<{ pin: string; email: string }> = [];
  const deps: SignInPinDeps = {
    visitorKey: () => VISITOR_KEY,
    pinHashKey: () => PIN_KEY,
    hashPin: async (pin, email, key) => {
      hashed.push({ pin, email });
      return hashPin(pin, email, key);
    },
    signInWithPin: async (args) => {
      calls.push(args);
      if (typeof answer === "function") {
        return answer();
      }
      return answer;
    },
    generateSessionToken: () => SESSION_TOKEN,
    ...changes,
  };
  return { deps, calls, hashed };
}

const SIGNED_IN: SignInWithPinCallResult = { status: "signed_in", customerId: CUSTOMER, householdId: HOUSEHOLD };
const REFUSED = { status: "refused", message: SIGN_IN_PIN_SENTENCE };

describe("the one sentence", () => {
  it("is the approved sentence", () => {
    assert.equal(SIGN_IN_PIN_SENTENCE, "Those details don't match. Check them and try again.");
  });
});

describe("runSignInWithPin: the rules", () => {
  it("the right details give only ok and the session token", async () => {
    const s = standIn(SIGNED_IN);
    assert.deepEqual(await runSignInWithPin(EMAIL, PIN, { address: "203.0.113.7" }, s.deps), { status: "ok", sessionToken: SESSION_TOKEN });
    assert.equal(s.calls.length, 1);
  });

  for (const status of ["no_match", "too_many_attempts", "no_household", "unknown"] as const) {
    it(`${status} gives exactly the one sentence`, async () => {
      const s = standIn({ status });
      assert.deepEqual(await runSignInWithPin(EMAIL, PIN, { address: "203.0.113.7" }, s.deps), REFUSED);
    });
  }

  it("a database that throws gives the one sentence", async () => {
    const s = standIn(() => {
      throw new Error("down");
    });
    assert.deepEqual(await runSignInWithPin(EMAIL, PIN, { address: "x" }, s.deps), REFUSED);
  });

  it("a missing PIN key or visitor key fails closed: the one sentence, no hashing, no database", async () => {
    for (const changes of [{ pinHashKey: () => null }, { visitorKey: () => null }]) {
      const s = standIn(SIGNED_IN, changes);
      assert.deepEqual(await runSignInWithPin(EMAIL, PIN, { address: "x" }, s.deps), REFUSED);
      assert.equal(s.calls.length, 0);
      assert.equal(s.hashed.length, 0);
    }
  });

  it("sends the hash of the PIN, salted with the tidied email; never the PIN or the token", async () => {
    const s = standIn(SIGNED_IN);
    await runSignInWithPin("  Ada.Okafor.1234@FamilyFi.test ", PIN, { address: "203.0.113.7" }, s.deps);
    const args = s.calls[0];
    assert.equal(args.testEmail, EMAIL);
    assert.equal(args.pinHash, await hashPin(PIN, EMAIL, PIN_KEY));
    assert.equal(args.tokenHash, sessionTokenFingerprint(SESSION_TOKEN));
    const sent = JSON.stringify(args);
    assert.ok(!sent.includes(`"${PIN}"`));
    assert.ok(!sent.includes(SESSION_TOKEN));
  });

  it("hashes and sends every attempt, so an unknown email takes the same path and every guess is counted", async () => {
    for (const [email, pin] of [["nobody@familyfi.test", "1111"], ["", ""], [undefined, undefined], ["x", "12345678901234567890"]] as const) {
      const s = standIn({ status: "no_match" });
      assert.deepEqual(await runSignInWithPin(email, pin, { address: "x" }, s.deps), REFUSED);
      assert.equal(s.hashed.length, 1);
      assert.equal(s.calls.length, 1);
    }
  });

  it("sends the approved limits: 5 and 20 per visitor, 5 wrong PINs then 30 minutes, 30 and 180 days", async () => {
    const s = standIn(SIGNED_IN);
    await runSignInWithPin(EMAIL, PIN, { address: "x" }, s.deps);
    const args = s.calls[0];
    assert.deepEqual(
      [args.maxWrongPer15Minutes, args.maxWrongPer24Hours, args.maxWrongPin, args.lockMinutes, args.idleDays, args.absoluteDays],
      [5, 20, 5, 30, 30, 180],
    );
  });

  it("tidies what was typed", () => {
    assert.equal(tidyTestEmail(" A@B.test "), "a@b.test");
    assert.equal(tidyTestEmail(42), "");
    assert.equal(tidyTestEmail("a".repeat(400)).length, 254);
    assert.equal(tidyTypedPin("1".repeat(40)).length, 16);
    assert.equal(tidyTypedPin(null), "");
  });
});

describe("signInWithPinCall: the database call", () => {
  function rpcAnswering(answer: RpcAnswer) {
    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const rpc: Rpc = async (name, args) => {
      calls.push({ name, args });
      return answer;
    };
    return { rpc, calls };
  }
  const ARGS: SignInWithPinArgs = {
    testEmail: EMAIL,
    pinHash: "a".repeat(64),
    tokenHash: "b".repeat(64),
    visitorHash: "c".repeat(64),
    maxWrongPer15Minutes: 5,
    maxWrongPer24Hours: 20,
    maxWrongPin: 5,
    lockMinutes: 30,
    idleDays: 30,
    absoluteDays: 180,
  };

  it("calls sign_in_with_pin with its 10 arguments in the migration's order", async () => {
    const { rpc, calls } = rpcAnswering({ data: { status: "no_match" }, error: null, status: 200 });
    await signInWithPinCall(ARGS, rpc);
    assert.equal(calls[0].name, "sign_in_with_pin");
    assert.deepEqual(Object.keys(calls[0].args), [
      "p_test_email",
      "p_pin_hash",
      "p_token_hash",
      "p_visitor_hash",
      "p_max_wrong_per_15_minutes",
      "p_max_wrong_per_24_hours",
      "p_max_wrong_pin",
      "p_lock_minutes",
      "p_idle_days",
      "p_absolute_days",
    ]);
    assert.deepEqual(Object.values(calls[0].args), Object.values(ARGS));
  });

  it("reads each status, and checks the ids on signed_in", async () => {
    for (const status of ["no_match", "too_many_attempts", "no_household"] as const) {
      assert.deepEqual(await signInWithPinCall(ARGS, rpcAnswering({ data: { status }, error: null, status: 200 }).rpc), { status });
    }
    assert.deepEqual(
      await signInWithPinCall(ARGS, rpcAnswering({ data: { status: "signed_in", customer_id: CUSTOMER, household_id: HOUSEHOLD }, error: null, status: 200 }).rpc),
      SIGNED_IN,
    );
    assert.deepEqual(
      await signInWithPinCall(ARGS, rpcAnswering({ data: { status: "signed_in", customer_id: "x", household_id: HOUSEHOLD }, error: null, status: 200 }).rpc),
      { status: "unknown" },
    );
  });

  it("anything else is unknown", async () => {
    for (const answer of [
      { data: { status: "locked" }, error: null, status: 200 },
      { data: "no_match", error: null, status: 200 },
      { data: null, error: { message: "bad_request: x" }, status: 400 },
      { data: { status: "signed_in" }, error: null, status: 0 },
      { data: [], error: null, status: 200 },
    ]) {
      assert.deepEqual(await signInWithPinCall(ARGS, rpcAnswering(answer).rpc), { status: "unknown" });
    }
  });
});

describe("runSignInWithPinAction: the form's action", () => {
  function action(result: Awaited<ReturnType<SignInPinActionDeps["signIn"]>> | (() => never), setCookieFails = false) {
    const asked: string[] = [];
    const cookies: string[] = [];
    const deps: SignInPinActionDeps = {
      signIn: async () => {
        if (typeof result === "function") {
          return result();
        }
        return result;
      },
      getContext: async () => ({ address: "203.0.113.7", isDevelopment: false }),
      setCookie: (token) => {
        if (setCookieFails) {
          throw new Error("no cookie");
        }
        cookies.push(token);
      },
    };
    const form = { get: (name: string) => (asked.push(name), name === "test_email" ? EMAIL : name === "pin" ? PIN : "sneaky") };
    return { deps, form, asked, cookies };
  }

  it("reads only test_email and pin", async () => {
    const a = action({ status: "ok", sessionToken: SESSION_TOKEN });
    await runSignInWithPinAction(a.form, a.deps);
    assert.deepEqual(a.asked.sort(), ["pin", "test_email"]);
  });

  it("signed in: the cookie is set once, then /app", async () => {
    const a = action({ status: "ok", sessionToken: SESSION_TOKEN });
    assert.deepEqual(await runSignInWithPinAction(a.form, a.deps), { redirectTo: "/app" });
    assert.deepEqual(a.cookies, [SESSION_TOKEN]);
  });

  it("every failure gives the same state, holding nothing typed", async () => {
    const outcomes = [
      await runSignInWithPinAction(action(REFUSED as never).form, action(REFUSED as never).deps),
      await runSignInWithPinAction(action(() => {
        throw new Error("x");
      }).form, action(() => {
        throw new Error("x");
      }).deps),
      await runSignInWithPinAction(action({ status: "ok", sessionToken: SESSION_TOKEN }, true).form, action({ status: "ok", sessionToken: SESSION_TOKEN }, true).deps),
    ];
    for (const outcome of outcomes) {
      assert.deepEqual(outcome, { status: "no_match", message: SIGN_IN_PIN_SENTENCE });
      const text = JSON.stringify(outcome);
      for (const secret of [EMAIL, PIN, SESSION_TOKEN]) {
        assert.ok(!text.includes(secret));
      }
    }
  });

  it("the form starts with no sentence", () => {
    assert.deepEqual(INITIAL_SIGN_IN_PIN_STATE, { status: "idle", message: null });
  });
});

describe("the migration", () => {
  const MIGRATION = read("supabase/migrations/20261214160000_sign_in_with_pin.sql");
  const GRANTS = read("supabase/migrations/20261214160100_sign_in_with_pin_grants.sql");
  const fn = (name: string) => {
    const start = MIGRATION.search(new RegExp(`create (or replace )?function public\\.${name}\\(`));
    return MIGRATION.slice(start, MIGRATION.indexOf("\n$$;", start));
  };
  const PIN_FN = fn("sign_in_with_pin");

  it("keeps the per-visitor limits: the access code's lock and count, checked before anything is looked up", () => {
    const lock = PIN_FN.indexOf("perform pg_advisory_xact_lock(42071, hashtext(p_visitor_hash));");
    const limit = PIN_FN.indexOf("return jsonb_build_object('status', 'too_many_attempts');");
    const lookup = PIN_FN.indexOf("from public.customers c");
    assert.ok(lock > 0 && limit > lock && lookup > limit);
    assert.ok(PIN_FN.includes("where a.kind = 'sign_in_failed'"));
  });

  it("uses check_pin for the per-account lock, shared with Send", () => {
    assert.ok(PIN_FN.includes("v_check := public.check_pin(v_customer_id, p_pin_hash, p_max_wrong_pin, p_lock_minutes);"));
    assert.doesNotMatch(PIN_FN, /update public\.customer_pins/);
  });

  it("one answer, no_match, for an unknown email, a wrong PIN, no PIN and a lock, each counted against the visitor", () => {
    assert.equal(PIN_FN.match(/'no_match'/g)?.length, 1);
    assert.match(PIN_FN, /if v_customer_id is null or v_check ->> 'status' <> 'ok' then\s+(--[^\n]*\n\s+)*insert into public\.auth_attempts \(kind, visitor_hash\)\s+values \('sign_in_failed', p_visitor_hash\);\s+return jsonb_build_object\('status', 'no_match'\);/);
    assert.doesNotMatch(PIN_FN, /'locked'|'wrong'|'no_pin'|tries_left/);
  });

  it("never refuses a typed email; matches it trimmed and lowercase", () => {
    assert.ok(PIN_FN.includes("where c.test_email = lower(btrim(coalesce(p_test_email, '')));"));
    assert.doesNotMatch(PIN_FN, /p_test_email (is null|!~)/);
  });

  it("marks how each session began; sign_in_with_code otherwise unchanged", () => {
    assert.match(PIN_FN, /set signed_in_with = 'pin'/);
    const code = fn("sign_in_with_code");
    assert.match(code, /set signed_in_with = 'access_code'/);
    const original = read("supabase/migrations/20261126120200_sign_in_and_sessions.sql");
    const start = original.indexOf("create function public.sign_in_with_code(");
    const before = original.slice(start, original.indexOf("\n$$;", start));
    const stripped = code
      .replace("create or replace function", "create function")
      .replace(/\n  -- New: the session remembers[\s\S]*?where s\.token_hash = p_token_hash;\n/, "");
    assert.equal(stripped, before);
    assert.match(MIGRATION, /check \(signed_in_with is null or signed_in_with in \('access_code', 'pin'\)\)/);
    assert.match(fn("get_session"), /'signed_in_with', v_signed_in_with/);
  });

  it("grants: sign_in_with_pin for the service role only", () => {
    const sig = "public.sign_in_with_pin(\n  text, text, text, text, integer, integer, integer, integer, integer, integer\n)";
    assert.ok(GRANTS.includes(`revoke execute on function ${sig} from public, anon, authenticated;`));
    assert.ok(GRANTS.includes(`grant execute on function ${sig} to service_role;`));
  });

  it("no fake or demo wording and no em dash", () => {
    for (const text of [MIGRATION, GRANTS, read("supabase/tests/sign_in_pin_tests.sql")]) {
      assert.doesNotMatch(text, /\bfake\b|\bdemo\b|—/i);
    }
  });
});

describe("the SQL test file", () => {
  const SQL = read("supabase/tests/sign_in_pin_tests.sql");

  it("runs in one transaction and expects 14 tests, numbered 1 to 14", () => {
    assert.match(SQL, /^begin;$/m);
    assert.match(SQL, /14 expected\)/);
    assert.match(SQL, /v_total = 14/);
    for (let n = 1; n <= 14; n += 1) {
      assert.ok(SQL.includes(`'${n}. `), `test ${n}`);
    }
  });

  it("checks that an unknown email and a wrong PIN give the very same answer", () => {
    assert.match(SQL, /v_unknown = '\{"status": "no_match"\}'::jsonb/);
    assert.match(SQL, /v_result = '\{"status": "no_match"\}'::jsonb\s+and \(pg_temp\.pin_row\('ada'\)\)\.wrong_count = 1/);
  });

  it("uses no seed family", () => {
    assert.doesNotMatch(SQL, /Adeyemi/);
  });
});

describe("the sign-in screen", () => {
  const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "");
  const form = read("app/sign-in/sign-in-form.tsx");
  const actions = read("app/sign-in/actions.ts");

  it("the main form asks for Test email and PIN", () => {
    assert.match(form, /<label htmlFor="test_email" className=\{styles\.label\}>\s*Test email\s*<\/label>/);
    assert.match(form, /<label htmlFor="pin" className=\{`\$\{styles\.label\} \$\{styles\.nextLabel\}`\}>\s*PIN\s*<\/label>/);
    assert.match(form, /id="pin"\s+name="pin"\s+type="password"\s+inputMode="numeric"/);
  });

  it("\"Use my access code instead\" opens the existing access-code form", () => {
    assert.match(form, /onClick=\{\(\) => setUseCode\(true\)\}>\s*Use my access code instead\s*<\/button>/);
    assert.match(form, /if \(useCode\) \{\s*return \(\s*<>\s*<AccessCodeForm \/>/);
    assert.match(form, /onClick=\{\(\) => setUseCode\(false\)\}>\s*Use my test email and PIN instead\s*<\/button>/);
    assert.match(form, /name="access_code"/);
    assert.match(form, /useActionState\(signInAction, INITIAL_SIGN_IN_STATE\)/);
  });

  it("the email-and-PIN form shows only the server's one sentence", () => {
    assert.match(form, /useActionState\(signInWithPinAction, INITIAL_SIGN_IN_PIN_STATE\)/);
    assert.doesNotMatch(code(form), /locked|tries left|not right/i);
  });

  it("the action sets the cookie and redirects outside any try block", () => {
    const body = actions.slice(actions.indexOf("export async function signInWithPinAction"));
    assert.match(body, /runSignInWithPinAction\(formData, \{\s*signIn: signInWithPin,/);
    assert.doesNotMatch(code(body), /\btry\b/);
    assert.match(body, /redirect\(outcome\.redirectTo\)/);
  });

  it("the server-only front door never logs what was typed", () => {
    const door = read("lib/signin-pin.ts");
    assert.match(door, /^import "server-only";$/m);
    for (const line of door.split("\n").filter((text) => text.includes("console."))) {
      assert.doesNotMatch(line, /typed|pin\b|email\b|\$\{/i);
    }
  });
});
