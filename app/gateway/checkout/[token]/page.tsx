// The simulated payment company's checkout page, at
// /gateway/checkout/<token>.
//
// It belongs to Hearth Pay, a simulated payment company, not to FamilyFi:
// it needs no FamilyFi session and reads nothing of FamilyFi's. The token
// in the address is the only key. The page shows the amount only: never
// the merchant's reference as text, a status code, a reason or a message.
// Every sentence is from the approved list in
// lib/gateway/checkout-core.ts.

import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";

import { CHECKOUT_TEXT, formatAmount, readActionResult } from "../../../../lib/gateway/checkout-core";
import { loadCheckoutPage } from "../../../../lib/gateway/checkout";
import { chooseAction, sendAgainAction } from "./actions";
import styles from "./page.module.css";
import { PendingButton } from "./pending-button";

export const metadata: Metadata = {
  title: CHECKOUT_TEXT.name,
};

export default async function CheckoutPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit, so the page is built fresh every time and never
  // served from a stored copy.
  await connection();

  const { token } = await params;
  const view = await loadCheckoutPage(token);
  if (view.kind === "not_found") {
    notFound();
  }

  // One fixed word from the address, put there by a button's action.
  const result = readActionResult((await searchParams).result);

  // Hearth Pay's own header band, then a line saying the visitor has left
  // FamilyFi, then what this page is.
  const header = (
    <>
      <header className={styles.band}>
        <span className={styles.logo} aria-hidden="true">
          {CHECKOUT_TEXT.header.charAt(0)}
        </span>
        <p className={styles.brand}>{CHECKOUT_TEXT.header}</p>
      </header>
      <p className={styles.left}>{CHECKOUT_TEXT.leftFamilyFi}</p>
      <p className={styles.intro}>{CHECKOUT_TEXT.intro}</p>
    </>
  );

  if (view.kind === "not_set_up" || view.kind === "unavailable") {
    return (
      <div className={styles.screen} data-ff-own-look="">
        {header}
        <p className={styles.notice} role="status">
          {view.kind === "not_set_up" ? CHECKOUT_TEXT.notSetUp : CHECKOUT_TEXT.unavailable}
        </p>
      </div>
    );
  }

  const amount = (
    <section className={styles.amountCard} aria-label={CHECKOUT_TEXT.payee}>
      <h1 className={styles.payee}>{CHECKOUT_TEXT.payee}</h1>
      <p className={styles.amount}>{formatAmount(view.amountKobo)}</p>
    </section>
  );

  const unavailableNotice =
    result === "unavailable" ? (
      <p className={styles.alert} role="alert">
        {CHECKOUT_TEXT.unavailable}
      </p>
    ) : null;

  if (view.kind === "choose") {
    return (
      <div className={styles.screen} data-ff-own-look="">
        {header}
        {amount}
        {unavailableNotice}
        <form action={chooseAction} className={styles.actions}>
          <input type="hidden" name="token" value={token} />
          <PendingButton label={CHECKOUT_TEXT.pay} name="choice" value="succeeded" className={styles.primary} />
          <PendingButton label={CHECKOUT_TEXT.decline} name="choice" value="failed" className={styles.secondary} />
          <PendingButton label={CHECKOUT_TEXT.close} name="choice" value="abandoned" className={styles.secondary} />
        </form>
      </div>
    );
  }

  if (view.kind === "expired") {
    return (
      <div className={styles.screen} data-ff-own-look="">
        {header}
        {amount}
        <p className={styles.notice} role="status">
          {CHECKOUT_TEXT.expired}
        </p>
        {unavailableNotice}
        <div className={styles.actions}>
          <a href={view.returnUrl} className={styles.link}>
            {CHECKOUT_TEXT.returnLink}
          </a>
          <form action={chooseAction} className={styles.actions}>
            <input type="hidden" name="token" value={token} />
            <PendingButton label={CHECKOUT_TEXT.close} name="choice" value="abandoned" className={styles.secondary} />
          </form>
        </div>
      </div>
    );
  }

  // Finished: the outcome, Return, and (not after closing) Send again.
  const outcomeSentence =
    view.outcome === "succeeded" ? CHECKOUT_TEXT.succeeded : view.outcome === "failed" ? CHECKOUT_TEXT.failed : CHECKOUT_TEXT.abandoned;
  const showNotDelivered = result === "not_delivered" && view.outcome !== "abandoned";

  return (
    <div className={styles.screen} data-ff-own-look="">
      {header}
      {amount}
      <p className={styles.outcome} role="status">
        {outcomeSentence}
      </p>
      {showNotDelivered ? (
        <p className={styles.alert} role="alert">
          {CHECKOUT_TEXT.notDelivered}
        </p>
      ) : null}
      {unavailableNotice}
      <div className={styles.actions}>
        <a href={view.returnUrl} className={styles.link}>
          {CHECKOUT_TEXT.returnLink}
        </a>
        {view.canSendAgain ? (
          <form action={sendAgainAction} className={styles.actions}>
            <input type="hidden" name="token" value={token} />
            <PendingButton label={CHECKOUT_TEXT.sendAgain} className={styles.secondary} />
          </form>
        ) : null}
      </div>
    </div>
  );
}
