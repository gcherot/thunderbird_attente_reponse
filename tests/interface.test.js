"use strict";

/* Interface : choix de la durée du report, mise à jour automatique des listes,
   dates et accords. Heure de Paris, pour les changements d'heure. */

process.env.TZ = "Europe/Paris";

const test = require("node:test");
const assert = require("node:assert/strict");
const { monde, JOUR, HEURE } = require("./faux-thunderbird.js");

const popup = async (sujets = ["Un"], options = {}) => {
  const m = await monde(options);
  const ids = [];
  for (const subject of sujets) { ids.push(await m.envoyer({ details: { subject } })); m.avancer(1000); }
  const p = await m.ouvrirPage("popup.html");
  return { m, p, ids };
};
/* Éléments de la ligne d'un message */
const ligne = (p, sujet) => {
  const li = p.ligne(sujet);
  const bouton = texte => [...li.querySelectorAll("button")].find(b => b.textContent === texte);
  return {
    li, bouton, fleche: li.querySelector(".split-arrow"), menu: li.querySelector(".snooze-menu"),
    champ: li.querySelector("input"), erreur: li.querySelector(".snooze-error")
  };
};

/* ------------------------- Menu de durée ------------------------- */

test("menu : fermé au départ, ouvert par la flèche avec la durée par défaut", async () => {
  const { p } = await popup(["Un"], { reglages: { snoozeDays: 5 } });
  const l = ligne(p, "Un");
  assert.equal(l.menu.hidden, true);
  assert.equal(l.bouton("Reporter").title, "Reporter de 5 jours");
  await p.cliquer(l.fleche);
  assert.equal(l.menu.hidden, false);
  assert.equal(l.fleche.getAttribute("aria-expanded"), "true");
  assert.equal(l.fleche.getAttribute("aria-controls"), l.menu.id);
  assert.equal(l.champ.value, "5");
  assert.equal(p.document.activeElement, l.champ);
  await p.cliquer(l.fleche);
  assert.equal(l.menu.hidden, true);
  assert.equal(l.fleche.getAttribute("aria-expanded"), "false");
  assert.equal(p.document.activeElement, l.fleche);
});
test("menu : un seul ouvert à la fois", async () => {
  const { p } = await popup(["Un", "Deux"]);
  await p.cliquer(ligne(p, "Un").fleche);
  await p.cliquer(ligne(p, "Deux").fleche);
  assert.deepEqual([ligne(p, "Un").menu.hidden, ligne(p, "Deux").menu.hidden], [true, false]);
});
test("menu : valeurs prédéfinies, celle des réglages mise en évidence", async () => {
  const { p } = await popup(["Un"], { reglages: { snoozeDays: 7 } });
  const presets = [...ligne(p, "Un").menu.querySelectorAll(".preset")];
  assert.deepEqual(presets.map(b => b.textContent), ["1 j", "3 j", "7 j", "14 j", "30 j"]);
  assert.deepEqual(presets.filter(b => b.classList.contains("is-default")).map(b => b.textContent), ["7 j"]);
  assert.equal(presets[0].title, "Reporter de 1 jour");
});
for (const jours of [1, 3, 7, 14, 30]) {
  test(`menu : « ${jours} j » reporte le bon message et referme le menu`, async () => {
    const { m, p, ids } = await popup(["Un", "Deux"]);
    const prevu = m.suivi(ids[1]).dueAt;
    await p.cliquer(ligne(p, "Deux").fleche);
    await p.cliquer(ligne(p, "Deux").bouton(jours + " j"));
    assert.equal(m.suivi(ids[1]).snoozedUntil, prevu + jours * JOUR);
    assert.equal(m.suivi(ids[0]).snoozedUntil, 0);
    assert.equal(ligne(p, "Deux").menu.hidden, true);
    assert.equal(p.document.activeElement, ligne(p, "Deux").bouton("Reporter"));
  });
}
for (const moyen of ["Entrée", "OK"]) {
  test(`menu : saisie libre validée par ${moyen}`, async () => {
    const { m, p, ids } = await popup();
    const prevu = m.suivi(ids[0]).dueAt;
    const l = ligne(p, "Un");
    await p.cliquer(l.fleche);
    p.saisir(l.champ, "42");
    if (moyen === "OK") await p.cliquer(l.bouton("OK")); else await p.touche(l.champ, "Enter");
    assert.equal(m.suivi(ids[0]).snoozedUntil, prevu + 42 * JOUR);
  });
}
for (const valeur of ["", "0", "366", "1.5", "-1", "texte"]) {
  test(`menu : saisie ${JSON.stringify(valeur)} refusée avec un message, puis corrigée`, async () => {
    const { m, p, ids } = await popup();
    const l = ligne(p, "Un");
    await p.cliquer(l.fleche);
    p.saisir(l.champ, valeur);
    await p.touche(l.champ, "Enter");
    assert.equal(m.suivi(ids[0]).snoozedUntil, 0);
    assert.equal(l.erreur.hidden, false);
    assert.match(l.erreur.textContent, /de 1 à 365/);
    assert.equal(l.champ.getAttribute("aria-invalid"), "true");
    assert.equal(p.document.activeElement, l.champ);
    p.saisir(l.champ, "365");
    assert.equal(l.erreur.hidden, true);
    assert.equal(l.champ.hasAttribute("aria-invalid"), false);
    await p.touche(l.champ, "Enter");
    assert.ok(m.suivi(ids[0]).snoozedUntil > 0);
  });
}
test("menu : Échap ferme sans reporter et rend le focus à la flèche", async () => {
  const { m, p, ids } = await popup();
  const l = ligne(p, "Un");
  await p.cliquer(l.fleche);
  p.saisir(l.champ, "50");
  const ev = await p.touche(l.champ, "Escape");
  assert.equal(ev.defaultPrevented, true);
  assert.equal(l.menu.hidden, true);
  assert.equal(p.document.activeElement, l.fleche);
  assert.equal(m.suivi(ids[0]).snoozedUntil, 0);
  assert.equal((await p.touche(l.fleche, "Escape")).defaultPrevented, false, "menu fermé : Échap garde son effet normal");
  await p.cliquer(l.fleche);
  assert.equal(l.champ.value, "3", "la saisie abandonnée est oubliée");
});
test("menu : mêmes choix dans la fenêtre de rappel, le message reporté en sort", async () => {
  const m = await monde();
  const id = await m.envoyer({ details: { subject: "Un" } });
  m.avancer(8 * JOUR);
  const p = await m.ouvrirPage("reminder.html");
  await p.cliquer(ligne(p, "Un").fleche);
  await p.cliquer(ligne(p, "Un").bouton("14 j"));
  assert.ok(Math.abs(m.suivi(id).snoozedUntil - m.now() - 14 * JOUR) < 30000);
  assert.equal(p.ligne("Un"), undefined);
});
/* Un double clic ne doit pas compter pour deux : le report s'ajoute à la date
   prévue, donc le second clic décalerait encore le rappel. Comme dans un vrai
   navigateur, `detail` vaut 1 puis 2, et le second clic vise le bouton qui se
   trouve alors à cet endroit : l'ancien, ou le nouveau si la liste a déjà été
   réaffichée. */
const doubleClic = async (m, p, bouton, reaffichee) => {
  for (const detail of [1, 2]) {
    const b = bouton();
    if (!b.disabled) b.dispatchEvent(new p.w.MouseEvent("click", { detail, bubbles: true, cancelable: true }));
    if (reaffichee) await m.calme();
  }
  await m.calme();
};
for (const reaffichee of [false, true]) {
  test(`double clic sur Reporter : un seul report${reaffichee ? ", même si la liste est réaffichée entre les deux" : ""}`, async () => {
    const { m, p, ids } = await popup();
    const prevu = m.suivi(ids[0]).dueAt;
    await doubleClic(m, p, () => ligne(p, "Un").bouton("Reporter"), reaffichee);
    assert.equal((m.suivi(ids[0]).snoozedUntil - prevu) / JOUR, 3);
  });
}
test("double clic sur Tout reporter : un seul report", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.avancer(8 * JOUR);
  const p = await m.ouvrirPage("reminder.html");
  await doubleClic(m, p, () => p.document.querySelector("#snoozeAll"), false);
  assert.equal(Math.round((m.suivi(id).snoozedUntil - m.now()) / JOUR), 3);
  assert.equal(p.texte("#status"), "1 rappel reporté de 3 jours.");
});

/* -------------------- Mise à jour automatique -------------------- */

test("liste : un envoi, une réponse et un retrait apparaissent d'eux-mêmes", async () => {
  const { m, p, ids } = await popup(["Un", "Deux"]);
  await m.envoyer({ details: { subject: "Trois" } });
  await m.majAutomatique();
  assert.ok(p.ligne("Trois"));
  await m.commande("markDone", { id: ids[0] });
  await m.commande("untrack", { id: ids[1] });
  await m.majAutomatique();
  assert.deepEqual([...p.document.querySelectorAll(".subject")].map(e => e.textContent), ["Trois"]);
  assert.match(p.texte("#summary"), /^1 message suivi/);
});
test("rappel ouvert : un message qui arrive à échéance s'ajoute à la même fenêtre", async () => {
  const m = await monde();
  await m.envoyer({ details: { subject: "Un" } });
  m.avancer(JOUR);
  await m.envoyer({ details: { subject: "Deux" } });
  m.avancer(6 * JOUR + HEURE);
  await m.declencher("alarme", { name: "ar-sweep" });
  const p = await m.ouvrirPage("reminder.html");
  assert.equal(p.ligne("Deux"), undefined);
  m.avancer(JOUR);
  await m.declencher("alarme", { name: "ar-sweep" });
  await m.majAutomatique();
  assert.ok(p.ligne("Un") && p.ligne("Deux"));
  assert.equal(m.fenetres.size, 1);
});
test("liste : durée de report changée dans les réglages, prise en compte sans rouvrir", async () => {
  const { m, p } = await popup();
  await m.commande("saveSettings", { settings: { snoozeDays: 9 } });
  await m.majAutomatique();
  assert.equal(ligne(p, "Un").bouton("Reporter").title, "Reporter de 9 jours");
});
for (const fin of ["Échap", "validation", "flèche"]) {
  test(`saisie en cours : gardée pendant une mise à jour, appliquée ensuite (${fin})`, async () => {
    const { m, p, ids } = await popup();
    const prevu = m.suivi(ids[0]).dueAt;
    const l = ligne(p, "Un");
    await p.cliquer(l.fleche);
    p.saisir(l.champ, "21");
    await m.envoyer({ details: { subject: "Deux" } });
    await m.majAutomatique();
    assert.equal(l.li.isConnected, true);
    assert.equal(l.champ.value, "21");
    assert.equal(p.document.activeElement, l.champ);
    assert.equal(p.ligne("Deux"), undefined, "mise à jour en attente");
    if (fin === "Échap") await p.touche(l.champ, "Escape");
    else if (fin === "flèche") await p.cliquer(l.fleche);
    else await p.touche(l.champ, "Enter");
    await m.calme();
    assert.ok(p.ligne("Deux"), "mise à jour appliquée");
    assert.equal(m.suivi(ids[0]).snoozedUntil, fin === "validation" ? prevu + 21 * JOUR : 0);
    if (fin === "Échap") assert.equal(p.document.activeElement, ligne(p, "Un").fleche);
  });
}
test("saisie en cours sur un message clos entre-temps : sans effet, la ligne disparaît", async () => {
  const { m, p, ids } = await popup();
  const l = ligne(p, "Un");
  await p.cliquer(l.fleche);
  await m.commande("markDone", { id: ids[0] });
  await m.majAutomatique();
  p.saisir(l.champ, "21");
  await p.touche(l.champ, "Enter");
  await m.majAutomatique();
  assert.equal(m.suivi(ids[0]).state, "done");
  assert.equal(p.ligne("Un"), undefined);
  assert.deepEqual(m.erreurs, []);
});
test("focus : gardé sur le même bouton du même message après une mise à jour", async () => {
  const { m, p } = await popup(["Un", "Deux"]);
  ligne(p, "Deux").bouton("Réponse reçue").focus();
  await m.envoyer({ details: { subject: "Trois" } });
  await m.majAutomatique();
  assert.equal(p.document.activeElement, ligne(p, "Deux").bouton("Réponse reçue"));
});
test("sujets et adresses contenant du HTML : du texte, dans la liste, l'infobulle et le menu", async () => {
  const piege = `<img src=x onerror="alert(1)"><script>alert(1)</script>&amp;`;
  const { m, p } = await popup([piege]);
  await p.cliquer(ligne(p, piege).fleche);
  await m.envoyer({ details: { subject: "<b>Deux</b>", to: ["\"<u>x</u>\" <a@b.fr>"] } });
  await p.touche(ligne(p, piege).champ, "Escape");
  await m.majAutomatique();
  assert.ok(p.ligne(piege) && p.ligne("<b>Deux</b>"));
  assert.equal(p.document.querySelectorAll("#list img, #list script, #list b, #list u").length, 0);
});

/* ------------------------ Dates et accords ----------------------- */

/* Affiche une seule ligne, avec une heure et des dates imposées (heure de Paris). */
const meta = async (maintenant, { envoi = maintenant, rappel }) => {
  const m = await monde({ maintenant: +new Date(maintenant) });
  m.stockage.tracked = { a: { headerMessageId: "a", subject: "A", recipients: ["x@y.fr"], state: "waiting", tagged: true, sentAt: +new Date(envoi), dueAt: +new Date(rappel), snoozedUntil: 0 } };
  const p = await m.ouvrirPage("popup.html");
  return p.texte(".meta");
};
for (const [nom, maintenant, dates, attendu] of [
  ["envoyé hier à 23 h 59, il est 0 h 05", "2026-03-12T00:05", { envoi: "2026-03-11T23:59", rappel: "2026-03-18T23:59" }, /envoyé hier — rappel dans 6 jours$/],
  ["envoyé à l'instant", "2026-03-12T23:50", { rappel: "2026-03-19T23:50" }, /envoyé aujourd'hui — rappel dans 7 jours$/],
  ["rappel dans 10 minutes, après minuit", "2026-03-12T23:55", { rappel: "2026-03-13T00:05" }, /rappel demain$/],
  ["rappel ce soir", "2026-03-12T00:01", { rappel: "2026-03-12T23:59" }, /rappel aujourd'hui à 23:59$/],
  ["passage à l'heure d'été (29 mars)", "2026-03-28T12:00", { envoi: "2026-03-26T12:00", rappel: "2026-03-30T00:30" }, /il y a 2 jours — rappel dans 2 jours$/],
  ["jour de 23 h, envoi la veille", "2026-03-30T00:10", { envoi: "2026-03-29T00:10", rappel: "2026-04-02T00:10" }, /envoyé hier — rappel dans 3 jours$/],
  ["passage à l'heure d'hiver (25 octobre)", "2026-10-24T23:30", { envoi: "2026-10-23T00:10", rappel: "2026-10-26T00:10" }, /envoyé hier — rappel dans 2 jours$/],
  ["sept jours à cheval sur l'heure d'été", "2026-04-02T09:00", { envoi: "2026-03-26T09:00", rappel: "2026-04-03T09:00" }, /il y a 7 jours — rappel demain$/],
  ["horloge reculée : envoi dans le futur", "2026-03-12T10:00", { envoi: "2026-03-13T10:00", rappel: "2026-03-14T10:00" }, /envoyé aujourd'hui — rappel dans 2 jours$/]
]) {
  test(`dates : ${nom}`, async () => assert.match(await meta(maintenant, dates), attendu));
}
test("dates : juste après un report de trois jours d'un message en retard", async () => {
  const m = await monde({ maintenant: +new Date("2026-03-12T18:00") });
  await m.envoyer({ details: { subject: "Un" } });
  m.avancer(8 * JOUR);
  const p = await m.ouvrirPage("popup.html");
  assert.match(p.texte(".meta"), /sans réponse$/);
  await p.cliquer(ligne(p, "Un").bouton("Reporter"));
  assert.match(p.texte(".meta"), /envoyé il y a 8 jours — rappel dans 3 jours$/);
  assert.match(p.document.querySelector(".meta").title, /^Rappel prévu le lundi 23 mars à 18:0\d$/);
});
for (const [suivis, echus, attendu] of [
  [0, 0, "Aucun message suivi pour le moment."],
  [1, 0, "1 message suivi, aucun échu."],
  [1, 1, "1 message suivi, dont 1 échu."],
  [2, 0, "2 messages suivis, aucun échu."],
  [2, 2, "2 messages suivis, dont 2 échus."]
]) {
  test(`accords, résumé : ${suivis} suivi(s), ${echus} échu(s)`, async () => {
    const m = await monde();
    for (let i = 0; i < echus; i++) await m.envoyer();
    m.avancer(8 * JOUR);
    for (let i = echus; i < suivis; i++) await m.envoyer();
    for (const url of ["popup.html", "reminder.html"]) assert.equal((await m.ouvrirPage(url)).texte("#summary"), attendu);
  });
}
for (const [n, snoozeDays, attendu] of [[1, 1, "1 rappel reporté de 1 jour."], [2, 2, "2 rappels reportés de 2 jours."]]) {
  test(`accords, tout reporter : ${n} message(s), ${snoozeDays} jour(s)`, async () => {
    const m = await monde({ reglages: { snoozeDays } });
    for (let i = 0; i < n; i++) await m.envoyer();
    m.avancer(8 * JOUR);
    const p = await m.ouvrirPage("reminder.html");
    assert.equal(p.document.querySelector("#snoozeAll").title, `Reporter tous ces messages de ${snoozeDays} jour${n > 1 ? "s" : ""}`);
    await p.cliquer("#snoozeAll");
    assert.equal(p.texte("#status"), attendu);
  });
}
test("tout reporter : messages clos entre-temps, annoncé clairement", async () => {
  const m = await monde();
  const id = await m.envoyer();
  m.avancer(8 * JOUR);
  const p = await m.ouvrirPage("reminder.html");
  await m.commande("markDone", { id });
  await p.cliquer("#snoozeAll");
  assert.equal(p.texte("#status"), "Aucun rappel n'a été reporté.");
});
for (const n of [1, 2]) {
  test(`accords, notification : ${n} message(s)`, async () => {
    const m = await monde({ reglages: { reminderMode: "notification" } });
    for (let i = 0; i < n; i++) await m.envoyer();
    m.avancer(8 * JOUR);
    await m.declencher("alarme", { name: "ar-sweep" });
    assert.equal(m.notifications[0][1].title, n === 1 ? "1 message sans réponse" : "2 messages sans réponse");
  });
}
test("réglages : une durée trop longue est ramenée au maximum", async () => {
  const m = await monde();
  const p = await m.ouvrirPage("options.html");
  p.document.getElementById("snoozeDays").value = "5000";
  p.document.getElementById("checkIntervalMinutes").value = "99999";
  await p.cliquer("#save");
  assert.deepEqual([m.stockage.settings.snoozeDays, m.stockage.settings.checkIntervalMinutes], [365, 1440]);
});
test("confirmation déjà traitée ou expirée : message clair, « Oui » désactivé", async () => {
  const m = await monde();
  const p = await m.ouvrirPage("confirm.html?id=x");
  assert.match(p.texte("#detail"), /déjà été traitée, ou elle a expiré/);
  assert.equal(p.document.getElementById("yes").disabled, true);
});
