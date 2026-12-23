"use strict";

/* Mise à jour vers la version actuelle, à partir des données laissées par les
   vraies versions 1.0.0 et 1.1.0 (voir donnees/produire.js). */

const test = require("node:test");
const assert = require("node:assert/strict");
const { monde, Monde, JOUR, HEURE } = require("./faux-thunderbird.js");

const CLE = "attente-reponse";
const id = nom => nom + "@exemple.fr";

for (const version of ["1.0.0", "1.1.0"]) {
  const donnees = () => structuredClone(require(`./donnees/depuis-${version}.json`));

  const mettreAJour = async (pause = 5 * 60000) => {
    const d = donnees();
    const m = new Monde({ maintenant: d.maintenant + pause });
    Object.assign(m, { stockage: d.stockage, etiquettes: d.etiquettes, messages: d.messages, suivant: d.suivant });
    await m.mettreAJour(version);
    return m;
  };
  const verifier = m => m.declencher("alarme", { name: "ar-sweep" });
  const titre = texte => `mise à jour depuis ${version} : ${texte}`;

  test(titre("les données de référence couvrent tous les cas"), () => {
    const { stockage, maintenant } = donnees();
    const etat = nom => stockage.tracked[id(nom)];
    assert.equal(etat("clos").state, "done");
    assert.equal(etat("repondu").state, "done");
    assert.ok(etat("retard").dueAt < maintenant && etat("retard").lastRemindedAt > 0);
    assert.ok(etat("retard-reporte").snoozedUntil > 0 && etat("retard-reporte").snoozedUntil < maintenant);
    assert.ok(etat("reporte").snoozedUntil > maintenant);
    assert.ok(etat("attente").dueAt > maintenant);
    assert.ok(stockage[version === "1.0.0" ? "pendingConfirm" : "pendingConfirms"]);
  });
  test(titre("suivis, échéances, reports et réglages intacts"), async () => {
    const avant = donnees().stockage, m = await mettreAJour();
    assert.deepEqual(m.stockage.settings, avant.settings);
    assert.deepEqual(Object.keys(m.stockage.tracked), Object.keys(avant.tracked));
    for (const [k, e] of Object.entries(avant.tracked)) {
      for (const champ of ["subject", "recipients", "state", "sentAt", "dueAt", "snoozedUntil", "lastRemindedAt", "doneAt"]) {
        assert.deepEqual(m.stockage.tracked[k][champ], e[champ], k + " : " + champ);
      }
    }
    const { settings } = await m.commande("getState");
    assert.deepEqual(settings, avant.settings);
    assert.deepEqual(m.erreurs, []);
    assert.deepEqual(m.console, []);
  });
  test(titre("bouton, alarme, menus et étiquette remis en place avec les réglages"), async () => {
    const m = await mettreAJour();
    assert.equal(m.libelle, "5 suivis, 2 échus");
    assert.equal(m.alarmes.get("ar-sweep").periodInMinutes, 45);
    assert.equal(m.menus.length, 2);
    const t = m.etiquettes.find(x => x.key === CLE);
    assert.deepEqual([t?.tag, t?.color], ["À relancer", "#112233"]);
  });
  test(titre("la liste affiche les bons messages"), async () => {
    const m = await mettreAJour();
    const sujets = p => [...p.document.querySelectorAll(".subject")].map(e => e.textContent);
    assert.deepEqual(sujets(await m.ouvrirPage("popup.html")), ["retard", "retard-reporte", "attente", "sans-copie", "reporte"]);
    assert.deepEqual(sujets(await m.ouvrirPage("reminder.html")), ["retard", "retard-reporte"]);
  });
  test(titre("pas de rappel en double juste après, un seul au bout de six heures"), async () => {
    const m = await mettreAJour();
    await verifier(m);
    assert.equal(m.fenetresCreees.length, 0);
    m.avancer(7 * HEURE); await verifier(m);
    assert.equal(m.fenetresCreees.length, 1);
    assert.equal(m.suivi(id("reporte")).lastRemindedAt, donnees().stockage.tracked[id("reporte")].lastRemindedAt);
  });
  test(titre("le report en cours est respecté jusqu'à sa date"), async () => {
    const m = await mettreAJour();
    for (const nom of ["retard", "retard-reporte", "attente", "sans-copie"]) await m.commande("untrack", { id: id(nom) });
    const { snoozedUntil } = m.suivi(id("reporte"));
    m.avancer(snoozedUntil - m.now() - HEURE); await verifier(m);
    assert.equal(m.fenetresCreees.length, 0);
    m.avancer(2 * HEURE); await verifier(m);
    assert.equal(m.fenetresCreees.length, 1);
  });
  test(titre("un nouveau report s'ajoute à celui en cours"), async () => {
    const m = await mettreAJour();
    const avant = m.suivi(id("reporte")).snoozedUntil;
    await m.commande("snooze", { id: id("reporte") }); // durée des réglages : 4 jours
    assert.equal(m.suivi(id("reporte")).snoozedUntil, avant + 4 * JOUR);
    await m.commande("snooze", { id: id("retard"), days: 2 });
    assert.ok(Math.abs(m.suivi(id("retard")).snoozedUntil - m.now() - 2 * JOUR) < 30000);
  });
  for (const arrivee of ["à l'arrivée", "pendant que Thunderbird était fermé"]) {
    test(titre(`une réponse reçue ${arrivee} clôt le suivi`), async () => {
      const m = await mettreAJour();
      const recu = m.ajouterMessage({ author: "carl@client.fr", subject: "Re: reporte", entetes: { references: ["<reporte@exemple.fr>"] } });
      if (arrivee === "à l'arrivée") await m.declencher("courrier", {}, { messages: [m.vue(recu)] });
      else { m.avancer(2 * HEURE); await verifier(m); }
      assert.equal(m.suivi(id("reporte")).state, "done");
      assert.equal(m.suivi(id("attente")).state, "waiting");
    });
  }
  test(titre("restes de confirmations et d'envois nettoyés après un jour"), async () => {
    const m = await mettreAJour();
    m.avancer(1.1 * JOUR); await verifier(m);
    assert.deepEqual(Object.keys(m.stockage).sort(), ["settings", "tracked"]);
  });
  test(titre("restes de confirmations et d'envois nettoyés au redémarrage"), async () => {
    const m = await mettreAJour();
    await m.redemarrer();
    assert.deepEqual(Object.keys(m.stockage).sort(), ["settings", "tracked"]);
    assert.equal(m.suivi(id("attente")).state, "waiting");
  });
  /* Les versions 1.0.0 et 1.1.0 n'avaient pas la permission messagesTagsList :
     l'étiquette n'était jamais créée, Thunderbird ignorait la pose sans erreur,
     et le suivi était pourtant noté « tagged ». */
  test(titre("les messages déjà suivis reçoivent l'étiquette qui leur manquait"), async () => {
    const m = await mettreAJour();
    await verifier(m);
    const etiquetes = m.etiquetes().map(x => x.subject).sort();
    assert.deepEqual(etiquetes, ["attente", "reporte", "retard", "retard-reporte"]);
  });
}

test("mise à jour depuis la version actuelle : rien ne change", async () => {
  const m = await monde({ evenement: "installation" });
  await m.envoyer();
  const avant = structuredClone(m.stockage);
  await m.mettreAJour("1.2.0");
  assert.deepEqual(m.stockage, avant);
  assert.equal(m.etiquetes().length, 1);
});
