"use client";

// The Send money form and its Confirm screen.
//
// This runs in the browser, so what the visitor typed stays in the boxes
// after a refusal, and "Change" brings it all back. The server never
// sends the account number back: the Confirm screen shows only its last
// four digits.
//
// "Confirm" sends the payment (Tier 2). The Confirm screen is its own
// small form: hidden fields carry what was reviewed and the one-time key
// the server made for this screen. The server checks it all again from
// the start, and works the account name out again itself.

import { useActionState, useRef, useState, useTransition } from "react";

import {
  INITIAL_REVIEW_STATE,
  moveMoneyIntoPath,
  TEST_BANKS,
  type PurposeId,
  type ReviewState,
  type SendSummary,
} from "../../../../lib/pay-core";
import { PIN_TEXT } from "../../../../lib/pin-core";
import { INITIAL_CONFIRM_STATE } from "../../../../lib/send-core";
import { confirmSendAction, lookUpPayeeAction, reviewSendAction } from "./actions";
import styles from "./page.module.css";
import { ReviewButton } from "./review-button";

export type PayFromChoice = { id: string; name: string };

export function SendForm({
  purpose,
  payFrom,
  startOn,
}: {
  purpose: PurposeId;
  payFrom: readonly PayFromChoice[];
  // The account Pay from starts on: the matching pot, or the wallet.
  startOn: string;
}) {
  const [state, formAction] = useActionState(reviewSendAction, INITIAL_REVIEW_STATE);

  // What the visitor typed, kept here so it survives a refusal and "Change".
  const [bank, setBank] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [narration, setNarration] = useState("");
  const [amount, setAmount] = useState("");
  const [source, setSource] = useState(startOn);

  // The simulated name lookup's answer for the current bank and number.
  const [lookup, setLookup] = useState<{ name: string | null; message: string | null }>({ name: null, message: null });
  const [, startLookup] = useTransition();
  const lookupCount = useRef(0);

  // The review the visitor chose to change, so the form shows again.
  const [changed, setChanged] = useState<ReviewState | null>(null);

  // Ask for the name once a bank and a full 10-digit number are chosen.
  // Only the newest answer is used, if the visitor keeps typing.
  function lookUp(nextBank: string, nextNumber: string) {
    lookupCount.current += 1;
    const ask = lookupCount.current;
    setLookup({ name: null, message: null });
    if (nextBank === "" || !/^[0-9]{10}$/.test(nextNumber)) {
      return;
    }
    startLookup(async () => {
      const answer = await lookUpPayeeAction(nextBank, nextNumber);
      if (ask === lookupCount.current) {
        setLookup(answer.ok ? { name: answer.name, message: null } : { name: null, message: answer.message });
      }
    });
  }

  if (state.kind === "review" && changed !== state) {
    return (
      // A new key gives a fresh Confirm screen, with no earlier refusal.
      <ConfirmScreen
        key={state.sendKey}
        summary={state.summary}
        sendKey={state.sendKey ?? ""}
        fields={{ purpose, bank, accountNumber, narration, amount, payFrom: source }}
        onChange={() => setChanged(state)}
      />
    );
  }

  return (
    <form action={formAction} className={styles.form}>
      <input type="hidden" name="purpose" value={purpose} />

      {state.kind === "refused" ? (
        <div className={styles.error} role="alert">
          <p className={styles.errorText}>{state.message}</p>
          {/* A pot that is short: a way to top it up, opening Move money
              with that pot already chosen as "To". */}
          {state.topUp !== undefined ? (
            <a href={moveMoneyIntoPath(state.topUp.accountId)} className={styles.topUp}>
              Move money into {state.topUp.name}
            </a>
          ) : null}
        </div>
      ) : null}

      <label htmlFor="bank" className={styles.label}>
        Bank
      </label>
      <select
        id="bank"
        name="bank"
        required
        value={bank}
        onChange={(event) => {
          setBank(event.target.value);
          lookUp(event.target.value, accountNumber);
        }}
        className={styles.select}
      >
        <option value="" disabled>
          Choose a bank from the list.
        </option>
        {TEST_BANKS.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name} (test)
          </option>
        ))}
      </select>

      <label htmlFor="accountNumber" className={styles.label}>
        Account number
      </label>
      <input
        id="accountNumber"
        name="accountNumber"
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        required
        value={accountNumber}
        onChange={(event) => {
          setAccountNumber(event.target.value);
          lookUp(bank, event.target.value);
        }}
        aria-describedby="account-number-hint"
        className={styles.input}
      />
      <p id="account-number-hint" className={styles.hint}>
        10 digits starting with 000. Test numbers only.
      </p>

      {/* The account name comes from the simulated lookup; it cannot be
          typed, and the server works it out again itself. */}
      <p className={styles.label} id="account-name-label">
        Account name
      </p>
      <output className={styles.lookup} aria-labelledby="account-name-label" aria-live="polite">
        {lookup.name ?? ""}
      </output>
      {lookup.message !== null ? (
        <p className={styles.error} role="alert">
          {lookup.message}
        </p>
      ) : (
        <p className={styles.hint}>The name on the account, made up for testing.</p>
      )}

      <label htmlFor="narration" className={styles.label}>
        Narration (optional)
      </label>
      <input
        id="narration"
        name="narration"
        type="text"
        autoComplete="off"
        maxLength={40}
        value={narration}
        onChange={(event) => setNarration(event.target.value)}
        className={styles.input}
      />

      <label htmlFor="amount" className={styles.label}>
        Amount (₦)
      </label>
      <input
        id="amount"
        name="amount"
        type="text"
        inputMode="decimal"
        autoComplete="off"
        required
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        aria-describedby="amount-hint"
        className={styles.input}
      />
      <p id="amount-hint" className={styles.hint}>
        Up to ₦1,000,000 at a time
      </p>

      <label htmlFor="payFrom" className={styles.label}>
        Pay from
      </label>
      <select
        id="payFrom"
        name="payFrom"
        required
        value={source}
        onChange={(event) => setSource(event.target.value)}
        className={styles.select}
      >
        {payFrom.map((choice) => (
          <option key={choice.id} value={choice.id}>
            {choice.name}
          </option>
        ))}
      </select>

      <ReviewButton className={styles.button} />
    </form>
  );
}

function ConfirmScreen({
  summary,
  sendKey,
  fields,
  onChange,
}: {
  summary: SendSummary;
  sendKey: string;
  // Exactly what was reviewed. The server checks every one again.
  fields: Record<"purpose" | "bank" | "accountNumber" | "narration" | "amount" | "payFrom", string>;
  onChange: () => void;
}) {
  const [confirmState, confirmAction, pending] = useActionState(confirmSendAction, INITIAL_CONFIRM_STATE);

  return (
    <section className={styles.confirm} aria-labelledby="confirm-title">
      <h2 id="confirm-title" className={styles.confirmTitle}>
        Confirm payment
      </h2>
      <dl className={styles.summary}>
        <SummaryRow label="Paying for" value={summary.purpose} />
        <SummaryRow label="Bank" value={summary.bank} />
        <SummaryRow label="Account number" value={summary.account} />
        <SummaryRow label="Account name" value={summary.name} />
        {summary.narration !== "" ? <SummaryRow label="Narration" value={summary.narration} /> : null}
        <SummaryRow label="Amount" value={summary.amount} />
        <SummaryRow label="Pay from" value={summary.payFrom} />
      </dl>

      {confirmState.kind === "refused" ? (
        <div className={styles.error} role="alert">
          <p className={styles.errorText}>{confirmState.message}</p>
          {confirmState.topUp !== undefined ? (
            <a href={moveMoneyIntoPath(confirmState.topUp.accountId)} className={styles.topUp}>
              Move money into {confirmState.topUp.name}
            </a>
          ) : null}
        </div>
      ) : null}

      <form action={confirmAction} className={styles.confirmButtons}>
        {Object.entries(fields).map(([name, value]) => (
          <input key={name} type="hidden" name={name} value={value} />
        ))}
        <input type="hidden" name="sendKey" value={sendKey} />
        {/* The PIN, checked by the server before anything is sent. It is
            never sent back: after a refusal the box starts empty. */}
        <label htmlFor="send-pin" className={styles.pinLabel}>
          {PIN_TEXT.sendLabel}
        </label>
        <input
          id="send-pin"
          name="pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          maxLength={4}
          required
          className={styles.inputPin}
        />
        <button type="submit" className={styles.button} disabled={pending} aria-disabled={pending}>
          {pending ? "Sending..." : "Confirm"}
        </button>
        <button type="button" className={styles.secondary} disabled={pending} onClick={onChange}>
          Change
        </button>
      </form>
    </section>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.summaryRow}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}
