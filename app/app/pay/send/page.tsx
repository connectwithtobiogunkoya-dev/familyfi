// The Send money screen, at /app/pay/send?purpose=rent.
//
// It shows the form for one purpose: bank (simulated list), account
// number, the simulated account name, an optional narration, the amount,
// and the account to pay from (the wallet first, then the pots). The
// form leads to a Confirm screen, and Confirm sends the payment (Tier 2,
// lib/sends.ts). The money goes to the household's Payments out account;
// nothing leaves FamilyFi.
//
// The purpose comes from the address and must be on the fixed list;
// anything else goes back to the Pay page.

import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { connection } from "next/server";

import { getHouseholdBalances, type AccountBalance } from "../../../../lib/ledger";
import { purposePotName } from "../../../../lib/home-core";
import { purposeLabel, readPurpose } from "../../../../lib/pay-core";
import { requireSession } from "../../../../lib/session";
import styles from "./page.module.css";
import { BackButton } from "../../back-button";
import { SendForm } from "./send-form";

export const metadata: Metadata = {
  title: "FamilyFi",
};

export default async function SendMoneyPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // The signed-in person, before anything is read. With no session, this
  // sends the visitor to /sign-in.
  const person = await requireSession();

  const purpose = readPurpose((await searchParams).purpose);
  if (purpose === null) {
    redirect("/app/pay");
  }

  // The wallet and the pots, from the database. The bank account is never
  // returned, so it can never be chosen to pay from.
  let accounts: AccountBalance[] = [];
  try {
    accounts = await getHouseholdBalances(person.householdId);
  } catch {
    // The reason is written to the server log by the ledger reader.
    accounts = [];
  }

  const wallet = accounts.find((account) => account.kind === "wallet");
  const pots = accounts.filter((account) => account.kind === "pot");

  // Pay from starts on the pot that matches the purpose (Rent, School
  // fees, Groceries), or on the wallet when none does.
  const matchingPot = pots.find((pot) => pot.name === purposePotName(purpose));

  return (
    <div className={styles.screen}>
      <BackButton />
      <h1 className={styles.title}>Send money</h1>
      <p className={styles.purpose}>Paying for: {purposeLabel(purpose)}</p>

      {wallet === undefined ? (
        <p className={styles.notice} role="status">
          We could not load your accounts right now. Please try again.
        </p>
      ) : (
        <>
          <SendForm
            purpose={purpose}
            payFrom={[wallet, ...pots].map((account) => ({ id: account.account_id, name: account.name }))}
            startOn={(matchingPot ?? wallet).account_id}
          />
          <p className={styles.note}>This is a simulated payment. No real money leaves FamilyFi.</p>
        </>
      )}
    </div>
  );
}
