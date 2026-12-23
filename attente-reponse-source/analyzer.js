"use strict";

/* ------------------------------------------------------------------
   analyzer.js
   Isole le texte réellement écrit par l'utilisateur dans un message,
   puis y cherche une question.

   Tout ce qui suit une citation, une signature ou un séparateur de
   transfert est écarté : c'est le coeur de la difficulté n°4 du
   cahier des charges (« la question de mon correspondant ne doit pas
   être prise pour la mienne »).
   ------------------------------------------------------------------ */

const AR_DEFAULTS = {
  delayDays: 7,                 // délai avant rappel
  snoozeDays: 3,                // report proposé dans le rappel
  checkIntervalMinutes: 30,     // fréquence des vérifications
  checkSubject: false,          // chercher aussi le « ? » dans l'objet
  requireSentenceEnd: true,     // le « ? » doit terminer une phrase
  ignoreUrls: true,             // ignorer les « ? » des URL et adresses
  looseReplyMatch: true,        // repli : même objet + même correspondant
  confirmBeforeTracking: false, // demander confirmation après l'envoi
  reminderMode: "window",       // "window" | "notification"
  tagKey: "attente-reponse",
  tagName: "En attente de réponse",
  tagColor: "#E07B39",
  extraCutMarkers: []           // marqueurs de coupe supplémentaires
};

/* --- Entités HTML les plus courantes ------------------------------ */
function arDecodeEntities(s) {
  return String(s)
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&(?:apos|#39);/gi, "'")
    .replace(/&#(\d+);/g, (m, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (m, d) => String.fromCharCode(parseInt(d, 16)))
    .replace(/&amp;/gi, "&");
}

/* --- Corps HTML : couper avant la citation et la signature -------- */
function arHtmlToOwnText(html) {
  let src = String(html || "");

  // Repères posés par Thunderbird et par les autres clients de messagerie.
  const cutPoints = [
    /<blockquote[^>]*>/i,                                    // citation
    /<div[^>]*class="[^"]*moz-cite-prefix[^"]*"/i,           // « Le … a écrit : »
    /<div[^>]*class="[^"]*moz-signature[^"]*"/i,             // signature (HTML)
    /<pre[^>]*class="[^"]*moz-signature[^"]*"/i,             // signature (texte)
    /<div[^>]*class="[^"]*moz-forward-container[^"]*"/i,     // message transféré
    /<div[^>]*id="?divRplyFwdMsg"?/i,                        // Outlook
    /<div[^>]*id="?appendonsend"?/i,                         // Outlook
    /<div[^>]*class="[^"]*gmail_quote[^"]*"/i                // Gmail
  ];

  let stop = src.length;
  for (const re of cutPoints) {
    const m = src.match(re);
    if (m && m.index < stop) stop = m.index;
  }
  src = src.slice(0, stop);

  src = src.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ");
  src = src.replace(/<br\s*\/?>/gi, "\n");
  src = src.replace(/<\/(p|div|li|tr|h[1-6]|pre|blockquote)>/gi, "\n");
  src = src.replace(/<[^>]+>/g, " ");
  return arDecodeEntities(src);
}

/* --- Corps texte : trouver la première ligne à écarter ------------ */
function arFindStop(lines, extraMarkers) {
  const forwardRe = /^-{2,}\s*(message d['’]origine|original message|message transf[ée]r[ée]|forwarded message|d[ée]but du message)/i;
  const extras = (extraMarkers || [])
    .map(m => String(m || "").trim())
    .filter(m => m.length > 0);

  let stop = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const l = raw.trim();
    if (
      /^>/.test(l) ||                       // ligne citée
      /^--\s*$/.test(raw) ||                // séparateur de signature
      /^_{5,}$/.test(l) ||                  // séparateur Outlook
      forwardRe.test(l) ||
      extras.some(m => l.startsWith(m))
    ) {
      stop = i;
      break;
    }
  }

  // Remonter la ligne d'attribution « Le 12/03/2026 à 10:14, X a écrit : »
  const attribution = /(a\s+[ée]crit|wrote|schrieb|escribi[óo])\s*:?\s*$/i;
  for (let j = stop - 1; j >= 0 && j >= stop - 3; j--) {
    const p = lines[j].trim();
    if (p === "") continue;
    if (attribution.test(p)) stop = j;
    break;
  }
  return stop;
}

/* --- Retirer la signature configurée dans le compte --------------- */
function arStripSignatureText(text, signatureText) {
  if (!signatureText) return text;

  // On repère la première ligne significative de la signature et on
  // coupe le texte à cet endroit, si elle apparaît dans sa dernière
  // moitié (une signature ne se trouve jamais au début).
  const sigLine = arHtmlToOwnText(signatureText)
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length >= 4);
  if (!sigLine) return text;

  const idx = text.indexOf(sigLine);
  if (idx > 0 && idx >= text.length * 0.4) return text.slice(0, idx);
  return text;
}

/* --- Détection de la question ------------------------------------- */
function arHasQuestion(text, settings) {
  let t = String(text || "");
  if (!t.trim()) return false;

  if (settings.ignoreUrls) {
    t = t.replace(/\b(?:https?:\/\/|www\.)\S+/gi, " ");
    t = t.replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, " ");
  }

  const re = settings.requireSentenceEnd
    ? /\?(?=$|[\s"'»)\]}])/m
    : /\?/;
  return re.test(t);
}

/* --- Point d'entrée : analyse d'un message en cours de rédaction --- */
function arAnalyzeBody(body, plainTextBody, isPlainText, settings, signatureText) {
  const usePlain = isPlainText === true || (!body && !!plainTextBody);
  let own = usePlain ? String(plainTextBody || "") : arHtmlToOwnText(body || "");

  const lines = own.split(/\r?\n/);
  own = lines.slice(0, arFindStop(lines, settings.extraCutMarkers)).join("\n");
  own = arStripSignatureText(own, signatureText);
  return own;
}

function arAnalyzeCompose(details, settings, signatureText) {
  const own = arAnalyzeBody(
    details.body,
    details.plainTextBody,
    details.isPlainText,
    settings,
    signatureText
  );
  let hasQuestion = arHasQuestion(own, settings);
  if (!hasQuestion && settings.checkSubject && details.subject) {
    hasQuestion = arHasQuestion(details.subject, settings);
  }
  return { hasQuestion, ownText: own };
}

/* --- Utilitaires partagés ----------------------------------------- */
function arExtractEmail(s) {
  const str = String(s || "");
  const m = str.match(/<([^>]+)>/);
  return (m ? m[1] : str).trim().toLowerCase();
}

function arNormalizeSubject(s) {
  return String(s || "")
    .replace(/^(\s*(re|ré|rép|rep|fw|fwd|tr|aw|wg)\s*(\[\d+\])?\s*:\s*)+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/* --- Rappels et reports -------------------------------------------- */
const AR_ONE_DAY = 86400000;
const AR_MAX_DAYS = 365;
const AR_SNOOZE_PRESETS = [1, 3, 7, 14, 30];

/* Date à laquelle le rappel d'un message est prévu */
function arPlannedAt(entry) {
  return Math.max(entry.dueAt || 0, entry.snoozedUntil || 0);
}

/* Nombre de jours valide (entier de 1 à 365), sinon null */
function arParseDays(value) {
  const s = String(value === undefined || value === null ? "" : value).trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return n >= 1 && n <= AR_MAX_DAYS ? n : null;
}

/* « Reporter de N jours » décale le rappel prévu de N jours. Si cette
   date est déjà passée, les N jours comptent à partir de maintenant.
   (En 1.0, le report comptait toujours depuis maintenant : il pouvait
   rester sans effet, voire avancer un rappel déjà reporté.) */
function arSnoozeTarget(entry, days, now) {
  return Math.max(arPlannedAt(entry), now) + days * AR_ONE_DAY;
}

/* Accord en nombre : en français, le pluriel commence à 2 */
function arPlural(n, singular, plural) {
  return n + " " + (Math.abs(n) >= 2 ? plural : singular);
}
