"use client";

// "Add your partner" and the "Invite your partner" pop-up, on Profile.
//
// The pop-up is a modal dialog: everything behind it is out of reach, so
// focus stays inside while it is open. The Close button and the Escape key
// both close it, and focus goes back to "Add your partner".
//
// Opening it with no unused code creates one; with an unused code it just
// shows that code, so a code already sent keeps working.

import { startTransition, useActionState, useEffect, useRef, useState } from "react";

import { HOUSEHOLD_SECTION_TEXT as TEXT, INITIAL_CREATE_INVITE_STATE, type InviteView } from "../../../lib/profile-household";
import { createPartnerInviteAction } from "./actions";
import styles from "./page.module.css";

export function InvitePartner({ invite }: { invite: InviteView }) {
  const [state, createInvite, pending] = useActionState(createPartnerInviteAction, INITIAL_CREATE_INVITE_STATE);
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const [copied, setCopied] = useState(false);

  // "Copied" shows for two seconds, then goes.
  useEffect(() => {
    if (!copied) {
      return;
    }
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);

  function create() {
    startTransition(() => createInvite());
  }

  function open() {
    dialog.current?.showModal();
    if (invite.status === "none") {
      create();
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
    } catch {
      // The browser refused: the code stays on screen to copy by hand.
    }
  }

  const message = state.message ?? (invite.status === "failed" ? invite.message : null);

  return (
    <>
      <button ref={opener} type="button" className={styles.addPartner} onClick={open} aria-haspopup="dialog">
        <span>{TEXT.addPartner}</span>
        <span className={styles.chevron} aria-hidden="true">
          ›
        </span>
      </button>

      <dialog ref={dialog} className={styles.dialog} aria-labelledby="invite-title" onClose={() => opener.current?.focus()}>
        <h2 id="invite-title" className={styles.dialogTitle}>
          {TEXT.title}
        </h2>

        {invite.status === "active" ? (
          <>
            <div className={styles.codeCard}>
              <p className={styles.code}>{invite.code}</p>
            </div>
            <button type="button" className={styles.copyButton} onClick={() => copy(invite.code)}>
              {copied ? TEXT.copied : TEXT.copy}
            </button>
            <p className={styles.dialogNote}>{TEXT.sendNote}</p>
            <p className={styles.stops}>{invite.stopsWorking}</p>
          </>
        ) : (
          <>
            {message !== null ? (
              <p className={styles.dialogError} role="alert">
                {message}
              </p>
            ) : null}
            <button type="button" className={styles.dialogButton} onClick={create} disabled={pending} aria-disabled={pending}>
              {TEXT.create}
            </button>
          </>
        )}

        <button type="button" className={styles.closeButton} onClick={() => dialog.current?.close()}>
          {TEXT.close}
        </button>
      </dialog>
    </>
  );
}
