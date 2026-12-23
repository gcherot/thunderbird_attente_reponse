"use strict";

/* H. Pages : popup, rappel, réglages (la confirmation est testée dans suivi.test.js). */

const test = require("node:test");
const assert = require("node:assert/strict");
const { monde, JOUR } = require("./faux-thunderbird.js");

const PIEGE = "<img src=x onerror=alert(1)><b>Gras</b> & co";

test("popup : liste, compteurs et bouton Ouvrir", async () => {
  const m = await monde();
  await m.envoyer();
  const p = await m.ouvrirPage("popup.html");
  assert.equal(p.document.querySelectorAll("li.item").length, 1);
  assert.match(p.texte("#summary"), /^1 message/);
  assert.match(p.texte("#list"), /alice@client\.fr/);
  await p.cliquer(p.bouton("Ouvrir"));
  assert.equal(m.ouverts.length, 1);
});
test("popup : objet et destinataire contenant du HTML affichés comme du texte", async () => {
  const m = await monde();
  const id = await m.envoyer({ details: { subject: PIEGE } });
  m.stockage.tracked[id].recipients = ["<i>x</i>@client.fr"];
  for (const url of ["popup.html", "reminder.html"]) {
    if (url === "reminder.html") m.avancer(8 * JOUR);
    const p = await m.ouvrirPage(url);
    assert.equal(p.texte(".subject"), PIEGE);
    assert.match(p.texte(".meta"), /<i>x<\/i>@client\.fr/);
    assert.equal(p.document.querySelectorAll("img, b, i").length, 0);
  }
});
test("confirmation : objet contenant du HTML affiché comme du texte", async () => {
  const m = await monde({ reglages: { confirmBeforeTracking: true } });
  await m.envoyer({ details: { subject: PIEGE } });
  const p = await m.ouvrirPage(m.fenetresCreees[0].url);
  assert.ok(p.texte("#detail").includes(PIEGE));
  assert.equal(p.document.querySelectorAll("img, b").length, 0);
});
test("confirmation : ouverte sans donnée, message clair", async () => {
  const m = await monde();
  const p = await m.ouvrirPage("confirm.html?id=inconnu");
  assert.match(p.texte("#detail"), /Aucun message/);
});
test("popup : Reporter, Réponse reçue, Ne plus suivre agissent sur le bon message", async () => {
  const m = await monde();
  const ids = [];
  for (const s of ["Un", "Deux", "Trois"]) { ids.push(await m.envoyer({ details: { subject: s } })); m.avancer(1000); }
  const p = await m.ouvrirPage("popup.html");
  const ligne = s => [...p.document.querySelectorAll("li.item")].find(l => l.querySelector(".subject").textContent === s);
  const bouton = (s, b) => [...ligne(s).querySelectorAll("button")].find(x => x.textContent === b);
  await p.cliquer(bouton("Un", "Reporter"));
  await p.cliquer(bouton("Deux", "Réponse reçue"));
  await p.cliquer(bouton("Trois", "Ne plus suivre"));
  assert.ok(m.suivi(ids[0]).snoozedUntil > m.now() + 2.9 * JOUR);
  assert.equal(m.suivi(ids[1]).state, "done");
  assert.equal(m.suivi(ids[2]), undefined);
  assert.equal(p.document.querySelectorAll("li.item").length, 1);
});
test("popup : Vérifier maintenant repère la réponse et rafraîchit la liste", async () => {
  const m = await monde();
  await m.envoyer();
  const p = await m.ouvrirPage("popup.html");
  m.ajouterMessage({ subject: "Re: Devis" });
  await p.cliquer("#sweep");
  assert.equal(p.document.querySelectorAll("li.item").length, 0);
  assert.match(p.texte("#list"), /Aucun message/);
  assert.equal(p.document.querySelector("#sweep").disabled, false);
});
test("popup : bouton Réglages", async () => {
  const m = await monde();
  const p = await m.ouvrirPage("popup.html");
  await p.cliquer("#options");
  assert.equal(m.optionsOuvertes, 1);
});
test("rappel : seulement les messages échus ; Tout reporter puis Fermer", async () => {
  const m = await monde({ reglages: { snoozeDays: 4 } });
  const a = await m.envoyer({ details: { subject: "Ancien" } });
  const b = await m.envoyer({ details: { subject: "Ancien bis" } });
  m.avancer(8 * JOUR);
  const c = await m.envoyer({ details: { subject: "Récent" } });
  const p = await m.ouvrirPage("reminder.html");
  assert.equal(p.document.querySelectorAll("li.item").length, 2);
  await p.cliquer("#snoozeAll");
  for (const id of [a, b]) assert.ok(m.suivi(id).snoozedUntil > m.now() + 3.9 * JOUR);
  assert.equal(m.suivi(c).snoozedUntil, 0);
  assert.equal(p.document.querySelectorAll("li.item").length, 0);
  assert.equal(p.document.querySelector("#snoozeAll").disabled, true);
  await p.cliquer("#close");
  assert.equal(p.w.fermee, true);
});
test("réglages : enregistrés, relus, appliqués", async () => {
  const m = await monde();
  const p = await m.ouvrirPage("options.html");
  const $ = id => p.document.getElementById(id);
  const valeurs = { delayDays: "12", snoozeDays: "2", checkIntervalMinutes: "15", reminderMode: "notification", tagName: "À suivre", tagColor: "#00aa11", extraCutMarkers: " === A ===\n\n*** B\n" };
  for (const [k, v] of Object.entries(valeurs)) $(k).value = v;
  const cases = ["requireSentenceEnd", "ignoreUrls", "checkSubject", "confirmBeforeTracking", "looseReplyMatch"];
  const avant = Object.fromEntries(cases.map(c => [c, $(c).checked]));
  for (const c of cases) $(c).checked = !avant[c];
  await p.cliquer("#save");
  const s = m.stockage.settings;
  assert.equal(s.delayDays, 12);
  assert.equal(s.reminderMode, "notification");
  assert.deepEqual(s.extraCutMarkers, ["=== A ===", "*** B"]);
  assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 15);
  assert.equal(m.etiquettes.find(t => t.key === "attente-reponse").tag, "À suivre");
  const q = await m.ouvrirPage("options.html");
  for (const c of cases) assert.equal(q.document.getElementById(c).checked, !avant[c], c);
  for (const k of ["delayDays", "snoozeDays", "checkIntervalMinutes", "reminderMode", "tagName", "tagColor"]) assert.equal(q.document.getElementById(k).value, valeurs[k], k);
  assert.equal(q.document.getElementById("extraCutMarkers").value, "=== A ===\n*** B");
});
test("réglages : saisies invalides refusées, valeurs par défaut rétablies", async () => {
  const m = await monde();
  const p = await m.ouvrirPage("options.html");
  const $ = id => p.document.getElementById(id);
  $("delayDays").value = "-3"; $("checkIntervalMinutes").value = "0"; $("tagColor").value = "rouge"; $("tagName").value = "  ";
  await p.cliquer("#save");
  const s = m.stockage.settings;
  assert.deepEqual([s.delayDays, s.checkIntervalMinutes, s.tagColor, s.tagName], [7, 30, "#E07B39", "En attente de réponse"]);
  $("delayDays").value = "20"; await p.cliquer("#save");
  assert.equal(m.stockage.settings.delayDays, 20);
  await p.cliquer("#reset");
  assert.equal(m.stockage.settings.delayDays, 7);
  assert.equal($("delayDays").value, "7");
});
test("réglages : le nouveau délai s'applique à l'envoi suivant", async () => {
  const m = await monde();
  await m.commande("saveSettings", { settings: { delayDays: 2 } });
  const id = await m.envoyer();
  assert.ok(Math.abs(m.suivi(id).dueAt - m.now() - 2 * JOUR) < 60000);
});
test("pages : aucune erreur de script ni requête réseau", async () => {
  const m = await monde();
  await m.envoyer();
  for (const url of ["popup.html", "reminder.html", "options.html", "confirm.html?id=x"]) await m.ouvrirPage(url);
  assert.deepEqual(m.erreurs, []);
  assert.deepEqual(m.reseau, []);
});
