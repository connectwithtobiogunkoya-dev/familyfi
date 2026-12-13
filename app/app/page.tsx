// The home screen of the app, at the address /app.
//
// A deep teal card at the top, in rows of left | right: the greeting and
// household name | the members' avatars and a bell; the Family Wallet's
// balance | an eye to hide it; its test account number | a copy button;
// the household total | a History pill opening /app/history. A
// lighter card below holds Add money, Send and Move. The pots are white
// cards, two per row, each opening its statement. Nothing on this screen
// moves money by itself.
//
// The few parts that react to a tap (the eye, copy and the bell) are
// small browser components; the rest is built on the server.
//
// The server reads the balances, builds the finished page, and sends only
// the result to the visitor's phone.

import type { Metadata } from "next";
import { connection } from "next/server";

import { errorSentence } from "../../lib/errors";
import { getProfile } from "../../lib/auth-db";
import { greeting, householdTotal, potPurpose } from "../../lib/home-core";
import { readMyHouseholdMembers } from "../../lib/household";
import { showLoneOwnerBanner } from "../../lib/household-screen";
import { getHouseholdBalances } from "../../lib/ledger";
import { formatNaira } from "../../lib/money";
import { readNotice } from "../../lib/notices";
import { requireSession } from "../../lib/session";
import { writesEnabled } from "../../lib/settings";
import { HeroBalance } from "./hero-balance";
import { HomeIcon, type HomeIconName } from "./home-icons";
import { MemberAvatars } from "./member-avatars";
import { NotificationsBell } from "./notifications-bell";
import styles from "./page.module.css";
import { PayIcon } from "./pay/pay-icons";

export const metadata: Metadata = {
  title: "FamilyFi",
};

// What the screen needs for one card: a name and ready-to-read money text.
type Card = {
  id: string;
  name: string;
  amount: string;
};

// The three actions on the lighter card.
// Add money stands out on a light orange tint; Send and Move stay on the mint.
const ACTIONS: readonly { href: string; icon: HomeIconName; title: string; hint: string; warm: boolean }[] = [
  { href: "/app/add-money", icon: "add", title: "Add money", hint: "Bring money in", warm: true },
  { href: "/app/pay", icon: "send", title: "Send", hint: "Send money out", warm: false },
  { href: "/app/move-money", icon: "move", title: "Move", hint: "Between your pots", warm: false },
];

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

  // Who is in the household, for the avatars and the banner. A failed read
  // just means no avatars and no banner.
  const membersOutcome = await readMyHouseholdMembers();
  const members = membersOutcome.status === "members" ? membersOutcome.members : null;
  const lonelyOwner = showLoneOwnerBanner(membersOutcome);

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

  // The Family Wallet's 10-digit test account number, read through the
  // person's own profile (their customer id comes from the session). Any
  // failure just means no number on the card.
  let walletNumber: string | null = null;
  if (wallet !== null) {
    try {
      const profile = await getProfile(person.customerId);
      walletNumber = profile?.accounts.find((account) => account.kind === "wallet")?.accountNumber ?? null;
    } catch {
      walletNumber = null;
    }
  }

  return (
    <div className={styles.screen}>
      {notice !== null ? (
        <p className={styles.confirmation} role="status">
          {notice}
        </p>
      ) : null}

      {/* The hero card: the greeting with the avatars and the bell, then
          the Family Wallet's rows (hero-balance.tsx). */}
      <section className={styles.hero} aria-labelledby="greeting">
        <div className={styles.heroTop}>
          <div>
            <h1 id="greeting" className={styles.greeting}>
              {greeting(person.fullName)} <span aria-hidden="true">👋</span>
            </h1>
            <p className={styles.family}>{person.householdName}</p>
          </div>
          <div className={styles.heroTopRight}>
            {members !== null && members.length > 0 ? <MemberAvatars members={members} /> : null}
            <NotificationsBell />
          </div>
        </div>
        {wallet !== null ? (
          <HeroBalance
            walletName={wallet.name}
            walletAmount={wallet.amount}
            statementHref={statementAddress(wallet.id)}
            accountNumber={walletNumber}
            total={total}
          />
        ) : null}
      </section>

      {/* The ways to Add money, Send money and Move money, on a lighter
          card. When money movement is paused, they are replaced by the
          fixed paused sentence. Send opens the Pay page, where the visitor
          chooses what the payment is for. */}
      <section className={styles.actions} aria-label="Money actions">
        {canMoveMoney ? (
          <ul className={styles.tiles}>
            {ACTIONS.map((action) => (
              <li key={action.href}>
                <a href={action.href} className={action.warm ? `${styles.tile} ${styles.tileWarm}` : styles.tile}>
                  <span className={styles.tileIcon}>
                    <HomeIcon name={action.icon} />
                  </span>
                  <span className={styles.tileTitle}>{action.title}</span>
                  <span className={styles.tileHint}>{action.hint}</span>
                </a>
              </li>
            ))}
          </ul>
        ) : (
          <p className={styles.paused}>{errorSentence("writes_off")}</p>
        )}
      </section>

      {/* Only for an owner who is the household's one member. If the
          members cannot be read, there is no banner and no error. */}
      {lonelyOwner ? (
        <div className={styles.banner}>
          <p className={styles.bannerText}>{"You're the only one here yet."}</p>
          <a href="/app/household" className={styles.inviteButton}>
            Invite your spouse
          </a>
        </div>
      ) : null}

      {wallet === null ? (
        <p className={styles.notice} role="status">
          We could not load the balances right now. Please try again in a moment.
        </p>
      ) : (
        <ul className={styles.pots}>
          {/* Two pots per row. Each card is a link to that pot's statement. */}
          {pots.map((pot) => {
            const purpose = potPurpose(pot.name);
            return (
              <li key={pot.id}>
                <a href={statementAddress(pot.id)} className={styles.pot}>
                  <span className={`${styles.potIcon} ${styles[purpose ?? "otherPot"]}`}>
                    {purpose === null ? <HomeIcon name="pot" /> : <PayIcon tile={purpose} />}
                  </span>
                  <span className={styles.potName}>{pot.name}</span>
                  <span className={styles.potAmount}>{pot.amount}</span>
                </a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
