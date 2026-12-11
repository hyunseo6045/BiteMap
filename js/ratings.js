/**
 * Ratings lookup table and helpers.
 * Numeric integers (1–5) are stored in persistence; emoji and text labels
 * are derived at render time.
 */

(function (BiteMap) {
  "use strict";

  const RATINGS = Object.freeze({
    1: { emoji: "🤢", label: "Awful", meaning: "Would not return." },
    2: { emoji: "😕", label: "Poor", meaning: "Below expectations." },
    3: { emoji: "😐", label: "Okay", meaning: "Acceptable, unremarkable." },
    4: { emoji: "😋", label: "Good", meaning: "Enjoyable, would return." },
    5: { emoji: "🤩", label: "Amazing", meaning: "Exceptional, highly recommended." },
  });

  const RATING_VALUES = Object.freeze([1, 2, 3, 4, 5]);

  /**
   * Resolve display metadata for a numeric rating (1–5).
   * @param {number} rating
   * @returns {{ emoji: string, label: string, meaning: string }}
   */
  function getRatingMeta(rating) {
    const key = Number(rating);
    return RATINGS[key] || { emoji: "🍽️", label: "Unrated", meaning: "" };
  }

  BiteMap.ratings = {
    RATINGS,
    RATING_VALUES,
    getRatingMeta,
  };
})((window.BiteMap = window.BiteMap || {}));
