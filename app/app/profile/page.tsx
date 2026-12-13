// The profile screen, at /app/profile.
//
// It shows the signed-in person's own details, the household's members
// (and, for an owner on their own, "Add your partner"), their identity
// check, their
// access code, their household's wallet and pots with test account
// numbers, and the "Sign out" button.
//
// The person always comes from this browser's session, here on the
// server. Nothing in the address or any form can choose whose profile is
// shown, and nothing from the profile is ever put in an address.
//
// It is built fresh for every visit and never stored.

import type { Metadata } from "next";
import { connection } from "next/server";

import { formatAccessCode, tidyAccessCode } from "../../../lib/access-code";
import { getProfile } from "../../../lib/auth-db";
import { readMyHouseholdMembers, readMyInvite } from "../../../lib/household";
import { householdView } from "../../../lib/household-screen";
import { familyRoleLabel, HOUSEHOLD_SECTION_TEXT, inviteView, type InviteView } from "../../../lib/profile-household";
import { profileDisplay } from "../../../lib/profile-core";
import { TEST_EMAIL_LABEL } from "../../../lib/test-contact-core";
import { getMyAccessCode, requirePin } from "../../../lib/session";
import { AccessCode } from "../../welcome/access-code";
import { GearIcon } from "../settings/gear-icon";
import { InvitePartner } from "./invite-partner";
import styles from "./page.module.css";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = {
  title: "FamilyFi",
};

// The one sentence shown when something on this page cannot be read. It
// reads correctly for an owner and a partner alike.
const LOAD_FAILED_SENTENCE = "We could not load this right now. Please try again.";

export default async function ProfilePage() {
  // Wait for a real visit, so this page is never served from a stored copy.
  await connection();

  // No session: a redirect to /sign-in. It works by stopping the page, so
  // it is never inside a try block.
  const person = await requirePin();

  const [profile, code] = await Promise.all([getProfile(person.customerId), getMyAccessCode()]);

  // "‹ Back to my household" on the left; the gear that opens Settings
  // (identity step 4) on the right.
  const backLink = (
    <div className={styles.topRow}>
      <a href="/app" className={styles.back}>
        ‹ Back to my household
      </a>
      <a href="/app/settings" className={styles.gear} aria-label="Settings">
        <GearIcon />
      </a>
    </div>
  );

  // Household (members and the partner invite) is reached from here,
  // since Profile became a tab in the bottom navigation.
  const householdLink = (
    <a href="/app/household" className={styles.householdLink}>
      Household
    </a>
  );

  if (profile === null) {
    return (
      <div className={styles.screen}>
        {backLink}
        <h1 className={styles.title}>Profile</h1>
        {householdLink}
        <p className={styles.notice} role="status">
          {LOAD_FAILED_SENTENCE}
        </p>
        <SignOutButton />
      </div>
    );
  }

  const shown = profileDisplay(profile);

  // Who is in the household. The invite is read only for an owner on
  // their own; a partner's page never asks for it.
  const members = await readMyHouseholdMembers();
  const view = members.status === "members" ? householdView(members.members) : null;
  let invite: InviteView | null = null;
  if (view === "owner_alone") {
    invite = inviteView(await readMyInvite());
  }

  return (
    <div className={styles.screen}>
      {backLink}
      <h1 className={styles.title}>Profile</h1>
      {householdLink}

      <section className={styles.section} aria-labelledby="your-details">
        <h2 id="your-details" className={styles.heading}>
          Your details
        </h2>
        <dl className={styles.list}>
          <div className={styles.row}>
            <dt>Full name</dt>
            <dd>{shown.fullName}</dd>
          </div>
          <div className={styles.row}>
            <dt>Role</dt>
            <dd>{shown.role}</dd>
          </div>
          <div className={styles.row}>
            <dt>{TEST_EMAIL_LABEL}</dt>
            <dd className={styles.email}>{shown.testEmail}</dd>
          </div>
          <div className={styles.row}>
            <dt>Phone</dt>
            <dd className={styles.number}>{shown.phone}</dd>
          </div>
          <div className={styles.row}>
            <dt>Household</dt>
            <dd>{shown.householdName}</dd>
          </div>
        </dl>
      </section>

      <section className={styles.section} aria-labelledby="household-members">
        <h2 id="household-members" className={styles.heading}>
          {HOUSEHOLD_SECTION_TEXT.heading}
        </h2>
        {members.status === "members" ? (
          <ul className={styles.list}>
            {members.members.map((member) => (
              <li key={`${member.memberRole}-${member.fullName}`} className={styles.row}>
                <span>
                  {member.fullName}
                  {member.isYou ? HOUSEHOLD_SECTION_TEXT.you : null}
                </span>
                <span className={styles.memberRole}>{familyRoleLabel(member.familyRole)}</span>
              </li>
            ))}
            {invite !== null ? (
              <li className={styles.inviteRow}>
                <InvitePartner invite={invite} />
              </li>
            ) : null}
          </ul>
        ) : (
          <p className={styles.notice} role="status">
            {LOAD_FAILED_SENTENCE}
          </p>
        )}
      </section>

      <section className={styles.section} aria-labelledby="identity">
        <h2 id="identity" className={styles.heading}>
          Identity
        </h2>
        <dl className={styles.list}>
          <div className={styles.row}>
            <dt>NIN</dt>
            <dd className={styles.number}>{shown.ninMasked}</dd>
          </div>
          <div className={styles.row}>
            <dt>BVN</dt>
            <dd className={styles.number}>{shown.bvnMasked}</dd>
          </div>
        </dl>
        <p className={styles.verified}>Identity: verified (simulated)</p>
        {shown.verifiedOn !== null ? <p className={styles.date}>{shown.verifiedOn}</p> : null}
      </section>

      <section className={styles.section} aria-labelledby="access-code">
        <h2 id="access-code" className={styles.heading}>
          Access code
        </h2>
        {code === null ? (
          <p className={styles.notice} role="status">
            {LOAD_FAILED_SENTENCE}
          </p>
        ) : (
          <AccessCode code={formatAccessCode(tidyAccessCode(code))} />
        )}
      </section>

      <section className={styles.section} aria-labelledby="accounts">
        <h2 id="accounts" className={styles.heading}>
          Accounts
        </h2>
        <ul className={styles.accounts}>
          {shown.accounts.map((account) => (
            <li key={account.name} className={styles.account}>
              <p className={styles.accountName}>{account.name}</p>
              {account.accountNumber !== null ? (
                <p className={styles.accountNumber}>
                  <span className={styles.accountLabel}>Test account number</span>
                  <span className={styles.number}>{account.accountNumber}</span>
                </p>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <SignOutButton />
    </div>
  );
}
