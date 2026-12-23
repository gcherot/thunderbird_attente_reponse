"use strict";

/* B. Suivi — C. Réponses — D. Alarmes — E. Données — F. Confirmation — G. Étiquette. */

const test = require("node:test");
const assert = require("node:assert/strict");
const { Monde, monde, manifeste, lire, attendre, JOUR, HEURE } = require("./faux-thunderbird.js");

const CLE = "attente-reponse";

/* Le stockage et les étiquettes doivent toujours raconter la même chose. */
function coherent(m) {
  for (const msg of m.messages) {
    const e = m.suivi(msg.headerMessageId);
    if (msg.tags.includes(CLE)) assert.equal(e?.state, "waiting", "étiquette orpheline sur " + msg.headerMessageId);
  }
  for (const e of Object.values(m.stockage.tracked || {})) {
    if (e.state !== "waiting") continue;
    const copies = m.messages.filter(x => x.headerMessageId === e.headerMessageId);
    if (copies.length) assert.ok(copies.some(x => x.tags.includes(CLE)), "étiquette manquante sur " + e.headerMessageId);
  }
}
const reponseA = (id, plus = {}) => ({ subject: "Re: Devis", entetes: { "in-reply-to": [`<${id}>`] }, ...plus });
const recevoir = (m, message) => {
  const msg = m.ajouterMessage(message);
  return m.declencher("courrier", { path: "/INBOX" }, { id: null, messages: [m.vue(msg)] });
};
const etat = (m, id) => m.suivi(id)?.state;

/* ------------------------------- B ------------------------------- */

test("envoi avec question : message suivi et étiqueté", async () => {
  const m = await monde();
  const id = await m.envoyer();
  assert.equal(etat(m, id), "waiting");
  assert.deepEqual(m.suivi(id).recipients, ["alice@client.fr"]);
  assert.equal(m.suivi(id).subject, "Devis");
  assert.equal(m.etiquetes().length, 1);
  assert.equal(m.badge, "1");
  coherent(m);
});
test("envoi sans question : rien n'est suivi ni étiqueté", async () => {
  const m = await monde();
  const id = await m.envoyer({ details: { plainTextBody: "Voici le devis." } });
  assert.equal(m.suivi(id), undefined);
  assert.equal(m.etiquetes().length, 0);
});
test("dix envois simultanés : aucun suivi perdu", async () => {
  const m = await monde();
  const ids = await Promise.all([...Array(10)].map((_, i) => m.envoyer({ onglet: 10 + i, id: `x${i}@exemple.fr` })));
  await m.calme();
  assert.equal(Object.keys(m.stockage.tracked).length, 10);
  assert.equal(m.etiquetes().length, 10);
  assert.ok(ids.every(id => etat(m, id) === "waiting"));
  coherent(m);
});
test("envoi, retrait, report, réponse et vérification simultanés", async () => {
  const m = await monde();
  const [a, b, c, d] = [await m.envoyer(), await m.envoyer(), await m.envoyer(), await m.envoyer()];
  const recu = m.ajouterMessage(reponseA(d));
  await Promise.all([
    m.commande("untrack", { id: a }), m.commande("snooze", { id: b, days: 5 }), m.commande("markDone", { id: c }),
    m.commande("sweep"), m.emettre("courrier", {}, { messages: [m.vue(recu)] }),
    m.envoyer({ id: "nouveau@exemple.fr" }), m.emettre("alarme", { name: "ar-sweep" })
  ]);
  await m.calme();
  assert.equal(m.suivi(a), undefined);
  assert.ok(m.suivi(b).snoozedUntil > m.now() + 4 * JOUR);
  assert.equal(etat(m, c), "done");
  assert.equal(etat(m, d), "done");
  assert.equal(etat(m, "nouveau@exemple.fr"), "waiting");
  coherent(m);
});
for (const [nom, cmd] of [["retrait", "untrack"], ["réponse reçue", "markDone"]]) {
  for (const lent of ["messages.query", "messages.update"]) {
    for (const pause of [0, 5, 15, 30, 45, 60, 90]) {
      test(`${nom} pendant un étiquetage lent (${lent}, après ${pause} ms) : pas d'étiquette orpheline`, async () => {
        const m = await monde();
        m.delais[lent] = 30;
        await m.envoyer({ id: "lent@exemple.fr", sansAttendre: true });
        await attendre(pause);
        while (!m.suivi("lent@exemple.fr")) await attendre(1);
        await m.commande(cmd, { id: "lent@exemple.fr" });
        await m.calme();
        assert.notEqual(etat(m, "lent@exemple.fr"), "waiting");
        assert.equal(m.etiquetes().length, 0);
        coherent(m);
      });
    }
  }
}
test("report pendant une vérification lente : le report est conservé", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.avancer(8 * JOUR);
  m.delais["messages.query"] = 20;
  const v = m.commande("sweep");
  await attendre(10);
  await m.commande("snooze", { id, days: 3 });
  await v; await m.calme();
  assert.ok(m.suivi(id).snoozedUntil > m.now() + 2 * JOUR);
  assert.equal(m.fenetresCreees.length, 0);
});
test("retrait pendant une vérification lente : le message ne réapparaît pas", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.delais["messages.query"] = 20;
  const v = m.commande("sweep");
  await attendre(10);
  await m.commande("untrack", { id });
  await v; await m.calme();
  assert.equal(m.suivi(id), undefined);
  coherent(m);
});
test("copie dans Envoyés disponible plus tard : étiquetée par l'alarme, qui s'arrête ensuite", async () => {
  const m = await monde();
  const id = await m.envoyer({ copie: false });
  assert.ok(m.alarmes.has("ar-retag"));
  m.ajouterMessage({ headerMessageId: id, author: "moi@exemple.fr", dossier: ["sent"] });
  await m.declencher("alarme", { name: "ar-retag" });
  assert.equal(m.etiquetes().length, 1);
  assert.ok(!m.alarmes.has("ar-retag"));
});
test("copie jamais disponible : abandon après deux heures, suivi conservé", async () => {
  const m = await monde();
  const id = await m.envoyer({ copie: false });
  m.avancer(3 * HEURE);
  await m.declencher("alarme", { name: "ar-retag" });
  assert.ok(!m.alarmes.has("ar-retag"));
  assert.equal(etat(m, id), "waiting");
});
test("un étiquetage lent qui se termine n'annule pas le nouvel essai prévu pour un autre message", async () => {
  const m = await monde();
  m.delais["messages.update"] = 60;
  await m.envoyer({ id: "premier@exemple.fr", onglet: 1, sansAttendre: true });
  while (!m.suivi("premier@exemple.fr")) await attendre(1);
  await attendre(15); // l'étiquetage du premier est en cours
  await m.envoyer({ id: "second@exemple.fr", onglet: 2, copie: false });
  await m.calme();
  assert.equal(m.suivi("second@exemple.fr").tagged, false);
  assert.ok(m.alarmes.has("ar-retag"), "plus aucun essai rapide prévu pour étiqueter le second message");
});
test("échec d'écriture : les modifications suivantes passent quand même", async () => {
  const m = await monde();
  const id = await m.envoyer();
  let n = 0;
  m.pannes["storage.set"] = () => { if (n++ === 0) throw new Error("disque plein"); };
  await m.commande("snooze", { id, days: 1 });
  await m.commande("snooze", { id, days: 9 });
  assert.ok(m.suivi(id).snoozedUntil > m.now() + 8 * JOUR);
});
test("menu contextuel : suivre puis ne plus suivre", async () => {
  const m = await monde();
  const msg = m.ajouterMessage({ headerMessageId: "menu@exemple.fr", author: "moi@exemple.fr", recipients: ["Bob <Bob@client.fr>"], ccList: ["carl@client.fr"], dossier: ["sent"], subject: "Plan" });
  await m.declencher("menu", { menuItemId: "ar-track", selectedMessages: { messages: [m.vue(msg)] } });
  assert.deepEqual(m.suivi("menu@exemple.fr").recipients, ["bob@client.fr", "carl@client.fr"]);
  assert.equal(m.etiquetes().length, 1);
  await m.declencher("menu", { menuItemId: "ar-untrack", selectedMessages: { messages: [m.vue(msg)] } });
  assert.equal(m.suivi("menu@exemple.fr"), undefined);
  assert.equal(m.etiquetes().length, 0);
});

/* ------------------------------- C ------------------------------- */

const cas = (nom, message, attendu, envoi = {}, reglages) => {
  test(`à l'arrivée : ${nom}`, async () => {
    const m = await monde({ reglages });
    const id = await m.envoyer(envoi);
    await recevoir(m, typeof message === "function" ? message(id) : message);
    assert.equal(etat(m, id), attendu);
    coherent(m);
  });
  test(`recherche après coup : ${nom}`, async () => {
    const m = await monde({ reglages });
    const id = await m.envoyer(envoi);
    m.avancer(HEURE);
    m.ajouterMessage(typeof message === "function" ? message(id) : message);
    m.avancer(2 * HEURE);
    await m.declencher("alarme", { name: "ar-sweep" });
    assert.equal(etat(m, id), attendu);
    coherent(m);
  });
};
cas("In-Reply-To, même objet", id => reponseA(id), "done");
cas("References, même objet, autre adresse", id => ({ author: "bob@autre.fr", subject: "Re: Devis", entetes: { references: [`<vieux@x> <${id}>`] } }), "done");
cas("In-Reply-To, objet changé, même correspondant", id => reponseA(id, { subject: "Tout autre chose" }), "done");
cas("sans en-têtes, même objet et même correspondant", { subject: "Re: Devis" }, "done");
cas("sans en-têtes, casse et préfixes variés", { subject: "RE : TR: Re[2]: DEVIS", author: "ALICE@Client.FR" }, "done");
cas("sans en-têtes, repli désactivé", { subject: "Re: Devis" }, "waiting", {}, { looseReplyMatch: false });
cas("sans en-têtes, même objet, inconnu", { subject: "Re: Devis", author: "inconnu@x.fr" }, "waiting");
cas("sans en-têtes, même correspondant, autre objet", { subject: "Déjeuner" }, "waiting");
cas("auto-replied", id => reponseA(id, { entetes: { "in-reply-to": [`<${id}>`], "auto-submitted": ["auto-replied"] } }), "waiting");
cas("auto-generated avec commentaire", id => reponseA(id, { entetes: { "in-reply-to": [`<${id}>`], "auto-submitted": ["Auto-Generated (rejected)"] } }), "waiting");
cas("Auto-Submitted: no est une vraie réponse", id => reponseA(id, { entetes: { "in-reply-to": [`<${id}>`], "auto-submitted": ["No"] } }), "done");
cas("multipart/report", id => reponseA(id, { entetes: { "in-reply-to": [`<${id}>`], "content-type": ["Multipart/Report; report-type=disposition-notification"] } }), "waiting");
cas("mon propre message", id => reponseA(id, { author: "Moi <MOI@exemple.fr>", dossier: ["sent"] }), "waiting");
cas("deuxième destinataire", { subject: "Re: Devis", author: "Carl <carl@client.fr>" }, "done", { details: { to: ["alice@client.fr", "\"Durand, Carl\" <Carl@client.fr>"] } });
cas("destinataire en copie", { subject: "Re: Devis", author: "dora@client.fr" }, "done", { details: { cc: ["Dora <dora@client.fr>"] } });
cas("deuxième destinataire, objet changé, par en-têtes", id => reponseA(id, { author: "carl@client.fr", subject: "Autre" }), "done", { details: { to: ["alice@client.fr", "carl@client.fr"] } });
cas("objet envoyé avec préfixe et majuscules", { subject: "RE: Devis URGENT" }, "done", { details: { subject: "Re: Devis URGENT" } });
cas("destinataire en copie cachée, par en-têtes", id => reponseA(id, { author: "eve@client.fr" }), "done", { details: { bcc: ["eve@client.fr"] } });
cas("objet vide, par en-têtes", id => reponseA(id, { subject: "Re:" }), "done", { details: { subject: "" } });
cas("autre message du correspondant avec en-têtes d'un autre fil", { subject: "Autre", entetes: { "in-reply-to": ["<autre@exemple.fr>"] } }, "waiting");

test("recherche après coup : réponse au-delà de la première page", async () => {
  const m = await monde({ taillePage: 100 });
  const id = await m.envoyer();
  m.avancer(HEURE);
  for (let i = 0; i < 250; i++) m.ajouterMessage({ subject: "Bulletin " + i });
  m.ajouterMessage(reponseA(id, { subject: "Autre chose" }));
  m.avancer(HEURE);
  await m.commande("sweep");
  assert.equal(etat(m, id), "done");
});
test("recherche après coup : réponse antérieure à l'envoi ignorée", async () => {
  const m = await monde();
  m.ajouterMessage({ subject: "Re: Devis" });
  m.avancer(2 * HEURE);
  const id = await m.envoyer();
  await m.commande("sweep");
  assert.equal(etat(m, id), "waiting");
});
test("recherche après coup : réponse trouvée après une longue absence", async () => {
  const m = await monde();
  const id = await m.envoyer();
  await m.commande("sweep");
  m.avancer(10 * JOUR);
  m.ajouterMessage(reponseA(id, { subject: "Autre", date: m.now() - 9 * JOUR }));
  await m.charger({ evenement: "demarrage" });
  await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(etat(m, id), "done");
  assert.equal(m.fenetresCreees.length, 0, "aucun rappel pour un message qui a reçu une réponse");
});
test("une réponse automatique puis une vraie réponse : la vraie est repérée", async () => {
  const m = await monde();
  const id = await m.envoyer();
  await recevoir(m, reponseA(id, { entetes: { "in-reply-to": [`<${id}>`], "auto-submitted": ["auto-replied"] } }));
  assert.equal(etat(m, id), "waiting");
  await recevoir(m, reponseA(id));
  assert.equal(etat(m, id), "done");
});
test("une réponse ne clôt que le bon suivi", async () => {
  const m = await monde();
  const a = await m.envoyer({ details: { subject: "Un" } });
  const b = await m.envoyer({ details: { subject: "Deux" } });
  await recevoir(m, reponseA(b, { subject: "Re: Deux" }));
  assert.equal(etat(m, a), "waiting");
  assert.equal(etat(m, b), "done");
});
test("réponse détectée : étiquette retirée et pastille à jour", async () => {
  const m = await monde();
  const id = await m.envoyer();
  await recevoir(m, reponseA(id));
  assert.equal(m.etiquetes().length, 0);
  assert.equal(m.badge, "");
});

/* ------------------------------- D ------------------------------- */

test("alarme : créée au premier chargement, à la fréquence réglée", async () => {
  const m = await monde({ reglages: { checkIntervalMinutes: 45 } });
  assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 45);
});
test("alarme : non recréée à un rechargement de la page", async () => {
  const m = await monde();
  const avant = m.alarmes.get("ar-sweep").scheduledTime;
  for (let i = 0; i < 3; i++) { m.avancer(60000); await m.charger(); }
  assert.equal(m.alarmesCreees.filter(n => n === "ar-sweep").length, 1);
  assert.equal(m.alarmes.get("ar-sweep").scheduledTime, avant);
});
test("alarme : recréée si elle a disparu", async () => {
  const m = await monde();
  m.alarmes.clear();
  await m.charger({ evenement: "demarrage" });
  assert.ok(m.alarmes.has("ar-sweep"));
});
test("alarme : changement de fréquence appliqué", async () => {
  const m = await monde();
  await m.commande("saveSettings", { settings: { checkIntervalMinutes: 5 } });
  assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 5);
  await m.charger();
  assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 5);
});
test("rappel : pas avant le délai, une fois après, pas de répétition avant 6 h", async () => {
  const m = await monde();
  await m.envoyer();
  const verifier = async () => { await m.declencher("alarme", { name: "ar-sweep" }); return m.fenetresCreees.length; };
  m.avancer(6 * JOUR + 23 * HEURE); assert.equal(await verifier(), 0);
  m.avancer(2 * HEURE); assert.equal(await verifier(), 1);
  await m.fermer(m.fenetresCreees[0].id);
  m.avancer(5 * HEURE + 50 * 60000); assert.equal(await verifier(), 1);
  await m.charger(); // la page rechargée ne doit pas oublier le dernier rappel
  assert.equal(await verifier(), 1);
  m.avancer(20 * 60000); assert.equal(await verifier(), 2);
});
test("rappel : deux vérifications simultanées n'ouvrent qu'une fenêtre", async () => {
  const m = await monde();
  await m.envoyer();
  m.avancer(8 * JOUR);
  await Promise.all([m.commande("sweep"), m.emettre("alarme", { name: "ar-sweep" })]);
  await m.calme();
  assert.equal(m.fenetresCreees.length, 1);
});
// Bug connu, correction reportée à une version suivante : l'identifiant de la
// fenêtre n'est gardé qu'en mémoire (arReminderWindowId) et se perd quand
// Thunderbird décharge la page d'arrière-plan. Une seconde fenêtre s'ouvre.
test("rappel : une fenêtre restée ouverte n'est pas doublée après un rechargement de la page", {
  todo: "bug connu, reporté à une version suivante : identifiant de fenêtre perdu au déchargement de la page"
}, async () => {
  const m = await monde();
  await m.envoyer();
  m.avancer(8 * JOUR);
  await m.declencher("alarme", { name: "ar-sweep" });
  m.avancer(7 * HEURE);
  await m.charger(); // Thunderbird décharge la page après 30 s d'inactivité
  await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.fenetres.size, 1);
});
test("rappel sous forme de notification", async () => {
  const m = await monde({ reglages: { reminderMode: "notification" } });
  await m.envoyer();
  m.avancer(8 * JOUR);
  await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.notifications.length, 1);
  assert.equal(m.fenetresCreees.length, 0);
});
test("report : rappel seulement à la fin du report", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.avancer(8 * JOUR);
  await m.commande("snooze", { id, days: 3 });
  m.avancer(2 * JOUR); await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.fenetresCreees.length, 0);
  m.avancer(1.1 * JOUR); await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.fenetresCreees.length, 1);
});
test("historique : purgé après 30 jours, pas avant ; les suivis en attente restent", async () => {
  const m = await monde();
  const fini = await m.envoyer();
  const attente = await m.envoyer();
  await m.commande("markDone", { id: fini });
  m.avancer(29 * JOUR); await m.declencher("alarme", { name: "ar-sweep" });
  assert.ok(m.suivi(fini));
  m.avancer(2 * JOUR); await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.suivi(fini), undefined);
  assert.ok(m.suivi(attente));
});

/* ------------------------------- E ------------------------------- */

for (const [nom, o] of [
  ["réussi", {}],
  ["sans question", { details: { plainTextBody: "Voilà." } }],
  ["échoué", { echec: true }],
  ["plus tard", { mode: "sendLater", copie: false }],
  ["plus tard, échoué", { mode: "sendLater", echec: true }],
  ["réussi sans copie dans Envoyés", { copie: false }]
]) {
  test(`données : rien de compose:* après un envoi ${nom}`, async () => {
    const m = await monde();
    const id = await m.envoyer(o);
    assert.deepEqual(m.cles("compose:"), []);
    if (nom !== "réussi" && nom !== "réussi sans copie dans Envoyés") {
      assert.equal(m.suivi(id), undefined);
      assert.deepEqual(Object.keys(m.stockage.tracked || {}), []);
    }
  });
}
test("données : page rechargée entre les deux événements d'envoi", async () => {
  const m = await monde();
  await m.envoyer({ seulementAvant: true });
  await m.charger();
  m.ajouterMessage({ headerMessageId: "z@exemple.fr", dossier: ["sent"] });
  await m.declencher("apresEnvoi", { id: 7 }, { mode: "sendNow", messages: [], headerMessageId: "z@exemple.fr" });
  assert.equal(etat(m, "z@exemple.fr"), "waiting");
  assert.deepEqual(m.cles("compose:"), []);
});
test("données : échec d'envoi puis nouvel essai sans question, rien n'est suivi", async () => {
  const m = await monde();
  await m.envoyer({ echec: true });
  await m.envoyer({ details: { plainTextBody: "Voilà." } });
  assert.deepEqual(Object.keys(m.stockage.tracked || {}), []);
});
test("données : restes d'une session précédente nettoyés au démarrage", async () => {
  const m = await monde();
  await m.envoyer({ seulementAvant: true });
  const suivi = await m.envoyer({ onglet: 8 });
  assert.equal(m.cles("compose:").length, 1);
  m.avancer(60000);
  await m.charger({ evenement: "demarrage" });
  assert.deepEqual(m.cles("compose:"), []);
  assert.ok(m.suivi(suivi));
});
test("données : envoi interrompu, nettoyé même sans redémarrage", async () => {
  const m = await monde();
  await m.envoyer({ seulementAvant: true });
  m.avancer(2 * JOUR);
  await m.declencher("alarme", { name: "ar-sweep" });
  assert.deepEqual(m.cles("compose:"), []);
});
test("données : un simple rechargement pendant un envoi n'efface rien", async () => {
  const m = await monde();
  await m.envoyer({ seulementAvant: true });
  await m.charger();
  assert.equal(m.cles("compose:").length, 1);
});
test("données : ni objet ni adresse dans la console, même quand tout échoue ; aucune requête réseau", async () => {
  const m = await monde();
  const secret = { details: { subject: "OBJET-SECRET", to: ["secret@client.fr"], plainTextBody: "TEXTE-SECRET ?" } };
  await m.envoyer(secret);
  for (const api of ["messages.query", "messages.update", "messages.getFull", "tags.list", "accounts.list", "windows.create", "notifications.create", "setBadgeText", "identities.get", "storage.set"]) {
    m.pannes[api] = () => { throw new Error("panne simulée"); };
    await m.envoyer(secret).catch(() => {});
    await recevoir(m, { subject: "Re: OBJET-SECRET", author: "secret@client.fr" }).catch(() => {});
    m.avancer(8 * JOUR);
    await m.commande("sweep").catch(() => {});
    delete m.pannes[api];
  }
  assert.ok(m.console.length > 0, "les pannes doivent laisser une trace");
  assert.doesNotMatch(m.console.join("\n"), /secret/i);
  assert.deepEqual(m.reseau, []);
});
test("données : aucune API réseau ni adresse externe dans le code", () => {
  const fichiers = ["common.js", "analyzer.js", "background.js", "ui.js", "popup.js", "reminder.js", "confirm.js", "options.js", "popup.html", "reminder.html", "confirm.html", "options.html", "common.css"];
  for (const f of fichiers) {
    assert.doesNotMatch(lire(f), /\bfetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|import\s*\(|(?:src|href)="(?:https?:)?\/\/|@import|url\(/, f);
  }
  assert.ok(!(manifeste.host_permissions || []).length);
});

/* ------------------------------- F ------------------------------- */

const conf = { reglages: { confirmBeforeTracking: true } };
const idFenetre = f => new URL(f.url, "http://x/").searchParams.get("id");

for (const ordre of [[0, 1], [1, 0]]) {
  test(`confirmation : deux envois rapprochés, réponses dans l'ordre ${ordre.join(" puis ")}`, async () => {
    const m = await monde(conf);
    const ids = await Promise.all([
      m.envoyer({ onglet: 1, id: "un@exemple.fr", details: { subject: "Un" } }),
      m.envoyer({ onglet: 2, id: "deux@exemple.fr", details: { subject: "Deux" } })
    ]);
    await m.calme();
    assert.equal(m.fenetresCreees.length, 2);
    assert.deepEqual(Object.keys(m.stockage.tracked || {}), []);
    for (const i of ordre) {
      const f = m.fenetresCreees.find(x => idFenetre(x) === ids[i]);
      const page = await m.ouvrirPage(f.url);
      assert.match(page.texte("#detail"), i === 0 ? /Un/ : /Deux/);
      await page.cliquer(i === 0 ? "#yes" : "#no");
      assert.equal(page.w.fermee, true);
    }
    assert.equal(etat(m, ids[0]), "waiting");
    assert.equal(m.suivi(ids[0]).subject, "Un");
    assert.equal(m.suivi(ids[1]), undefined);
    assert.deepEqual(m.cles("confirm:"), []);
  });
}
test("confirmation : identifiant contenant des caractères spéciaux", async () => {
  const m = await monde(conf);
  for (const id of ["a&b+c%25=d#e?f/g%zz@exemple.fr", "CAF+=x&id=autre@mail.exemple.fr", "é ü'\"$@exemple.fr"]) {
    await m.envoyer({ id });
    const page = await m.ouvrirPage(m.fenetresCreees.at(-1).url);
    assert.match(page.texte("#detail"), /Devis/);
    await page.cliquer("#yes");
    assert.equal(etat(m, id), "waiting", id);
  }
  assert.equal(m.fenetresCreees.length, 3);
});
test("confirmation : fenêtre fermée sans réponse, rien gardé indéfiniment", async () => {
  const m = await monde(conf);
  await m.envoyer();
  await m.fermer(m.fenetresCreees[0].id);
  m.avancer(1.1 * JOUR);
  await m.declencher("alarme", { name: "ar-sweep" });
  assert.deepEqual(m.cles("confirm:"), []);
  assert.deepEqual(m.cles("pendingConfirm"), []);
  assert.deepEqual(Object.keys(m.stockage.tracked || {}), []);
});
test("confirmation : sans question, aucune fenêtre", async () => {
  const m = await monde(conf);
  await m.envoyer({ details: { plainTextBody: "Voilà." } });
  assert.equal(m.fenetresCreees.length, 0);
});
test("confirmation : la page d'arrière-plan rechargée entre-temps ne perd rien", async () => {
  const m = await monde(conf);
  const id = await m.envoyer();
  await m.charger();
  await (await m.ouvrirPage(m.fenetresCreees[0].url)).cliquer("#yes");
  assert.equal(etat(m, id), "waiting");
});
test("confirmation tardive : la réponse arrivée avant le clic est retrouvée", async () => {
  const m = await monde(conf);
  const id = await m.envoyer();
  m.avancer(10 * 60000);
  await recevoir(m, reponseA(id));
  m.avancer(10 * 60000);
  await m.commande("confirmTracking", { id, accept: true });
  await m.commande("sweep");
  assert.equal(etat(m, id), "done");
});

test("confirmation tardive : la prochaine vérification automatique suffit, sans étiquette ni rappel restants", async () => {
  const m = await monde(conf);
  const id = await m.envoyer();
  m.avancer(HEURE);
  await recevoir(m, reponseA(id, { subject: "Objet changé" }));
  m.avancer(5 * HEURE);
  await (await m.ouvrirPage(m.fenetresCreees[0].url)).cliquer("#yes");
  assert.equal(etat(m, id), "waiting");
  await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(etat(m, id), "done");
  assert.equal(m.etiquetes().length, 0);
  assert.equal(m.fenetresCreees.length, 1);
});
test("confirmation tardive : un message reçu avant l'envoi n'est pas pris pour une réponse", async () => {
  const m = await monde(conf);
  m.ajouterMessage({ subject: "Re: Devis" });
  m.avancer(HEURE);
  const id = await m.envoyer();
  m.avancer(HEURE);
  await m.commande("confirmTracking", { id, accept: true });
  await m.commande("sweep");
  assert.equal(etat(m, id), "waiting");
});
test("confirmation tardive : l'échéance du rappel part du clic, la date d'envoi reste celle de l'envoi", async () => {
  const m = await monde(conf);
  const id = await m.envoyer();
  const envoi = m.now();
  m.avancer(20 * HEURE);
  await m.commande("confirmTracking", { id, accept: true });
  const e = m.suivi(id);
  assert.ok(Math.abs(e.sentAt - envoi) < 60000);
  assert.ok(Math.abs(e.dueAt - (m.now() + 7 * JOUR)) < 60000);
  m.avancer(7 * JOUR - HEURE); await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.fenetresCreees.length, 1, "pas de rappel avant l'échéance");
  m.avancer(2 * HEURE); await m.declencher("alarme", { name: "ar-sweep" });
  assert.equal(m.fenetresCreees.length, 2);
});
test("confirmation tardive : l'étiquetage est encore tenté pendant deux heures après le clic", async () => {
  const m = await monde(conf);
  const id = await m.envoyer({ copie: false });
  m.avancer(10 * HEURE);
  await m.commande("confirmTracking", { id, accept: true });
  assert.ok(m.alarmes.has("ar-retag"));
  m.avancer(HEURE); await m.declencher("alarme", { name: "ar-retag" });
  assert.ok(m.alarmes.has("ar-retag"), "abandon trop tôt");
  m.avancer(1.1 * HEURE); await m.declencher("alarme", { name: "ar-retag" });
  assert.ok(!m.alarmes.has("ar-retag"));
  assert.equal(etat(m, id), "waiting");
});
for (const [nom, clics, suivi] of [
  ["double clic sur Oui", ["yes", "yes"], true],
  ["double clic sur Non", ["no", "no"], false],
  ["Oui puis Non", ["yes", "no"], true],
  ["Non puis Oui", ["no", "yes"], false]
]) {
  test(`confirmation : ${nom}, seul le premier clic compte, sans message d'erreur`, async () => {
    const m = await monde(conf);
    const id = await m.envoyer();
    const page = await m.ouvrirPage(m.fenetresCreees[0].url);
    const avant = page.texte("#detail");
    for (const b of clics) page.document.getElementById(b).click(); // sans attendre entre les deux
    await m.calme();
    assert.equal(etat(m, id), suivi ? "waiting" : undefined);
    assert.equal(page.texte("#detail"), avant);
    assert.equal(page.w.fermee, true);
    assert.deepEqual(m.cles("confirm:"), []);
    coherent(m);
  });
}

/* ------------------------------- G ------------------------------- */

for (const [nom, dossiers, attendu] of [
  ["Envoyés en second", [["inbox"], ["sent"]], 1],
  ["Envoyés en premier", [["sent"], ["inbox"]], 0],
  ["dossier à usages multiples", [["inbox"], ["archives", "sent"]], 1],
  ["aucun dossier Envoyés", [["archives"], ["inbox"]], 0]
]) {
  test(`étiquette et ouverture : ${nom}`, async () => {
    const m = await monde();
    const id = await m.envoyer({ dossiers });
    assert.deepEqual(m.etiquetes().map(x => m.messages.indexOf(x)), [attendu]);
    assert.deepEqual(await m.commande("open", { id }), { ok: true });
    assert.equal(m.ouverts[0].messageId, m.messages[attendu].id);
  });
}
test("copie Envoyés au-delà de la première page : trouvée", async () => {
  const m = await monde({ taillePage: 1 });
  await m.envoyer({ dossiers: [["inbox"], ["archives"], ["sent"]] });
  assert.deepEqual(m.etiquetes().map(x => x.dossier[0]), ["sent"]);
});
test("retrait complet : étiquette ôtée de toutes les copies, les autres étiquettes restent", async () => {
  const m = await monde();
  const id = await m.envoyer({ dossiers: [["inbox"], ["sent"]] });
  for (const x of m.messages) x.tags = ["$label1", CLE];
  await m.commande("untrack", { id });
  for (const x of m.messages) assert.deepEqual(x.tags, ["$label1"]);
});
test("pose : les étiquettes existantes sont conservées", async () => {
  const m = await monde();
  const id = await m.envoyer({ copie: false });
  m.ajouterMessage({ headerMessageId: id, tags: ["$label1"], dossier: ["sent"] });
  await m.declencher("alarme", { name: "ar-retag" });
  assert.deepEqual(m.messages[0].tags, ["$label1", CLE]);
});
test("ouvrir un message supprimé : réponse ok=false, sans erreur", async () => {
  const m = await monde();
  assert.deepEqual(await m.commande("open", { id: "absent@x" }), { ok: false });
});
test("étiquette créée à l'installation, renommée depuis les réglages", async () => {
  const m = await monde({ evenement: "installation" });
  assert.ok(m.etiquettes.some(t => t.key === CLE));
  assert.equal(m.menus.length, 2);
  await m.commande("saveSettings", { settings: { tagName: "À relancer", tagColor: "#112233" } });
  const t = m.etiquettes.find(x => x.key === CLE);
  assert.deepEqual([t.tag, t.color], ["À relancer", "#112233"]);
});
