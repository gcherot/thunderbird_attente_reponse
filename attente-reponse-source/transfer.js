"use strict";

/* ------------------------------------------------------------------
   transfer.js — contenu du fichier d'export : le construire, et le
   vérifier avant un import. Chargé par la page d'arrière-plan.
   Nécessite common.js.

   Pure functions: no Thunderbird API, no storage, no network.
   Un fichier importé n'est jamais digne de confiance : chaque valeur est
   vérifiée, et chaque objet est reconstruit champ par champ.
   ------------------------------------------------------------------ */

const AR_FILE_FORMAT = "attente-reponse";
const AR_FILE_VERSION = 1;
const AR_FILE_MAX_ENTRIES = 5000;
const AR_FILE_MAX_TEXT = 1000;       // caractères par texte, et destinataires par message
const AR_FILE_MIN_DATE = Date.UTC(1990, 0, 1);
const AR_FILE_MAX_FUTURE = 3650 * AR_DAY; // rappel le plus lointain accepté
const AR_FILE_BAD_IDS = ["__proto__", "constructor", "prototype"]; // clés spéciales en JavaScript

/* ---------------------- Export ------------------------------------- */

function arBuildExport(tracked, settings, extensionVersion, now) {
  return {
    format: AR_FILE_FORMAT,
    formatVersion: AR_FILE_VERSION,
    exportedAt: new Date(now).toISOString(),
    extensionVersion,
    settings: arCheckSettings(settings, {}).settings,
    tracked: Object.values(tracked)
      .filter(entry => entry.state === "waiting")
      .map(entry => ({
        headerMessageId: entry.headerMessageId,
        subject: entry.subject,
        recipients: entry.recipients || [],
        sentAt: entry.sentAt,
        trackedAt: entry.trackedAt || 0,
        dueAt: entry.dueAt,
        snoozedUntil: entry.snoozedUntil || 0,
        lastRemindedAt: entry.lastRemindedAt || 0
      }))
  };
}

/* ---------------------- Vérifications de base ---------------------- */

function arIsObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function arIsIntegerBetween(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function arIsShortText(value) {
  return typeof value === "string" && value.length <= AR_FILE_MAX_TEXT;
}

/* Texte non vide, sur une seule ligne, comme dans un champ des réglages. */
function arIsLine(value) {
  return arIsShortText(value) && value.trim() !== "" && !/[\r\n]/.test(value);
}

/* ---------------------- Réglages ----------------------------------- */

/* Valeurs acceptées pour chaque réglage : les mêmes que dans la page des
   réglages. `tagKey` n'y figure pas : ce n'est pas un choix de
   l'utilisateur, et le changer ferait perdre les étiquettes déjà posées. */
const AR_SETTING_CHECKS = {
  delayDays: value => arIsIntegerBetween(value, 1, AR_MAX_DAYS),
  snoozeDays: value => arIsIntegerBetween(value, 1, AR_MAX_DAYS),
  checkIntervalMinutes: value => arIsIntegerBetween(value, 1, 1440),
  checkSubject: value => typeof value === "boolean",
  requireSentenceEnd: value => typeof value === "boolean",
  ignoreUrls: value => typeof value === "boolean",
  looseReplyMatch: value => typeof value === "boolean",
  confirmBeforeTracking: value => typeof value === "boolean",
  reminderMode: value => value === "window" || value === "notification",
  tagName: arIsLine,
  tagColor: value => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value),
  extraCutMarkers: value => Array.isArray(value) &&
    value.length <= AR_FILE_MAX_TEXT && value.every(arIsLine)
};

/* Réglages de `current`, remplacés par les valeurs valides de `source`.
   `rejected` compte les valeurs refusées. */
function arCheckSettings(source, current) {
  const settings = { ...current };
  let rejected = 0;
  for (const [key, isValid] of Object.entries(AR_SETTING_CHECKS)) {
    if (!Object.hasOwn(source, key)) continue;
    if (isValid(source[key])) settings[key] = source[key];
    else rejected++;
  }
  return { settings, rejected };
}

/* ---------------------- Messages suivis ---------------------------- */

/* Suivi reconstruit à partir d'une entrée du fichier, ou null si elle
   n'est pas valide. */
function arReadEntry(raw, now) {
  if (!arIsObject(raw)) return null;
  const {
    headerMessageId, subject, recipients, sentAt, dueAt,
    trackedAt = 0, snoozedUntil = 0, lastRemindedAt = 0
  } = raw;

  // Un jour de tolérance : l'horloge de l'autre ordinateur a pu avancer.
  const isPast = date => arIsIntegerBetween(date, AR_FILE_MIN_DATE, now + AR_DAY);
  const isReminder = date =>
    arIsIntegerBetween(date, AR_FILE_MIN_DATE, now + AR_FILE_MAX_FUTURE);

  const valid =
    arIsLine(headerMessageId) && !AR_FILE_BAD_IDS.includes(headerMessageId) &&
    arIsShortText(subject) &&
    Array.isArray(recipients) && recipients.length <= AR_FILE_MAX_TEXT &&
    recipients.every(arIsShortText) &&
    isPast(sentAt) && isReminder(dueAt) &&
    (trackedAt === 0 || isPast(trackedAt)) &&
    (snoozedUntil === 0 || isReminder(snoozedUntil)) &&
    (lastRemindedAt === 0 || isPast(lastRemindedAt));
  if (!valid) return null;

  return {
    headerMessageId,
    subject,
    recipients: recipients.map(r => r.trim().toLowerCase()).filter(Boolean),
    sentAt,
    trackedAt,
    importedAt: now, // laisse à l'étiquette le temps d'être posée
    dueAt,
    state: "waiting",
    tagged: false,
    snoozedUntil,
    lastRemindedAt,
    lastScanAt: 0 // chercher les réponses depuis la date d'envoi
  };
}

/* ---------------------- Import ------------------------------------- */

/* Lit le texte d'un fichier d'export. Renvoie { error } si le fichier
   entier est refusé, sinon { entries, ignored, settings } : `ignored`
   compte les entrées non valides ou en double, et `settings` reste à
   vérifier par arCheckSettings(). */
function arReadExport(text, now) {
  if (text.length > AR_FILE_MAX_SIZE) return { error: AR_FILE_TOO_BIG };

  let data;
  try {
    data = JSON.parse(text);
  } catch (e) {
    return { error: "Ce fichier est abîmé, ou n'est pas un fichier JSON." };
  }
  if (!arIsObject(data) || data.format !== AR_FILE_FORMAT) {
    return { error: "Ce fichier n'a pas été exporté par Attente de réponse." };
  }
  if (Number.isInteger(data.formatVersion) && data.formatVersion > AR_FILE_VERSION) {
    return {
      error: "Ce fichier vient d'une version plus récente de l'extension. " +
        "Mettez l'extension à jour, puis recommencez."
    };
  }
  if (data.formatVersion !== AR_FILE_VERSION ||
      !Array.isArray(data.tracked) || !arIsObject(data.settings)) {
    return { error: "Ce fichier est incomplet ou a été modifié." };
  }
  if (data.tracked.length > AR_FILE_MAX_ENTRIES) {
    return {
      error: "Ce fichier contient trop de messages (" + AR_FILE_MAX_ENTRIES + " au plus)."
    };
  }

  const entries = new Map();
  for (const raw of data.tracked) {
    const entry = arReadEntry(raw, now);
    if (entry && !entries.has(entry.headerMessageId)) {
      entries.set(entry.headerMessageId, entry);
    }
  }
  return {
    entries: [...entries.values()],
    ignored: data.tracked.length - entries.size,
    settings: data.settings
  };
}
