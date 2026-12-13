// The household's members as small round avatars in Home's hero card:
// each member's initials in a white circle. A household with one member
// also gets a "+" circle, which opens Household, where the owner creates
// the invite code. Built on the server; nothing here reacts to a tap
// except the "+" link.

import type { HouseholdMember } from "../../lib/auth-db-core";
import { initials } from "../../lib/home-core";
import { HomeIcon } from "./home-icons";
import styles from "./page.module.css";

export function MemberAvatars({ members }: { members: readonly HouseholdMember[] }) {
  return (
    <ul className={styles.avatars} aria-label="Household members">
      {members.map((member) => (
        <li key={`${member.memberRole}-${member.fullName}`} className={styles.avatar}>
          <span aria-hidden="true">{initials(member.fullName)}</span>
          <span className={styles.srOnly}>{member.fullName}</span>
        </li>
      ))}
      {members.length === 1 ? (
        <li>
          <a href="/app/household" className={styles.avatarInvite} aria-label="Invite your spouse">
            <HomeIcon name="plus" />
          </a>
        </li>
      ) : null}
    </ul>
  );
}
