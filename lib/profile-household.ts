// Profile's Household section (members and the partner pop-up): the
// words and small rules, in a file tests can load.
//
// The members come from get_household_members, through the session. While
// the owner is on their own, the last row is "Add your partner", which
// opens the "Invite your partner" pop-up. It shows the unused invite code
// if there is one, and creates one with the existing invite functions only
// when there is none, so opening it never stops a code already sent.

import type { HouseholdMember } from "./auth-db-core.ts";
import type { CreateInviteOutcome, ReadInviteOutcome } from "./household-core.ts";

export const HOUSEHOLD_SECTION_TEXT = {
  heading: "Household",
  you: " (you)",
  addPartner: "Add your partner",
  title: "Invite your partner",
  // The Household page's approved sentence for the code.
  sendNote: "Send this code to your partner. It works once, for 48 hours.",
  copy: "Copy code",
  copied: "Copied",
  close: "Close",
  create: "Create an invite code",
} as const;

/** "Husband" or "Wife", as each person chose at sign-up or Join. */
export function familyRoleLabel(role: HouseholdMember["familyRole"]): string {
  return role === "husband" ? "Husband" : "Wife";
}

/** What the pop-up is given: the unused code, none, or a sentence. */
export type InviteView = { status: "active"; code: string; stopsWorking: string } | { status: "none" } | { status: "failed"; message: string };

/** The invite, cut down to what the pop-up shows. */
export function inviteView(outcome: ReadInviteOutcome): InviteView {
  if (outcome.status === "active") {
    return { status: "active", code: outcome.code, stopsWorking: outcome.stopsWorking };
  }
  if (outcome.status === "failed") {
    return { status: "failed", message: outcome.message };
  }
  return { status: "none" };
}

export type CreateInviteFormState = { message: string | null };

export const INITIAL_CREATE_INVITE_STATE: CreateInviteFormState = { message: null };

/** A created invite: no message (the page is read again). Otherwise its sentence. */
export function createInviteState(outcome: Exclude<CreateInviteOutcome, { status: "signed_out" }>): CreateInviteFormState {
  return outcome.status === "created" ? { message: null } : { message: outcome.message };
}
