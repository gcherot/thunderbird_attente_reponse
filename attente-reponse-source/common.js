"use strict";

/* ------------------------------------------------------------------
   common.js — shared by the background page, the popup, the reminder
   window, the confirmation window and the settings page.
   ------------------------------------------------------------------ */

const AR_DAY = 86400000; // un jour, en millisecondes
const AR_MAX_DAYS = 365; // report le plus long
const AR_SNOOZE_PRESETS = [1, 3, 7, 14, 30]; // reports proposés, en jours

const AR_FILE_MAX_SIZE = 5000000; // taille maximale d'un fichier importé
const AR_FILE_TOO_BIG = "Ce fichier est trop gros (5 Mo au plus).";

/* Moment où le message doit être rappelé, report éventuel compris. */
function arDueTime(entry) {
  return Math.max(entry.dueAt || 0, entry.snoozedUntil || 0);
}

function arIsOverdue(entry, now) {
  return entry.state === "waiting" && arDueTime(entry) <= now;
}

/* Nombre de jours valide (entier de 1 à AR_MAX_DAYS), sinon null. */
function arParseDays(value) {
  const text = String(value ?? "").trim();
  if (!/^\d{1,3}$/.test(text)) return null;
  const days = Number(text);
  return days >= 1 && days <= AR_MAX_DAYS ? days : null;
}

/* « Reporter de N jours » décale de N jours la date de rappel prévue. Si
   elle est déjà passée, les N jours comptent à partir de maintenant. */
function arSnoozeTarget(entry, days, now) {
  return Math.max(arDueTime(entry), now) + days * AR_DAY;
}

/* Accord en nombre : en français, le pluriel commence à 2. */
function arPlural(n, singular, plural) {
  return n + " " + (n >= 2 ? plural : singular);
}

/* « 3 messages suivis, dont 1 échu » */
function arTrackedText(waiting, overdue) {
  return arPlural(waiting, "message suivi", "messages suivis") + ", " +
    (overdue ? "dont " + arPlural(overdue, "échu", "échus") : "aucun échu");
}

/* Clé de stockage d'une confirmation en attente : une par message. */
function arConfirmKey(headerMessageId) {
  return "confirm:" + headerMessageId;
}
