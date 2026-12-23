"use strict";

/* ------------------------------------------------------------------
   common.js — shared by the background page, the popup, the
   reminder window and the confirmation window.
   ------------------------------------------------------------------ */

const AR_DAY = 86400000; // un jour, en millisecondes

/* Moment où le message doit être rappelé, report éventuel compris. */
function arDueTime(entry) {
  return Math.max(entry.dueAt || 0, entry.snoozedUntil || 0);
}

/* Clé de stockage d'une confirmation en attente : une par message. */
function arConfirmKey(headerMessageId) {
  return "confirm:" + headerMessageId;
}

function arIsOverdue(entry, now) {
  return entry.state === "waiting" && arDueTime(entry) <= now;
}
