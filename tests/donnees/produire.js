"use strict";

/* Produit depuis-1.0.0.json et depuis-1.1.0.json : les données que laissent
   dans le profil les VRAIES versions 1.0.0 et 1.1.0 (celle de novembre), lues
   dans l'historique git. À relancer seulement si le scénario change :

   node donnees/produire.js */

const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { monde, JOUR, HEURE } = require("../faux-thunderbird.js");

const VERSIONS = { "1.0.0": "1d5e345", "1.1.0": "8b9168f" };

const REGLAGES = {
  delayDays: 5, snoozeDays: 4, checkIntervalMinutes: 45, checkSubject: true,
  requireSentenceEnd: false, ignoreUrls: false, looseReplyMatch: false,
  confirmBeforeTracking: false, reminderMode: "window", tagKey: "attente-reponse",
  tagName: "À relancer", tagColor: "#112233", extraCutMarkers: ["=== Suite ==="]
};

async function produire(version, revision) {
  const lire = nom => execFileSync("git", ["show", `${revision}:attente-reponse-source/${nom}`],
    { cwd: __dirname, encoding: "utf8" });
  const code = { lire, manifeste: JSON.parse(lire("manifest.json")) };
  if (code.manifeste.version !== version) throw new Error("mauvaise révision : " + revision);

  const m = await monde({ code, evenement: "installation" });
  await m.commande("saveSettings", { settings: REGLAGES });
  const envoyer = (nom, plus) => m.envoyer({ id: nom + "@exemple.fr", details: { subject: nom }, ...plus });
  const verifier = () => m.declencher("alarme", { name: "ar-sweep" });

  for (const nom of ["retard", "retard-reporte", "clos", "repondu"]) await envoyer(nom);
  await envoyer("reporte", { details: { subject: "reporte", to: ["Bob <Bob@client.fr>"], cc: ["carl@client.fr"] } });
  await m.commande("snooze", { id: "retard-reporte@exemple.fr", days: 1 });
  await m.commande("markDone", { id: "clos@exemple.fr" });
  const recu = m.ajouterMessage({ subject: "Re: repondu", entetes: { "in-reply-to": ["<repondu@exemple.fr>"] } });
  await m.declencher("courrier", {}, { messages: [m.vue(recu)] });

  m.avancer(6 * JOUR + HEURE);
  await m.commande("snooze", { id: "reporte@exemple.fr", days: 10 });
  await verifier(); // rappel des messages en retard
  m.avancer(HEURE);
  await envoyer("attente");
  await envoyer("sans-copie", { copie: false });

  // Restes : confirmation à laquelle personne n'a répondu, envoi échoué.
  await m.commande("saveSettings", { settings: { ...REGLAGES, confirmBeforeTracking: true } });
  await envoyer("a-confirmer");
  await envoyer("echec", { onglet: 9, echec: true });

  const donnees = {
    version, revision, maintenant: Math.floor(m.now()),
    stockage: m.stockage, etiquettes: m.etiquettes, messages: m.messages, suivant: m.suivant,
    rappels: m.fenetresCreees.filter(f => f.url === "reminder.html").length
  };
  fs.writeFileSync(path.join(__dirname, `depuis-${version}.json`), JSON.stringify(donnees, null, 2) + "\n");
}

(async () => {
  for (const [version, revision] of Object.entries(VERSIONS)) await produire(version, revision);
})();
