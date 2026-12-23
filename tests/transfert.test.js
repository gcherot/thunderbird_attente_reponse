"use strict";

/* Export et import des suivis : transfer.js, commandes exportData et
   importData, et la partie « Exporter et importer » des réglages.

   jsdom n'a ni Blob.text() ni URL.createObjectURL et ne télécharge rien :
   ouvrirReglages() les imite. La lecture d'un fichier passe par TextDecoder,
   qui retire le BOM UTF-8 comme le fait Blob.text(). */

process.env.TZ = "Europe/Paris"; // avant toute date : nom du fichier exporté

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { monde, Monde, manifeste, lire, JOUR, HEURE } = require("./faux-thunderbird.js");

const CLE = "attente-reponse";
const PIEGE = "<img src=x onerror=alert(1)><b>Gras</b> & co";
const CHAMPS_ENTREE = ["dueAt", "headerMessageId", "importedAt", "lastRemindedAt", "lastScanAt",
  "recipients", "sentAt", "snoozedUntil", "state", "subject", "tagged", "trackedAt"];
const copie = v => JSON.parse(JSON.stringify(v));
const verifier = m => m.declencher("alarme", { name: "ar-sweep" });
const mille = f => Array.from({ length: 1000 }, f);

/* ---------------------- Outils -------------------------------------- */

/* Une autre installation, vide, sous un autre identifiant. Elle reçoit les
   messages de `source`, sans leurs étiquettes. */
async function autreInstallation(source, { reglages, stockage = {}, messages = true } = {}) {
  const m = new Monde({
    maintenant: source.now(), stockage,
    code: {
      lire,
      manifeste: { ...manifeste, browser_specific_settings: { gecko: { id: "autre@addons.thunderbird.net" } } }
    }
  });
  if (reglages) m.stockage.settings = { ...reglages };
  if (messages) {
    m.messages = structuredClone(source.messages).map(x => ({ ...x, tags: [] }));
    m.suivant = source.suivant + 1000;
  }
  await m.charger({ evenement: "installation" });
  return m;
}

async function exporter(m) {
  const { ok, data } = await m.commande("exportData");
  assert.equal(ok, true);
  return data;
}

/* `fichier` : texte, ou données à convertir en JSON. */
async function importer(m, fichier, withSettings = true) {
  const text = typeof fichier === "string" ? fichier : JSON.stringify(fichier);
  const r = await m.commande("importData", { text, withSettings });
  await m.calme(); // la pose des étiquettes se termine après la réponse
  return r;
}

const entree = (m, id, plus = {}) => ({
  headerMessageId: id, subject: "Sujet " + id, recipients: ["alice@client.fr"],
  sentAt: m.now() - JOUR, trackedAt: m.now() - JOUR, dueAt: m.now() + 6 * JOUR,
  snoozedUntil: 0, lastRemindedAt: 0, ...plus
});
const fichier = (tracked = [], settings = {}, plus = {}) =>
  ({ format: "attente-reponse", formatVersion: 1, settings, tracked, ...plus });

function assertStockageValide(m) {
  const { tracked = {}, settings } = m.stockage;
  assert.ok(tracked && typeof tracked === "object" && !Array.isArray(tracked));
  for (const [id, e] of Object.entries(tracked)) {
    assert.deepEqual(Object.keys(e).sort(), CHAMPS_ENTREE);
    assert.equal(e.headerMessageId, id);
    assert.ok(id.trim() && id.length <= 1000);
    assert.ok(typeof e.subject === "string" && e.subject.length <= 1000);
    assert.ok(Array.isArray(e.recipients) && e.recipients.every(r => typeof r === "string" && r));
    for (const c of ["sentAt", "dueAt"]) assert.ok(Number.isInteger(e[c]) && e[c] > 0, c);
    for (const c of ["trackedAt", "snoozedUntil", "lastRemindedAt", "lastScanAt"]) assert.ok(Number.isInteger(e[c]) && e[c] >= 0, c);
    assert.ok(Math.max(e.dueAt, e.snoozedUntil) < m.now() + 3700 * JOUR);
    assert.equal(e.state, "waiting");
    assert.equal(typeof e.tagged, "boolean");
  }
  if (!settings) return;
  for (const [c, max] of [["delayDays", 365], ["snoozeDays", 365], ["checkIntervalMinutes", 1440]]) {
    assert.ok(Number.isInteger(settings[c]) && settings[c] >= 1 && settings[c] <= max, c);
  }
  for (const c of ["checkSubject", "requireSentenceEnd", "ignoreUrls", "looseReplyMatch", "confirmBeforeTracking"]) {
    assert.equal(typeof settings[c], "boolean", c);
  }
  assert.ok(["window", "notification"].includes(settings.reminderMode));
  assert.ok(settings.tagName.trim() && !/[\r\n]/.test(settings.tagName));
  assert.match(settings.tagColor, /^#[0-9a-f]{6}$/i);
  assert.equal(settings.tagKey, CLE);
  assert.ok(Array.isArray(settings.extraCutMarkers) && settings.extraCutMarkers.every(x => typeof x === "string"));
  assert.equal(Object.keys(settings).length, 13);
}

function fauxFichier(contenu) {
  const octets = Buffer.isBuffer(contenu) ? contenu
    : Buffer.from(typeof contenu === "string" ? contenu : JSON.stringify(contenu));
  return { nom: "f.json", size: octets.length, lu: 0, async text() { this.lu++; return new TextDecoder().decode(octets); } };
}

async function ouvrirReglages(m) {
  const p = await m.ouvrirPage("options.html");
  const $ = id => p.document.getElementById(id);
  const telecharges = [];
  p.w.Blob = class { constructor(parties, o) { this.contenu = parties.join(""); this.type = o.type; } };
  p.w.URL.createObjectURL = blob => { p.blob = blob; return "blob:x"; };
  p.w.HTMLAnchorElement.prototype.click = function () {
    telecharges.push({ nom: this.download, texte: p.blob.contenu, type: p.blob.type, href: this.href });
  };

  // Champ de fichier : comme dans un navigateur, « change » n'arrive que si
  // le choix diffère du précédent, et vider `value` oublie ce choix.
  let choisi = null, selecteurs = 0;
  const champ = $("importFile");
  Object.defineProperty(champ, "files", { get: () => (choisi ? [choisi] : []) });
  Object.defineProperty(champ, "value", { get: () => choisi?.nom || "", set: v => { if (v === "") choisi = null; } });
  champ.click = () => { selecteurs++; };
  const choisir = f => {
    if (f?.nom === choisi?.nom) return;
    choisi = f;
    champ.dispatchEvent(new p.w.Event("change", { bubbles: true }));
  };
  return {
    ...p, $, telecharges, choisir, selecteurs: () => selecteurs,
    bilan: () => $("transferStatus").textContent,
    importer: async contenu => { choisir(fauxFichier(contenu)); await m.calme(); await m.calme(); return $("transferStatus").textContent; }
  };
}

/* ---------------------- A. Export ----------------------------------- */

test("A. export : suivis en attente seulement, avec dates et reports, et rien d'autre", async () => {
  const m = await monde();
  const a = await m.envoyer({ details: { subject: "Un" } });
  const b = await m.envoyer({ details: { subject: "Deux" } });
  const clos = await m.envoyer({ details: { subject: "Clos" } });
  await m.commande("snooze", { id: b, days: 14 });
  await m.commande("markDone", { id: clos });
  m.stockage["compose:3"] = { subject: "secret-compose", at: m.now() };
  m.stockage["confirm:x@y"] = { info: { subject: "secret-confirm" }, at: m.now() };
  const avant = copie(m.stockage);
  const data = await exporter(m);

  assert.deepEqual(Object.keys(data).sort(), ["exportedAt", "extensionVersion", "format", "formatVersion", "settings", "tracked"]);
  assert.equal(data.extensionVersion, manifeste.version);
  assert.ok(Math.abs(Date.parse(data.exportedAt) - m.now()) < 60000);
  assert.deepEqual(data.tracked.map(e => e.headerMessageId), [a, b]);
  for (const e of data.tracked) {
    for (const [champ, valeur] of Object.entries(e)) assert.deepEqual(valeur, m.suivi(e.headerMessageId)[champ], champ);
    assert.deepEqual(Object.keys(e).sort(), CHAMPS_ENTREE.filter(c => !["importedAt", "lastScanAt", "state", "tagged"].includes(c)));
  }
  assert.ok(data.tracked[1].snoozedUntil > m.now() + 14 * JOUR);
  assert.doesNotMatch(JSON.stringify(data), /secret|Clos/);
  assert.deepEqual(m.stockage, avant);
});
test("A. export : réglages enregistrés, pas ceux saisis sans être enregistrés", async () => {
  const m = await monde({ reglages: { delayDays: 12 } });
  const p = await ouvrirReglages(m);
  p.$("delayDays").value = "99"; p.$("tagName").value = "Non enregistré";
  await p.cliquer("#export");
  const { settings } = JSON.parse(p.telecharges[0].texte);
  assert.equal(settings.delayDays, 12);
  assert.equal(settings.tagName, "En attente de réponse");
  assert.equal("tagKey" in settings, false);
  assert.equal(Object.keys(settings).length, 12);
  assert.equal(p.$("delayDays").value, "99", "la saisie en cours est gardée");
});
for (const [moment, utc, nom] of [
  ["0 h 30 en hiver", Date.UTC(2026, 0, 14, 23, 30), "2026-01-15"],
  ["0 h 30 en été", Date.UTC(2026, 6, 31, 22, 30), "2026-08-01"],
  ["23 h 30 le 31 décembre", Date.UTC(2026, 11, 31, 22, 30), "2026-12-31"]
]) {
  test(`A. export : nom du fichier daté en heure locale (${moment})`, async () => {
    const m = await monde({ maintenant: utc });
    const p = await ouvrirReglages(m);
    await p.cliquer("#export");
    assert.equal(p.telecharges[0].nom, `attente-reponse-${nom}.json`);
    assert.equal(p.telecharges[0].type, "application/json");
    assert.equal(p.telecharges[0].href, "blob:x");
  });
}
test("A. export : liste vide, un puis deux messages, bilan accordé", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  for (const attendu of ["0 message suivi.", "1 message suivi.", "2 messages suivis."]) {
    await p.cliquer("#export");
    assert.equal(p.bilan(), "Fichier prêt à enregistrer : " + attendu);
    await m.envoyer();
  }
  const vide = p.telecharges[0].texte;
  assert.deepEqual(JSON.parse(vide).tracked, []);
  const b = await autreInstallation(m);
  assert.deepEqual(await importer(b, vide), { ok: true, added: 0, known: 0, ignored: 0, rejectedSettings: 0 });
});
test("A. export : l'avertissement sur les données en clair est visible", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const champ = p.$("export").closest(".field");
  assert.match(champ.textContent.replace(/\s+/g, " "), /Attention : l'objet des messages et les adresses des destinataires y sont écrits en clair/);
  assert.equal(champ.closest("[hidden]"), null);
});
test("A. export : un échec est annoncé, sans téléchargement", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  m.pannes["storage.get"] = () => { throw new Error("disque"); };
  await p.cliquer("#export");
  assert.match(p.bilan(), /L'export a échoué/);
  assert.equal(p.telecharges.length, 0);
});

/* ---------------------- B. Aller-retour ------------------------------ */

const REGLAGES = {
  delayDays: 12, snoozeDays: 2, checkIntervalMinutes: 15, checkSubject: true, requireSentenceEnd: false,
  ignoreUrls: false, looseReplyMatch: false, confirmBeforeTracking: true, reminderMode: "notification",
  tagName: "À relancer", tagColor: "#00AA11", extraCutMarkers: ["=== A ===", "*** B"]
};

test("B. aller-retour par la page : suivis, échéances, reports, réglages, étiquette et pastille", async () => {
  const a = await monde();
  const ids = [];
  for (const s of ["Un", "Deux", "Trois"]) ids.push(await a.envoyer({ details: { subject: s, cc: ["Bob <Bob@Client.fr>"] } }));
  await a.commande("snooze", { id: ids[1], days: 30 });
  await a.commande("saveSettings", { settings: { ...REGLAGES, tagKey: CLE } });
  const pa = await ouvrirReglages(a);
  await pa.cliquer("#export");

  a.avancer(8 * JOUR);
  const b = await autreInstallation(a);
  assert.equal(b.etiquetes().length, 0);
  const pb = await ouvrirReglages(b);
  assert.equal(await pb.importer(pa.telecharges[0].texte), "3 messages importés. Réglages repris.");

  for (const id of ids) {
    for (const c of ["headerMessageId", "subject", "recipients", "sentAt", "trackedAt", "dueAt", "snoozedUntil", "lastRemindedAt", "state"]) {
      assert.deepEqual(b.suivi(id)[c], a.suivi(id)[c], c);
    }
  }
  assert.deepEqual(b.stockage.settings, a.stockage.settings);
  assert.deepEqual(b.etiquetes().map(x => x.subject), ["Un", "Deux", "Trois"]);
  const t = b.etiquettes.find(x => x.key === CLE);
  assert.deepEqual([t.tag, t.color], ["À relancer", "#00AA11"]);
  assert.equal(b.badge, "3");
  assert.equal(b.libelle, "3 suivis, 2 échus");
  assert.equal(b.alarmes.get("ar-sweep").periodInMinutes, 15);
  assertStockageValide(b);
  // Un nouvel export redonne le même contenu.
  const sansDate = d => ({ ...d, exportedAt: 0 });
  assert.deepEqual(sansDate(await exporter(b)), sansDate(JSON.parse(pa.telecharges[0].texte)));
});
test("B. message envoyé synchronisé une heure après l'import : étiquette posée par le nouvel essai", async () => {
  const a = await monde();
  const id = await a.envoyer();
  a.avancer(5 * JOUR); // suivi ancien : le délai d'abandon part de l'import
  const b = await autreInstallation(a, { messages: false });
  await importer(b, await exporter(a));
  assert.equal(b.suivi(id).tagged, false);
  assert.ok(b.alarmes.has("ar-retag"));
  b.avancer(HEURE);
  b.ajouterMessage({ headerMessageId: id, author: "moi@exemple.fr", dossier: ["sent"] });
  await b.declencher("alarme", { name: "ar-retag" });
  assert.equal(b.etiquetes().length, 1);
  assert.equal(b.alarmes.has("ar-retag"), false);
});
test("B. pose des étiquettes interrompue par le déchargement de la page : reprise à la vérification", async () => {
  const a = await monde();
  await a.envoyer(); await a.envoyer();
  const b = await autreInstallation(a);
  b.pannes["messages.update"] = () => { throw new Error("arrêt"); };
  await importer(b, await exporter(a));
  b.pannes = {};
  await b.redemarrer();
  await verifier(b);
  assert.equal(b.etiquetes().length, 2);
});
for (const objet of ["Re: Devis", "Tout autre objet"]) {
  test(`B. réponse arrivée entre l'export et l'import, retrouvée à la vérification (${objet})`, async () => {
    const a = await monde();
    const id = await a.envoyer(), autre = await a.envoyer({ details: { subject: "Autre", to: ["bob@client.fr"] } });
    const data = await exporter(a);
    a.avancer(3 * JOUR);
    a.ajouterMessage({ subject: objet, entetes: { "in-reply-to": [`<${id}>`] } });
    a.avancer(9 * JOUR);
    const b = await autreInstallation(a);
    await importer(b, data);
    assert.equal(b.suivi(id).state, "waiting");
    await verifier(b);
    assert.equal(b.suivi(id).state, "done");
    assert.equal(b.suivi(autre).state, "waiting");
    assert.deepEqual(b.etiquetes().map(x => x.headerMessageId), [autre]);
    assert.equal(b.fenetresCreees.length, 1, "rappel du seul message resté sans réponse");
    const rappel = await b.ouvrirPage("reminder.html");
    assert.deepEqual([...rappel.document.querySelectorAll(".subject")].map(e => e.textContent), ["Autre"]);
  });
}
test("B. 60 messages échus importés : une seule fenêtre, puis plus de rappel avant six heures", async () => {
  const a = await monde();
  const b = await autreInstallation(a);
  const data = fichier(Array.from({ length: 60 }, (_, i) => entree(a, `m${i}@x.fr`, { sentAt: a.now() - 20 * JOUR, dueAt: a.now() - 10 * JOUR })));
  assert.equal((await importer(b, data)).added, 60);
  assert.equal(b.fenetresCreees.length, 0);
  await verifier(b); await verifier(b);
  assert.equal(b.fenetresCreees.length, 1);
  assert.equal(b.notifications.length, 0);
  assert.equal(b.libelle, "60 suivis, 60 échus");
});
test("B. après import : report, Ne plus suivre, Réponse reçue et réponse à l'arrivée retirent l'étiquette", async () => {
  const a = await monde();
  const ids = [];
  for (const subject of ["R", "S", "T", "U"]) ids.push(await a.envoyer({ details: { subject } }));
  const b = await autreInstallation(a);
  await importer(b, await exporter(a));
  const p = await b.ouvrirPage("popup.html");
  const bouton = (objet, texte) => [...p.ligne(objet).querySelectorAll("button")].find(x => x.textContent === texte);
  const prevu = b.suivi(ids[0]).dueAt;
  await p.cliquer(bouton("R", "Reporter"));
  await p.cliquer(bouton("S", "Ne plus suivre"));
  await p.cliquer(bouton("T", "Réponse reçue"));
  const recu = b.ajouterMessage({ subject: "Re: U", entetes: { references: [`<${ids[3]}>`] } });
  await b.declencher("courrier", {}, { messages: [b.vue(recu)] });
  assert.equal(b.suivi(ids[0]).snoozedUntil, prevu + 3 * JOUR);
  assert.equal(b.suivi(ids[1]), undefined);
  assert.equal(b.suivi(ids[2]).state, "done");
  assert.equal(b.suivi(ids[3]).state, "done");
  assert.deepEqual(b.etiquetes().map(x => x.subject), ["R"]);
  assert.equal(b.badge, "1");
});
for (const version of ["1.0.0", "1.1.0"]) {
  test(`B. aller-retour de données venues de la ${version}`, async () => {
    const d = structuredClone(require(`./donnees/depuis-${version}.json`));
    const a = new Monde({ maintenant: d.maintenant + 300000 });
    Object.assign(a, { stockage: d.stockage, etiquettes: d.etiquettes, messages: d.messages, suivant: d.suivant });
    await a.mettreAJour(version);
    const b = await autreInstallation(a);
    const attente = Object.values(a.stockage.tracked).filter(e => e.state === "waiting");
    const r = await importer(b, await exporter(a));
    assert.deepEqual(r, { ok: true, added: attente.length, known: 0, ignored: 0, rejectedSettings: 0 });
    assert.deepEqual(Object.keys(b.stockage.tracked), attente.map(e => e.headerMessageId));
    for (const e of attente) {
      for (const c of ["subject", "recipients", "sentAt", "dueAt", "snoozedUntil", "lastRemindedAt"]) {
        assert.deepEqual(b.suivi(e.headerMessageId)[c], e[c], c);
      }
    }
    assert.deepEqual((await b.commande("getState")).settings, (await a.commande("getState")).settings);
    assert.equal(b.libelle, a.libelle);
    assert.deepEqual(b.etiquetes().map(x => x.subject).sort(), ["attente", "reporte", "retard", "retard-reporte"]);
    assertStockageValide(b);
  });
}
test("B. mise à jour 1.2.0 → 1.3.0 : données intactes, aucune étiquette reposée", async () => {
  const m = await monde({ evenement: "installation" });
  const ids = [await m.envoyer(), await m.envoyer(), await m.envoyer()];
  await m.commande("snooze", { id: ids[0], days: 3 });
  await m.commande("markDone", { id: ids[1] });
  const avant = copie(m.stockage), poses = m.misesAJour.length;
  await m.mettreAJour("1.2.0");
  await verifier(m);
  for (const e of Object.values(m.stockage.tracked)) e.lastScanAt = avant.tracked[e.headerMessageId].lastScanAt;
  assert.deepEqual(m.stockage, avant);
  assert.equal(m.misesAJour.length, poses);
});

/* ---------------------- C. Fusion ----------------------------------- */

test("C. un message déjà suivi ou clos n'est ni modifié ni rouvert", async () => {
  const m = await monde();
  const suivi = await m.envoyer(), clos = await m.envoyer();
  await m.commande("snooze", { id: suivi, days: 7 });
  await m.commande("markDone", { id: clos });
  const avant = copie(m.stockage.tracked), poses = m.misesAJour.length;
  const r = await importer(m, fichier([
    entree(m, suivi, { subject: "Autre", dueAt: m.now() - 1 }), entree(m, clos), entree(m, "neuf@x.fr")
  ]), false);
  assert.deepEqual(r, { ok: true, added: 1, known: 2, ignored: 0, rejectedSettings: 0 });
  const { "neuf@x.fr": neuf, ...reste } = m.stockage.tracked;
  assert.deepEqual(reste, avant);
  assert.equal(neuf.state, "waiting");
  assert.equal(m.misesAJour.length, poses, "aucune étiquette touchée");
});
test("C. deux imports du même fichier, l'un après l'autre puis ensemble : aucun effet de plus", async () => {
  const a = await monde();
  await a.envoyer(); await a.envoyer();
  const b = await autreInstallation(a), data = await exporter(a);
  await importer(b, data);
  const avant = copie(b.stockage), poses = b.misesAJour.length;
  assert.equal((await importer(b, data)).known, 2);
  assert.deepEqual(b.stockage, avant);
  assert.equal(b.misesAJour.length, poses);
  const c = await autreInstallation(a);
  const r = await Promise.all([importer(c, data), importer(c, data)]);
  assert.deepEqual(r.map(x => x.added).sort(), [0, 2]);
  assert.equal(c.etiquetes().length, 2);
});
test("C. import pendant un envoi, un retrait et un report : rien n'est perdu", async () => {
  for (let tour = 0; tour < 15; tour++) {
    const m = await monde();
    m.hasard = 1 + tour * 7919;
    const retire = await m.envoyer(), reporte = await m.envoyer();
    m.ajouterMessage({ headerMessageId: "neuf@x.fr", dossier: ["sent"] });
    const data = fichier([entree(m, "neuf@x.fr"), entree(m, reporte)]);
    const envoi = m.envoyer({ sansAttendre: true });
    const taches = [
      importer(m, data, false),
      m.commande("untrack", { id: retire }),
      m.commande("snooze", { id: reporte, days: 5 })
    ];
    const id = await envoi;
    await Promise.all(taches); await m.calme();
    assert.deepEqual(Object.keys(m.stockage.tracked).sort(), [id, reporte, "neuf@x.fr"].sort());
    assert.ok(m.suivi(reporte).snoozedUntil > 0);
    assert.equal(m.etiquetes().length, 3);
    assert.equal(m.badge, "3");
  }
});
test("C. retrait ou clôture d'un message importé pendant la pose de son étiquette : pas d'étiquette restante", async () => {
  for (const cmd of ["untrack", "markDone"]) {
    const a = await monde();
    const id = await a.envoyer();
    const b = await autreInstallation(a);
    b.delais["messages.update"] = 30;
    const r = await b.commande("importData", { text: JSON.stringify(await exporter(a)), withSettings: false });
    assert.equal(r.ok, true);
    await b.commande(cmd, { id });
    await b.calme();
    assert.equal(b.etiquetes().length, 0, cmd);
  }
});
test("C. import pendant une vérification lente : les suivis importés sont gardés et leurs réponses retrouvées ensuite", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.avancer(2 * HEURE);
  m.ajouterMessage({ subject: "Re: Devis", entetes: { "in-reply-to": [`<${id}>`] } });
  m.ajouterMessage({ headerMessageId: "neuf@x.fr", subject: "Neuf", dossier: ["sent"] });
  m.ajouterMessage({ subject: "Re: Neuf", entetes: { "in-reply-to": ["<neuf@x.fr>"] } });
  m.delais["messages.query"] = 25;
  const lente = m.emettre("alarme", { name: "ar-sweep" });
  await importer(m, fichier([entree(m, "neuf@x.fr", { subject: "Neuf" })]), false);
  await lente; await m.calme();
  assert.equal(m.suivi(id).state, "done");
  assert.ok(m.suivi("neuf@x.fr"));
  await verifier(m);
  assert.equal(m.suivi("neuf@x.fr").state, "done");
  assert.equal(m.etiquetes().length, 0);
});

/* ---------------------- D. Fichiers hostiles ou abîmés --------------- */

const base = () => JSON.stringify(fichier([{ headerMessageId: "a@x.fr", subject: "A", recipients: [], sentAt: Date.UTC(2026, 2, 1), dueAt: Date.UTC(2026, 2, 8) }]));
const REFUSES = {
  "vide": ["", /abîmé/],
  "espaces": [" \n ", /abîmé/],
  "non JSON": ["bonjour", /abîmé/],
  "tronqué": [base().slice(0, -5), /abîmé/],
  "tableau": ["[]", /pas été exporté/],
  "null": ["null", /pas été exporté/],
  "nombre": ["42", /pas été exporté/],
  "chaîne": ['"attente-reponse"', /pas été exporté/],
  "objet vide": ["{}", /pas été exporté/],
  "autre format": [fichier([], {}, { format: "autre" }), /pas été exporté/],
  "version future": [fichier([], {}, { formatVersion: 2 }), /plus récente/],
  "version 0": [fichier([], {}, { formatVersion: 0 }), /incomplet/],
  "version en chaîne": [fichier([], {}, { formatVersion: "1" }), /incomplet/],
  "sans version": [fichier([], {}, { formatVersion: undefined }), /incomplet/],
  "suivis absents": [fichier(undefined, {}, { tracked: undefined }), /incomplet/],
  "suivis en objet": [fichier({}), /incomplet/],
  "réglages null": [fichier([], null), /incomplet/],
  "réglages en tableau": [fichier([], []), /incomplet/],
  "trop de messages": [fichier(Array.from({ length: 5001 }, () => 0)), /trop de messages/],
  "trop gros": [base() + " ".repeat(5000000), /trop gros/],
  "UTF-16": [Buffer.from("\ufeff" + base(), "utf16le"), /abîmé/]
};
for (const [cas, [contenu, message]] of Object.entries(REFUSES)) {
  test(`D. fichier refusé (${cas}) : message clair, stockage strictement inchangé`, async () => {
    const m = await monde();
    await m.envoyer();
    const p = await ouvrirReglages(m);
    p.$("delayDays").value = "33"; // saisie en cours
    const avant = JSON.stringify(m.stockage), etiquettes = JSON.stringify(m.etiquettes);
    let ecritures = 0;
    m.pannes["storage.set"] = () => { ecritures++; };
    const bilan = await p.importer(contenu);
    assert.match(bilan, message);
    assert.match(bilan, /Rien n'a été importé\.$/);
    assert.equal(JSON.stringify(m.stockage), avant);
    assert.equal(JSON.stringify(m.etiquettes), etiquettes);
    assert.equal(ecritures, 0);
    assert.equal(p.$("delayDays").value, "33");
    assert.equal(p.$("import").disabled, false);
    if (!Buffer.isBuffer(contenu)) {
      const r = await importer(m, contenu);
      assert.equal(r.ok, false);
      assert.match(r.error, message);
      assert.equal(JSON.stringify(m.stockage), avant);
    }
    assert.deepEqual(m.console, []);
  });
}
test("D. fichier trop gros : refusé sans être lu", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const f = { ...fauxFichier(""), size: 5000001 };
  p.choisir(f); await m.calme();
  assert.match(p.bilan(), /trop gros/);
  assert.equal(f.lu, 0);
});
test("D. BOM UTF-8 et accents : fichier accepté", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const data = fichier([entree(m, "é@x.fr", { subject: "Été 😀 œuvre" })]);
  assert.equal(await p.importer(Buffer.from("\ufeff" + JSON.stringify(data))), "1 message importé. Réglages repris.");
  assert.equal(m.suivi("é@x.fr").subject, "Été 😀 œuvre");
});

test("D. entrées invalides ignorées et comptées, les valides sont importées", async () => {
  const m = await monde();
  const n = m.now(), e = plus => entree(m, "mauvais@x.fr", plus);
  const sans = champ => { const x = e(); delete x[champ]; return x; };
  const mauvaises = [
    null, 0, "texte", [], [entree(m, "x@x.fr")], {}, true,
    ...["headerMessageId", "subject", "recipients", "sentAt", "dueAt"].map(sans),
    ...["", "   ", "a\nb", 12, null, {}, ["a"], "x".repeat(1001), "__proto__", "constructor", "prototype"].map(headerMessageId => e({ headerMessageId })),
    ...[null, 3, {}, "x".repeat(1001)].map(subject => e({ subject })),
    ...[null, "alice@client.fr", {}, [1], [null], ["x".repeat(1001)], [...mille(() => "a@x.fr"), "b@x.fr"]].map(recipients => e({ recipients })),
    ...["sentAt", "dueAt", "trackedAt", "snoozedUntil", "lastRemindedAt"].flatMap(champ =>
      [null, "1", String(n), -1, 1, 1.5, n + 0.5, 1e300, 8.64e15 + 1, n + 4000 * JOUR, true, [], {}, new Date(n).toISOString()].map(v => e({ [champ]: v }))),
    e({ sentAt: 0 }), e({ dueAt: 0 }), e({ sentAt: n + 3 * JOUR }), e({ lastRemindedAt: n + 3 * JOUR })
  ];
  const texte = JSON.stringify(fichier([entree(m, "bon1@x.fr"), ...mauvaises, entree(m, "bon2@x.fr")]));
  const r = await importer(m, texte, false);
  assert.deepEqual(r, { ok: true, added: 2, known: 0, ignored: mauvaises.length, rejectedSettings: 0 });
  assert.deepEqual(Object.keys(m.stockage.tracked), ["bon1@x.fr", "bon2@x.fr"]);
  assert.match((await importer(m, JSON.stringify(fichier([e()])).replace(/"dueAt":\d+/, '"dueAt":NaN'))).error, /abîmé/);
  const infini = await importer(m, JSON.stringify(fichier([e()])).replace(/"dueAt":\d+/, '"dueAt":1e999'));
  assert.equal(infini.ignored, 1);
  assertStockageValide(m);
});
test("D. valeurs limites acceptées", async () => {
  const m = await monde();
  const r = await importer(m, fichier([
    entree(m, "x".repeat(1000), { subject: "", recipients: [] }),
    entree(m, "s@x.fr", { subject: "y".repeat(1000), recipients: ["  Alice@Client.FR ", " "] }),
    entree(m, "t@x.fr", { trackedAt: undefined, snoozedUntil: undefined, lastRemindedAt: undefined })
  ]));
  assert.equal(r.added, 3);
  assert.deepEqual(m.suivi("s@x.fr").recipients, ["alice@client.fr"]);
  assert.equal(m.suivi("t@x.fr").trackedAt, 0);
  assertStockageValide(m);
  await m.ouvrirPage("popup.html");
  assert.deepEqual(m.erreurs, []);
});
test("D. noms de propriétés de JavaScript comme identifiants ou clés : sans effet particulier", async () => {
  const m = await monde();
  const noms = ["toString", "valueOf", "hasOwnProperty", "__defineGetter__"];
  const texte = JSON.stringify(fichier(noms.map(x => entree(m, x))))
    .replace('"settings":{}', '"settings":{"__proto__":{"delayDays":99},"constructor":{"prototype":{"x":1}},"toString":1}')
    .replace('"subject"', '"__proto__":{"state":"done","pollue":1},"constructor":1,"subject"');
  const r = await importer(m, texte);
  assert.deepEqual(r, { ok: true, added: 4, known: 0, ignored: 0, rejectedSettings: 0 });
  assert.equal(m.stockage.settings.delayDays, 7);
  assertStockageValide(m);
  assert.equal({}.pollue, undefined);
  assert.equal(vm.runInContext("({}).pollue", m.contexte), undefined);
  const p = await m.ouvrirPage("popup.html");
  assert.equal(p.document.querySelectorAll("li.item").length, 4);
  for (const id of noms) await m.commande("snooze", { id, days: 2 });
  await m.commande("untrack", { id: "toString" });
  await m.commande("markDone", { id: "valueOf" });
  await verifier(m);
  assert.equal(m.badge, "2");
  assert.equal(m.suivi("valueOf").state, "done");
});
test("D. champs inconnus et état interne du fichier : jamais recopiés", async () => {
  const m = await monde();
  await importer(m, fichier([entree(m, "a@x.fr", {
    state: "done", tagged: true, doneAt: 5, lastScanAt: m.now(), importedAt: 1, inconnu: "x"
  })], {}, { autre: { x: 1 }, "compose:1": {} }), false);
  assert.deepEqual(Object.keys(m.stockage), ["tracked"]);
  assert.equal(m.suivi("a@x.fr").state, "waiting");
  assert.equal(m.suivi("a@x.fr").lastScanAt, 0);
  assertStockageValide(m);
});
test("D. doublons : la première entrée valide compte, les autres sont ignorées", async () => {
  const m = await monde();
  const r = await importer(m, fichier([
    entree(m, "a@x.fr", { dueAt: "x" }), entree(m, "a@x.fr", { subject: "Premier" }), entree(m, "a@x.fr", { subject: "Second" })
  ]));
  assert.deepEqual([r.added, r.known, r.ignored], [1, 0, 2]);
  assert.equal(m.suivi("a@x.fr").subject, "Premier");
});
test("D. HTML dans l'objet, les destinataires, l'identifiant et les réglages : du texte partout", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  await p.importer(fichier([entree(m, PIEGE, { subject: PIEGE, recipients: [PIEGE], dueAt: m.now() - JOUR })], { tagName: PIEGE, extraCutMarkers: ["</textarea>" + PIEGE] }));
  const liste = await m.ouvrirPage("popup.html"), rappel = await m.ouvrirPage("reminder.html");
  for (const page of [liste, rappel]) {
    assert.equal(page.texte(".subject"), PIEGE);
    assert.ok(page.texte(".meta").includes(PIEGE.toLowerCase()));
  }
  assert.equal(p.$("tagName").value, PIEGE);
  for (const page of [p, liste, rappel]) assert.equal(page.document.querySelectorAll("img, b, [onerror]").length, 0);
  assert.equal(await p.importer(fichier([], {}, { format: PIEGE })), "Ce fichier n'a pas été exporté par Attente de réponse. Rien n'a été importé.");
  assert.deepEqual(m.erreurs, []);
});

test("D. 3000 mutations aléatoires d'un fichier valide : ni exception ni état invalide, et l'extension marche encore", async () => {
  let graine = 20261223;
  const alea = n => { graine = (graine * 48271) % 2147483647; return graine % n; };
  const m = new Monde();
  const api = m.api;
  m.api = (nom, fn) => async (...args) => fn(...args); // sans délai : tout finit dans le même tour
  await m.charger();
  const modele = fichier(
    [entree(m, "a@x.fr"), entree(m, "b@x.fr", { snoozedUntil: m.now() + JOUR }), entree(m, "c@x.fr", { recipients: ["x@y.fr", "z@y.fr"] })],
    { ...REGLAGES }, { exportedAt: new Date(m.now()).toISOString(), extensionVersion: "1.3.0" });
  const valeurs = [null, true, false, 0, -1, 1, 1.5, 1e21, 1e300, "", " ", "\n", "__proto__", "x".repeat(1500), [], {}, [[]], [null], { length: 3 }, "1", 366, 1441, "#12", m.now(), m.now() * 1000];
  const noeuds = (v, liste = []) => {
    for (const k of Object.keys(v)) { liste.push([v, k]); if (v[k] && typeof v[k] === "object") noeuds(v[k], liste); }
    return liste;
  };
  const muterStructure = () => {
    const d = copie(modele);
    for (let i = 0; i <= alea(3); i++) {
      const liste = noeuds(d);
      if (!liste.length) break;
      const [parent, cle] = liste[alea(liste.length)], [p2, c2] = liste[alea(liste.length)];
      const action = alea(4);
      if (action === 0) delete parent[cle];
      else if (action === 1) parent[cle] = copie(p2[c2] ?? null);
      else parent[cle] = copie(valeurs[alea(valeurs.length)]);
    }
    return JSON.stringify(d);
  };
  const texteModele = JSON.stringify(modele), caracteres = "{}[]\",:0123456789-eE.\\\u0000é atrue";
  const muterTexte = () => {
    let t = texteModele;
    for (let i = 0; i <= alea(3); i++) {
      const o = alea(t.length), c = caracteres[alea(caracteres.length)];
      t = [t.slice(0, o) + c + t.slice(o + 1), t.slice(0, o) + t.slice(o + 1 + alea(4)), t.slice(0, o) + c + t.slice(o), alea(9) ? t : t.slice(0, o)][alea(4)];
    }
    return t;
  };

  const vus = { refus: 0, ignores: 0, reglages: 0, complets: 0 };
  for (let i = 0; i < 3000; i++) {
    m.stockage = {};
    const text = i % 2 ? muterTexte() : muterStructure();
    const r = await m.repondre({ cmd: "importData", text, withSettings: alea(3) > 0 });
    await new Promise(setImmediate);
    const contexte = `mutation ${i} : ${text.slice(0, 3000)}`;
    if (r.ok) {
      assert.ok([r.added, r.known, r.ignored, r.rejectedSettings].every(n => Number.isInteger(n) && n >= 0), contexte);
      assert.equal(Object.keys(m.stockage.tracked).length, r.added, contexte);
      if (r.ignored) vus.ignores++;
      if (r.rejectedSettings) vus.reglages++;
      if (r.added === 3) vus.complets++;
    } else {
      assert.equal(typeof r.error, "string", contexte); // sans `error` : exception dans la commande
      assert.deepEqual(m.stockage, {}, contexte);
      vus.refus++;
    }
    try { assertStockageValide(m); } catch (e) { e.message += "\n" + contexte; throw e; }
  }
  for (const [cas, n] of Object.entries(vus)) assert.ok(n > 50, `${cas} : ${n} cas seulement`);
  assert.deepEqual(m.console, []);
  assert.deepEqual(m.erreurs, []);

  m.stockage = {};
  m.api = api;
  await m.charger();
  await importer(m, modele, false);
  const p = await m.ouvrirPage("popup.html");
  assert.equal(p.document.querySelectorAll("li.item").length, 3);
  await p.cliquer("#sweep");
  assert.equal((await exporter(m)).tracked.length, 3);
  await m.envoyer();
  assert.equal(m.badge, "4");
});

/* ---------------------- E. Réglages --------------------------------- */

test("E. case décochée : suivis importés, réglages, étiquette et alarme gardés", async () => {
  const m = await monde({ reglages: { delayDays: 9, tagName: "Mienne" } });
  const p = await ouvrirReglages(m);
  assert.equal(p.$("importSettings").checked, true, "cochée au départ");
  p.$("importSettings").checked = false;
  p.$("delayDays").value = "44";
  const avant = copie(m.stockage.settings);
  assert.equal(await p.importer(fichier([entree(m, "a@x.fr")], REGLAGES)), "1 message importé.");
  assert.deepEqual(m.stockage.settings, avant);
  assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 30);
  assert.equal(m.etiquettes.find(t => t.key === CLE).tag, "Mienne");
  assert.equal(p.$("delayDays").value, "44", "la saisie en cours est gardée");
});
test("E. case cochée : réglages repris, formulaire, alarme et étiquette à jour", async () => {
  const m = await monde({ reglages: { delayDays: 9 }, evenement: "installation" });
  const p = await ouvrirReglages(m);
  await p.importer(fichier([], REGLAGES));
  assert.deepEqual(m.stockage.settings, { ...REGLAGES, tagKey: CLE });
  for (const [cle, valeur] of Object.entries(REGLAGES)) {
    const champ = p.$(cle);
    const lu = champ.type === "checkbox" ? champ.checked : champ.value;
    assert.equal(lu, Array.isArray(valeur) ? valeur.join("\n") : typeof valeur === "number" ? String(valeur) : valeur, cle);
  }
  assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 15);
  const t = m.etiquettes.filter(x => x.key === CLE);
  assert.deepEqual(t.map(x => [x.tag, x.color]), [["À relancer", "#00AA11"]]);
  await p.cliquer("#save");
  assert.deepEqual(m.stockage.settings, { ...REGLAGES, tagKey: CLE });
});
test("E. clés inconnues et tagKey refusées", async () => {
  const m = await monde();
  const r = await importer(m, fichier([], { delayDays: 3, tagKey: "$label1", inconnu: 1, tracked: {} }));
  assert.equal(r.rejectedSettings, 0);
  assert.equal(m.stockage.settings.delayDays, 3);
  assertStockageValide(m);
  assert.equal(m.etiquettes[0].tag, "Important");
});
test("E. valeur invalide : réglage actuel conservé et compté ; bornes acceptées", async () => {
  const nombres = max => [0, -1, max + 1, 1.5, "5", null, true, [], {}];
  const invalides = {
    delayDays: nombres(365), snoozeDays: nombres(365), checkIntervalMinutes: nombres(1440),
    ...Object.fromEntries(["checkSubject", "requireSentenceEnd", "ignoreUrls", "looseReplyMatch", "confirmBeforeTracking"].map(c => [c, [0, 1, "true", null, {}]])),
    reminderMode: ["", "autre", null, 1, ["window"]],
    tagName: ["", "  ", "a\nb", 5, null, ["x"], "x".repeat(1001)],
    tagColor: ["rouge", "#12345", "#1234567", "#GGGGGG", null, 0, ["#112233"], "#112233\n"],
    extraCutMarkers: ["x", null, {}, [1], [""], ["a\nb"], ["x".repeat(1001)], [...mille(() => "a"), "a"]]
  };
  const m = await monde({ reglages: { ...REGLAGES, tagKey: CLE } });
  const avant = copie(m.stockage.settings);
  for (const [cle, valeurs] of Object.entries(invalides)) {
    for (const v of valeurs) {
      const r = await importer(m, fichier([], { [cle]: v }));
      assert.equal(r.rejectedSettings, 1, cle + " " + JSON.stringify(v));
      assert.deepEqual(m.stockage.settings, avant, cle);
    }
  }
  for (const limites of [
    { delayDays: 1, snoozeDays: 1, checkIntervalMinutes: 1, extraCutMarkers: [], reminderMode: "window" },
    { delayDays: 365, snoozeDays: 365, checkIntervalMinutes: 1440, reminderMode: "notification" }
  ]) {
    assert.equal((await importer(m, fichier([], limites))).rejectedSettings, 0);
    for (const [c, v] of Object.entries(limites)) assert.deepEqual(m.stockage.settings[c], v, c);
  }
});

/* ---------------------- F. Page ------------------------------------- */

test("F. bilan accordé : 0, 1 et 2, réglages refusés compris", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const e = id => entree(m, id + "@x.fr");
  const cas = [
    [fichier([]), "0 message importé. Réglages repris."],
    [fichier([e(1)], { delayDays: 0 }), "1 message importé. Réglages repris, sauf 1 valeur non valide."],
    [fichier([e(1), 0]), "0 message importé, 1 déjà suivi, 1 ignoré. Réglages repris."],
    [fichier([e(2), e(3)], { delayDays: 0, tagName: "" }), "2 messages importés. Réglages repris, sauf 2 valeurs non valides."],
    [fichier([e(1), e(2), 0, 0]), "0 message importé, 2 déjà suivis, 2 ignorés. Réglages repris."]
  ];
  for (const [contenu, attendu] of cas) assert.equal(await p.importer(contenu), attendu);
});
test("F. bouton désactivé pendant l'import, réactivé ensuite ; même fichier choisi deux fois", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const f = fauxFichier(fichier([entree(m, "a@x.fr")]));
  m.delais["storage.set"] = 30;
  p.choisir(f);
  assert.equal(p.$("import").disabled, true);
  assert.equal(p.bilan(), "Import en cours…");
  await p.cliquer("#import");
  assert.equal(p.selecteurs(), 0, "un second import ne peut pas commencer");
  await m.calme();
  assert.equal(p.$("import").disabled, false);
  assert.match(p.bilan(), /^1 message importé/);
  p.choisir(f); await m.calme();
  assert.match(p.bilan(), /^0 message importé, 1 déjà suivi/);
  assert.equal(f.lu, 2);
});
test("F. panne pendant l'import ou fichier illisible : message clair, bouton réactivé, nouvel essai possible", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const data = fichier([entree(m, "a@x.fr")], REGLAGES);
  let ecritures = 0; // la seconde écriture est celle des réglages
  m.pannes["storage.set"] = () => { if (++ecritures === 2) throw new Error("disque"); };
  assert.match(await p.importer(data), /^L'import n'a pas pu être terminé/);
  assert.equal(p.$("import").disabled, false);
  m.pannes = {};
  const illisible = fauxFichier("");
  illisible.text = async () => { throw new Error("NotReadableError"); };
  p.choisir(illisible); await m.calme();
  assert.match(p.bilan(), /^L'import n'a pas pu être terminé/);
  assert.equal(p.$("import").disabled, false);
  assert.equal(await p.importer(data), "0 message importé, 1 déjà suivi. Réglages repris.");
  assert.equal(m.stockage.settings.delayDays, 12);
});
test("F. sélecteur annulé : rien ne se passe", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  await p.cliquer("#import");
  assert.equal(p.selecteurs(), 1);
  p.$("importFile").dispatchEvent(new p.w.Event("change"));
  p.$("importFile").dispatchEvent(new p.w.Event("cancel"));
  await m.calme();
  assert.equal(p.bilan(), "");
  assert.equal(p.$("import").disabled, false);
  assert.deepEqual(m.stockage, {});
});
test("F. accessibilité et clavier", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  assert.equal(p.$("transferStatus").getAttribute("role"), "status");
  assert.match(p.$("importSettings").labels[0].textContent, /Reprendre aussi les réglages du fichier/);
  assert.equal(p.$("importFile").hidden, true, "hors du parcours au clavier");
  assert.match(p.$("importFile").accept, /\.json/);
  for (const id of ["export", "import", "importSettings"]) {
    p.$(id).focus();
    assert.equal(p.document.activeElement.id, id);
    assert.ok(["BUTTON", "INPUT"].includes(p.$(id).tagName) && p.$(id).tabIndex === 0);
  }
  assert.deepEqual(["export", "import"].map(id => p.$(id).textContent), ["Exporter…", "Importer…"]);
  const ids = [...p.document.querySelectorAll("[id]")].map(e => e.id);
  assert.equal(new Set(ids).size, ids.length);
});

/* ---------------------- G. Confidentialité --------------------------- */

test("G. ni contenu dans la console, ni réseau, ni erreur, même en cas d'échec", async () => {
  const m = await monde();
  const p = await ouvrirReglages(m);
  const secret = fichier([entree(m, "secret-id@x.fr", { subject: "secret-objet", recipients: ["secret@client.fr"] })]);
  await p.importer(secret);
  await p.importer(JSON.stringify(secret).slice(0, -3));
  await p.cliquer("#export");
  m.pannes["messages.update"] = m.pannes["messages.query"] = () => { throw new Error("panne"); };
  await p.importer(fichier([entree(m, "secret-2@x.fr", { subject: "secret-objet" })]));
  m.pannes = { "storage.set": () => { throw new Error("panne"); } };
  await p.importer(secret);
  assert.doesNotMatch(m.console.join("\n"), /secret/);
  assert.deepEqual(m.reseau, []);
  assert.deepEqual(m.erreurs, []);
});
test("G. permissions inchangées, aucun accès réseau dans les sources", () => {
  assert.deepEqual(manifeste.permissions, ["accountsRead", "messagesRead", "messagesUpdate", "messagesTags",
    "messagesTagsList", "compose", "storage", "alarms", "notifications", "menus"]);
  for (const cle of ["host_permissions", "optional_permissions", "content_security_policy"]) assert.equal(manifeste[cle], undefined);
  for (const f of ["transfer.js", "options.js", "options.html", "background.js"]) {
    assert.doesNotMatch(lire(f), /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|innerHTML|\beval\(|https?:\/\//, f);
  }
});
