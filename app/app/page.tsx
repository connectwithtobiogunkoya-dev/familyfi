// The home screen of the app, at the address /app.
//
// Laid out after the design reference (docs/design-reference.png):
//   the top row: the members' avatars, the greeting and household name,
//     and the bell (no dot: there is nothing new yet)
//   the Family Wallet card on the emerald to teal gradient, in rows of
//     left | right: the wallet's name; the balance | an eye to hide it;
//     its test account number | a copy button; the household total | a
//     History pill opening /app/history
//   three tiles: Add money (pale mint), Send (lavender), Move (blue)
//   for an owner on their own, the invite card with the couple drawing
//   "Your household pots": white cards, two per row (an odd last card
//     takes the full row), each with its share of the household total as
//     a bar and a percent, and each opening its statement; then, while
//     writes are on, the "Add a pot" card, or at 6 pots the sentence that
//     no more are allowed
// Nothing on this screen moves money by itself.
//
// The few parts that react to a tap (the eye, copy and the bell) are
// small browser components; the rest is built on the server.
//
// The server reads the balances, builds the finished page, and sends only
// the result to the visitor's phone.

import type { Metadata } from "next";
import Image from "next/image";
import { cookies } from "next/headers";
import { connection } from "next/server";

import { readMonthReview, readNotifications } from "../../lib/activity";
import { errorSentence } from "../../lib/errors";
import { getProfile } from "../../lib/auth-db";
import { GUIDE_COOKIE, shouldShowGuide } from "../../lib/guide-core";
import { greeting, householdTotal, potPurpose, potShare, potShareLabel } from "../../lib/home-core";
import { atPotLimit, POT_TEXT } from "../../lib/pots-core";
import { readMyHouseholdMembers } from "../../lib/household";
import { showLoneOwnerBanner } from "../../lib/household-screen";
import { getHouseholdBalances } from "../../lib/ledger";
import { formatNaira } from "../../lib/money";
import { readNotice } from "../../lib/notices";
import { requirePin } from "../../lib/session";
import { writesEnabled } from "../../lib/settings";
import { AddPotCard } from "./add-pot-card";
import { HeroBalance } from "./hero-balance";
import { HomeGuide } from "./home-guide";
import { HomeIcon, type HomeIconName } from "./home-icons";
import { MemberAvatars } from "./member-avatars";
import { MonthReviewSection } from "./month-review";
import { NotificationsBell } from "./notifications-bell";
import styles from "./page.module.css";
import { PayIcon } from "./pay/pay-icons";
import couple from "../../public/illustrations/couple.png";

export const metadata: Metadata = {
  title: "FamilyFi",
};

// What the screen needs for one card: a name and ready-to-read money text,
// with the exact balance kept for the pot's share of the total.
type Card = {
  id: string;
  name: string;
  amount: string;
  balanceKobo: string;
};

// A pot's card colour, by the pot it matches (any other pot is teal).
const POT_TONES = { rent: "rent", school_fees: "school_fees", groceries: "groceries" } as const;

// The three action tiles, each with its own tint: Add money pale mint,
// Send lavender, Move blue.
const ACTIONS: readonly { href: string; icon: HomeIconName; title: string; hint: string; tone: "tileAdd" | "tileSend" | "tileMove" }[] = [
  { href: "/app/add-money", icon: "add", title: "Add money", hint: "Bring money in", tone: "tileAdd" },
  { href: "/app/pay", icon: "send", title: "Send", hint: "Send money out", tone: "tileSend" },
  { href: "/app/move-money", icon: "move", title: "Move", hint: "Between your pots", tone: "tileMove" },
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
  const person = await requirePin();

  // Who is in the household, for the avatars and the banner. A failed read
  // just means no avatars and no banner.
  const membersOutcome = await readMyHouseholdMembers();
  const members = membersOutcome.status === "members" ? membersOutcome.members : null;
  const lonelyOwner = showLoneOwnerBanner(membersOutcome);

  // A confirmation from the address, such as ?notice=moved. Only the exact
  // codes "moved" and "replayed" are accepted, each as a fixed sentence.
  const params = await searchParams;
  const notice = readNotice(params.notice);

  // "Let me show you around": after the success screen (?guide=start, once
  // per browser) or from Help and FAQs (?guide=again).
  const showGuide = shouldShowGuide(params.guide, (await cookies()).get(GUIDE_COOKIE)?.value);
  const canMoveMoney = writesEnabled();

  let wallet: Card | null = null;
  let pots: Card[] = [];
  let total: string | null = null;
  let totalKobo: bigint | null = null;

  try {
    const balances = await getHouseholdBalances(person.householdId);

    for (const account of balances) {
      const card: Card = {
        id: account.account_id,
        name: account.name,
        amount: formatNaira(account.balance_kobo),
        balanceKobo: account.balance_kobo,
      };

      if (account.kind === "wallet") {
        wallet = card;
      } else {
        pots.push(card);
      }
    }

    // The wallet and the pots together. The bank account is never read.
    totalKobo = householdTotal(balances);
    total = totalKobo === null ? null : formatNaira(totalKobo);
  } catch {
    // Whatever went wrong, the visitor sees only the calm message below.
    // The reason is written to the server's log by the ledger reader.
    wallet = null;
    pots = [];
    total = null;
    totalKobo = null;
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

  // The bell's list and the Monthly review, for the person from the
  // session. Either failing shows the plain load-failed sentence there.
  const [notifications, review] = await Promise.all([readNotifications(person.customerId), readMonthReview(person.customerId)]);

  return (
    <div className={styles.screen}>
      {notice !== null ? (
        <p className={styles.confirmation} role="status">
          {notice}
        </p>
      ) : null}

      {/* The top row, on the page: the avatars, the greeting and the
          household name, and the bell. */}
      <header className={styles.topBar}>
        {members !== null && members.length > 0 ? <MemberAvatars members={members} /> : null}
        <div className={styles.hello}>
          <h1 className={styles.greeting}>
            {greeting(person.fullName)} <span aria-hidden="true">👋</span>
          </h1>
          <p className={styles.family}>{person.householdName}</p>
        </div>
        <NotificationsBell notifications={notifications} />
      </header>

      {/* The Family Wallet card (hero-balance.tsx), with a faint drawing of
          a house on a hill behind it, for decoration only. */}
      {wallet !== null ? (
        <section className={styles.hero} aria-label={wallet.name} data-guide="wallet">
          <svg className={styles.heroArt} viewBox="0 0 200 160" aria-hidden="true" focusable="false">
            <path className={styles.heroHill} d="M0 150 C60 140 90 70 200 40 L200 160 L0 160 Z" />
            <path className={styles.heroHouse} d="M120 80 L150 54 L180 80 M126 76 V104 H174 V76" />
            <path className={styles.heroHeart} d="M150 92 c-6 -5 -10 -8 -10 -12 a5 5 0 0 1 10 -1 a5 5 0 0 1 10 1 c0 4 -4 7 -10 12 Z" />
          </svg>
          <HeroBalance
            walletName={wallet.name}
            walletAmount={wallet.amount}
            statementHref={statementAddress(wallet.id)}
            accountNumber={walletNumber}
            total={total}
          />
        </section>
      ) : null}

      {/* Add money, Send money and Move money. When money movement is
          paused, they are replaced by the fixed paused sentence. Send
          opens the Pay page, where the visitor chooses what the payment
          is for. */}
      <section className={styles.actions} aria-label="Money actions" data-guide="actions">
        {canMoveMoney ? (
          <ul className={styles.tiles}>
            {ACTIONS.map((action) => (
              <li key={action.href}>
                <a href={action.href} className={`${styles.tile} ${styles[action.tone]}`}>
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
          members cannot be read, there is no card and no error. */}
      {lonelyOwner ? (
        <section className={styles.banner} aria-labelledby="invite-title">
          <Image src={couple} alt="A couple smiling at a phone together" className={styles.bannerArt} sizes="140px" />
          <div className={styles.bannerBody}>
            <p id="invite-title" className={styles.bannerText}>
              {"You're the only one here yet."}
            </p>
            <p className={styles.bannerHint}>Invite your spouse to manage your household finances together.</p>
            <a href="/app/household" className={styles.inviteButton}>
              <HomeIcon name="invite" />
              Invite your spouse
            </a>
          </div>
        </section>
      ) : null}

      {wallet === null ? (
        <p className={styles.notice} role="status">
          We could not load the balances right now. Please try again in a moment.
        </p>
      ) : (
        <section aria-labelledby="pots-title" data-guide="pots">
          <h2 id="pots-title" className={styles.sectionTitle}>
            Your household pots
          </h2>
          <ul className={styles.pots}>
            {/* Two pots per row; an odd last pot takes the whole row. Each
                card is a link to that pot's statement. */}
            {pots.map((pot) => {
              const purpose = potPurpose(pot.name);
              const tone = purpose === null ? "otherPot" : POT_TONES[purpose];
              const share = potShare(pot.balanceKobo, totalKobo);
              return (
                <li key={pot.id}>
                  <a href={statementAddress(pot.id)} className={`${styles.pot} ${styles[tone]}`}>
                    <span className={styles.potTop}>
                      <span className={styles.potIcon}>
                        {purpose === null ? <HomeIcon name="pot" /> : <PayIcon tile={purpose} />}
                      </span>
                      <span className={styles.potText}>
                        <span className={styles.potName}>{pot.name}</span>
                        <span className={styles.potAmount}>{pot.amount}</span>
                      </span>
                    </span>
                    <span className={styles.potShare}>
                      <span className={styles.potTrack} aria-hidden="true">
                        <span className={styles.potBar} style={{ width: `${share}%` }} />
                      </span>
                      <span className={styles.potPercent} aria-hidden="true">
                        {share}%
                      </span>
                      <span className={styles.srOnly}>{potShareLabel(share)}</span>
                    </span>
                  </a>
                </li>
              );
            })}
            {/* Add a pot: only while writes are on, like moving money. At
                6 pots the card is a plain sentence instead. */}
            {canMoveMoney ? (
              <li>
                {atPotLimit(pots.length) ? (
                  <p className={`${styles.pot} ${styles.potLimit}`}>{POT_TEXT.atLimit}</p>
                ) : (
                  <AddPotCard />
                )}
              </li>
            ) : null}
          </ul>
        </section>
      )}

      {/* The Monthly review (month-review.tsx), after the pots. */}
      <MonthReviewSection review={review} />

      {showGuide ? <HomeGuide /> : null}
    </div>
  );
}
