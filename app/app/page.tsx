// The home screen of the app, at the address /app.
//
// A deep teal card at the top greets the signed-in person, shows what the
// household holds in total, and has three round tiles: Add money, Send
// and Move. The wallet and the pots are white cards below, each opening
// its statement. Nothing on this screen moves money by itself.
//
// This is a server page. The server reads the balances, builds the
// finished page, and sends only the result to the visitor's phone. No
// code from this file runs in the browser.

import type { Metadata } from "next";
import { connection } from "next/server";

import { errorSentence } from "../../lib/errors";
import { greeting, householdTotal } from "../../lib/home-core";
import { readMyHouseholdMembers } from "../../lib/household";
import { showLoneOwnerBanner } from "../../lib/household-screen";
import { getHouseholdBalances } from "../../lib/ledger";
import { formatNaira } from "../../lib/money";
import { readNotice } from "../../lib/notices";
import { requireSession } from "../../lib/session";
import { writesEnabled } from "../../lib/settings";
import { HomeIcon } from "./home-icons";
import styles from "./page.module.css";

export const metadata: Metadata = {
  title: "FamilyFi",
};

// What the screen needs for one card: a name and ready-to-read money text.
type Card = {
  id: string;
  name: string;
  amount: string;
};

// The address of an account's statement. The id comes from the database,
// and is encoded anyway so it can never change the shape of the address.
function statementAddress(accountId: string): string {
  return `/app/accounts/${encodeURIComponent(accountId)}`;
}

export default async function AppHomePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  // Wait for a real visit before doing anything. Without this line, the
  // page would be built once when the site is deployed and would show
  // the same old balances to everyone afterwards.
  await connection();

  // The signed-in person, before anything is read. With no session, this
  // sends the visitor to /sign-in and nothing is read from the database.
  // The household is always this person's own, from their session.
  const person = await requireSession();

  // Who is in the household, for the banner below the header. A failed
  // read just means no banner.
  const lonelyOwner = showLoneOwnerBanner(await readMyHouseholdMembers());

  // A confirmation from the address, such as ?notice=moved. Only the exact
  // codes "moved" and "replayed" are accepted, each as a fixed sentence.
  const notice = readNotice((await searchParams).notice);
  const canMoveMoney = writesEnabled();

  let wallet: Card | null = null;
  let pots: Card[] = [];
  let total: string | null = null;

  try {
    const balances = await getHouseholdBalances(person.householdId);

    for (const account of balances) {
      const card: Card = {
        id: account.account_id,
        name: account.name,
        amount: formatNaira(account.balance_kobo),
      };

      if (account.kind === "wallet") {
        wallet = card;
      } else {
        pots.push(card);
      }
    }

    // The wallet and the pots together. The bank account is never read.
    const totalKobo = householdTotal(balances);
    total = totalKobo === null ? null : formatNaira(totalKobo);
  } catch {
    // Whatever went wrong, the visitor sees only the calm message below.
    // The reason is written to the server's log by the ledger reader.
    wallet = null;
    pots = [];
    total = null;
  }

  return (
    <div className={styles.screen}>
      {notice !== null ? (
        <p className={styles.confirmation} role="status">
          {notice}
        </p>
      ) : null}

      {/* The hero card. The greeting uses the name the session already
          holds; Profile is a tab, and Household is reached from Profile. */}
      <section className={styles.hero} aria-labelledby="greeting">
        <h1 id="greeting" className={styles.greeting}>
          {greeting(person.fullName)}
        </h1>
        <p className={styles.family}>{person.householdName}</p>
        {wallet !== null && total !== null ? <p className={styles.total}>{total}</p> : null}

        {/* The ways to Add money, Send money and Move money. When money
            movement is paused, the tiles are replaced by the fixed paused
            sentence. Send opens the Pay page, where the visitor chooses
            what the payment is for. */}
        {canMoveMoney ? (
          <ul className={styles.tiles}>
            <li>
              <a href="/app/add-money" className={styles.tile}>
                <span className={styles.tileIcon}>
                  <HomeIcon name="add" />
                </span>
                Add money
              </a>
            </li>
            <li>
              <a href="/app/pay" className={styles.tile}>
                <span className={styles.tileIcon}>
                  <HomeIcon name="send" />
                </span>
                Send
              </a>
            </li>
            <li>
              <a href="/app/move-money" className={styles.tile}>
                <span className={styles.tileIcon}>
                  <HomeIcon name="move" />
                </span>
                Move
              </a>
            </li>
          </ul>
        ) : (
          <p className={styles.paused}>{errorSentence("writes_off")}</p>
        )}
      </section>

      {/* Only for an owner who is the household's one member. If the
          members cannot be read, there is no banner and no error. */}
      {lonelyOwner ? (
        <a href="/app/household" className={styles.banner}>
          {"You're the only one here yet. Invite your partner from Household."}
        </a>
      ) : null}

      {wallet === null ? (
        <p className={styles.notice} role="status">
          We could not load the balances right now. Please try again in a moment.
        </p>
      ) : (
        <ul className={styles.accounts}>
          {/* Each card is a link to that account's statement. */}
          {[wallet, ...pots].map((account) => (
            <li key={account.id}>
              <a href={statementAddress(account.id)} className={styles.account}>
                <span className={styles.accountName}>{account.name}</span>
                <span className={styles.accountAmount}>{account.amount}</span>
                {/* A visual cue that the card opens a statement. Screen
                    readers skip it, and read the link by its name and
                    amount. */}
                <span className={styles.chevron} aria-hidden="true">
                  ›
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
