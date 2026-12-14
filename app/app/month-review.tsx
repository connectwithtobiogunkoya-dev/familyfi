// The Monthly review on Home, after the pots: a pie of this Lagos month's
// money sent out by purpose, drawn as inline SVG, then each purpose with
// its share and amount (largest first), then Money in and Money moved.
// The words and the pie's shapes come from lib/month-review-core.ts.
//
// The pie is a picture of the list under it, which carries every number,
// so a screen reader reads the list. Each slice also names itself on
// hover. Thin gaps in the card's colour keep neighbouring slices apart.

import { piePaths, PURPOSE_COLOUR, REVIEW_TEXT, type MonthReview } from "../../lib/month-review-core";
import styles from "./month-review.module.css";

export function MonthReviewSection({ review }: { review: MonthReview | null }) {
  return (
    <section className={styles.review} aria-labelledby="review-title">
      <h2 id="review-title" className={styles.title}>
        {REVIEW_TEXT.heading}
        {review !== null ? <span className={styles.month}>{review.monthLabel}</span> : null}
      </h2>

      {review === null ? (
        <p className={styles.note}>{REVIEW_TEXT.failed}</p>
      ) : (
        <>
          {review.slices.length === 0 ? (
            <p className={styles.note}>{REVIEW_TEXT.empty}</p>
          ) : (
            <figure className={styles.figure}>
              <figcaption className={styles.caption}>{REVIEW_TEXT.chartLabel}</figcaption>
              <svg className={styles.pie} viewBox="0 0 100 100" aria-hidden="true" focusable="false">
                {piePaths(review.slices).map((path, i) => {
                  const slice = review.slices[i];
                  return path.d === null ? (
                    <circle key={slice.purpose} cx="50" cy="50" r="48" fill={PURPOSE_COLOUR[slice.purpose]}>
                      <title>{slice.text}</title>
                    </circle>
                  ) : (
                    <path key={slice.purpose} d={path.d} fill={PURPOSE_COLOUR[slice.purpose]} className={styles.slice}>
                      <title>{slice.text}</title>
                    </path>
                  );
                })}
              </svg>
              <ul className={styles.list}>
                {review.byAmount.map((slice) => (
                  <li key={slice.purpose} className={styles.item}>
                    <span className={styles.swatch} style={{ background: PURPOSE_COLOUR[slice.purpose] }} aria-hidden="true" />
                    {slice.text}
                  </li>
                ))}
              </ul>
            </figure>
          )}

          <dl className={styles.totals}>
            <div className={styles.total}>
              <dt>{REVIEW_TEXT.moneyIn}</dt>
              <dd>{review.moneyIn}</dd>
            </div>
            <div className={styles.total}>
              <dt>{REVIEW_TEXT.moneyMoved}</dt>
              <dd>{review.moneyMoved}</dd>
            </div>
          </dl>
        </>
      )}
    </section>
  );
}
