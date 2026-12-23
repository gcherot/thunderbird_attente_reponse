"use strict";

/* ------------------------------------------------------------------
   common.js — shared by the background page, the popup and the
   reminder window.
   ------------------------------------------------------------------ */

const AR_DAY = 86400000; // un jour, en millisecondes

/* Moment où le message doit être rappelé, report éventuel compris. */
function arDueTime(entry) {
  return Math.max(entry.dueAt || 0, entry.snoozedUntil || 0);
}

function arIsOverdue(entry, now) {
  return entry.state === "waiting" && arDueTime(entry) <= now;
}
