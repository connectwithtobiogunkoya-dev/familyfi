# Slice 7 plan: Add money through a simulated payment gateway

Status: approved, with the answers recorded below and in section P.
Building step by step in the order of section O; nothing is pushed until
the owner says so.

## Goal

Add money works the way a real wallet is funded through a payment
company such as Paystack or Flutterwave:

1. FamilyFi creates a payment and sends the person to the payment
   company's page.
2. The person pays (here: chooses an outcome on a simulated page).
3. The payment company tells FamilyFi what happened by sending a signed
   message to FamilyFi's server (a webhook).
4. Only a genuine, signed "payment succeeded" message makes FamilyFi
   post money into the ledger, in the same save that marks the payment
   paid.
5. A reconciliation report compares the payment company's records with
   the ledger, the way a finance team checks that every naira that came in
   was booked once, and only once.

Every piece below is meant to be explainable in an interview in a sentence
or two. Each design section (A to I) ends with that sentence, marked **In
plain words**.

## Decisions already made (not reopened)

- The simulated payment page offers three outcomes: Success (signed
  "succeeded" message), Declined (signed "failed" message), Abandoned
  (nothing is sent; the payment stays pending).
- The gateway lives inside FamilyFi but strictly apart: its own routes,
  its own tables (clearly prefixed), its own signing secret, and code that
  never reads the ledger. FamilyFi talks to it only the way it would talk
  to a real gateway.
- Limits per top-up are today's Add money rules: ₦1,000,000 at most per
  payment, and the ₦2,000,000 household ceiling. No new money numbers.
- The instant Add money is replaced by the checkout. There is no instant
  path any more.
- No card numbers or personal payment details are ever collected, stored
  or shown. The simulated page has no card fields at all.

## Decisions made after the first draft

1. The gateway's name: "Hearth Pay (simulated test payments)".
2. Money is booked ONLY from a webhook. "Check again" on the return page
   just reads FamilyFi's own record again; it never asks the gateway to
   settle.
3. Held payments: release only, from the SQL editor. No simulated refund
   in this slice.
4. Times approved: 24 hours to abandoned, 30 minutes on the gateway page,
   1 hour for "long pending".
5. No extra database wall on bank-to-wallet postings now. Noted as
   hardening for a later slice (section M); reconciliation's
   `untraced_add_money` catches any such posting meanwhile.
6. Creating a payment is an in-process call through
   `lib/gateway/client.ts`.
7. A delayed delivery is shown only through "Send the message again". No
   "send later" choice.
8. Reconciliation is in the SQL editor only. No page.
9. The limits in section L are approved as proposed.
10. Every proposed visitor sentence in section K is approved unchanged.

Pinned down while writing step 2 (the tables):

- The per-payment maximum (₦1,000,000) is passed to
  `create_payment_intent` as a number, like every other limit, and
  checked there. The table itself only requires whole kobo above zero, so
  the number can change without a migration.
- A webhook event row is written first with the outcome `received`, and
  given its final outcome once, in the same save. Writing it first is what
  lets the unique event id stop a duplicate safely even when two arrive at
  the same moment.
- Like `auth_attempts`, refused-webhook rows may be deleted once they are
  older than 7 days, and never otherwise.

Lesson from testing step 2 on real Postgres:

- A BEFORE trigger cannot read a stored generated column from NEW (Postgres
  computes it only after the BEFORE triggers run, so NEW.ledger_key is
  null there); `settle_payment` and any later function or trigger must
  compute `'pay:' || reference` itself.

## What exists today that this slice builds on or changes

- Add money: `app/app/add-money/page.tsx` and `actions.ts`, through
  `runAddMoneyAction` (`lib/money-actions-core.ts`), `runAddMoney`
  (`lib/moves-core.ts`) and `addMoney` (`lib/moves.ts`). It checks the
  write switch, the session, the amount (₦1,000,000 at most,
  `MAX_AMOUNT_KOBO`), then the ceiling (`HOUSEHOLD_CEILING_KOBO`, ₦2,000,000,
  checked in the app), then posts bank to wallet with
  `post_transaction_by`, idempotency key `add:<form key>`.
- The ledger: `post_transaction` (all posting rules, overdraft lock,
  idempotency by key per household) and `post_transaction_by` (records the
  member, refuses non-members). Since step 11 of Slice 6, only
  `post_transaction_by` may be called by the app.
- Patterns to copy: security definer functions with `search_path = ''`,
  advisory locks with fixed numbers, refusals as `code: sentence`,
  statuses returned (not raised) when a counting row must survive, a
  separate Supabase-only grants file, and source checks on every migration.

---

## A. Two sides, kept apart

| | FamilyFi (the merchant) | The simulated gateway (another company) |
|---|---|---|
| Tables | `payment_intents`, `payment_webhook_events`, `payment_webhook_rejections` | `gw_payments`, `gw_events`, `gw_deliveries` |
| Code | `lib/payments*.ts`, the Add money pages, the webhook route | `lib/gateway/*.ts`, the `/gateway/...` pages |
| Secret | knows `GATEWAY_WEBHOOK_SECRET` to check signatures | knows the same secret to sign (as a real gateway shares it with its merchant) |
| Reads | its own tables and the ledger | only its own tables |

The rule, enforced by source tests: gateway code never imports anything
from the ledger, the money code, the session or FamilyFi's payment tables;
FamilyFi code reaches the gateway only through one file,
`lib/gateway/client.ts`, which offers exactly what a real gateway's
library offers: create a payment (get back a checkout address) and ask for
a payment's status. The webhook is a real HTTP request (section G).

Recommendation for "create a payment": an in-process call through
`lib/gateway/client.ts` (like using a gateway's SDK), not an HTTP call to
our own server. It is simpler, cannot fail half-way across the network,
and keeps the part that matters (the signed webhook) over real HTTP. The
boundary is kept honest by the source tests. (Question P6.)

**In plain words:** the gateway is a separate company that happens to run
on the same server; FamilyFi only uses its public door and its signed
messages, never its database.

## B. The payment record (FamilyFi side)

### `payment_intents`

| Column | Notes |
|---|---|
| id | uuid primary key |
| reference | text, unique, made on the server: `fp_` plus 26 Crockford base-32 characters from 16 random bytes (128 bits), so it cannot be guessed |
| household_id | from the session, never the form |
| created_by | the member who started it, from the session; must be a member of the household (trigger, as for transactions) |
| amount_kobo | bigint, whole kobo above zero; the ₦1,000,000 maximum is checked by `create_payment_intent` with the number passed in |
| currency | text, always `NGN` (check) |
| status | `pending`, `succeeded`, `failed`, `abandoned`, `held` |
| held_reason | null, or `ceiling`, `writes_off`, `amount_mismatch` (only with `held`) |
| gateway_payment_id | the gateway's own id for it, set once when the checkout is created |
| transaction_id | the ledger transaction, set exactly when status is `succeeded` |
| created_at, succeeded_at, failed_at, abandoned_at, held_at | each set once |

Rules (constraints and triggers, in the Slice 5 and 6 style):

- No delete, no truncate. Nothing about the payment (reference, household,
  person, amount, currency, created_at) can change.
- Status can change only along the arrows in section E, and only through
  the functions in section C. Each `*_at` is set once.
- `transaction_id` is not null exactly when status is `succeeded`, and it
  must be a transaction of the same household.

### `payment_webhook_events`

One row per webhook event that passed the signature check: `event_id`
(unique), `reference`, `type`, `received_at`, and `outcome` (what FamilyFi
did with it: written first as `received`, then set once to `settled`,
`held`, `failed`, `ignored` or `unknown_reference`; an amount mismatch is
`held`, and a duplicate is never stored because the unique id refuses
it). Nothing else about a row ever changes.

### `payment_webhook_rejections`

One row per webhook request refused before any change (bad signature, too
old, malformed): `visitor_hash` (the same HMAC fingerprint of the address
as sign-in uses), `reason`, `created_at`. Cleared after 7 days, like
`auth_attempts`. Used for the limit in section L.

**In plain words:** every attempt to pay is a row FamilyFi made itself,
with a reference nobody can guess; the database decides how that row may
change, and never lets it be edited or deleted.

## C. FamilyFi's database functions

All security definer, `search_path = ''`, service_role only, none taking
a household id: the household comes from the person, inside the database.

### `create_payment_intent(p_customer_id, p_amount_kobo, p_reference, p_ceiling_kobo, p_max_per_payment_kobo, p_max_attempts_per_day, p_max_pending)`

1. Checks the values (`bad_request`).
2. Finds the person's household (`not_member` if none).
3. Takes the household lock (a new number, 42073).
4. Refuses `limit_attempts` if the household started that many payments in
   24 hours, and `too_many_pending` if that many are still pending.
5. Refuses `ceiling` if the wallet and pots now hold so much that this
   amount, plus every other pending payment, would go over the ceiling.
   (Pending payments are counted so two open checkouts cannot together
   overshoot; the ceiling is checked again at settlement.)
6. Inserts the pending row. Gives back `{reference, amount_kobo}`.

### `attach_gateway_payment(p_customer_id, p_reference, p_gateway_payment_id)`

Records the gateway's id once the checkout has been created. Refuses if
the payment is not the person's household's, or already has one.

### `settle_payment(...)`: the webhook's one save

Arguments: `p_event_id, p_event_type, p_reference, p_amount_kobo,
p_currency, p_writes_enabled, p_ceiling_kobo`.

In ONE save, in this order:

1. Insert the event into `payment_webhook_events`. If `event_id` is already
   there: give back `{"status": "duplicate"}` and change nothing.
2. Find the payment by reference and lock its row (`for update`), then
   take its household lock (42073, the same order as create, so the two
   can never wait for each other). Unknown reference: record the event's
   outcome `unknown_reference`, give back that status, change nothing else.
3. Apply the rules in section E for the event type and the current status.
4. For a success that can be booked:
   - compare `p_amount_kobo` and `p_currency` with the stored payment;
     a difference makes it `held` with reason `amount_mismatch`;
   - if `p_writes_enabled` is false: `held`, reason `writes_off`;
   - compute the wallet and pots total from the ledger, under the lock; if
     the stored amount would take it over `p_ceiling_kobo`: `held`, reason
     `ceiling`;
   - otherwise call `post_transaction_by(household, 'Add money to the
     wallet', 'pay:' || reference, bank to wallet for the STORED amount,
     the stored created_by)`, then mark the payment `succeeded` with its
     `transaction_id`.
5. Give back `{"status": "settled" | "held" | "failed" | "ignored" |
   "unknown_reference" | "duplicate"}`.

Outcomes are returned, not raised, so the event row is always kept. Only
`bad_request` (values the server made are malformed) is raised. If
`post_transaction_by` itself refuses (for example the overdraft or
household rules, which should never trigger for bank to wallet), the whole
save is thrown away and the webhook answers 503, so the gateway tries
again later; nothing is half-done.

Because the ledger key is `pay:<reference>` and the key is unique per
household, the same payment can never be posted twice, even if every other
check failed.

### `release_held_payment(p_reference, p_writes_enabled, p_ceiling_kobo)`

For held payments (section D). Run by Tobi from the SQL editor (service
role only, never from a page). Tries the booking again with the same
checks; on success the payment becomes `succeeded`; otherwise it stays
`held` with the current reason.

### `expire_pending_payments(p_older_than_hours)`

Marks `pending` payments older than the given hours as `abandoned`. Called
by the return page and the reconciliation report (no scheduler needed).
Proposed: 24 hours.

**In plain words:** the webhook calls one database function that records
the message, checks the amount against FamilyFi's own record, and either
books the money and marks the payment paid in the same save, or parks it
safely; the payment reference is also the ledger's idempotency key, so a
payment can never be booked twice.

### As built (step 3): the five functions

Migration `20261128120000_payment_functions.sql` (grants in
`20261128120100_payment_functions_grants.sql`, service_role only). None
takes a household id; none touches a gw_ table; every limit is a number
argument. Two private helpers, `payment_household_balance` and
`payment_book_or_hold`, hold the booking rules for settle and release;
nobody, service_role included, may call them directly.

| Function | Gives back | Refuses (raised, "code: sentence") |
|---|---|---|
| `create_payment_intent(p_customer_id, p_amount_kobo, p_reference, p_ceiling_kobo, p_max_per_payment_kobo, p_max_attempts_per_day, p_max_pending, p_expire_after_hours)` | `{reference, amount_kobo}`. Under the household lock and in the same save, it first turns this household's own pending payments older than `p_expire_after_hours` (the app passes 24) into abandoned, then counts attempts, pending and the ceiling. A row a webhook is settling at that moment is skipped, not waited for. The attempts window stays `interval '24 hours'`. | `bad_request` (including an amount outside 1 kobo to the maximum), `not_member`, `limit_attempts`, `too_many_pending`, `ceiling` |
| `attach_gateway_payment(p_customer_id, p_reference, p_gateway_payment_id)` | `{status: attached}`, or `unchanged` for the same id again | `bad_request`, `not_found`, `not_pending`, `gateway_id_differs` |
| `settle_payment(p_event_id, p_event_type, p_reference, p_amount_kobo, p_currency, p_writes_enabled, p_ceiling_kobo)` | `{status: settled \| held \| failed \| ignored \| duplicate \| unknown_reference}` | only `bad_request` (values not in the expected form); a refusal by the ledger throws the whole save away |
| `release_held_payment(p_reference, p_writes_enabled, p_ceiling_kobo)` | `{status: settled \| held \| not_held \| unknown_reference}` | only `bad_request` |
| `expire_pending_payments(p_older_than_hours)` | how many became abandoned | only `bad_request` |

The real-database checks are in `supabase/tests/payment_tests.sql` (29
tests, in the style of `ledger_tests.sql`).

## D. Money that arrived but cannot be booked (the exception state)

Real banks never lose money that has arrived. When a genuine success
arrives but the ledger cannot take it, the payment becomes **`held`**, with
one reason:

| Reason | When | What resolves it |
|---|---|---|
| `ceiling` | booking would take the wallet and pots over ₦2,000,000 (for example, money was moved in between, or another payment settled first) | once there is room, `release_held_payment` books it |
| `writes_off` | money movement was switched off between starting the payment and its success | once writes are on, `release_held_payment` books it |
| `amount_mismatch` | the gateway says a different amount or currency from what FamilyFi asked for | never booked automatically; it needs a person to look; it shows in reconciliation |

- Nothing is posted for a held payment, so the ledger never holds money it
  should not. The money is still visible: the payment row, the gateway's
  record and the reconciliation report all show it.
- The person sees (on the return page and in a small list on Add money)
  the held sentences in section K.
- Reconciliation lists every held payment as an exception ("paid but not
  booked"), with its reason and age.
- A real company would also offer a refund. This slice proposes only the
  release; a simulated refund can follow later (question P3).

**In plain words:** if money arrives but cannot be booked, FamilyFi never
drops it or books it half-way; it parks the payment as "held" with a
reason, tells the person, and shows it on the reconciliation report until
someone releases it.

## E. Out-of-order and repeated messages

| Current status | `payment.succeeded` | `payment.failed` |
|---|---|---|
| `pending` | book it (or `held`) | `failed` |
| `abandoned` | book it (or `held`): money arrived late, so it is still taken; shown in reconciliation as "late success" | `failed` |
| `failed` | book it (or `held`): a success after a failure means money did arrive; shown in reconciliation as "success after failure" | ignored (outcome `ignored`) |
| `succeeded` | ignored: already booked (and the ledger key would refuse a second booking anyway) | ignored, and shown in reconciliation as "failure after success" for a person to check; the booking is never reversed automatically |
| `held` | ignored (already held; release decides) | ignored, shown in reconciliation |

- The same event twice: the unique `event_id` makes the second a
  `duplicate`; nothing changes.
- A different event with the same meaning (a resend under a new id): the
  table above makes it change nothing.
- An unknown reference with a valid signature: recorded as
  `unknown_reference`, nothing else, answered 200 so the gateway stops
  retrying, and listed in reconciliation.

**In plain words:** every message is judged against what FamilyFi already
knows; repeats change nothing, and a surprising order is never hidden: it
is either applied safely or flagged for a person.

## F. The webhook

Route: `POST /api/payments/webhook` (a Next.js route handler, never
cached).

The gateway's message:

- Header `FamilyFi-Gateway-Signature: t=<unix seconds>,v1=<64 hex>`
- Body (JSON): `{"id": "evt_...", "type": "payment.succeeded" or
  "payment.failed", "created": <unix seconds>, "data": {"reference":
  "fp_...", "amount_kobo": 500000, "currency": "NGN"}}`

The order of checks:

1. Over the rejection limit for this sender (section L): 429, nothing
   else done.
2. Read the raw body as text, at most 10 KB.
3. Signature FIRST: `v1` must equal HMAC-SHA256(secret, `<t>.<raw body>`),
   compared in constant time (`timingSafeEqual` on equal-length bytes).
   `t` must be within 5 minutes of now. Unsigned, wrongly signed, too old
   or too far in the future: 401, one rejection row, nothing else.
4. Only now parse the JSON and check its shape: `id`, `type` (one of the
   two), `data.reference`, `data.amount_kobo` (whole number),
   `data.currency`. Anything wrong: 400, one rejection row.
5. Call `settle_payment` with exactly those five fields, plus the write
   switch and the ceiling from FamilyFi's own settings. Who and which
   household come from the stored payment only, never from the message.
6. Answer 200 for every outcome (`settled`, `held`, `failed`, `ignored`,
   `duplicate`, `unknown_reference`) so the gateway stops retrying; 503 if
   the database could not be reached, so it tries again.

The answer body is a fixed word (`ok`), never the outcome, an id or a
message. Nothing from the request is logged except the event id and the
fixed outcome word.

**In plain words:** the webhook trusts nothing until the signature over
the exact bytes checks out within five minutes; after that it uses the
message only to say which payment and what happened, and takes the
amount, household and person from FamilyFi's own record.

### As built (step 6a): the sender limit's two functions

Migration `20261128140000_webhook_rejection_functions.sql` (grants in
`20261128140100_webhook_rejection_functions_grants.sql`: service_role
only). Both are security definer with an empty search path, and touch no
gw_ table. The 15 minutes is written in; the maximum (30) is passed in.

| Function | Gives back | Refuses |
|---|---|---|
| `check_webhook_sender(p_visitor_hash, p_max_refused)` | `{status: allowed \| over_limit}`; read only; at or above the maximum in the last 15 minutes is `over_limit` | `bad_request` |
| `record_webhook_rejection(p_visitor_hash, p_reason, p_max_refused)` | `{status: recorded, over_limit: true \| false}`, counting this refusal | `bad_request` (fingerprint, reason or maximum) |

`record_webhook_rejection` takes lock 42074 per sender (42071, 4207100,
42072 and 42073 are already used), clears refusals older than 7 days (as
`auth_attempts` are), records the row, then counts. Real-database checks
40 to 47 in `supabase/tests/payment_tests.sql` (47 in all; they come after
check 39 because they never read the day's totals).

Decided for step 6b: the limit check comes first, then the 10 KB body
read, then the signature. A missing, wrong, too old, too new or wrongly
formed signature answers 401; an oversized body answers 400 (recorded as
`malformed`); a wrongly shaped message after a good signature answers 400
and is recorded. Bodies are `{"ok":true}` and `{"ok":false}` only. If the
database cannot be reached while recording a refusal, the refusal's own
status is still answered; if it cannot be reached during the limit check,
the signature check goes ahead.

### As built (step 6b): the webhook route

`app/api/payments/webhook/route.ts` is thin: POST only, `force-dynamic`,
`Cache-Control: no-store`. It imports only `lib/gateway/client.ts`
(`verifyWebhook`), `lib/payments.ts` and `lib/payments-webhook-core.ts`,
where the order of checks lives and is tested:

1. The sender's fingerprint (`webhookSenderFingerprint`, made as sign-in
   makes it; never the address), then `check_webhook_sender` with 30:
   `over_limit` answers 429. No answer from the database: carry on.
2. The body, at most 10,240 bytes, counted while reading (Content-Length
   is never trusted): too big, or a read that fails, is recorded
   `malformed` and answered 400.
3. The signature: missing is `missing_signature`; wrong or in the wrong
   form is `bad_signature`; too old or too new is `outside_window`; each
   recorded and answered 401. The secret not set up: 503.
4. The message, strictly: exactly `id`, `type`, `created` and `data`, and
   in `data` exactly `reference`, `amount_kobo` and `currency`. Anything
   else is recorded `malformed` and answered 400. Only the five fields go
   on (`created` is checked, then dropped).
5. `settle_payment`: every outcome answers 200; the values refused, 400;
   no usable answer, 503.

Bodies are only `{"ok":true}` (200) and `{"ok":false}` (everything else).
A refusal that cannot be recorded still gets its own status. If
`VISITOR_HASH_KEY` is missing, the fingerprint cannot be made, and the
webhook answers 503 (fail closed) before anything else. Tests:
`lib/payments-webhook.test.ts`; source checks in
`lib/payments-source.test.ts`.

## G. How the simulated gateway sends the webhook

- When the tester presses Success or Declined, the gateway (a server
  action on its own page) records the outcome and an event in `gw_events`,
  signs it, and sends it with `fetch` as a real `POST` to the webhook
  address, with a 5 second timeout.
- The address comes from one new setting, `APP_BASE_URL` (not a secret):
  `https://familyfi-eight.vercel.app` on Vercel, `http://localhost:3000` on
  a computer. The webhook address is `APP_BASE_URL` +
  `/api/payments/webhook`. It is never taken from the request's own host
  header.
- Every attempt is recorded in `gw_deliveries`: the time, the HTTP status
  (or "no answer"), and whether it counts as delivered (2xx).
- If delivery fails (timeout, 5xx, no answer), the payment stays pending at
  FamilyFi and the gateway's page offers "Send the message again". A real
  gateway retries on a schedule; on Vercel there is no background worker,
  so the retry is a button (and reconciliation lists long-pending
  payments, section I).
- For showing how it behaves, the gateway's finished page always offers "Send the
  message again", which sends the SAME event (same id) again: the way to
  show a duplicate delivery being refused. A delayed delivery is shown
  only through this button (decision 7): there is no other choice on the
  page.
- On Vercel, a server action calling the same deployment over HTTPS
  works for production. Preview deployments behind Vercel's login would
  block it; this slice uses production and localhost only.

**In plain words:** the simulated gateway sends a real signed HTTP request
to FamilyFi's webhook, records every delivery attempt, and can send the
same message again on demand, which is how a duplicate is shown being
ignored.

### As built (step 7a): the payment company's six functions

Migrations `20261128150000_gateway_functions.sql` and
`20261128150100_gateway_functions_grants.sql`. Each function is security
definer with an empty search_path, checks its own values first (refusing
with `bad_request`), and reads or writes only the gw_ tables. Only
service_role may run them. No advisory lock is used.

- `gw_create_payment(token, reference, amount, currency)`: `created` with
  the payment company's id, or `duplicate_reference` (nothing new).
- `gw_get_checkout(token)`: `not_found`, or `found` with the status, the
  amount and `expired` (now past the stored `expires_at`). The merchant's
  reference is given only once the payment is no longer pending; the page
  uses it only to build the "Return to FamilyFi" link. An expired checkout
  that is still pending has no reference, so its link goes to
  `/app/add-money`.
- `gw_get_payment(id)`: the merchant's own lookup, so it always gives the
  reference.
- `gw_complete_payment(token, outcome, event id)`: locks the payment's row
  (`for update`); `not_found`; `already_completed` with the first outcome
  and the reference; `expired` for a success or decline after 30 minutes
  (closing is still allowed); otherwise `completed`. For a success or a
  decline the one message is stored in the same save, built in SQL as
  compact text in section F's key order, with `created` as now in whole
  Unix seconds. Closing takes no message id and stores no message.
- `gw_get_event(token)`: `not_found`, `no_event`, or `found` with the id,
  the stored text and `sends` (attempts so far).
- `gw_record_delivery(event id, status)`: null is `no_answer`, 2xx is
  `delivered`, anything else `http_error`; the status must be null or 100
  to 599. It gives back the new `sends`. The limit of 10 sends is the
  page's (step 7b); this function does not refuse an 11th.

Real-database tests: `supabase/tests/gateway_tests.sql`, 43 expected, run
by Tobi on a copy. Two presses at the same instant cannot be proved there
(one connection). Source checks: `lib/gateway-functions-migration.test.ts`,
including one that fills in the SQL message template and gives it to the
webhook's own reader.

### As built (step 7b): the store, the checkout page and deliveries

The payment company's code, all in `lib/gateway/` and `app/gateway/`:

- `store-core.ts` turns the six gw_ functions into the payment company's
  store and checks every answer (anything odd is `unavailable`).
  `store.ts` (server-only) plugs in the real database with a 10 second
  timeout; it is the only payment company file that names the database
  library. `client.ts` plugs the store in itself, so FamilyFi calls
  `createPayment(request)` and `getPaymentStatus(id)` with no store.
- `client-core.ts` also makes message ids (`evt_` and 26 Crockford
  characters), next to the checkout tokens.
- `delivery-core.ts`: one delivery. It signs the exact stored text with
  `signWebhook` (a fresh time on every send), POSTs it to
  `APP_BASE_URL` + `/api/payments/webhook` with a 5 second limit, follows
  no redirect (a 3xx simply counts as not delivered), never caches and
  never reads the answer's body, then records the attempt with
  `gw_record_delivery` (null for no answer or a timeout).
- `checkout-core.ts`: the page's logic and its sentences. `checkout.ts`
  (server-only) plugs in the store, `signWebhook`, the real `fetch`,
  `APP_BASE_URL` and new message ids.
- `app/gateway/checkout/[token]/`: `page.tsx` (never cached, no FamilyFi
  session), `actions.ts` (Pay, Decline, Close, Send again; each redirects
  back to the page outside any try block), `pending-button.tsx` (switches a
  button off while its form is sent; its words never change) and
  `page.module.css` (480 px column, 52 px buttons and links).

What the page shows, in order:

1. A token not in the expected form, or unknown: the not-found page.
2. Signing not set up, or `APP_BASE_URL` missing or bad: "This test payment
   company is not set up right now.", no buttons, nothing read or saved.
3. The store unreachable: "The test payment company could not be reached
   right now. Please try again." (approved at step 7b), no buttons.
4. Waiting: "Pay FamilyFi", the amount and the three buttons.
5. Waiting but expired: the expired sentence, "Return to FamilyFi" to
   `/app/add-money` with no reference, and "Close without paying".
6. Finished: the outcome sentence, "Return to FamilyFi" to
   `/app/add-money/return?reference=<reference>`, and "Send the message
   again" while the message has fewer than 10 sends (never after closing).

After a press the page is shown again, with at most one fixed word in its
address: `?result=not_delivered` adds "The message to FamilyFi could not be
delivered. You can send it again."; `?result=unavailable` adds the
unreachable sentence. Any 2xx counts as delivered; 401, 429, 503, any other
code, no answer and a timeout count as not delivered. The page never shows
a status code, a reason, a message or the reference as text.

Neither `WRITES_ENABLED` nor `SIGNUPS_ENABLED` is read anywhere in the
payment company's code. Tests: `lib/gateway-checkout.test.ts` (stand-ins
only: store, signer, sender, database call and fetch) and
`lib/gateway-checkout-source.test.ts`, with `lib/payments-source.test.ts`
extended to the new files.

## H. The return page

`/app/add-money/return?reference=fp_...`

- Calls `requireSession()` first. Reads the payment by reference AND the
  session's household; a reference of another household, or unknown,
  gives the standard "not found". The address only says which of the
  person's own payments to look at; nothing else in it is trusted.
- Calls `expire_pending_payments` first, so a very old pending payment
  shows as abandoned.
- Shows FamilyFi's own record:
  - succeeded: the amount and "added" sentence, and a link to the wallet's
    statement
  - pending: a calm sentence and a "Check again" button that reloads the
    page (no automatic polling)
  - failed, abandoned, held: their sentences (section K)
- Never cached.

**In plain words:** coming back from the payment page proves nothing; the
return page simply reads FamilyFi's own record of the payment, which only
the signed webhook can change.

### As built (step 8a): the member reads

Migration `20261128160000_member_payment_reads.sql` (grants in
`20261128160100_member_payment_reads_grants.sql`, service_role only). The
app never reads `payment_intents` directly; it uses these two. Both are
stable security definer functions with an empty search_path: they write
nothing, take no lock, touch no gw_ table and take no household id (each
finds the person's household inside the database).

| Function | Gives back | Refuses (raised, "code: sentence") |
|---|---|---|
| `get_member_payment(p_customer_id, p_reference)` | `{status: found, payment_status, held_reason, amount_kobo}`, or `{status: not_found}` for a person with no household, an unknown reference or another household's (one answer for all three) | `bad_request` (no person, or a reference not in the `fp_` form) |
| `recent_member_payments(p_customer_id, p_limit)` | a list, newest first (by when each was started, the reference breaking a tie), each item exactly `{reference, amount_kobo, status}`; an empty list for a person with no household. The held reason is never in the list. | `bad_request` (no person, or a limit not 1 to 20) |

Real-database checks 48 to 60 are appended to
`supabase/tests/payment_tests.sql` (60 expected), after check 39 so they
never read the day's totals. Source checks:
`lib/member-payment-reads-migration.test.ts`.

The step 8 answers, for the app (step 8b): no one-time form key (a double
tap may start two payments); a payment saved with no checkout simply
waits 24 hours; if attaching the payment company's id fails, the person is
still sent to the checkout; an empty Recent payments list is hidden; each
line links to its return page; the list shows even when writes are off;
Add money runs `expire_pending_payments` before the list and carries on if
it fails; signed out goes to `/sign-in`, and not-found is only for a
signed-in person outside the payment's household; the `added` notice is
removed; CLAUDE.md changes in step 9.

### As built (step 8b): Add money through the payment company

**Starting a payment.** The Add money form's action
(`app/app/add-money/actions.ts`) hands the form to `startPayment`
(`lib/start-payment.ts`, server only; the order is in
`lib/start-payment-core.ts`): the write switch, the session, the amount
(the only field read), `newReference()`, `createPaymentIntent`,
`createPayment` through `lib/gateway/client.ts`, `attachGatewayPayment`,
then `redirect()` outside any try block to the checkout. Each refusal goes
to `/app/add-money?error=<code>`, read by `readStartRefusalCode` and shown
with `startRefusalSentence`. If the payment company fails after FamilyFi's
save, the person sees the unknown sentence and the pending row expires
after 24 hours. If attaching fails, the person still goes to the checkout.
A checkout address that is not http or https is treated as a failure.
There is no one-time form key, so a double tap may start two payments.

**The return page** (`app/app/add-money/return/page.tsx`, rules in
`lib/return-page-core.ts`): `requireSession()` first (signed out goes to
`/sign-in`). A reference not in the `fp_` form gives the standard
not-found page with nothing read. Otherwise `expirePendingPayments` runs
(a failure is ignored), then `getMemberPayment` (`get_member_payment`);
unknown, or another household's, gives not-found. Each status shows its
section K sentence; pending adds "Check again", a plain GET form to the
same address carrying only the reference. "Back to my household" goes to
`/app`, the screen with the wallet and pots. If the read cannot be done,
the page shows the existing sentence "We could not load this right now.
Please try again." The page title is the existing "Add money".

**Recent payments** on `/app/add-money`: `expirePendingPayments` first (a
failure is ignored), then `recentMemberPayments` (`recent_member_payments`,
limit 5). Each line is the amount and its `statusWord`, linking to its
return page; the reference is never shown as text. The list is hidden
when empty or when it cannot be read, and shows when writes are paused.

**The two reads** are `getMemberPaymentCall` and `recentMemberPaymentsCall`
in `lib/payments-db-core.ts` (wrappers in `lib/payments.ts`). Every answer
is checked: statuses and held reasons against the fixed lists, a held
reason only on a held payment, amounts whole and from 1 kobo to one
payment's maximum, references in the `fp_` form, at most 5 items. Anything
else is "unavailable".

**Removed** (section 3): `runAddMoney`, `AddMoneyInput`, `addMoney`,
`runAddMoneyAction`, `AddMoneyActionDeps`, `pathAfterAddMoney`, the
`added` notice and the `"add"` key prefix. Move money,
`post_transaction_by`, the ceiling, the amount parser and the `replayed`
notice stay. Old `add-` postings stay in the ledger untouched. Tests
that used the instant path now use Move money, and the ceiling is tested
through `ceilingAllows` and `householdTotalKobo`.

**Tests** (stand-ins only): `lib/start-payment.test.ts`,
`lib/return-page.test.ts`, and new source checks in
`lib/payments-source.test.ts`. CLAUDE.md is unchanged until step 9.

## I. Reconciliation

Read-only, written for the Supabase SQL editor first.

### `reconciliation_exceptions` (a view)

One row per problem, with a `kind`, the payment reference, household,
amount, age and a short plain note:

| kind | meaning |
|---|---|
| `paid_not_booked` | the gateway says succeeded, FamilyFi has no booking (held, or pending, or missing) |
| `booked_not_paid` | a ledger Add money transaction with key `pay:<reference>` whose gateway payment is not succeeded, or has no payment at all |
| `amount_mismatch` | the booking, FamilyFi's record and the gateway's record do not all have the same amount |
| `duplicate_booking` | more than one ledger transaction for one payment (should be impossible, because of the key) |
| `long_pending` | pending for more than 1 hour |
| `late_success`, `success_after_failure`, `failure_after_success` | the out-of-order cases in section E |
| `unknown_reference` | a signed event for a payment FamilyFi never created |
| `untraced_add_money` | a ledger bank-to-wallet posting made after the switch that is not from a payment |

Add money postings from before the switch (key `add:...`) are listed in a
separate "legacy" count, not as exceptions.

### `reconciliation_totals(p_day date)` (a function)

For one Lagos calendar day:

- the sum of every ledger entry (must be exactly 0, because every
  transaction balances)
- the total booked into wallets from payments that day
- the total of payments the gateway marked succeeded that day
- the difference between those two (should be 0 or explained by held
  payments)
- counts per payment status

A small page (`/app/reconciliation` or similar) is NOT proposed now: the
report can contain other households' data, so it belongs in the SQL editor
only, unless a later slice adds an operator role (question P8).

### As built (step 4): reconciliation

Migration `20261128130000_payment_reconciliation.sql` (grants in
`20261128130100_payment_reconciliation_grants.sql`: taken from public,
anon, authenticated and, explicitly, service_role, since the app never
reads them; nothing granted, so only the SQL editor's owner role can use
them). Both only read, and neither touches a gw_ table.

- **The gateway's own records are compared in a later slice.** Until then,
  "the gateway says succeeded" means FamilyFi's own record of a signed
  `payment.succeeded` message in `payment_webhook_events`, and
  `amount_mismatch` means a payment held for that reason (or a booking
  whose wallet amount differs from the payment's).
- `reconciliation_exceptions` columns: `kind`, `reference`,
  `household_id`, `amount_kobo`, `age`, `note` (a fixed sentence). No
  names, and not the person who started the payment.
- Kinds: the ten above, plus `message_not_finished` (a message still at
  "received"; a safety net that should stay empty). Out-of-order cases:
  `late_success` is succeeded with `abandoned_at` set,
  `success_after_failure` is succeeded with `failed_at` set,
  `failure_after_success` is an ignored `payment.failed` message on a
  succeeded payment. Held payments appear under `paid_not_booked`; one
  held for an amount mismatch also appears as `amount_mismatch` (two rows).
- Legacy postings are keyed `add-` (Add money from before the switch, as
  `lib/moves-core.ts` makes them, not `add:` as first written above) or
  `seed-` (the seed household's opening postings, from `seed.sql`). Both
  are counted in `legacy_add_money`, never listed. `untraced_add_money` is
  every bank-to-wallet transaction keyed none of `pay:`, `add-` and
  `seed-`.
- `reconciliation_totals(p_day date)` gives one jsonb: `day`,
  `ledger_sum` (must be 0), `booked_from_payments`, `payments_succeeded`,
  `difference` (must be exactly 0), `by_status` (count and kobo per
  status, each by its own time column) and `legacy_add_money` (count and
  kobo). Lagos days: `at time zone 'Africa/Lagos'`.
- Real-database checks 30 to 39 in `supabase/tests/payment_tests.sql`
  (39 in all; check 39 stays last, because it breaks the day's totals on
  purpose).

**In plain words:** reconciliation is the daily check that the gateway's
list of successful payments and the ledger's list of bookings match one to
one, with the same amounts, and that the whole ledger still adds up to
zero; anything that does not match is listed, never hidden.

## J. Signing secret and settings

- `GATEWAY_WEBHOOK_SECRET`: 32 random bytes as 64 hex characters. Read
  only by a server-only reader; never printed, logged, returned or put in
  an address. Missing or malformed: the webhook answers 503 and the
  gateway page refuses to send, with a plain sentence (fail closed).
- `APP_BASE_URL`: not a secret; the address the gateway sends to and
  returns the person to.
- `.env.example` gains both names, with no values.
- Leak checks (Slice 6 step 9) gain `GATEWAY_WEBHOOK_SECRET`.
- What Tobi does on Vercel: make the secret on his own computer with a
  one-line command (given at the step), add it and `APP_BASE_URL` to
  Production, and redeploy. I never see the value.

### As built (step 5): signing and the payments library

Library and tests only: no routes, no pages, Add money unchanged.

- **The payment company's side (`lib/gateway/`)**
  - `signing-core.ts`: HMAC-SHA256 over `<timestamp>.<raw body>`, the key
    being the 32 bytes the secret's 64 hex characters stand for; header
    `t=<unix seconds>,v1=<64 lowercase hex>`; 5 minutes either side;
    10,240 bytes at most; `timingSafeEqual`. Refusal words:
    `missing_header`, `bad_header`, `too_large`, `bad_signature`,
    `too_old`, `too_new`. Imports only `node:crypto`.
  - `signing.ts` (server-only): the only reader of
    `GATEWAY_WEBHOOK_SECRET`. Offers `signWebhook` and `verifyWebhook`;
    a missing or malformed secret gives `not_set_up` (fail closed).
  - `client-core.ts`: the payment company's own logic, given its store:
    `createPayment` (checkout token `ct_` plus 26 characters; the address
    is `APP_BASE_URL/gateway/checkout/<token>`, never the reference) and
    `getPaymentStatus`. The real store, writing `gw_payments`, comes in
    step 7.
  - `client.ts` (server-only): FamilyFi's one door: `createPayment`,
    `getPaymentStatus` and `verifyWebhook`.
- **`lib/app-base-url.ts`**: `readAppBaseUrl` accepts `https://<host>` or
  `http://localhost:<port>` only; anything else reads as missing.
- **FamilyFi's side**
  - `payments-core.ts`: `PAYMENT_LIMITS` (the five limits, in one place),
    `newReference`, `readPaymentAmount` (the existing parser), the result
    words, and every approved sentence from section K.
  - `payments-db-core.ts`: checked calls to `create_payment_intent`,
    `attach_gateway_payment`, `settle_payment` and
    `expire_pending_payments`, every limit from `PAYMENT_LIMITS`, no
    household id. `release_held_payment` is left out: it stays in the SQL
    editor (decision 3).
  - `payments.ts` (server-only): the real database through supabase-js;
    reads the write switch itself; gives back result words only.
- Tests: `lib/gateway-signing.test.ts` (a pinned vector),
  `lib/gateway-client.test.ts`, `lib/payments-core.test.ts` and
  `lib/payments-source.test.ts` (the boundaries above).

## K. Screens and every new visitor sentence (for approval)

All screens: the 480 px column, 52 px tap targets, mobile first, never
cached.

### Add money (`/app/add-money`), changed

- The form keeps the amount box and "Up to ₦1,000,000 at a time".
- Button: "Continue to payment" (replaces "Add money"), "Starting
  payment..." while sending.
- Note under the button: "You will go to a simulated test payment page. No
  real money moves."
- Refusals before the checkout, as fixed codes:
  - `limit_attempts`: "You have started too many payments today. Please
    try again tomorrow."
  - `too_many_pending`: "You already have payments waiting. Finish or
    close one before starting another."
  - `ceiling`: the existing "This wallet has reached its limit, so no more
    money can be added."
  - amount problems, writes off and unknown: the existing sentences.
- A short list "Recent payments" (the household's last 5), each with its
  amount and one status word: "Added", "Waiting", "Declined", "Not
  completed", "Held".

### The simulated gateway page (`/gateway/checkout/<token>`)

- Name at the top: "Hearth Pay (simulated test payments)" (question P1).
- "This is a simulated payment company for testing. No real money moves,
  and no card details are asked for."
- "Pay FamilyFi" and the amount.
- Three buttons: "Pay (success)", "Decline the payment", "Close without
  paying".
- After a choice: "Payment succeeded." / "Payment declined." / "You closed
  the payment without paying.", then "Return to FamilyFi" and "Send the
  message again" (not shown after closing).
- If the message could not be delivered: "The message to FamilyFi could not
  be delivered. You can send it again."
- If the secret is missing: "This test payment company is not set up right
  now."

### The return page (`/app/add-money/return`)

- Succeeded: "Payment received. ₦<amount> has been added to your wallet."
- Pending: "We are waiting for the payment company to confirm. This can
  take a moment." with a "Check again" button.
- Failed: "The payment was declined. No money was added."
- Abandoned: "The payment was not completed. No money was added."
- Held, ceiling: "Your payment arrived, but your wallet is at its limit, so
  it has not been added yet. It is safe and will be added when there is
  room."
- Held, writes off: "Your payment arrived, but money movement is paused, so
  it has not been added yet. It is safe and will be added later."
- Held, amount mismatch: "Your payment arrived, but it needs checking
  before it can be added. It is safe."
- Not found: the standard not-found page.
- Link: "Back to my household".

## L. Security, privacy and limits (numbers for approval)

- The household and the person come only from the session, as everywhere.
  A payment is only ever read together with the session's household.
- The gateway page's address carries a random checkout token (128 bits),
  not FamilyFi's reference, household or person. The gateway page shows
  the merchant name and amount only.
- The webhook answers only fixed words; no ids or messages.
- No secret in any address; payment pages and the webhook are never cached.
- Proposed limits:
  - **20 payment attempts per household per 24 hours.** Enough to try
    every outcome several times while testing; small enough that the
    tables cannot be flooded.
  - **3 pending payments per household at once.** Stops a pile of open
    checkouts from blocking the ceiling check, and matches how a person
    uses it.
  - **30 refused webhook requests per sender per 15 minutes**, then 429
    without checking. A genuine gateway is never refused, so any refusal
    is a fault or an attack; this stops a flood from using the server's
    time to check signatures.
  - Pending payments become abandoned after **24 hours**; the gateway's
    checkout page stops accepting a choice after **30 minutes**.
  - Webhook time window **5 minutes**; webhook body at most **10 KB**;
    delivery timeout **5 seconds**.
  - "Long pending" in reconciliation: older than **1 hour**.

## M. Removing today's instant Add money safely

- The Add money action starts a checkout instead of posting. `runAddMoney`
  and `addMoney` are removed from `lib/moves-core.ts` and `lib/moves.ts`;
  Move money and `post_transaction_by` are unchanged.
- Tests that change: the Add money parts of `lib/moves.test.ts`,
  `lib/money-actions-core.test.ts`, `lib/made-by.test.ts` and
  `lib/redirects.test.ts` move to the new payment tests; the ceiling and
  amount tests stay (the same helpers are reused at checkout).
- `pathAfterAddMoney` and the notices `added` and `replayed` change to the
  return page.
- CLAUDE.md's journey line "posts a ledger transaction ... through
  post_transaction_by" becomes "through the simulated payment gateway's
  signed webhook".
- Hardening for a later slice (decided against for now, answer 5): a
  database rule that bank-to-wallet postings may only come from
  `settle_payment` or `release_held_payment`. Until then, reconciliation's
  `untraced_add_money` catches any such posting.
- Live compatibility: until the step that switches Add money is pushed,
  the live site keeps the instant path; every migration before it is
  additive and does not touch `post_transaction_by`.

## N. Tests

### Real database (a self-checking file you run, ending in a deliberate error so everything is discarded)

1. create_payment_intent: pending row with the session's household and
   person; refusals for not a member, over the attempt limit, too many
   pending, over the ceiling (counting pending), bad amount.
2. settle_payment success: one ledger transaction, key `pay:<reference>`,
   bank to wallet, the stored amount, `created_by` the starter; payment
   `succeeded` with that transaction; all in one save.
3. The same event id twice: second is `duplicate`, nothing changes.
4. A second success event with a new id: ignored; still one booking.
5. Amount mismatch: `held`, nothing posted.
6. Writes off: `held` (`writes_off`), nothing posted; release with writes
   on books it once.
7. Ceiling: two pending payments that together fit, then money moved in so
   the second no longer fits: second becomes `held` (`ceiling`); release
   after moving money out books it.
8. failed then succeeded; succeeded then failed; abandoned then succeeded:
   as section E.
9. Unknown reference: `unknown_reference`, nothing else.
10. A partner's payment records the partner as maker.
11. No update or delete on the new tables; status changes only through the
    functions.
12. The reconciliation view: each kind appears for a made-up case and
    disappears when fixed; `reconciliation_totals` sums to 0.
13. anon and authenticated cannot run any new function or read any new
    table.

### Stand-ins (node --test)

- Signature: fixed test vectors (a known secret, timestamp and body give a
  pinned signature); wrong secret, changed body, changed timestamp, old
  and future timestamps, missing header, odd header formats all refused;
  comparison is constant time (source check for `timingSafeEqual`).
- Webhook route core: signature before parsing; refusals counted and
  change nothing; only the five fields are passed on; the answer body is a
  fixed word.
- Checkout start: session first, write switch, amount, limits; nothing
  from the form decides the household or person.
- Return page: reads by reference AND the session's household only.
- Gateway: never imports ledger, money, session or payment-table code;
  sends to `APP_BASE_URL` only; records each delivery.
- Source checks: no console calls, no forbidden words, server-only guards,
  no secret in any address.

### By hand (Tobi)

1. Success: the wallet goes up once; the statement shows "by <name>"; the
   return page says added.
2. Declined: nothing added; the return page says declined.
3. Abandoned: stays waiting; after 24 hours (or by running
   `expire_pending_payments(0)` in the SQL editor) shows not completed.
4. Repeated webhook: "Send the message again" changes nothing.
5. Forged webhook: a request with a made-up signature (a curl command given
   at that step) gets 401 and changes nothing.
6. Reconciliation in the SQL editor shows no exceptions after 1 to 4.

## O. Build order

Commit rule for every step: commit only after `npm test` and then `npm run
build` both pass in the same session. Nothing is pushed until you say so.

1. **This plan.** Commit.
2. **Migration 1: tables** for both sides (`payment_intents`,
   `payment_webhook_events`, `payment_webhook_rejections`, `gw_payments`,
   `gw_events`, `gw_deliveries`) and their rules, plus grants. *Run by
   Tobi.* Live: unaffected (new tables only).
3. **Migration 2: FamilyFi's functions** (create, attach, settle, release,
   expire) and grants. *Run by Tobi*, then the real-database test file.
   Live: unaffected.
4. **Migration 3: reconciliation** view and totals function. *Run by
   Tobi.* Live: unaffected.
5. **Signing and the gateway library** (`lib/gateway/*`, the signature
   helpers, settings readers, the new secret's reader). Stand-in tests and
   fixed vectors. No routes yet.
6. **The webhook route** and its core. Live: not pushed yet.
7. **The simulated gateway pages.** Live: not pushed yet.
8. **Add money switch and the return page**; the instant path removed;
   tests moved. Live: not pushed yet.
9. **Docs and checks**: CLAUDE.md, `.env.example`, leak checks extended,
   Tobi adds the secret and `APP_BASE_URL` on Vercel.
10. **Hand checks locally**, then the pre-push checks (as Slice 6 step 9),
    then push when you say. From the push, live Add money goes through the
    gateway.

## P. Questions and answers

1. **The gateway's name**: "Hearth Pay (simulated test payments)", or
   another? It must not look like a real company.
   **Answer: approved.**
2. **A lost webhook**: should FamilyFi's "Check again" also ask the gateway
   for the payment's status and settle from that answer (as real
   integrations do), or should money be booked ONLY from a webhook, with
   "Send the message again" as the only recovery? I recommend webhook only,
   to match your decision.
   **Answer: webhook only.**
3. **Held payments**: release only (from the SQL editor), or also a
   simulated refund now?
   **Answer: release only, from the SQL editor; no refund now.**
4. **Times**: 24 hours to abandoned, 30 minutes for the gateway page, 1
   hour for "long pending": approved?
   **Answer: approved.**
5. **The extra wall**: should the database forbid bank-to-wallet postings
   that do not come from settlement?
   **Answer: not now; hardening for a later slice.**
6. **Create a payment**: in-process through `lib/gateway/client.ts`
   (recommended), or over HTTP like the webhook?
   **Answer: in-process through `lib/gateway/client.ts`.**
7. **Showing a delayed delivery**: add a "Pay, send the message later" choice,
   or leave delayed delivery to the "Send the message again" button?
   **Answer: only through "Send the message again".**
8. **A reconciliation page**: SQL editor only for now (recommended), or a
   small page for a future operator role?
   **Answer: SQL editor only.**
9. **The limits in section L**: approved as proposed?
   **Answer: approved.**

## As built (splash and onboarding)

Built alongside Slice 7 but separate from it: no database change, no
migration, and nothing in the payment work changed. Step 8a is live and
verified.

**Step 1: palette, manifest, icons, theme colour.**
- `lib/palette.ts` is the one file that holds the colours: forest
  #1F4D36, beige #F3EBDD, gold #C9A227. The root layout writes them as
  CSS variables (`--ff-forest`, `--ff-beige`, `--ff-gold`); the manifest
  and icons use them directly.
- Contrast (WCAG 2): forest on beige and beige on forest are 8.16 to 1,
  so they pass AA for any text. Gold is 2.04 on beige and 3.99 on
  forest, too low for text, so it is used only as decoration (the icon's
  coin, the bar under each intro title, the splash dot).
- `app/manifest.ts` (content in `lib/app-manifest-core.ts`): name and
  short name "FamilyFi", description "A test family finance app. No real
  money moves.", starts at `/`, standalone, theme colour forest,
  background beige.
- Icons are original artwork drawn from plain shapes
  (`lib/brand-mark-core.ts`): a beige "F" of three bars and a small gold
  coin on forest. No font, image file or download. Made at build time
  with Next's `ImageResponse`: `app/icon.tsx` (32 px, rounded),
  `app/apple-icon.tsx` (180 px) and `app/manifest-icons/[name]` (192,
  512, and a maskable 512 whose shapes sit inside the 80 per cent safe
  circle).
- `app/layout.tsx`: theme colour forest, iPhone home-screen settings
  (`appleWebApp`), and the palette variables. The body and main keep
  their existing look.

**Step 2: intro, splash and `/` routing.**
- `/` is now built per visit: signed in goes to `/app`; not signed in
  and not yet seen the intro goes to `/intro`; otherwise the front page,
  unchanged in wording and look.
- "Seen the intro" is the cookie `familyfi_intro_seen=1`
  (`lib/intro-cookie.ts`): HttpOnly, SameSite lax, whole site, one year,
  Secure on the live site. It is set only by `finishIntroAction`
  (`app/intro/actions.ts`) on Skip or a last-screen button, then the
  visitor goes to `/sign-up`, `/sign-in` or `/join`; the form sends a
  word, never an address.
- `/intro` shows the splash only with no step in the address (the first
  open); it is CSS only and fades after about 1.2 seconds, and a phone
  set to reduce motion skips it. Screens 1 to 3 at `?step=`; "Next" is a
  plain link; Skip (screens 1 and 2) goes to sign-up; screen 3 offers
  all three ways in. A signed-in visitor opening `/intro` goes to `/app`.
- All wording is in `lib/intro-core.ts` (`INTRO_TEXT`), as approved.
  Sign-up, sign-in and join are untouched and take nothing from the
  intro.
- Known limit: the browser's Back button from screen 2 to the bare
  `/intro` address plays the splash again.
- The intro uses only the palette variables. Existing screens keep their
  own colours until a restyle is ordered.
