"use server";

// The payment flow page's two actions: the admin key form, and Sign out.
// Neither reads anything from the form but the key, and neither ever sends
// the key back, logs it or puts it in an address.

import { refresh } from "next/cache";

import { signInToOps, signOutOfOps } from "../../../lib/ops";
import type { OpsSignInState } from "../../../lib/ops-core";

export async function opsSignInAction(_previous: OpsSignInState, form: FormData): Promise<OpsSignInState> {
  const state = await signInToOps(form);
  if (state.message === null) {
    // The right key: the page is read again, now with the cookie.
    refresh();
  }
  return state;
}

export async function opsSignOutAction(): Promise<void> {
  await signOutOfOps();
  refresh();
}
