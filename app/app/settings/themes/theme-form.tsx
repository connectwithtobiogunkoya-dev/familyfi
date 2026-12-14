"use client";

// The Themes form: Light, Dark and Match my phone as radio buttons, and
// Save. The page passes in the theme now in use.

import { useActionState } from "react";

import { INITIAL_THEME_STATE, THEME_TEXT, THEMES, type ThemeId } from "../../../../lib/theme-core";
import styles from "../settings.module.css";
import { themeAction } from "./actions";

export function ThemeForm({ current }: { current: ThemeId }) {
  const [state, formAction, pending] = useActionState(themeAction, INITIAL_THEME_STATE);

  return (
    <form action={formAction} className={styles.form}>
      <fieldset className={styles.choices}>
        <legend className={styles.srOnly}>{THEME_TEXT.legend}</legend>
        {THEMES.map((theme) => (
          <label key={theme.id} className={styles.choice}>
            <input type="radio" name="theme" value={theme.id} defaultChecked={theme.id === current} className={styles.radio} />
            {theme.label}
          </label>
        ))}
      </fieldset>

      {state.saved ? (
        <p className={styles.success} role="status">
          {THEME_TEXT.saved}
        </p>
      ) : null}

      <button type="submit" className={styles.button} disabled={pending} aria-disabled={pending}>
        {THEME_TEXT.save}
      </button>
    </form>
  );
}
