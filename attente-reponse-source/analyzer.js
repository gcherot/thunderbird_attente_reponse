"use strict";

/* ------------------------------------------------------------------
   analyzer.js
   Isole le texte réellement écrit par l'utilisateur dans un message,
   puis y cherche une question.

   Les citations sont retirées, où qu'elles soient, et le texte écrit
   au-dessus, entre et en dessous est gardé : la question posée par le
   correspondant, citée dans la réponse, ne doit pas être prise pour
   celle de l'utilisateur. Tout ce qui suit un séparateur de signature ou
   de transfert est écarté.

   Pure text functions: no Thunderbird API, no storage, no network.
   DOMParser only reads the HTML body; the message is never modified.
   ------------------------------------------------------------------ */

const AR_DEFAULTS = {
  delayDays: 7,                 // délai avant rappel
  snoozeDays: 3,                // report proposé dans le rappel
  checkIntervalMinutes: 30,     // fréquence des vérifications
  checkSubject: false,          // chercher aussi le « ? » dans l'objet
  requireSentenceEnd: true,     // ignorer un « ? » suivi d'une lettre ou d'un chiffre
  ignoreUrls: true,             // ignorer les « ? » des liens et adresses
  looseReplyMatch: true,        // repli : même objet + même correspondant
  confirmBeforeTracking: false, // demander confirmation après l'envoi
  reminderMode: "window",       // "window" | "notification"
  tagKey: "attente-reponse",
  tagName: "En attente de réponse",
  tagColor: "#E07B39",
  extraCutMarkers: []           // marqueurs de coupe supplémentaires
};

/* --- Corps HTML : convertir en texte, sans les citations ----------- */
function arHtmlToOwnText(html, ignoreLinks) {
  const doc = new DOMParser().parseFromString(String(html || ""), "text/html");

  // Signature et ligne « Le … a écrit : » posées par Thunderbird.
  for (const el of doc.querySelectorAll(".moz-cite-prefix, .moz-signature, script, style")) {
    el.remove();
  }
  // Une citation devient une simple ligne « > », comme en texte brut :
  // arOwnParts() sait ainsi où elle se trouvait.
  for (const el of doc.querySelectorAll("blockquote")) {
    el.replaceWith("\n>\n");
  }

  // Message transféré, ou repère d'Outlook ou de Gmail : retirer
  // l'élément et tout ce qui le suit.
  const stop = doc.querySelector(
    ".moz-forward-container, #divRplyFwdMsg, #appendonsend, div[class*='gmail_quote']"
  );
  if (stop) {
    for (let node = stop; node; node = node.parentNode) {
      while (node.nextSibling) node.nextSibling.remove();
    }
    stop.remove();
  }

  // Séparer les mots et les lignes que seules les balises séparaient.
  for (const el of doc.body.querySelectorAll("*")) {
    el.before(" ");
    el.after(el.matches("br, p, div, li, tr, h1, h2, h3, h4, h5, h6, pre") ? "\n" : " ");
  }

  // Le texte d'un lien ne compte pas comme une question. Seuls ses « ? »
  // sont effacés : le reste peut servir à reconnaître un marqueur de coupe.
  if (ignoreLinks) {
    for (const link of doc.querySelectorAll("a[href]")) {
      link.textContent = link.textContent.replaceAll("?", " ");
    }
  }
  return doc.body.textContent.replace(/\u00a0/g, " "); // espaces insécables
}

/* --- Parties écrites par l'utilisateur, séparées par les citations - */
function arOwnParts(lines, extraMarkers) {
  const forwardRe = /^-{2,}\s*(message d['’]origine|original message|message transf[ée]r[ée]|forwarded message|d[ée]but du message)/i;
  const extras = (extraMarkers || [])
    .map(m => String(m || "").trim())
    .filter(m => m.length > 0);

  let part = [];
  const parts = [part];
  for (const raw of lines) {
    const l = raw.trim();
    if (
      /^--\s*$/.test(raw) ||                // séparateur de signature
      /^_{5,}$/.test(l) ||                  // séparateur Outlook
      forwardRe.test(l) ||
      extras.some(m => l.startsWith(m))
    ) break;

    if (l.startsWith(">")) {                // ligne citée
      arDropAttribution(part);
      part = [];
      parts.push(part);
    } else {
      part.push(raw);
    }
  }
  return parts.map(p => p.join("\n"));
}

/* Retirer la ligne « Le 12/03/2026 à 10:14, X a écrit : » si elle est la
   dernière ligne non vide avant la citation (2 lignes vides au plus). */
function arDropAttribution(lines) {
  const attribution = /(a\s+[ée]crit|wrote|schrieb|escribi[óo])\s*:?\s*$/i;
  for (let j = lines.length - 1; j >= 0 && j >= lines.length - 3; j--) {
    const l = lines[j].trim();
    if (l === "") continue;
    if (attribution.test(l)) lines.length = j;
    return;
  }
}

/* --- Retirer la signature configurée dans le compte --------------- */
function arStripSignatureText(text, signatureText, afterQuote) {
  if (!signatureText) return text;

  // On repère la première ligne significative de la signature et on
  // coupe à cet endroit. Appelée pour chaque partie séparément : une
  // signature placée au-dessus d'une citation n'efface pas la suite.
  const sigLine = arHtmlToOwnText(signatureText)
    .split(/\r?\n/)
    .map(l => l.trim())
    .find(l => l.length >= 4);
  if (!sigLine) return text;

  // Sous une citation, la signature peut être seule : on cherche une
  // ligne identique, où qu'elle soit.
  if (afterQuote) {
    const lines = text.split("\n");
    const at = lines.findIndex(l => l.trim() === sigLine);
    return at < 0 ? text : lines.slice(0, at).join("\n");
  }

  // Au début du message, ne rien couper dans les premiers 40 % (une
  // signature ne se trouve jamais au début).
  const idx = text.indexOf(sigLine);
  if (idx > 0 && idx >= text.length * 0.4) return text.slice(0, idx);
  return text;
}

/* --- Détection de la question ------------------------------------- */
function arHasQuestion(text, settings) {
  let t = String(text || "");
  if (!t.trim()) return false;

  if (settings.ignoreUrls) {
    // Lien ou adresse : tout mot qui contient « / » ou « @ », ou qui
    // commence par « www. ».
    t = t.split(/\s+/).filter(word => !/[\/@]|^www\./i.test(word)).join(" ");
  }

  const re = settings.requireSentenceEnd
    ? /\?(?![\p{L}\p{N}])/u
    : /\?/;
  return re.test(t);
}

/* --- Point d'entrée : analyse d'un message en cours de rédaction --- */
function arAnalyzeBody(body, plainTextBody, isPlainText, settings, signatureText) {
  const usePlain = isPlainText === true || (!body && !!plainTextBody);
  const text = usePlain
    ? String(plainTextBody || "")
    : arHtmlToOwnText(body, settings.ignoreUrls);

  return arOwnParts(text.split(/\r?\n/), settings.extraCutMarkers)
    .map((part, i) => arStripSignatureText(part, signatureText, i > 0))
    .join("\n");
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
  return { hasQuestion };
}

/* --- Utilitaires partagés ----------------------------------------- */
function arExtractEmail(s) {
  const str = String(s || "");
  const m = str.match(/<([^>]+)>/);
  return (m ? m[1] : str).trim().toLowerCase();
}

/* Objet sans « Re: », « Tr: »…, avec sa casse d'origine */
function arStripReplyPrefix(s) {
  return String(s || "")
    .replace(/^(\s*(re|ré|rép|rep|fw|fwd|tr|aw|wg)\s*(\[\d+\])?\s*:\s*)+/i, "")
    .trim();
}

/* Forme de l'objet utilisée pour comparer deux messages */
function arNormalizeSubject(s) {
  return arStripReplyPrefix(s).replace(/\s+/g, " ").toLowerCase();
}
