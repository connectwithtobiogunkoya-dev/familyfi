// Tests for Settings, Change PIN, Help and FAQs, and Feedback (identity
// steps 4 and 5): the rows and questions, the Change PIN steps, the
// feedback rules, the database calls, the migration and its grants, the
// SQL test file and the pages.
//
// No database and no browser are used: the database is a stand-in.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import type { Rpc, RpcAnswer, SessionPerson } from "./auth-db-core.ts";
import { checkChangedPin, maySkipCurrentPin, runChangePinAction, type ChangePinDeps } from "./change-pin-core.ts";
import { characterCount, checkFeedback, FEEDBACK_TEXT, runFeedbackAction, submitFeedbackCall, type FeedbackResult } from "./feedback-core.ts";
import { CHANGE_PIN_TEXT, changePinCall, PIN_TEXT, resetPinCall, type PinCheck, type ResetPinResult } from "./pin-core.ts";
import { COMING_SOON, FAQS, HELP_TITLE, SETTINGS_ROWS, SETTINGS_TITLE } from "./settings-screen.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const code = (text: string) => text.replace(/^\s*\/\/.*$/gm, "");

const CUSTOMER = "c1111111-1111-4111-8111-111111111111";
const HEX = (c: string) => c.repeat(64);

function person(signedInWith: SessionPerson["signedInWith"]): SessionPerson {
  return {
    customerId: CUSTOMER,
    householdId: "a2222222-2222-4222-8222-222222222222",
    householdName: "Okafor household",
    fullName: "Ada Okafor",
    role: "wife",
    testEmail: "ada.okafor.1234@familyfi.test",
    hasPin: true,
    signedInWith,
  };
}

function form(values: Record<string, string>) {
  return { get: (name: string) => values[name] ?? null };
}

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

describe("Settings and Help: the approved words", () => {
  it("the rows, in order, with their pages", () => {
    assert.equal(SETTINGS_TITLE, "Settings");
    assert.deepEqual(
      SETTINGS_ROWS.map((row) => [row.label, row.href]),
      [
        ["My profile", "/app/profile"],
        ["Transaction PIN", "/app/settings/pin"],
        ["Access code", null],
        ["Pots and wallet limits", null],
        ["Themes", "/app/settings/themes"],
        ["Security centre", null],
        ["Close account", null],
        ["Help and FAQs", "/app/settings/help"],
        ["Feedback and suggestions", "/app/settings/feedback"],
      ],
    );
    assert.equal(COMING_SOON, "Coming soon");
  });

  it("the five approved questions", () => {
    assert.equal(HELP_TITLE, "Help and FAQs");
    assert.deepEqual(
      FAQS.map((faq) => faq.question),
      ["Is this real money?", "What is a pot?", "How do I invite my partner?", "How do I get back in on a new phone?", "I forgot my PIN."],
    );
    assert.equal(FAQS[4].answer, "Sign in with your access code, then set a new PIN in Settings.");
    assert.equal(FAQS[3].answer, "Sign in with your test email and PIN, or with the access code on your profile.");
  });

  it("the Change PIN and feedback sentences", () => {
    assert.deepEqual(
      [CHANGE_PIN_TEXT.currentLabel, CHANGE_PIN_TEXT.newLabel, CHANGE_PIN_TEXT.confirmLabel, CHANGE_PIN_TEXT.changed],
      ["Current PIN", "New PIN", "Confirm PIN", "PIN changed."],
    );
    assert.deepEqual(FEEDBACK_TEXT, {
      title: "Feedback and suggestions",
      label: "Tell us what you think",
      button: "Send feedback",
      sent: "Thanks. Your feedback has been sent.",
      empty: "Write your feedback first.",
      tooLong: "Feedback can be up to 1,000 characters.",
      limit: "You can send feedback 3 times a day. Please try again tomorrow.",
      failed: "We could not send your feedback right now. Please try again.",
    });
  });

  it("no em dashes, and no fake or demo", () => {
    for (const path of ["lib/settings-screen.ts", "lib/feedback-core.ts", "lib/change-pin-core.ts", "app/app/settings/page.tsx", "app/app/settings/pin/change-pin-form.tsx", "app/app/settings/feedback/feedback-form.tsx"]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});

describe("Change PIN: who may skip the current PIN", () => {
  it("only a session that began with the access code", () => {
    assert.equal(maySkipCurrentPin(person("access_code")), true);
    assert.equal(maySkipCurrentPin(person("pin")), false);
    assert.equal(maySkipCurrentPin(person(null)), false);
  });

  function deps() {
    const changed: Array<[string, string]> = [];
    const reset: string[] = [];
    let changeAnswer: PinCheck = { status: "ok" };
    let resetAnswer: ResetPinResult = "changed";
    const d: ChangePinDeps = {
      changePin: async (_person, current, next) => (changed.push([current, next]), changeAnswer),
      resetPin: async (_person, next) => (reset.push(next), resetAnswer),
    };
    return {
      d,
      changed,
      reset,
      answer(check: PinCheck) {
        changeAnswer = check;
      },
      resetWith(result: ResetPinResult) {
        resetAnswer = result;
      },
    };
  }

  it("an access-code session changes it without the current PIN, through reset", async () => {
    const s = deps();
    const state = await runChangePinAction(person("access_code"), form({ newPin: "4826", confirmPin: "4826" }), s.d);
    assert.deepEqual(state, { fields: {}, message: "PIN changed.", changed: true });
    assert.deepEqual(s.reset, ["4826"]);
    assert.equal(s.changed.length, 0);
  });

  it("an access-code session ignores a current PIN typed into the form", async () => {
    const s = deps();
    await runChangePinAction(person("access_code"), form({ currentPin: "1111", newPin: "4826", confirmPin: "4826" }), s.d);
    assert.equal(s.changed.length, 0);
    assert.deepEqual(s.reset, ["4826"]);
  });

  for (const began of ["pin", null] as const) {
    it(`a session that began with ${began ?? "no recorded start"} must give the current PIN`, async () => {
      const s = deps();
      const missing = await runChangePinAction(person(began), form({ newPin: "4826", confirmPin: "4826" }), s.d);
      assert.deepEqual(missing, { fields: { currentPin: PIN_TEXT.notFourDigits }, message: null, changed: false });
      assert.equal(s.reset.length + s.changed.length, 0);
      const given = await runChangePinAction(person(began), form({ currentPin: "5937", newPin: "4826", confirmPin: "4826" }), s.d);
      assert.deepEqual(given, { fields: {}, message: "PIN changed.", changed: true });
      assert.deepEqual(s.changed, [["5937", "4826"]]);
      assert.equal(s.reset.length, 0);
    });
  }

  it("a wrong current PIN shows the tries left under Current PIN; a lock shows the locked sentence", async () => {
    const s = deps();
    s.answer({ status: "wrong", triesLeft: 3 });
    assert.deepEqual(await runChangePinAction(person("pin"), form({ currentPin: "5937", newPin: "4826", confirmPin: "4826" }), s.d), {
      fields: { currentPin: "That PIN is not right. You have 3 tries left." },
      message: null,
      changed: false,
    });
    s.answer({ status: "locked" });
    assert.deepEqual(await runChangePinAction(person("pin"), form({ currentPin: "5937", newPin: "4826", confirmPin: "4826" }), s.d), {
      fields: {},
      message: PIN_TEXT.locked,
      changed: false,
    });
  });

  it("the new PIN's rules: 4 digits, not too easy, both boxes the same", async () => {
    const s = deps();
    for (const [values, field, sentence] of [
      [{ newPin: "12", confirmPin: "12" }, "newPin", PIN_TEXT.notFourDigits],
      [{ newPin: "1111", confirmPin: "1111" }, "newPin", PIN_TEXT.tooEasy],
      [{ newPin: "4826", confirmPin: "4827" }, "confirmPin", PIN_TEXT.noMatch],
    ] as const) {
      assert.deepEqual(await runChangePinAction(person("access_code"), form(values), s.d), { fields: { [field]: sentence }, message: null, changed: false });
    }
    assert.equal(s.reset.length, 0);
    assert.deepEqual(checkChangedPin("4826", "4826"), { ok: true, pin: "4826" });
  });

  it("a refused or failed reset, or no key, says try later and changes nothing", async () => {
    for (const result of ["not_allowed", "no_key", "unknown", "no_pin"] as const) {
      const s = deps();
      s.resetWith(result);
      assert.deepEqual(await runChangePinAction(person("access_code"), form({ newPin: "4826", confirmPin: "4826" }), s.d), {
        fields: {},
        message: PIN_TEXT.noKey,
        changed: false,
      });
    }
  });

  it("the state never holds a PIN", async () => {
    const s = deps();
    s.answer({ status: "wrong", triesLeft: 1 });
    const state = await runChangePinAction(person("pin"), form({ currentPin: "5937", newPin: "4826", confirmPin: "4826" }), s.d);
    assert.ok(!/5937|4826/.test(JSON.stringify(state)));
  });
});

describe("the PIN database calls", () => {
  it("change_pin is called with the hashes and the app's limits", async () => {
    const { rpc, calls } = rpcAnswering({ data: { status: "changed" }, error: null, status: 200 });
    assert.deepEqual(await changePinCall(CUSTOMER, HEX("a"), HEX("b"), rpc), { status: "ok" });
    assert.deepEqual(calls, [
      { name: "change_pin", args: { p_customer_id: CUSTOMER, p_current_pin_hash: HEX("a"), p_new_pin_hash: HEX("b"), p_max_wrong: 5, p_lock_minutes: 30 } },
    ]);
  });

  it("reset_pin_with_access_code is called with the session token's fingerprint", async () => {
    const { rpc, calls } = rpcAnswering({ data: { status: "changed" }, error: null, status: 200 });
    assert.equal(await resetPinCall(CUSTOMER, HEX("c"), HEX("b"), rpc), "changed");
    assert.deepEqual(calls, [{ name: "reset_pin_with_access_code", args: { p_customer_id: CUSTOMER, p_token_hash: HEX("c"), p_new_pin_hash: HEX("b") } }]);
  });

  it("reset answers: no_pin, not_allowed, and anything else unknown", async () => {
    assert.equal(await resetPinCall(CUSTOMER, HEX("c"), HEX("b"), rpcAnswering({ data: { status: "no_pin" }, error: null }).rpc), "no_pin");
    assert.equal(
      await resetPinCall(CUSTOMER, HEX("c"), HEX("b"), rpcAnswering({ data: null, error: { message: "not_allowed: This session must give the current PIN to change it." } }).rpc),
      "not_allowed",
    );
    assert.equal(await resetPinCall(CUSTOMER, HEX("c"), HEX("b"), rpcAnswering({ data: { status: "ok" }, error: null }).rpc), "unknown");
    assert.equal(
      await resetPinCall(CUSTOMER, HEX("c"), HEX("b"), rpcAnswering(() => {
        throw new Error("down");
      }).rpc),
      "unknown",
    );
    const { rpc, calls } = rpcAnswering({ data: { status: "changed" }, error: null });
    assert.equal(await resetPinCall("not-an-id", HEX("c"), HEX("b"), rpc), "unknown");
    assert.equal(await resetPinCall(CUSTOMER, "short", HEX("b"), rpc), "unknown");
    assert.equal(calls.length, 0);
  });
});

describe("feedback", () => {
  it("is trimmed, and must have text and at most 1,000 characters as the database counts them", () => {
    assert.deepEqual(checkFeedback("  Lovely pots.  "), { ok: true, body: "Lovely pots." });
    assert.deepEqual(checkFeedback("   "), { ok: false, message: FEEDBACK_TEXT.empty });
    assert.deepEqual(checkFeedback(null), { ok: false, message: FEEDBACK_TEXT.empty });
    assert.deepEqual(checkFeedback("ọ".repeat(1000)), { ok: true, body: "ọ".repeat(1000) });
    assert.deepEqual(checkFeedback("a".repeat(1001)), { ok: false, message: FEEDBACK_TEXT.tooLong });
    assert.equal(characterCount("😀😀"), 2);
    assert.equal(checkFeedback("😀".repeat(1000)).ok, true);
  });

  it("submit_feedback is called with the person, the message and the daily limit of 3", async () => {
    const { rpc, calls } = rpcAnswering({ data: { status: "sent" }, error: null, status: 200 });
    assert.equal(await submitFeedbackCall(CUSTOMER, "Lovely pots.", rpc), "sent");
    assert.deepEqual(calls, [{ name: "submit_feedback", args: { p_customer_id: CUSTOMER, p_body: "Lovely pots.", p_max_per_day: 3 } }]);
  });

  it("reads every answer", async () => {
    const answers: Array<[RpcAnswer, FeedbackResult]> = [
      [{ data: { status: "limit" }, error: null }, "limit"],
      [{ data: null, error: { message: "feedback_empty: The message has no text." } }, "empty"],
      [{ data: null, error: { message: "feedback_too_long: The message is over 1,000 characters." } }, "too_long"],
      [{ data: null, error: { message: "not_member: x" } }, "unknown"],
      [{ data: { status: "ok" }, error: null }, "unknown"],
    ];
    for (const [answer, expected] of answers) {
      assert.equal(await submitFeedbackCall(CUSTOMER, "x", rpcAnswering(answer).rpc), expected);
    }
    assert.equal(await submitFeedbackCall("x", "x", rpcAnswering({ data: { status: "sent" }, error: null }).rpc), "unknown");
  });

  it("the action: each outcome is one fixed sentence, never the message", async () => {
    const sent: string[] = [];
    const run = (text: string, result: FeedbackResult | "throws") =>
      runFeedbackAction(CUSTOMER, form({ feedback: text }), async (_id, body) => {
        sent.push(body);
        if (result === "throws") {
          throw new Error("x");
        }
        return result;
      });
    assert.deepEqual(await run(" Great app ", "sent"), { status: "sent", message: FEEDBACK_TEXT.sent });
    assert.deepEqual(sent, ["Great app"]);
    assert.deepEqual(await run("Great app", "limit"), { status: "refused", message: FEEDBACK_TEXT.limit });
    assert.deepEqual(await run("Great app", "unknown"), { status: "refused", message: FEEDBACK_TEXT.failed });
    assert.deepEqual(await run("Great app", "throws"), { status: "refused", message: FEEDBACK_TEXT.failed });
    const before = sent.length;
    assert.deepEqual(await run("  ", "sent"), { status: "refused", message: FEEDBACK_TEXT.empty });
    assert.equal(sent.length, before);
  });

  it("reads only the feedback field; the customer comes from the session", () => {
    const core = code(read("lib/feedback-core.ts"));
    assert.deepEqual([...core.matchAll(/form\.get\("(\w+)"\)/g)].map((m) => m[1]), ["feedback"]);
    const action = code(read("app/app/settings/feedback/actions.ts"));
    assert.match(action, /return runFeedbackAction\(person\.customerId, form, submitFeedback\);/);
  });
});

describe("the migration", () => {
  const MIGRATION = read("supabase/migrations/20261214170000_settings_and_feedback.sql");
  const GRANTS = read("supabase/migrations/20261214170100_settings_and_feedback_grants.sql");
  const fn = (name: string) => {
    const start = MIGRATION.indexOf(`create function public.${name}(`);
    return MIGRATION.slice(start, MIGRATION.indexOf("\n$$;", start));
  };

  it("reset: only a live session of this person that began with the access code", () => {
    const reset = fn("reset_pin_with_access_code");
    for (const rule of [
      "where s.token_hash = p_token_hash",
      "and s.customer_id = p_customer_id",
      "and s.ended_at is null",
      "and now() < s.idle_expires_at",
      "and now() < s.absolute_expires_at",
      "and s.signed_in_with = 'access_code'",
      "raise exception 'not_allowed:",
      "for update;",
      "set pin_hash = p_new_pin_hash, set_at = now(), wrong_count = 0, locked_until = null",
    ]) {
      assert.ok(reset.includes(rule), rule);
    }
  });

  it("feedback: up to 1,000 characters, the household from the person, 3 a Lagos day under a lock", () => {
    assert.match(MIGRATION, /check \(char_length\(body\) between 1 and 1000 and btrim\(body\) <> ''\)/);
    const submit = fn("submit_feedback");
    assert.match(submit, /^create function public\.submit_feedback\(\n  p_customer_id uuid,\n  p_body text,\n  p_max_per_day integer\n\)/);
    assert.doesNotMatch(submit, /p_household/);
    assert.ok(submit.includes("from public.household_members m\n  where m.customer_id = p_customer_id;"));
    const lock = submit.indexOf("pg_advisory_xact_lock(42073");
    assert.ok(lock > 0 && lock < submit.indexOf("select count(*)") && lock < submit.indexOf("insert into public.feedback"));
    assert.match(submit, /at time zone 'Africa\/Lagos'/);
    assert.match(submit, /return jsonb_build_object\('status', 'limit'\);/);
  });

  it("grants: the functions for the service role only, the table for nobody", () => {
    assert.ok(GRANTS.includes("revoke all on table public.feedback from public, anon, authenticated;"));
    assert.ok(GRANTS.includes("revoke all on table public.feedback from service_role;"));
    for (const sig of ["public.reset_pin_with_access_code(uuid, text, text)", "public.submit_feedback(uuid, text, integer)"]) {
      assert.ok(GRANTS.includes(`revoke execute on function ${sig}\n  from public, anon, authenticated;`), sig);
      assert.ok(GRANTS.includes(`grant execute on function ${sig}\n  to service_role;`), sig);
    }
  });

  it("no fake or demo wording and no em dash", () => {
    for (const text of [MIGRATION, GRANTS, read("supabase/tests/settings_and_feedback_tests.sql")]) {
      assert.doesNotMatch(text, /\bfake\b|\bdemo\b|—/i);
    }
  });
});

describe("the SQL test file", () => {
  const SQL = read("supabase/tests/settings_and_feedback_tests.sql");

  it("runs in one transaction and expects 15 results", () => {
    assert.match(SQL, /^begin;$/m);
    assert.match(SQL, /15 expected\)/);
    assert.match(SQL, /v_total = 15/);
    for (const name of ["1", "2", "3", "4", "5", "6", "7", "8a", "8b", "9", "10", "11", "12", "13", "14"]) {
      assert.ok(SQL.includes(`'${name}. `), `test ${name}`);
    }
  });

  it("checks a PIN session, a sign-up session and an access-code session", () => {
    assert.match(SQL, /'2\. reset: a session begun with the PIN is refused'/);
    assert.match(SQL, /'3\. reset: a session with no recorded start \(sign-up\) is refused'/);
    assert.match(SQL, /'1\. reset: a session begun with the access code sets a new PIN/);
    assert.doesNotMatch(SQL, /Adeyemi/);
  });
});

describe("the pages and actions", () => {
  it("the Profile gear opens Settings", () => {
    const profile = read("app/app/profile/page.tsx");
    assert.match(profile, /<a href="\/app\/settings" className=\{styles\.gear\} aria-label="Settings">\s*<GearIcon \/>/);
  });

  it("every new page calls requirePin() after connection()", () => {
    for (const path of ["app/app/settings/page.tsx", "app/app/settings/pin/page.tsx", "app/app/settings/help/page.tsx", "app/app/settings/feedback/page.tsx"]) {
      const source = code(read(path));
      const connection = source.indexOf("await connection();");
      const pin = source.indexOf("await requirePin();") >= 0 ? source.indexOf("await requirePin();") : source.indexOf("= await requirePin();");
      assert.ok(connection > 0 && pin > connection, path);
      assert.doesNotMatch(source, /requireSession/, path);
    }
  });

  it("every new action calls requirePin() first, and is a server action", () => {
    for (const path of ["app/app/settings/pin/actions.ts", "app/app/settings/feedback/actions.ts"]) {
      const source = read(path);
      assert.match(source, /^"use server";/, path);
      const body = code(source);
      assert.match(body, /export async function \w+\([^)]*\)[^{]*\{\s*await requirePin\(\);/, path);
      assert.doesNotMatch(body, /\btry\b/, path);
    }
  });

  it("Change PIN asks for the current PIN unless the session began with the access code", () => {
    const page = read("app/app/settings/pin/page.tsx");
    assert.match(page, /<ChangePinForm askCurrent=\{!maySkipCurrentPin\(person\)\} \/>/);
    const formSource = read("app/app/settings/pin/change-pin-form.tsx");
    assert.match(formSource, /\{askCurrent \? \(\s*<PinBox id="currentPin"/);
    assert.equal((formSource.match(/type="password"/g) ?? []).length, 1);
    assert.match(read("app/app/settings/pin/actions.ts"), /runChangePinAction\(person, form, \{ changePin: changeMyPin, resetPin: resetMyPin \}\)/);
  });

  it("the reset takes the token's fingerprint from this browser's cookie, never from a form", () => {
    const pin = code(read("lib/pin.ts"));
    assert.match(pin, /const tokenHash = await getMySessionTokenHash\(\);/);
    const session = code(read("lib/session.ts"));
    assert.match(session, /return typeof token === "string" && token !== "" \? sessionTokenFingerprint\(token\) : null;/);
  });

  it("the Coming soon rows lead nowhere", () => {
    const page = read("app/app/settings/page.tsx");
    assert.match(page, /row\.href !== null \? \(\s*<a href=\{row\.href\}/);
    assert.match(page, /<span className=\{styles\.soon\}>\{COMING_SOON\}<\/span>/);
  });
});
