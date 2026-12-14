// Tests for identity step 2, the 4-digit PIN: the rules and sentences
// (lib/pin-core.ts), the hashing (lib/pin-hash.ts), the PIN key, Set your
// PIN (lib/set-pin-core.ts), the PIN on Send's Confirm, the PIN gate on
// every /app page and action, and source checks on migration 2.
//
// Run with: npm test

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { describe, it } from "node:test";

import type { Rpc, SessionPerson } from "./auth-db-core.ts";
import {
  afterPinPath,
  checkNewPin,
  checkPinCall,
  isWeakPin,
  PIN_LIMITS,
  PIN_TEXT,
  pinCheckSentence,
  readPin,
  readPinCheck,
  readPinNext,
  setPinCall,
  setPinPath,
  wrongPinSentence,
} from "./pin-core.ts";
import { hashPin, pinSalt } from "./pin-hash.ts";
import { readPinHashKey } from "./secrets-core.ts";
import { INITIAL_SET_PIN_STATE, runSetPinAction, type SetPinDeps } from "./set-pin-core.ts";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const CUSTOMER = "c1111111-1111-4111-8111-111111111111";
const HASH = "a".repeat(64);
const EMAIL = "ada.okafor.1234@familyfi.test";

const PERSON: SessionPerson = {
  customerId: CUSTOMER,
  householdId: "a2222222-2222-4222-8222-222222222222",
  householdName: "Okafor household",
  fullName: "Ada Okafor",
  role: "wife",
  testEmail: EMAIL,
  hasPin: false,
  signedInWith: null,
};

function standIn(answer: unknown) {
  const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
  const rpc: Rpc = async (name, args) => {
    calls.push({ name, args });
    if (answer === "throw") {
      throw new Error("down");
    }
    return answer as Awaited<ReturnType<Rpc>>;
  };
  return { rpc, calls };
}

describe("the PIN rules", () => {
  it("a PIN is exactly 4 digits 0 to 9, nothing trimmed", () => {
    assert.equal(readPin("2580"), "2580");
    assert.equal(readPin("0007"), "0007");
    for (const bad of ["", "258", "25801", " 2580", "2580 ", "25a0", "٢٥٨٠", 2580, null, undefined]) {
      assert.equal(readPin(bad), null, String(bad));
    }
  });

  it("1234 and four of the same digit are too easy; others are fine", () => {
    for (const weak of ["1234", "0000", "1111", "9999"]) {
      assert.equal(isWeakPin(weak), true, weak);
    }
    for (const fine of ["2580", "1235", "4321", "0001"]) {
      assert.equal(isWeakPin(fine), false, fine);
    }
  });

  it("a new PIN: the format, then too easy, then the two boxes, each with its sentence", () => {
    assert.deepEqual(checkNewPin("25", "25"), { ok: false, field: "pin", message: "Your PIN must be exactly 4 digits." });
    assert.deepEqual(checkNewPin("1234", "1234"), { ok: false, field: "pin", message: "That PIN is too easy to guess. Choose another." });
    assert.deepEqual(checkNewPin("2580", "2581"), { ok: false, field: "confirmPin", message: "The two PINs don't match." });
    assert.deepEqual(checkNewPin("2580", "2580"), { ok: true, pin: "2580" });
  });

  it("the approved sentences, word for word", () => {
    assert.equal(PIN_TEXT.setTitle, "Set your PIN");
    assert.equal(PIN_TEXT.setLead, "Choose 4 digits. You'll use them to sign in and to send money.");
    assert.equal(PIN_TEXT.confirmLabel, "Confirm PIN");
    assert.equal(PIN_TEXT.setButton, "Set PIN");
    assert.equal(PIN_TEXT.sendLabel, "Enter your PIN to send");
    assert.equal(PIN_TEXT.locked, "PIN entry is locked for 30 minutes after 5 wrong tries.");
    assert.equal(PIN_TEXT.noKey, "PINs can't be checked right now. Please try again later.");
    assert.equal(wrongPinSentence(4), "That PIN is not right. You have 4 tries left.");
    assert.equal(wrongPinSentence(1), "That PIN is not right. You have 1 try left.");
    assert.deepEqual(PIN_LIMITS, { maxWrong: 5, lockMinutes: 30 });
  });

  it("Set your PIN's next step is a fixed word only", () => {
    assert.equal(readPinNext("welcome"), "welcome");
    for (const other of ["app", "/evil", "https://x", undefined, ["welcome"]]) {
      assert.equal(readPinNext(other), "app");
    }
    assert.equal(setPinPath("welcome"), "/set-pin?then=welcome");
    assert.equal(setPinPath("app"), "/set-pin");
    assert.equal(afterPinPath("welcome"), "/welcome");
    assert.equal(afterPinPath("app"), "/app");
  });
});

describe("the database calls", () => {
  it("set_pin sends only the customer and the hash", async () => {
    const { rpc, calls } = standIn({ data: { status: "set" }, error: null, status: 200 });
    assert.equal(await setPinCall(CUSTOMER, HASH, rpc), "set");
    assert.deepEqual(calls, [{ name: "set_pin", args: { p_customer_id: CUSTOMER, p_pin_hash: HASH } }]);
  });

  it("set_pin: already set, refused, odd answers and failures", async () => {
    assert.equal(await setPinCall(CUSTOMER, HASH, standIn({ data: null, error: { message: "pin_already_set: x" }, status: 409 }).rpc), "already_set");
    assert.equal(await setPinCall(CUSTOMER, HASH, standIn({ data: null, error: { message: "not_member: x" }, status: 403 }).rpc), "unknown");
    assert.equal(await setPinCall(CUSTOMER, HASH, standIn({ data: { status: "yes" }, error: null, status: 200 }).rpc), "unknown");
    assert.equal(await setPinCall(CUSTOMER, HASH, standIn("throw").rpc), "unknown");
    const { rpc, calls } = standIn({ data: { status: "set" }, error: null, status: 200 });
    assert.equal(await setPinCall(CUSTOMER, "2580", rpc), "unknown");
    assert.equal(await setPinCall("x", HASH, rpc), "unknown");
    assert.equal(calls.length, 0);
  });

  it("check_pin sends the app's limits, and its answers are read field by field", async () => {
    const { rpc, calls } = standIn({ data: { status: "wrong", tries_left: 3 }, error: null, status: 200 });
    assert.deepEqual(await checkPinCall(CUSTOMER, HASH, rpc), { status: "wrong", triesLeft: 3 });
    assert.deepEqual(calls, [{ name: "check_pin", args: { p_customer_id: CUSTOMER, p_pin_hash: HASH, p_max_wrong: 5, p_lock_minutes: 30 } }]);
    assert.deepEqual(readPinCheck({ status: "ok" }), { status: "ok" });
    assert.deepEqual(readPinCheck({ status: "changed" }), { status: "ok" });
    assert.deepEqual(readPinCheck({ status: "locked" }), { status: "locked" });
    assert.deepEqual(readPinCheck({ status: "no_pin" }), { status: "no_pin" });
    for (const odd of [null, [], { status: "wrong" }, { status: "wrong", tries_left: 0 }, { status: "wrong", tries_left: 5 }, { status: "wrong", tries_left: "3" }, { status: "yes" }]) {
      assert.deepEqual(readPinCheck(odd), { status: "unknown" }, JSON.stringify(odd));
    }
    assert.deepEqual(await checkPinCall(CUSTOMER, HASH, standIn("throw").rpc), { status: "unknown" });
    assert.deepEqual(await checkPinCall(CUSTOMER, HASH, standIn({ data: null, error: { message: "bad_request: x" }, status: 400 }).rpc), { status: "unknown" });
  });

  it("each outcome's sentence; ok and no_pin have none", () => {
    assert.equal(pinCheckSentence({ status: "ok" }, "u"), null);
    assert.equal(pinCheckSentence({ status: "no_pin" }, "u"), null);
    assert.equal(pinCheckSentence({ status: "wrong", triesLeft: 2 }, "u"), "That PIN is not right. You have 2 tries left.");
    assert.equal(pinCheckSentence({ status: "locked" }, "u"), PIN_TEXT.locked);
    assert.equal(pinCheckSentence({ status: "no_key" }, "u"), PIN_TEXT.noKey);
    assert.equal(pinCheckSentence({ status: "unknown" }, "u"), "u");
  });
});

describe("hashing and the PIN key", () => {
  const KEY = randomBytes(32);

  it("gives 64 hexadecimal characters, the same each time", async () => {
    const first = await hashPin("2580", EMAIL, KEY);
    assert.match(first, /^[0-9a-f]{64}$/);
    assert.equal(await hashPin("2580", EMAIL, KEY), first);
    assert.ok(!first.includes("2580"));
  });

  it("differs for another PIN, another person and another key", async () => {
    const base = await hashPin("2580", EMAIL, KEY);
    assert.notEqual(await hashPin("2581", EMAIL, KEY), base);
    assert.notEqual(await hashPin("2580", "tunde.okafor.5678@familyfi.test", KEY), base);
    assert.notEqual(await hashPin("2580", EMAIL, randomBytes(32)), base);
  });

  it("the salt is HMAC of the email under the key, so it needs no database", () => {
    assert.equal(pinSalt(EMAIL, KEY).length, 32);
    assert.deepEqual(pinSalt(EMAIL.toUpperCase(), KEY), pinSalt(EMAIL, KEY));
  });

  it("PIN_HASH_KEY must be exactly 64 hexadecimal characters, or null", () => {
    const hex = randomBytes(32).toString("hex");
    assert.deepEqual(readPinHashKey({ PIN_HASH_KEY: hex }), Buffer.from(hex, "hex"));
    for (const bad of [undefined, "", "abc", hex.slice(1), `${hex}0`, "z".repeat(64)]) {
      assert.equal(readPinHashKey({ PIN_HASH_KEY: bad }), null);
    }
  });
});

describe("Set your PIN: the action's steps", () => {
  function deps(person: SessionPerson | null, result: Awaited<ReturnType<SetPinDeps["setPin"]>> | "throw" = "set") {
    const seen: string[] = [];
    const value: SetPinDeps = {
      getSession: async () => person,
      setPin: async (_person, pin) => {
        seen.push(pin);
        if (result === "throw") {
          throw new Error("down");
        }
        return result;
      },
    };
    return { value, seen };
  }
  const form = (fields: Record<string, string>) => ({ get: (name: string) => fields[name] ?? null });

  it("no session: /sign-in, and nothing set", async () => {
    const d = deps(null);
    assert.deepEqual(await runSetPinAction(form({ pin: "2580", confirmPin: "2580" }), d.value), { redirectTo: "/sign-in" });
    assert.equal(d.seen.length, 0);
  });

  it("a person who already has a PIN goes straight on, and nothing is set", async () => {
    const d = deps({ ...PERSON, hasPin: true });
    assert.deepEqual(await runSetPinAction(form({ then: "welcome", pin: "2580", confirmPin: "2580" }), d.value), { redirectTo: "/welcome" });
    assert.equal(d.seen.length, 0);
  });

  it("a PIN problem comes back on its field, with no PIN in the state", async () => {
    const d = deps(PERSON);
    const outcome = await runSetPinAction(form({ pin: "1234", confirmPin: "1234" }), d.value);
    assert.deepEqual(outcome, { fields: { pin: PIN_TEXT.tooEasy }, message: null });
    assert.ok(!JSON.stringify(outcome).includes("1234"));
    assert.equal(d.seen.length, 0);
  });

  it("set (or already set at the same moment): on to the next step", async () => {
    assert.deepEqual(await runSetPinAction(form({ then: "welcome", pin: "2580", confirmPin: "2580" }), deps(PERSON).value), { redirectTo: "/welcome" });
    assert.deepEqual(await runSetPinAction(form({ pin: "2580", confirmPin: "2580" }), deps(PERSON, "already_set").value), { redirectTo: "/app" });
    assert.deepEqual(await runSetPinAction(form({ then: "/evil", pin: "2580", confirmPin: "2580" }), deps(PERSON).value), { redirectTo: "/app" });
  });

  it("no key, no answer or a throw: the plain sentence, and no PIN in the state", async () => {
    for (const result of ["no_key", "unknown", "throw"] as const) {
      const outcome = await runSetPinAction(form({ pin: "2580", confirmPin: "2580" }), deps(PERSON, result).value);
      assert.deepEqual(outcome, { fields: {}, message: PIN_TEXT.noKey });
    }
    assert.deepEqual(INITIAL_SET_PIN_STATE, { fields: {}, message: null });
  });
});

describe("the PIN gate on every /app page and action", () => {
  function files(folder: string, name: string): string[] {
    const found: string[] = [];
    for (const entry of readdirSync(new URL(`../${folder}`, import.meta.url))) {
      const path = `${folder}${entry}`;
      if (statSync(new URL(`../${path}`, import.meta.url)).isDirectory()) {
        found.push(...files(`${path}/`, name));
      } else if (entry === name) {
        found.push(path);
      }
    }
    return found;
  }

  it("every /app page calls requirePin(), never requireSession()", () => {
    const pages = files("app/app/", "page.tsx");
    assert.equal(pages.length, 19);
    for (const path of pages) {
      const source = read(path);
      assert.match(source, /await requirePin\(\);/, path);
      assert.doesNotMatch(source, /requireSession/, path);
    }
  });

  it("every exported /app action calls requirePin() first", () => {
    const actions = files("app/app/", "actions.ts");
    assert.equal(actions.length, 10);
    let count = 0;
    for (const path of actions) {
      const source = read(path).replace(/^\s*\/\/.*$/gm, "");
      for (const match of source.matchAll(/export async function \w+\([^)]*\)[^{]*\{\s*([^\n]*)/g)) {
        count += 1;
        assert.equal(match[1].trim(), "await requirePin();", `${path}: ${match[0].slice(0, 60)}`);
      }
    }
    assert.equal(count, 12);
  });

  it("the success page needs a PIN too, and sign-up and Join go to Set your PIN first", () => {
    assert.match(read("app/welcome/page.tsx"), /await requirePin\("welcome"\);/);
    assert.match(read("lib/signup-action-core.ts"), /return \{ redirectTo: "\/set-pin\?then=welcome" \};/);
    assert.match(read("lib/join-action-core.ts"), /return \{ redirectTo: "\/set-pin\?then=welcome" \};/);
  });

  it("requirePin sends no session to /sign-in and no PIN to Set your PIN", () => {
    const session = read("lib/session.ts");
    assert.match(session, /export async function requirePin\(next: PinNext = "app"\): Promise<SessionPerson> \{\s*const person = await requireSession\(\);\s*if \(!person\.hasPin\) \{\s*redirect\(setPinPath\(next\)\);/);
  });

  it("Set your PIN sits outside /app, needs a session, and goes on if a PIN exists", () => {
    const page = read("app/set-pin/page.tsx");
    assert.match(page, /const person = await requireSession\(\);/);
    assert.match(page, /if \(person\.hasPin\) \{\s*redirect\(afterPinPath\(next\)\);/);
    const form = read("app/set-pin/set-pin-form.tsx");
    assert.equal((form.match(/type="password"/g) ?? []).length, 2);
    assert.match(form, /inputMode="numeric"/);
    assert.match(read("app/set-pin/actions.ts"), /^"use server";/);
  });
});

describe("the PIN on Send's Confirm", () => {
  it("the Confirm form asks for it, as a password box, and never fills it in", () => {
    const form = read("app/app/pay/send/send-form.tsx");
    assert.match(form, /\{PIN_TEXT\.sendLabel\}/);
    assert.match(form, /<input\s+id="send-pin"\s+name="pin"\s+type="password"\s+inputMode="numeric"/);
    assert.doesNotMatch(form, /name="pin"[^>]*value=/);
  });

  it("the server checks it after the key and before the accounts are read or anything is sent", () => {
    const core = read("lib/send-core.ts").replace(/^\s*\/\/.*$/gm, "");
    const run = core.slice(core.indexOf("export async function runSend"));
    const key = run.indexOf("readSendKey(");
    const pin = run.indexOf("deps.checkPin(");
    assert.ok(key > 0 && key < pin && pin < run.indexOf("deps.loadAccounts(") && pin < run.indexOf("attemptSend("));
    assert.match(read("lib/sends.ts"), /checkPin: checkMyPin,/);
  });
});

describe("the PIN is never logged, returned or put in an address", () => {
  it("no PIN file logs anything but fixed lines", () => {
    for (const path of ["lib/pin-core.ts", "lib/pin-hash.ts", "lib/set-pin-core.ts", "app/set-pin/actions.ts", "app/set-pin/page.tsx", "app/set-pin/set-pin-form.tsx"]) {
      assert.doesNotMatch(read(path), /\bconsole\./, path);
    }
    const logs = [...read("lib/pin.ts").matchAll(/console\.error\(([^)]*)\)/g)].map((match) => match[1]);
    assert.deepEqual(logs, ['"PIN: the server setting PIN_HASH_KEY is missing or not in the expected form."']);
  });

  it("lib/pin.ts is server-only and is the only place the key is read", () => {
    assert.match(read("lib/pin.ts"), /^\/\/[\s\S]*?import "server-only";/);
    assert.match(read("lib/secrets.ts"), /readPinHashKey\(\{ PIN_HASH_KEY: process\.env\.PIN_HASH_KEY \}\)/);
  });
});

describe("migration 2: the PIN", () => {
  const sql = read("supabase/migrations/20261214140000_pins.sql").replace(/--.*$/gm, "");
  const grants = read("supabase/migrations/20261214140100_pins_grants.sql").replace(/--.*$/gm, "");
  const tests = read("supabase/tests/pin_tests.sql");

  it("the table holds a hash, the count and the lock, never a PIN", () => {
    assert.match(sql, /create table public\.customer_pins \(\s*customer_id uuid primary key references public\.customers \(id\),\s*pin_hash text not null,/);
    assert.match(sql, /check \(pin_hash ~ '\^\[0-9a-f\]\{64\}\$'\)/);
    assert.match(sql, /alter table public\.customer_pins enable row level security;/);
    assert.doesNotMatch(sql, /\bpin text\b|p_pin text/);
  });

  it("check_pin locks the row, refuses while locked, and locks after the most wrong tries", () => {
    const check = sql.slice(sql.indexOf("create function public.check_pin"), sql.indexOf("create function public.change_pin"));
    assert.match(check, /where p\.customer_id = p_customer_id\s+for update;/);
    assert.ok(check.indexOf("v_pin.locked_until > now()") < check.indexOf("v_pin.pin_hash = p_pin_hash"));
    assert.match(check, /if v_wrong >= p_max_wrong then/);
    assert.match(check, /locked_until = now\(\) \+ make_interval\(mins => p_lock_minutes\)/);
  });

  it("change_pin uses check_pin, so it shares the count and the lock", () => {
    assert.match(sql, /v_check := public\.check_pin\(p_customer_id, p_current_pin_hash, p_max_wrong, p_lock_minutes\);/);
  });

  it("get_session adds only test_email and has_pin", () => {
    assert.match(sql, /'test_email', v_test_email,\s*'has_pin', exists \(select 1 from public\.customer_pins p where p\.customer_id = v_customer_id\)/);
  });

  it("grants: functions for the service role only; the table for nobody", () => {
    assert.match(grants, /revoke all on table public\.customer_pins from public, anon, authenticated;/);
    assert.match(grants, /revoke all on table public\.customer_pins from service_role;/);
    assert.doesNotMatch(grants, /grant [a-z, ]+ on table public\.customer_pins/);
    for (const signature of ["set_pin(uuid, text)", "check_pin(uuid, text, integer, integer)", "change_pin(uuid, text, text, integer, integer)"]) {
      assert.ok(grants.includes(`revoke execute on function public.${signature} from public, anon, authenticated;`), signature);
      assert.ok(grants.includes(`grant execute on function public.${signature} to service_role;`), signature);
    }
  });

  it("its test file is one transaction with 18 numbered tests and the report", () => {
    assert.match(tests, /^begin;$/m);
    const numbers = new Set([...tests.matchAll(/(?:record|refusal)\('([0-9]+)\. /g)].map((match) => Number(match[1])));
    assert.deepEqual([...numbers].sort((a, b) => a - b), Array.from({ length: 18 }, (_, index) => index + 1));
    assert.ok(tests.includes("18 expected). Nothing was saved."));
    assert.ok(tests.includes("v_total = 18 then 'ALL PASSED'"));
  });

  it("no em dash, fake or demo in the new files", () => {
    for (const path of [
      "supabase/migrations/20261214140000_pins.sql",
      "supabase/migrations/20261214140100_pins_grants.sql",
      "supabase/tests/pin_tests.sql",
      "lib/pin-core.ts",
      "lib/pin-hash.ts",
      "lib/pin.ts",
      "lib/set-pin-core.ts",
      "app/set-pin/page.tsx",
      "app/set-pin/set-pin-form.tsx",
      "app/set-pin/page.module.css",
    ]) {
      assert.doesNotMatch(read(path), /—|\bfake\b|\bdemo\b/i, path);
    }
  });
});
