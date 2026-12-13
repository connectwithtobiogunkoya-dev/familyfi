"use server";

// The "Invite your partner" pop-up on Profile: its action. It creates an
// invite code with the existing invite functions (lib/household.ts), which
// take the person from the session and let only the owner invite. The new
// code is never returned here: Profile is read again, and the code travels
// only inside that page, built on the server for the owner.

import { refresh } from "next/cache";
import { redirect } from "next/navigation";

import { createMyInvite } from "../../../lib/household";
import { createInviteState, type CreateInviteFormState } from "../../../lib/profile-household";
import { requirePin } from "../../../lib/session";

export async function createPartnerInviteAction(_previous: CreateInviteFormState): Promise<CreateInviteFormState> {
  await requirePin();

  // runCreateInvite never throws. redirect works by stopping the action, so
  // it is not inside a try block.
  const outcome = await createMyInvite();
  if (outcome.status === "signed_out") {
    redirect("/sign-in");
  }
  if (outcome.status === "created") {
    refresh();
  }
  return createInviteState(outcome);
}
