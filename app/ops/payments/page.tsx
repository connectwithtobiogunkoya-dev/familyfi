// The payment flow page (internal), at /ops/payments. Read only.
//
// For the owner, to follow each Add money payment from FamilyFi through
// Hearth Pay and back by webhook to the ledger, with the day's
// reconciliation. It sits outside /app, with its own plain look, and is
// not for households: it needs the admin key (OPS_ADMIN_KEY), not a
// session. With no admin key set, the page is closed.
//
// It shows no names, phones, emails, NIN, BVN or access codes: the
// database function returns none, and lib/ops-core.ts copies only the
// fields shown here. It is built fresh for every visit and never stored,
// and asks search engines not to list it.

import type { Metadata } from "next";
import { connection } from "next/server";

import { lagosDateTime } from "../../../lib/lagos-time";
import { formatNaira } from "../../../lib/money";
import { getOpsKey, opsSignedIn, readOpsPaymentFlow } from "../../../lib/ops";
import { ageText, OPS_TEXT } from "../../../lib/ops-core";
import { opsSignOutAction } from "./actions";
import { KeyForm } from "./key-form";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: OPS_TEXT.title,
  robots: { index: false, follow: false },
};

function when(moment: string | null): string {
  return moment === null ? "" : (lagosDateTime(moment) ?? moment);
}

export default async function OpsPaymentsPage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  if (getOpsKey() === null) {
    return (
      <main className={styles.page} data-ff-own-look="">
        <h1 className={styles.title}>{OPS_TEXT.title}</h1>
        <p className={styles.notice}>{OPS_TEXT.notSetUp}</p>
      </main>
    );
  }

  if (!(await opsSignedIn())) {
    return (
      <main className={styles.page} data-ff-own-look="">
        <h1 className={styles.title}>{OPS_TEXT.title}</h1>
        <KeyForm />
      </main>
    );
  }

  const flow = await readOpsPaymentFlow();

  return (
    <main className={styles.page} data-ff-own-look="">
      <div className={styles.top}>
        <h1 className={styles.title}>{OPS_TEXT.title}</h1>
        <form action={opsSignOutAction}>
          <button type="submit" className={styles.link}>
            {OPS_TEXT.signOut}
          </button>
        </form>
      </div>

      {flow === null ? (
        <p className={styles.notice} role="status">
          {OPS_TEXT.failed}
        </p>
      ) : (
        <>
          <section aria-labelledby="ops-payments">
            <h2 id="ops-payments" className={styles.heading}>
              {OPS_TEXT.payments}
            </h2>
            {flow.payments.length === 0 ? <p>{OPS_TEXT.none}</p> : null}
            <ol className={styles.payments}>
              {flow.payments.map((p) => (
                <li key={p.reference} className={styles.payment}>
                  <p className={styles.line}>
                    <code>{p.reference}</code> <strong>{p.status}</strong>
                    {p.heldReason !== null ? ` (${p.heldReason})` : null} {formatNaira(p.amountKobo)}
                  </p>
                  <p className={styles.meta}>
                    {when(p.createdAt)} · household <code>{p.householdShort}</code> · webhook settled: {p.webhookSettled ? "yes" : "no"} · ledger:{" "}
                    {p.transactionId !== null ? <code>{p.transactionId}</code> : "none"}
                  </p>
                  <div className={styles.nested}>
                    {p.gateway === null ? (
                      <p className={styles.meta}>Hearth Pay: none</p>
                    ) : (
                      <>
                        <p className={styles.meta}>
                          Hearth Pay: <strong>{p.gateway.status}</strong> {formatNaira(p.gateway.amountKobo)} · started {when(p.gateway.createdAt)}
                          {p.gateway.completedAt !== null ? ` · completed ${when(p.gateway.completedAt)}` : ""}
                        </p>
                        <ul className={styles.list}>
                          {p.gateway.events.map((e) => (
                            <li key={e.eventId}>
                              <code>{e.eventId}</code> {e.type} · {when(e.createdAt)}
                              <ul className={styles.list}>
                                {e.deliveries.map((d, i) => (
                                  <li key={i}>
                                    delivery {when(d.attemptedAt)}: {d.result}
                                    {d.httpStatus !== null ? ` (HTTP ${d.httpStatus})` : ""}
                                  </li>
                                ))}
                              </ul>
                            </li>
                          ))}
                        </ul>
                      </>
                    )}
                    {p.webhooks.length > 0 ? (
                      <ul className={styles.list}>
                        {p.webhooks.map((w) => (
                          <li key={w.eventId}>
                            webhook received <code>{w.eventId}</code> {w.type} · {w.outcome} · {when(w.receivedAt)}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className={styles.meta}>webhook received: none</p>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </section>

          <section aria-labelledby="ops-refusals">
            <h2 id="ops-refusals" className={styles.heading}>
              {OPS_TEXT.refusals}
            </h2>
            <table className={styles.table}>
              <tbody>
                {flow.refusals.map((r) => (
                  <tr key={r.reason}>
                    <th scope="row">{r.reason}</th>
                    <td>{r.count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section aria-labelledby="ops-totals">
            <h2 id="ops-totals" className={styles.heading}>
              {OPS_TEXT.totals}
            </h2>
            <table className={styles.table}>
              <tbody>
                {flow.totals.map((t) => (
                  <tr key={t.label}>
                    <th scope="row">{t.label}</th>
                    <td>{t.value}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          <section aria-labelledby="ops-exceptions">
            <h2 id="ops-exceptions" className={styles.heading}>
              {OPS_TEXT.exceptions}
            </h2>
            {flow.exceptions.length === 0 ? (
              <p>{OPS_TEXT.none}</p>
            ) : (
              <ul className={styles.list}>
                {flow.exceptions.map((e, i) => (
                  <li key={i}>
                    <strong>{e.kind}</strong> {e.reference !== null ? <code>{e.reference}</code> : null}
                    {e.householdShort !== null ? (
                      <>
                        {" "}
                        · household <code>{e.householdShort}</code>
                      </>
                    ) : null}
                    {e.amountKobo !== null ? ` · ${formatNaira(e.amountKobo)}` : ""} · {ageText(e.ageSeconds)} · {e.note}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </main>
  );
}
