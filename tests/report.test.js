"use strict";

/* Report des rappels, fenêtre de rappel, bouton de la barre d'outils, alarmes. */

const test = require("node:test");
const assert = require("node:assert/strict");
const { monde, attendre, JOUR, HEURE } = require("./faux-thunderbird.js");

const MARGE = 30000; // le temps continue de s'écouler pendant un test
const proche = (obtenu, attendu, texte) =>
  assert.ok(Math.abs(obtenu - attendu) < MARGE, `${texte || "date"} : écart de ${(obtenu - attendu) / JOUR} jour(s)`);
const verifier = m => m.declencher("alarme", { name: "ar-sweep" });
const rappels = m => m.fenetresCreees.filter(f => f.url === "reminder.html");

/* ---------------------------- Report ----------------------------- */

test("report avant l'échéance : décale la date prévue", async () => {
  const m = await monde();
  const id = await m.envoyer();
  const prevu = m.suivi(id).dueAt;
  m.avancer(2 * JOUR);
  assert.deepEqual(await m.commande("snooze", { id, days: 3 }), { ok: true, count: 1, days: 3 });
  assert.equal(m.suivi(id).snoozedUntil, prevu + 3 * JOUR);
  assert.equal(m.suivi(id).dueAt, prevu, "l'échéance d'origine est gardée");
});
test("report après l'échéance : compte depuis maintenant", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.avancer(20 * JOUR);
  await m.commande("snooze", { id, days: 3 });
  proche(m.suivi(id).snoozedUntil, m.now() + 3 * JOUR);
});
test("reports successifs : ils s'ajoutent, puis repartent de maintenant une fois échus", async () => {
  const m = await monde();
  const id = await m.envoyer();
  const prevu = m.suivi(id).dueAt;
  for (const days of [1, 7, 30]) await m.commande("snooze", { id, days });
  assert.equal(m.suivi(id).snoozedUntil, prevu + 38 * JOUR);
  m.avancer(60 * JOUR);
  await m.commande("snooze", { id, days: 1 });
  proche(m.suivi(id).snoozedUntil, m.now() + JOUR);
});
test("report d'un seul jour plus court que le précédent : n'avance jamais le rappel", async () => {
  const m = await monde();
  const id = await m.envoyer();
  await m.commande("snooze", { id, days: 30 });
  const avant = m.suivi(id).snoozedUntil;
  await m.commande("snooze", { id, days: 1 });
  assert.ok(m.suivi(id).snoozedUntil > avant);
});
for (const days of [1, 365, "14", " 7 "]) {
  test(`report de ${JSON.stringify(days)} jour(s) : accepté`, async () => {
    const m = await monde();
    const id = await m.envoyer();
    const prevu = m.suivi(id).dueAt;
    assert.equal((await m.commande("snooze", { id, days })).days, Number(days));
    assert.equal(m.suivi(id).snoozedUntil, prevu + Number(days) * JOUR);
  });
}
for (const days of ["", 0, 366, 1.5, -1, "texte", "1e2", null, undefined, 1000]) {
  test(`report de ${JSON.stringify(days)} : invalide, la durée des réglages est utilisée`, async () => {
    const m = await monde({ reglages: { snoozeDays: 4 } });
    const id = await m.envoyer();
    const prevu = m.suivi(id).dueAt;
    assert.equal((await m.commande("snooze", { id, days })).days, 4);
    assert.equal(m.suivi(id).snoozedUntil, prevu + 4 * JOUR);
  });
}
for (const snoozeDays of ["", 0, 999, "abc", null, -2]) {
  test(`durée de report enregistrée ${JSON.stringify(snoozeDays)} : remplacée par trois jours`, async () => {
    const m = await monde({ reglages: { snoozeDays } });
    const id = await m.envoyer();
    assert.equal((await m.commande("snooze", { id })).days, 3);
    assert.equal((await m.commande("getState")).settings.snoozeDays, 3);
  });
}
test("tout reporter : chaque message décalé, les suivis clos ou retirés sont ignorés", async () => {
  const m = await monde();
  const [a, b, clos, retire] = [await m.envoyer(), await m.envoyer(), await m.envoyer(), await m.envoyer()];
  m.avancer(8 * JOUR);
  await m.commande("markDone", { id: clos });
  await m.commande("untrack", { id: retire });
  const avant = m.suivi(clos);
  assert.deepEqual(await m.commande("snooze", { ids: [a, b, clos, retire, "inconnu"], days: 2 }), { ok: true, count: 2, days: 2 });
  for (const id of [a, b]) proche(m.suivi(id).snoozedUntil, m.now() + 2 * JOUR);
  assert.deepEqual(m.suivi(clos), avant);
  assert.equal(m.suivi(retire), undefined);
});
test("report d'un suivi clos, retiré, ou liste vide : sans effet, réponse ok=false", async () => {
  const m = await monde();
  const id = await m.envoyer();
  await m.commande("markDone", { id });
  assert.deepEqual(await m.commande("snooze", { id, days: 2 }), { ok: false, count: 0, days: 2 });
  assert.equal((await m.commande("snooze", { id: "absent" })).ok, false);
  assert.equal((await m.commande("snooze", { ids: [] })).ok, false);
  assert.equal(Object.keys(m.stockage.tracked).length, 1);
});
test("report : aucun rappel avant la nouvelle date, un seul après", async () => {
  const m = await monde();
  const id = await m.envoyer();
  await m.commande("snooze", { id, days: 5 }); // 7 + 5 jours
  m.avancer(12 * JOUR - HEURE); await verifier(m);
  assert.equal(rappels(m).length, 0);
  m.avancer(2 * HEURE); await verifier(m);
  assert.equal(rappels(m).length, 1);
});
test("reports simultanés avec envoi, retrait et vérification lente : rien n'est perdu", async () => {
  const m = await monde();
  const ids = [];
  for (let i = 0; i < 6; i++) ids.push(await m.envoyer());
  m.avancer(8 * JOUR);
  m.delais["messages.query"] = 15;
  const sweep = m.commande("sweep");
  await attendre(20);
  await Promise.all([
    m.commande("snooze", { ids: ids.slice(0, 3), days: 10 }), m.commande("snooze", { id: ids[3], days: 20 }),
    m.commande("untrack", { id: ids[4] }), m.commande("markDone", { id: ids[5] }),
    m.envoyer({ id: "nouveau@exemple.fr" })
  ]);
  await sweep; await m.calme();
  for (const id of ids.slice(0, 3)) proche(m.suivi(id).snoozedUntil, m.now() + 10 * JOUR);
  proche(m.suivi(ids[3]).snoozedUntil, m.now() + 20 * JOUR);
  assert.equal(m.suivi(ids[4]), undefined);
  assert.equal(m.suivi(ids[5]).state, "done");
  assert.equal(m.suivi("nouveau@exemple.fr").state, "waiting");
  assert.equal(rappels(m).length, 0);
  assert.equal(m.badge, "5");
});
test("deux reports simultanés du même message : les deux comptent", async () => {
  const m = await monde();
  const id = await m.envoyer();
  const prevu = m.suivi(id).dueAt;
  await Promise.all([m.commande("snooze", { id, days: 1 }), m.commande("snooze", { id, days: 3 })]);
  assert.equal(m.suivi(id).snoozedUntil, prevu + 4 * JOUR);
});

/* ----------------------- Fenêtre de rappel ----------------------- */

const enRetard = async () => { const m = await monde(); await m.envoyer(); m.avancer(8 * JOUR); return m; };

test("fenêtre : ramenée au premier plan après un rechargement, pas doublée", async () => {
  const m = await enRetard();
  await verifier(m);
  const [f] = rappels(m);
  m.donnerFocus({}); // l'utilisateur est passé à une autre fenêtre
  m.avancer(7 * HEURE);
  await m.charger();
  await verifier(m);
  assert.equal(rappels(m).length, 1);
  assert.equal(m.fenetre(f.id).focused, true);
});
test("fenêtre : minimisée, elle est rétablie", async () => {
  const m = await enRetard();
  await verifier(m);
  const f = m.fenetre(rappels(m)[0].id);
  f.state = "minimized"; f.focused = false;
  m.avancer(7 * HEURE); await verifier(m);
  assert.deepEqual([f.state, f.focused, rappels(m).length], ["normal", true, 1]);
});
test("fenêtre : agrandie, elle garde sa taille", async () => {
  const m = await enRetard();
  await verifier(m);
  const f = m.fenetre(rappels(m)[0].id);
  f.state = "maximized";
  m.avancer(7 * HEURE); await verifier(m);
  assert.equal(f.state, "maximized");
});
for (const recharger of [false, true]) {
  test(`fenêtre : fermée puis rouverte${recharger ? ", page rechargée entre-temps" : ""}`, async () => {
    const m = await enRetard();
    await verifier(m);
    await m.fermer(rappels(m)[0].id);
    if (recharger) await m.charger();
    m.avancer(7 * HEURE); await verifier(m);
    assert.equal(rappels(m).length, 2);
    assert.equal(m.fenetres.size, 1);
    m.avancer(7 * HEURE); await verifier(m);
    assert.equal(rappels(m).length, 2, "la seconde fenêtre est retenue à son tour");
  });
}
test("fenêtre : ouvertures simultanées, même si Thunderbird est lent", async () => {
  const m = await enRetard();
  m.delais["windows.create"] = 30;
  await Promise.all([verifier(m), ...[1, 2, 3].map(() => m.emettre("notification", "ar-due")), m.commande("sweep")]);
  await m.calme();
  assert.equal(rappels(m).length, 1);
});
test("fenêtre : ouverture en échec, nouvel essai possible", async () => {
  const m = await enRetard();
  m.pannes["windows.create"] = () => { throw new Error("panne simulée"); };
  await verifier(m);
  delete m.pannes["windows.create"];
  m.avancer(7 * HEURE); await verifier(m);
  assert.equal(m.fenetres.size, 1);
});
test("fenêtre : après un redémarrage, une nouvelle s'ouvre même si son ancien numéro est réutilisé", async () => {
  const m = await enRetard();
  await verifier(m);
  const ancien = rappels(m)[0].id;
  await m.redemarrer();
  m.fenetres.set(ancien, { id: ancien, type: "normal", url: "messenger", state: "normal", focused: true });
  m.avancer(7 * HEURE); await verifier(m);
  assert.equal(rappels(m).length, 2);
  assert.deepEqual(m.fenetresModifiees, []);
});
test("notification cliquée : ouvre la fenêtre, une autre notification est ignorée", async () => {
  const m = await enRetard();
  await m.declencher("notification", "autre");
  assert.equal(rappels(m).length, 0);
  await m.declencher("notification", "ar-due");
  assert.equal(rappels(m).length, 1);
});

/* ---------------------- Bouton et alarmes ------------------------ */

for (const [suivis, echus, libelle, infobulle] of [
  [0, 0, "", "aucun message suivi"],
  [1, 0, "1 suivi, 0 échu", "1 message suivi, aucun échu"],
  [1, 1, "1 suivi, 1 échu", "1 message suivi, dont 1 échu"],
  [2, 0, "2 suivis, 0 échu", "2 messages suivis, aucun échu"],
  [2, 1, "2 suivis, 1 échu", "2 messages suivis, dont 1 échu"],
  [3, 2, "3 suivis, 2 échus", "3 messages suivis, dont 2 échus"]
]) {
  test(`bouton : ${suivis} suivi(s), ${echus} échu(s)`, async () => {
    const m = await monde();
    for (let i = 0; i < echus; i++) await m.envoyer();
    m.avancer(8 * JOUR);
    for (let i = echus; i < suivis; i++) await m.envoyer();
    await m.commande("markDone", { id: await m.envoyer() }); // un suivi clos ne compte pas
    await m.charger();
    assert.equal(m.libelle, libelle);
    assert.equal(m.infobulle, "Attente de réponse : " + infobulle);
    assert.equal(m.badge, suivis ? String(suivis) : "");
    assert.equal(m.couleurBadge, echus ? "#C0392B" : "#5B7B9A");
  });
}
test("bouton : mis à jour par un report, une réponse et un retrait", async () => {
  const m = await monde();
  const [a, b] = [await m.envoyer(), await m.envoyer()];
  m.avancer(8 * JOUR); await verifier(m);
  assert.equal(m.libelle, "2 suivis, 2 échus");
  await m.commande("snooze", { id: a, days: 1 });
  assert.equal(m.libelle, "2 suivis, 1 échu");
  await m.commande("markDone", { id: b });
  assert.equal(m.libelle, "1 suivi, 0 échu");
  await m.commande("untrack", { id: a });
  assert.equal(m.libelle, "");
});
test("alarme : réglage enregistré sans changer l'intervalle, le délai en cours est gardé", async () => {
  const m = await monde();
  const avant = m.alarmes.get("ar-sweep");
  m.avancer(10 * 60000);
  await m.commande("saveSettings", { settings: { delayDays: 3 } });
  assert.deepEqual(m.alarmes.get("ar-sweep"), avant);
  assert.equal(m.alarmesCreees.filter(n => n === "ar-sweep").length, 1);
});
test("alarme : intervalle changé, prise en compte immédiate puis stable", async () => {
  const m = await monde();
  await m.commande("saveSettings", { settings: { checkIntervalMinutes: 90 } });
  const alarme = m.alarmes.get("ar-sweep");
  assert.equal(alarme.periodInMinutes, 90);
  assert.ok(alarme.scheduledTime - m.now() <= 60000);
  await m.commande("saveSettings", { settings: { checkIntervalMinutes: 90 } });
  assert.deepEqual(m.alarmes.get("ar-sweep"), alarme);
});
test("alarme : l'étiquetage en attente ne repousse pas son propre essai", async () => {
  const m = await monde();
  await m.envoyer({ copie: false });
  const avant = m.alarmes.get("ar-retag");
  m.avancer(20000);
  await m.envoyer({ copie: false });
  assert.deepEqual(m.alarmes.get("ar-retag"), avant);
});
