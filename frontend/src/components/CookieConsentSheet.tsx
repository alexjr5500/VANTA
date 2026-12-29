"use client";

import styles from "./CookieConsentSheet.module.css";

type Props = {
  onAccept: () => void;
  onReject: () => void;
};

/** A non-modal notice: neither visiting VANTA nor reading the policy requires
 * optional cookies. Both choices have identical visual weight. */
export default function CookieConsentSheet({ onAccept, onReject }: Props) {
  return (
    <aside
      className={styles.sheet}
      aria-labelledby="cookie-choice-heading"
      aria-describedby="cookie-choice-description"
    >
      <h2 id="cookie-choice-heading" className={styles.heading}>Your privacy choices</h2>
      <p id="cookie-choice-description" className={styles.description}>
        VANTA uses optional analytics cookies to improve the app and marketing cookies to measure referrals.
        Essential features work either way. You can change your choice later in Privacy Center.
        {" "}<a href="/privacy" className={styles.policy}>Privacy Policy</a>
      </p>
      <div className={styles.actions}>
        <button type="button" className={styles.choice} onClick={onAccept}>
          Accept optional cookies
        </button>
        <button type="button" className={styles.choice} onClick={onReject}>
          Reject optional cookies
        </button>
      </div>
    </aside>
  );
}
