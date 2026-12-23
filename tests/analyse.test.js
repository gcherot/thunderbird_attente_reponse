"use strict";

/* A. Détection des questions. */

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { Monde, monde } = require("./faux-thunderbird.js");

let ctx, defauts;
test.before(async () => {
  const m = new Monde();
  ctx = await m.charger();
  defauts = vm.runInContext("AR_DEFAULTS", ctx);
});

const texte = (t, reglages = {}, plus = {}) => ctx.arAnalyzeCompose(
  { isPlainText: true, plainTextBody: t, body: "", subject: "", ...plus },
  { ...defauts, ...reglages }, plus.signature || "").hasQuestion;
const html = (h, reglages = {}, plus = {}) => ctx.arAnalyzeCompose(
  { isPlainText: false, body: h, plainTextBody: "", subject: "", ...plus },
  { ...defauts, ...reglages }, plus.signature || "").hasQuestion;

/* Une série de cas : [nom, contenu, résultat attendu]. */
const serie = (titre, analyser, cas) => {
  for (const [nom, contenu, attendu] of cas) {
    test(`${titre} : ${nom}`, () => assert.equal(analyser(contenu), attendu));
  }
};

const ATTR = "Le 12/03/2026 à 10:00, Alice a écrit :";

serie("texte brut, question de l'utilisateur", texte, [
  ["message simple", "Bonjour,\nPouvez-vous me répondre ?\nMerci", true],
  ["au-dessus de la citation", `C'est prêt ?\n\n${ATTR}\n> Voici le devis.\n> Cordialement`, true],
  ["au-dessous de la citation", `${ATTR}\n> Voici le devis.\n\nC'est définitif ?`, true],
  ["entre deux citations", `${ATTR}\n> Premier point.\nPourquoi ?\n> Second point.\nD'accord.`, true],
  ["après une citation imbriquée", `${ATTR}\n>> Vieux texte\n> Réponse\n\nOn se voit quand ?`, true],
  ["attribution en anglais, réponse dessous", "On 12/03/2026 10:00, Alice wrote:\n> Here it is.\n\nIs it final?", true],
  ["attribution sur deux lignes, réponse dessous", "Le jeu. 12 mars 2026 à 10:00, Alice Martin\n<alice@client.fr> a écrit :\n> Voici.\n\nEt la suite ?", true],
  ["deux attributions successives, réponse dessous", `${ATTR}\n> Le 11/03/2026 à 09:00, Moi a écrit :\n>> Texte\n> Oui.\n\nParfait, et demain ?`, true],
  ["signature entre la réponse et la citation, question dessous", `Merci.\n\n-- \nMoi\n01 02 03\n\n${ATTR}\n> Voici le devis.\n\nIl est valable jusqu'à quand ?`, true],
  ["signature en haut, question avant la signature", `On fait quoi ?\n\n-- \nMoi\n\n${ATTR}\n> Voici.`, true]
]);

serie("texte brut, question d'un autre", texte, [
  ["citation simple", `Oui.\n\n${ATTR}\n> Est-ce prêt ?`, false],
  ["citation sans attribution", "> Est-ce prêt ?\nOui.", false],
  ["citations imbriquées", `Oui.\n\n${ATTR}\n>> Est-ce prêt ?\n> > Et ceci ?\n>>> Et cela ?`, false],
  ["citation sans espace", ">Est-ce prêt ?\nOui.", false],
  ["message transféré par Thunderbird", "Pour info.\n\n-------- Message transféré --------\nSujet : Devis ?\nDe : Alice\n\nEst-ce prêt ?", false],
  ["message transféré en anglais", "FYI\n\n-------- Forwarded Message --------\nSubject: Quote?\n\nIs it ready?", false],
  ["message transféré par Gmail", "FYI\n\n---------- Forwarded message ---------\nFrom: Alice\n\nIs it ready?", false],
  ["message d'origine Outlook", "Oui.\n\n-----Message d'origine-----\nDe : Alice\nObjet : Devis\n\nEst-ce prêt ?", false],
  ["original message Outlook", "Yes.\n\n-----Original Message-----\nFrom: Alice\nSubject: Quote\n\nIs it ready?", false],
  ["bloc d'en-têtes Outlook De/Envoyé/À/Objet", "Oui.\n\n________________________________\nDe : Alice <alice@client.fr>\nEnvoyé : jeudi 12 mars 2026 10:00\nÀ : Moi\nObjet : Devis\n\nEst-ce prêt ?", false],
  ["signature contenant une question", "Merci.\n\n-- \nBesoin d'aide ? Appelez-moi", false],
  ["signature sous une citation", `${ATTR}\n> Voici.\n\nMerci.\n\n-- \nBesoin d'aide ?`, false],
  ["signature en haut contenant une question", `Merci.\n\n-- \nBesoin d'aide ?\n\n${ATTR}\n> Voici.`, false]
]);

serie("HTML, question de l'utilisateur", html, [
  ["message simple", "<p>Bonjour,</p><p>C'est prêt ?</p>", true],
  ["au-dessus de la citation", `<p>C'est prêt ?</p><div class="moz-cite-prefix">${ATTR}<br></div><blockquote type="cite"><p>Voici.</p></blockquote>`, true],
  ["au-dessous de la citation", `<div class="moz-cite-prefix">${ATTR}<br></div><blockquote type="cite" cite="mid:x"><p>Voici.</p></blockquote><p>C'est définitif ?</p>`, true],
  ["entre deux citations", `<blockquote type="cite"><p>Un</p></blockquote><p>Pourquoi ?</p><blockquote type="cite"><p>Deux</p></blockquote><p>Ok.</p>`, true],
  ["signature au-dessus de la citation, question dessous", `<p>Merci.</p><pre class="moz-signature" cols="72">-- <br>Moi</pre><div class="moz-cite-prefix">${ATTR}<br></div><blockquote type="cite"><p>Voici.</p></blockquote><p>Valable jusqu'à quand ?</p>`, true],
  ["texte découpé par des balises", "<p>C'est <b>prêt</b>&nbsp;<i>?</i></p>", true],
  ["entité numérique", "<p>Prêt&#160;&#63;</p>", true]
]);

serie("HTML, question d'un autre", html, [
  ["citation Thunderbird", `<p>Oui.</p><div class="moz-cite-prefix">${ATTR}<br></div><blockquote type="cite"><p>Est-ce prêt ?</p></blockquote>`, false],
  ["citations imbriquées", `<p>Oui.</p><blockquote type="cite"><p>a</p><blockquote type="cite"><p>Prêt ?</p></blockquote><p>Et là ?</p></blockquote>`, false],
  ["citation Gmail", `<p>Oui.</p><div class="gmail_quote"><div class="gmail_attr">Le jeu. 12 mars, Alice a écrit :</div><blockquote class="gmail_quote">Prêt ?</blockquote></div>`, false],
  ["transfert Thunderbird", `<p>Pour info</p><div class="moz-forward-container"><br>-------- Message transféré --------<table class="moz-email-headers-table"><tr><th>Sujet :</th><td>Devis ?</td></tr></table><p>Prêt ?</p></div>`, false],
  ["repère Outlook divRplyFwdMsg", `<p>Oui.</p><hr><div id="divRplyFwdMsg"><b>De :</b> Alice<br><b>Envoyé :</b> jeudi<br><b>À :</b> Moi<br><b>Objet :</b> Devis</div><div><p>Est-ce prêt ?</p></div>`, false],
  ["signature moz-signature", `<p>Merci.</p><div class="moz-signature">-- <br>Besoin d'aide ?</div>`, false],
  ["signature en haut contenant une question", `<p>Merci.</p><div class="moz-signature">-- <br>Besoin d'aide ?</div><blockquote type="cite">Voici.</blockquote>`, false],
  ["style et script ignorés", `<style>a:after{content:" ? "}</style><p>Oui.</p><!-- vraiment ? -->`, false],
  ["texte brut cité dans un <pre>", `<p>Oui.</p><blockquote type="cite"><pre class="moz-quote-pre">Est-ce prêt ?\nvraiment ?</pre></blockquote>`, false]
]);

serie("ponctuation", texte, [
  ["?!", "Vraiment ?!", true], ["!?", "Vraiment !?", true], ["?...", "Alors ?...", true], ["?…", "Alors ?…", true],
  ["?,", "Tu viens ?, dis-moi", true], ["?”", "Il a dit “tu viens ?”", true], ["? »", "« Tu viens ? »", true],
  ["?)", "(vraiment ?)", true], ["??", "Quoi ??", true], ["?*", "*Quoi ?*", true],
  ["a?b", "valeur a?b ici", false], ["a?1", "code a?1", false], ["a?é", "a?é", false]
]);

/* Un « ? » dans un lien ne compte jamais : autour, aucun autre « ? ». */
for (const lien of [
  "https://exemple.fr/a?b=c", "http://exemple.fr/?", "https://exemple.fr/recherche?", "https://exemple.fr/a?.",
  "<https://exemple.fr/a?>", "(https://exemple.fr/a?)", "https://exemple.fr/a?&b=1", "https://exemple.fr/a?%20b",
  "https://exemple.fr/a?_b=1", "HTTPS://EXEMPLE.FR/A?", "www.exemple.fr/a?", "www.exemple.fr/?_x=1",
  "exemple.fr/a?b=c", "exemple.fr/recherche?", "exemple.fr/recherche?_q=1", "docs.exemple.co.uk/x/y?-a",
  "ftp://exemple.fr/a?", "sftp://exemple.fr/a?_b", "mailto:alice@client.fr?subject=Bonjour", "mailto:alice@client.fr?", "mailto:alice@client.fr?&cc=a@b.fr",
  "http://localhost:8080/a?", "localhost:8080/a?_b=1", "http://192.168.1.1/a?", "192.168.1.1/a?",
  "https://exemple.fr:8443/a?#ancre", "https://exemple.fr/a?b=c?&d", "https://exemple.fr/é?_a", "file:///C:/a?",
  "exemple.museum/a?", "https://exemple.fr/a_(b)?_c"
]) {
  test(`lien ignoré, texte brut : ${lien}`, () => assert.equal(texte(`Bonjour,\nvoir ${lien} pour la suite.\nMerci.`), false));
  test(`lien ignoré, HTML : ${lien}`, () => {
    const e = lien.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    assert.equal(html(`<p>Voir ${e} pour la suite.</p>`), false);
  });
}

serie("lien HTML ignoré", html, [
  ["adresse seulement dans href", `<p>Voir <a href="https://exemple.fr/a?">le document</a>.</p>`, false],
  ["texte du lien = adresse", `<p>Voir <a href="https://exemple.fr/a?_b=c">https://exemple.fr/a?_b=c</a>.</p>`, false],
  ["texte du lien = adresse sans http", `<p>Voir <a href="https://exemple.fr/a?">exemple.fr/a?</a>.</p>`, false],
  ["texte du lien découpé par des balises", `<p>Voir <a href="https://exemple.fr/a?_b">https://exemple.fr/<b>a</b>?<i>_b</i></a>.</p>`, false],
  ["texte du lien avec retour à la ligne", `<p>Voir <a href="https://exemple.fr/a?_b">https://exemple.fr/a<br>?_b</a>.</p>`, false],
  ["texte rédigé contenant un ?", `<p>Lire <a href="https://exemple.fr/faq">Une question ?</a></p>`, false],
  ["texte rédigé dans des balises", `<p>Lire <a href="https://exemple.fr/faq"><span><b>Besoin d'aide&nbsp;?</b></span></a></p>`, false],
  ["image et lien mailto", `<p><a href="mailto:a@b.fr?subject=x"><img src="a.png" alt="Aide ?"></a></p>`, false]
]);

serie("vraie question à côté d'un lien", texte, [
  ["lien puis question", "Voir https://exemple.fr/a?b=c\nQu'en penses-tu ?", true],
  ["question puis lien", "Tu as vu ? https://exemple.fr/a", true],
  ["lien suivi d'une espace et de ?", "Tu as vu https://exemple.fr/a ?", true],
  ["lien sans http suivi d'une espace et de ?", "Tu as vu exemple.fr/a ?", true],
  ["adresse suivie d'une espace et de ?", "Son adresse est alice@client.fr ?", true],
  ["mots séparés par une barre", "On y va lundi et/ou mardi ?", true],
  // Limite acceptée : un mot avec barre collé au « ? » ressemble à un lien.
  ["mots collés au ? avec barre", "Lundi/mardi?", false],
  ["mots avec barre, espace avant le ?", "Lundi/mardi ?", true],
  ["mots avec barre, espace insécable avant le ?", "Lundi/mardi\u202f?", true],
  ["point sans espace", "Bonjour.Tu viens?", true],
  ["abréviation avec points", "Le rendez-vous est à 10 a.m.?", true],
  ["heure", "Rendez-vous à 10:30?", true],
  ["nombre décimal", "Cela coûte 12.50?", true]
]);
serie("vraie question à côté d'un lien, HTML", html, [
  ["question après un lien", `<p>As-tu lu <a href="https://exemple.fr/a?b">ce texte</a> ?</p>`, true],
  ["question collée au lien", `<p>As-tu lu <a href="https://exemple.fr/a?b">ce texte</a>?</p>`, true]
]);

test("ignoreUrls désactivé : le ? final d'un lien compte", () =>
  assert.equal(texte("Voir https://exemple.fr/a?", { ignoreUrls: false }), true));
test("requireSentenceEnd désactivé : a?b compte", () => assert.equal(texte("a?b", { requireSentenceEnd: false }), true));
test("requireSentenceEnd désactivé : les liens restent ignorés", () =>
  assert.equal(texte("Voir https://exemple.fr/a?b=c, mailto:a@b.fr?subject=x et exemple.fr/a?b=c", { requireSentenceEnd: false }), false));
test("requireSentenceEnd désactivé : lien ignoré en HTML", () =>
  assert.equal(html(`<a href="https://e.fr/a?b=c">https://e.fr/a?b=c</a>`, { requireSentenceEnd: false }), false));
test("checkSubject désactivé : l'objet ne compte pas", () => assert.equal(texte("Oui.", {}, { subject: "Dispo ?" }), false));
test("checkSubject activé : l'objet compte", () => assert.equal(texte("Oui.", { checkSubject: true }, { subject: "Dispo ?" }), true));
test("checkSubject activé : objet sans question", () => assert.equal(texte("Oui.", { checkSubject: true }, { subject: "Devis" }), false));

test("extraCutMarkers : la suite est ignorée, en texte et en HTML", () => {
  const r = { extraCutMarkers: ["=== Historique ==="] };
  assert.equal(texte("Oui.\n=== Historique ===\nPrêt ?", r), false);
  assert.equal(texte("Oui.\n=== Historique ===\nPrêt ?"), true);
  assert.equal(html("<p>Oui.</p><p>=== Historique ===</p><p>Prêt ?</p>", r), false);
  assert.equal(texte("Prêt ?\n=== Historique ===\nOui", r), true);
});
test("extraCutMarkers : caractères spéciaux pris au pied de la lettre", () => {
  assert.equal(texte("Oui.\n*** (a+b) [x\nPrêt ?", { extraCutMarkers: ["*** (a+b) [x"] }), false);
});

test("signature sans séparateur configurée dans l'identité : ignorée", async () => {
  const m = await monde();
  Object.assign(m.comptes[0].identities[0], { signature: "Moi\nBesoin d'aide ? Appelez-moi" });
  const id = await m.envoyer({ details: { plainTextBody: "Voici le devis.\n\nMoi\nBesoin d'aide ? Appelez-moi" } });
  assert.equal(m.suivi(id), undefined);
});

test("signature sans séparateur, plus longue que le message, au-dessus de la citation : ignorée", async () => {
  // Thunderbird omet « -- » quand la signature est placée au-dessus de la citation.
  const m = await monde();
  const signature = "Moi Martin, société Exemple\nBesoin d'aide ? Appelez le 01 02 03 04 05";
  Object.assign(m.comptes[0].identities[0], { signature });
  const id = await m.envoyer({ details: { plainTextBody: `Oui.\n\n${signature}\n\n${ATTR}\n> Voici le devis.` } });
  assert.equal(m.suivi(id), undefined);
});
test("signature sans séparateur au-dessus de la citation : question dessous repérée", async () => {
  const m = await monde();
  const signature = "Moi Martin\n01 02 03";
  Object.assign(m.comptes[0].identities[0], { signature });
  const id = await m.envoyer({ details: { plainTextBody: `Bonjour, voici ma réponse.\n\n${signature}\n\n${ATTR}\n> Voici.\n\nEt la suite ?` } });
  assert.ok(m.suivi(id));
});

/* --- Entrées pénibles --- */
test("corps vide, absent ou blanc : pas de question, pas d'erreur", () => {
  for (const v of ["", null, undefined, "   \n\n", "\u00a0"]) {
    assert.equal(texte(v), false);
    assert.equal(html(v), false);
  }
  assert.equal(ctx.arAnalyzeCompose({}, defauts, undefined).hasQuestion, false);
});
test("CRLF : question sous une citation", () => assert.equal(texte(`${ATTR}\r\n> Prêt ?\r\n\r\nEt demain ?\r\n`), true));
test("CRLF : citation et signature écartées", () => assert.equal(texte(`Oui.\r\n\r\n${ATTR}\r\n> Prêt ?\r\n-- \r\nAide ?`), false));
test("espaces insécables avant ?", () => {
  assert.equal(texte("Prêt\u00a0?"), true);
  assert.equal(texte("Prêt\u202f?"), true);
  assert.equal(html("<p>Prêt&nbsp;?</p>"), true);
});
test("HTML mal formé", () => {
  assert.equal(html("<p>Prêt ?<div><b>oui</p></i>"), true);
  assert.equal(html("<p>Oui.<blockquote type=cite>Prêt ?"), false);
  assert.equal(html("<blockquote type=cite><p>Voici</blockquote>Et demain ?</p></div>"), true);
});
test("HTML profondément imbriqué", () => {
  assert.equal(html("<div>".repeat(400) + "Prêt ?" + "</div>".repeat(400)), true);
});
for (const motif of ["mot ", "a.", "a-", "aaaa", "é/", "x@", "www.", " \t", "-- \n", "> a\n", "De : \n", "\n", "Le a, "]) {
  test(`texte de 300 000 caractères analysé en moins de 2 s : ${JSON.stringify(motif)}`, () => {
    ctx.long = motif.repeat(Math.ceil(300000 / motif.length)) + "\nPrêt ?";
    // Le délai du module vm interrompt une expression régulière trop lente.
    vm.runInContext("arAnalyzeCompose({ isPlainText: true, plainTextBody: long }, AR_DEFAULTS, '')", ctx, { timeout: 2000 });
  });
}
test("HTML long (1 000 paragraphes)", () => {
  // Au-delà, c'est jsdom et non l'extension qui ralentit.
  assert.equal(html("<p>Du texte sans rien.</p>".repeat(1000) + "<p>Prêt ?</p>"), true);
});
