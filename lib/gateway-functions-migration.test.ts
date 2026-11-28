// Source checks on the Slice 7 payment company functions migration (step
// 7a), its grants and its real-database checks, in the same style as the
// other migration checks.
//
// Run with:  npm test
//
// This does not run the SQL. It reads the files and fails if a rule the
// plan depends on has gone missing. One check fills in the message text
// the database builds and gives it to the webhook's own reader.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

import { readWebhookMessage } from "./payments-webhook-core.ts";

const read = (path: string) => readFileSync(new URL(`../supabase/${path}`, import.meta.url), "utf8");
const SQL = read("migrations/20261128150000_gateway_functions.sql");
const GRANTS = read("migrations/20261128150100_gateway_functions_grants.sql");
const TESTS = read("tests/gateway_tests.sql");
const stripComments = (text: string) => text.replace(/--.*$/gm, "");
const CODE = stripComments(SQL);
const GRANTS_CODE = stripComments(GRANTS);
const flat = (text: string) => text.replace(/\s+/g, " ").replace(/\( /g, "(").replace(/ \)/g, ")");

const FUNCTIONS: Record<string, string> = {
  gw_create_payment: "text, text, bigint, text",
  gw_get_checkout: "text",
  gw_get_payment: "uuid",
  gw_complete_payment: "text, text, text",
  gw_get_event: "text",
  gw_record_delivery: "text, integer",
};

// Every FamilyFi table. None of the six may name one.
const FAMILYFI_TABLES = [
  "households", "customers", "household_members", "household_invites", "accounts", "account_numbers",
  "transactions", "entries", "sessions", "access_codes", "auth_attempts",
  "payment_intents", "payment_webhook_events", "payment_webhook_rejections",
];

function bodyOf(name: string): string {
  const start = CODE.indexOf(`create function public.${name}(`);
  const end = CODE.indexOf("$$;", start);
  assert.ok(start !== -1 && end > start, `${name} body not found`);
  return CODE.slice(start, end);
}

// The body with its quoted text taken out, so a sentence never looks like
// code.
const withoutStrings = (text: string) => text.replace(/'(?:[^']|'')*'/g, "''");

describe("the payment company functions migration", () => {
  it("creates exactly the six functions, and changes nothing else", () => {
    const created = [...CODE.matchAll(/create function public\.([a-z_]+)\(/g)].map((m) => m[1]).sort();
    assert.deepEqual(created, Object.keys(FUNCTIONS).sort());
    assert.ok(!/create or replace|alter (function|table)|drop |create table|create trigger|create view/i.test(CODE));
  });

  for (const name of Object.keys(FUNCTIONS)) {
    it(`${name}: security definer with an empty search_path`, () => {
      assert.match(bodyOf(name), /security definer\s+set search_path = ''/);
    });

    it(`${name}: names only gw_ tables, always as public.<name>`, () => {
      const body = withoutStrings(bodyOf(name));
      for (const match of body.matchAll(/\bpublic\.([a-z_]+)/g)) {
        assert.ok(match[1].startsWith("gw_"), `public.${match[1]}`);
      }
      for (const match of body.matchAll(/\b(from|into|update|join)\s+([a-z_."]+)/gi)) {
        if (/^v_/.test(match[2])) continue; // "into v_payment": a variable
        if (match[2] === "now") continue; // "extract(epoch from now())": the time
        assert.ok(match[2].startsWith("public.gw_"), `${match[1]} ${match[2]}`);
      }
      for (const table of FAMILYFI_TABLES) {
        assert.ok(!new RegExp(`\\b${table}\\b`).test(body), `${name} names ${table}`);
      }
    });

    it(`${name}: uses no advisory lock`, () => {
      assert.ok(!/advisory/i.test(bodyOf(name)));
    });
  }

  it("the whole file names no FamilyFi table and takes no advisory lock", () => {
    const code = withoutStrings(CODE);
    for (const table of FAMILYFI_TABLES) {
      assert.ok(!new RegExp(`\\bpublic\\.${table}\\b`).test(code), table);
    }
    assert.ok(!/pg_advisory|advisory_xact/i.test(code));
  });

  it("the three readers are stable and write nothing", () => {
    for (const name of ["gw_get_checkout", "gw_get_payment", "gw_get_event"]) {
      const body = bodyOf(name);
      assert.match(body, /\bstable\b/, name);
      assert.ok(!/\b(insert|update|delete|truncate)\b/i.test(withoutStrings(body)), name);
    }
  });

  it("each function checks its own values before it reads a table", () => {
    const checks: Record<string, RegExp[]> = {
      gw_create_payment: [
        /p_checkout_token is null or p_checkout_token !~ '\^ct_\[0-9ABCDEFGHJKMNPQRSTVWXYZ\]\{26\}\$'/,
        /p_merchant_reference is null or p_merchant_reference !~ '\^\[A-Za-z0-9_-\]\{1,64\}\$'/,
        /p_amount_kobo is null or p_amount_kobo < 1 or p_amount_kobo > 100000000/,
        /p_currency is null or p_currency <> 'NGN'/,
      ],
      gw_get_checkout: [/p_checkout_token is null or p_checkout_token !~ '\^ct_/],
      gw_complete_payment: [
        /p_checkout_token is null or p_checkout_token !~ '\^ct_/,
        /p_outcome is null or p_outcome not in \('succeeded', 'failed', 'abandoned'\)/,
        /p_outcome = 'abandoned' and p_event_id is not null/,
        /p_event_id is null or p_event_id !~ '\^evt_\[0-9ABCDEFGHJKMNPQRSTVWXYZ\]\{26\}\$'/,
      ],
      gw_get_event: [/p_checkout_token is null or p_checkout_token !~ '\^ct_/],
      gw_record_delivery: [
        /p_event_id is null or p_event_id !~ '\^evt_/,
        /p_http_status is not null and \(p_http_status < 100 or p_http_status > 599\)/,
      ],
    };
    for (const [name, patterns] of Object.entries(checks)) {
      const body = bodyOf(name);
      const firstTable = body.search(/\bfrom public\.|\binsert into public\./);
      for (const pattern of patterns) {
        const at = body.search(pattern);
        assert.ok(at !== -1, `${name}: ${pattern}`);
        assert.ok(at < firstTable, `${name}: ${pattern} comes after the first table`);
      }
      assert.match(body, /raise exception 'bad_request: /, name);
    }
    // gw_get_payment takes a uuid: a missing one is simply not found.
    assert.match(bodyOf("gw_get_payment"), /where g\.id = p_id/);
  });

  it("gw_create_payment refuses nothing for a used reference: it says duplicate_reference", () => {
    const body = bodyOf("gw_create_payment");
    assert.match(body, /on conflict \(merchant_reference\) do nothing\s+returning id into v_id/);
    assert.match(body, /'status', 'duplicate_reference'/);
    assert.match(body, /'status', 'created', 'id', v_id/);
  });

  it("the checkout functions give the reference only once the payment is no longer pending", () => {
    const checkout = bodyOf("gw_get_checkout");
    const gate = checkout.indexOf("if v_payment.status <> 'pending' then");
    const add = checkout.indexOf("jsonb_build_object('merchant_reference', v_payment.merchant_reference)");
    assert.ok(gate !== -1 && add > gate, "gw_get_checkout adds the reference inside the not-pending branch");
    assert.equal(checkout.split("merchant_reference").length - 1, 2, "gw_get_checkout names the reference only there");
    assert.ok(!/'merchant_reference'[\s\S]*'expired'/.test(checkout.slice(0, gate)), "never in the first answer");

    const complete = bodyOf("gw_complete_payment");
    const notPending = complete.indexOf("if v_payment.status <> 'pending' then");
    const update = complete.indexOf("update public.gw_payments g");
    const firstReference = complete.indexOf("'merchant_reference'");
    assert.ok(notPending !== -1 && firstReference > notPending, "the first answer with a reference is already_completed");
    // not_found and expired, both before the update, give no reference.
    const beforeUpdate = complete.slice(0, update);
    assert.match(beforeUpdate, /return jsonb_build_object\('status', 'not_found'\);/);
    assert.match(beforeUpdate, /return jsonb_build_object\('status', 'expired'\);/);
  });

  it("gw_complete_payment locks the row, then decides in the plan's order", () => {
    const body = bodyOf("gw_complete_payment");
    const lockAt = body.search(/where g\.checkout_token = p_checkout_token\s+for update;/);
    const notFoundAt = body.indexOf("'status', 'not_found'");
    const alreadyAt = body.indexOf("'status', 'already_completed'");
    const expiredAt = body.indexOf("'status', 'expired'");
    const updateAt = body.indexOf("update public.gw_payments g");
    const insertAt = body.indexOf("insert into public.gw_events (id, payment_id, type, body)");
    assert.ok(lockAt !== -1 && notFoundAt > lockAt && alreadyAt > notFoundAt && expiredAt > alreadyAt && updateAt > expiredAt && insertAt > updateAt);
    assert.match(body, /'status', 'already_completed',\s+'outcome', v_payment\.status,/);
    assert.match(body, /set status = p_outcome,\s+completed_at = now\(\)/);
  });

  it("the 30 minutes is decided in SQL from the stored expires_at", () => {
    assert.match(bodyOf("gw_get_checkout"), /'expired', now\(\) > v_payment\.expires_at/);
    assert.match(bodyOf("gw_complete_payment"), /if p_outcome in \('succeeded', 'failed'\) and now\(\) > v_payment\.expires_at then/);
    assert.ok(!/30 minutes|interval/.test(withoutStrings(CODE).replace(/''/g, "")), "no time is written in");
  });

  it("closing without paying stores no message", () => {
    const body = bodyOf("gw_complete_payment");
    const closing = body.indexOf("if p_outcome = 'abandoned' then");
    const insertAt = body.indexOf("insert into public.gw_events");
    assert.ok(closing !== -1 && insertAt > closing);
    assert.match(body.slice(closing, insertAt), /'event_id', null\s+\);/);
    assert.match(body, /v_type := 'payment\.' \|\| p_outcome;/);
  });

  it("a delivery's result comes from its status code: null is no_answer, 2xx is delivered", () => {
    const body = bodyOf("gw_record_delivery");
    assert.match(body, /when p_http_status is null then 'no_answer'\s+when p_http_status between 200 and 299 then 'delivered'\s+else 'http_error'/);
    assert.match(body, /'status', 'recorded', 'result', v_result, 'sends', v_sends/);
    assert.match(body, /if not exists \(select 1 from public\.gw_events e where e\.id = p_event_id\) then\s+return jsonb_build_object\('status', 'not_found'\);/);
  });

  it("gw_get_event gives the stored text and counts the sends", () => {
    const body = bodyOf("gw_get_event");
    assert.match(body, /'status', 'no_event'/);
    assert.match(body, /'body', v_event\.body/);
    assert.match(body, /select count\(\*\) into v_sends\s+from public\.gw_deliveries d\s+where d\.event_id = v_event\.id/);
  });

  it("has no forbidden words, no em dashes and no single-dollar bodies", () => {
    for (const text of [SQL, GRANTS, TESTS]) {
      assert.ok(!/fake/i.test(text), "forbidden word 1");
      assert.ok(!/demo/i.test(text), "forbidden word 2");
      assert.ok(!text.includes("—"), "em dash");
      // A body opened with "as $" or "do $", or closed with "end $;"
      // (one dollar sign), makes Postgres reject the whole file.
      assert.ok(!/\b(as|do|end) \$(?!\$)/.test(text), "single dollar sign");
    }
  });
});

describe("the message the database builds", () => {
  const template = (() => {
    const match = /format\(\s*'([^']*)',/.exec(bodyOf("gw_complete_payment"));
    assert.ok(match, "format string not found");
    return match[1];
  })();

  it("is compact, in the plan's exact key order, with six blanks filled in order", () => {
    assert.equal(
      template,
      '{"id":"%s","type":"%s","created":%s,"data":{"reference":"%s","amount_kobo":%s,"currency":"%s"}}',
    );
    assert.match(
      bodyOf("gw_complete_payment"),
      /p_event_id,\s+v_type,\s+floor\(extract\(epoch from now\(\)\)\)::bigint,\s+v_payment\.merchant_reference,\s+v_payment\.amount_kobo,\s+v_payment\.currency\s+\);/,
    );
  });

  it("filled in with sample values, the webhook's own reader accepts it", () => {
    const values = ["evt_0123456789ABCDEFGHJKMNPQRS", "payment.succeeded", "1795000000", "fp_0123456789ABCDEFGHJKMNPQRS", "250000", "NGN"];
    let i = 0;
    const text = template.replace(/%s/g, () => values[i++]);
    assert.equal(i, 6);
    assert.deepEqual(readWebhookMessage(text), {
      eventId: "evt_0123456789ABCDEFGHJKMNPQRS",
      eventType: "payment.succeeded",
      reference: "fp_0123456789ABCDEFGHJKMNPQRS",
      amountKobo: 250000,
      currency: "NGN",
    });
    assert.ok(!/\s/.test(text));
  });

  it("a decline reads back as payment.failed", () => {
    const values = ["evt_0123456789ABCDEFGHJKMNPQRS", "payment.failed", "1795000000", "fp_0123456789ABCDEFGHJKMNPQRS", "1", "NGN"];
    let i = 0;
    const text = template.replace(/%s/g, () => values[i++]);
    assert.equal(readWebhookMessage(text)?.eventType, "payment.failed");
  });
});

describe("the payment company functions grants", () => {
  const grants = flat(GRANTS_CODE);

  for (const [name, types] of Object.entries(FUNCTIONS)) {
    it(`${name}: revoked from public, anon and authenticated, granted to service_role, with its exact types`, () => {
      assert.ok(grants.includes(`revoke execute on function public.${name}(${types}) from public, anon, authenticated;`));
      assert.ok(grants.includes(`grant execute on function public.${name}(${types}) to service_role;`));
    });

    it(`${name}: the grant's types match the function's own arguments`, () => {
      const header = flat(CODE.slice(CODE.indexOf(`create function public.${name}(`), CODE.indexOf("returns jsonb", CODE.indexOf(`create function public.${name}(`))));
      const types_ = [...header.matchAll(/p_[a-z_]+ ([a-z]+)/g)].map((m) => m[1]).join(", ");
      assert.equal(types_, types);
    });
  }

  it("never grants to anon, authenticated or public", () => {
    assert.ok(!/grant[^;]*to[^;]*(anon|authenticated|public)/i.test(GRANTS_CODE));
    const granted = [...GRANTS_CODE.matchAll(/grant execute on function public\.([a-z_]+)\(/g)].map((m) => m[1]);
    assert.deepEqual(granted, Object.keys(FUNCTIONS));
  });
});

describe("the real-database checks for the payment company", () => {
  const names = [...TESTS.matchAll(/'(\d+)\. ([^']|'')+'/g)].map((m) => Number(m[1]));
  const numbers = [...new Set(names)];

  it("are numbered 1 to 43 in order, and the report expects 43", () => {
    assert.deepEqual(numbers, Array.from({ length: 43 }, (_, i) => i + 1));
    assert.match(TESTS, /% recorded, 43 expected\)/);
    assert.match(TESTS, /v_total = 43 then/);
    assert.match(TESTS, /including 20261128150100_gateway_functions_grants\.sql/);
  });

  it("cover each case the order names", () => {
    for (const phrase of [
      "a reference already used gives duplicate_reference",
      "a waiting payment shows its amount, not expired, and never its reference",
      "the stored text is exactly the compact message",
      "it reads back as the stored payment''s values, with exactly the expected keys",
      "a second choice gives already_completed with the first outcome, and no second message",
      "a finished payment gives its reference",
      "closing without paying makes no message",
      "a success after 30 minutes gives expired, stays pending, and makes no message",
      "the checkout shows expired, still pending, and never its reference",
      "closing an expired checkout is still allowed",
      "no answer (null) is no_answer",
      "a status code of 99 is refused",
      "a status code of 600 is refused",
      "no waiting payment ever gives its reference, and every finished one does",
      "only gw_ tables, no advisory lock",
      "only service_role may run the six",
      "every FamilyFi table holds the same rows as at the start",
    ]) {
      assert.ok(TESTS.includes(phrase), phrase);
    }
  });

  it("counts every FamilyFi table, and ends by throwing everything away", () => {
    for (const table of FAMILYFI_TABLES) {
      assert.ok(TESTS.includes(`(select count(*) from public.${table})`), table);
    }
    assert.match(TESTS, /^begin;$/m);
    assert.match(TESTS, /raise exception E'TEST REPORT: /);
    assert.ok(!/^\s*commit;/im.test(TESTS));
  });
});
