"use strict";

/* Non-régression : liens, signature configurée, questions du correspondant.
   Puis essais aléatoires : messages assemblés à partir de blocs dont on
   sait d'avance s'ils contiennent une question de l'utilisateur.

   Plus d'essais, ou une autre graine :
   ESSAIS=20000 GRAINE=7 node --test regressions.test.js */

const test = require("node:test");
const assert = require("node:assert/strict");
const vm = require("node:vm");
const { Monde } = require("./faux-thunderbird.js");

let ctx, defauts;
test.before(async () => {
  ctx = await new Monde().charger();
  defauts = vm.runInContext("AR_DEFAULTS", ctx);
});

const texte = (t, signature = "", reglages = {}) => ctx.arAnalyzeCompose(
  { isPlainText: true, plainTextBody: t, body: "" }, { ...defauts, ...reglages }, signature).hasQuestion;
const html = (h, signature = "", reglages = {}) => ctx.arAnalyzeCompose(
  { isPlainText: false, body: h, plainTextBody: "" }, { ...defauts, ...reglages }, signature).hasQuestion;

/* [nom, contenu, attendu, signature, réglages] */
const serie = (titre, analyser, cas) => {
  for (const [nom, contenu, attendu, signature, reglages] of cas) {
    test(`${titre} : ${nom}`, () => assert.equal(analyser(contenu, signature, reglages), attendu));
  }
};

const ATTR = "Le 12/03/2026 à 10:00, Alice a écrit :";
const CITE = `${ATTR}\n> Est-ce prêt ?\n> Alice`;
const CITE_HTML = `<div class="moz-cite-prefix">${ATTR}<br></div><blockquote type="cite"><p>Est-ce prêt ?</p></blockquote>`;

/* ----------------------------- Liens ----------------------------- */

serie("règle des liens, texte", texte, [
  ["mot contenant /", "Voir a/b? pour la suite", false],
  ["mot contenant @", "Écrire à alice@client.fr? merci", false],
  ["mot contenant @ sans domaine", "Voir @alice? merci", false],
  ["mot commençant par www.", "Voir www.exemple.fr? merci", false],
  ["mot commençant par WWW.", "Voir WWW.EXEMPLE.FR? merci", false],
  ["www. au milieu d'un mot : pas un lien", "Tu as dit awww.?", true],
  ["mot avant le lien, collé au ?", "Prêt? https://exemple.fr/a", true],
  ["mot après le lien, collé au ?", "https://exemple.fr/a prêt?", true],
  ["mot sur la ligne suivante", "https://exemple.fr/a\nprêt?", true],
  ["tabulation entre le lien et le ?", "https://exemple.fr/a\t?", true],
  ["plusieurs liens, aucune question", "a/b? c@d? www.e? https://f.fr/?_g", false],
  ["plusieurs liens, une question entre deux", "a/b? c@d? vraiment ? www.e?", true]
]);
serie("règle des liens, HTML", html, [
  ["? juste après un lien", `<p>Tu as lu <a href="https://e.fr/x">https://e.fr/x</a>?</p>`, true],
  ["? après un lien, avec espace insécable", `<p>Tu as lu <a href="https://e.fr/x">e.fr/x</a>&nbsp;?</p>`, true],
  ["? dans une balise juste après le lien", `<p>Tu as lu <a href="x">ça</a><b>?</b></p>`, true],
  ["mot collé juste avant un lien", `<p>Prêt?<a href="https://e.fr/x">e.fr/x</a></p>`, true],
  ["mot collé juste après un lien", `<p><a href="https://e.fr/x">e.fr/x</a>prêt?</p>`, true],
  ["mots séparés par un simple retour à la ligne", `<p>https://e.fr/x<br>prêt?</p>`, true],
  ["mots séparés par des cellules de tableau", `<table><tr><td>a/b</td><td>prêt?</td></tr></table>`, true],
  ["lien ignoré, question au paragraphe suivant", `<p><a href="x">Une question ?</a></p><p>Prêt ?</p>`, true],
  ["deux liens avec ? dans leur texte", `<p><a href="x">Quoi ?</a> <a href="y">Qui ?</a></p>`, false],
  ["ancre sans href : ce n'est pas un lien", `<p><a name="x">Prêt ?</a></p>`, true],
  ["lien dans une citation, question hors citation", `<blockquote type="cite"><a href="x">Quoi ?</a></blockquote><p>Prêt ?</p>`, true]
]);
serie("ignoreUrls désactivé", texte, [
  ["mot avec barre collé au ?", "Lundi/mardi?", true, "", { ignoreUrls: false }],
  ["adresse collée au ?", "alice@client.fr?", true, "", { ignoreUrls: false }],
  ["aucun ?", "https://exemple.fr/a", false, "", { ignoreUrls: false }]
]);
serie("ignoreUrls désactivé, HTML", html, [
  ["texte d'un lien", `<p><a href="x">Une question ?</a></p>`, true, "", { ignoreUrls: false }],
  ["href seul : ne compte pas", `<p><a href="https://e.fr/a?">ici</a></p>`, false, "", { ignoreUrls: false }]
]);
test("lien servant de marqueur de coupe : son texte est encore reconnu", () => {
  const h = `<p>Oui.</p><p><a href="x">Voir l'historique</a></p><p>Prêt ?</p>`;
  assert.equal(html(h, "", { extraCutMarkers: ["Voir l'historique"] }), false);
  assert.equal(html(h), true);
});
test("très longs textes : rapides, avec et sans espaces", () => {
  const longs = [
    "a/".repeat(500000) + "?", "@".repeat(1000000) + "?", "www.".repeat(250000) + "?", "?/".repeat(500000),
    "a/b? ".repeat(200000), "x ? y/z ".repeat(100000), " ".repeat(1000000) + "?", "Paul\n".repeat(200000)
  ];
  for (const t of longs) {
    ctx.long = t;
    vm.runInContext("arAnalyzeCompose({ isPlainText: true, plainTextBody: long }, AR_DEFAULTS, 'Paul Durand')", ctx, { timeout: 2000 });
  }
});

/* ---------------------- Signature configurée --------------------- */

const LONGUE = "Paul Durand, service des achats\nSociété Exemple, 12 rue des Lilas\nBesoin d'aide ? Appelez le 01 02 03 04 05\nUne question ?";
const SIGNATURES = {
  "une ligne avec ?": "Besoin d'aide ? Appelez Paul",
  "plusieurs lignes": LONGUE,
  "avec un lien": "Paul Durand\nhttps://exemple.fr/contact?_a=b\nUn souci ? https://exemple.fr/aide?",
  "lien en première ligne": "https://exemple.fr/aide?\nUn souci ?",
  "première ligne courte": "PDu\nService des achats\nBesoin d'aide ?"
};
for (const [nom, sig] of Object.entries(SIGNATURES)) {
  for (const [sep, titre] of [["-- \n", "avec --"], ["", "sans --"]]) {
    const bloc = sep + sig;
    serie(`signature ${nom}, ${titre}, texte`, texte, [
      ["seule", bloc, false, sig],
      ["après le message", `Oui.\n\n${bloc}`, false, sig],
      ["au-dessus de la citation", `Oui.\n\n${bloc}\n\n${CITE}`, false, sig],
      ["sous la citation", `${CITE}\n\nOui.\n\n${bloc}`, false, sig],
      ["question avant la signature", `Prêt ?\n\n${bloc}`, true, sig],
      ["au-dessus de la citation, question sous la citation", `Oui.\n\n${bloc}\n\n${CITE}\n\nEt demain ?`, true, sig],
      ["fins de ligne CRLF", `Oui.\r\n\r\n${bloc.replaceAll("\n", "\r\n")}\r\n\r\n${CITE.replaceAll("\n", "\r\n")}`, false, sig]
    ]);
    const enHtml = sig.split("\n").map(l => l.replace(/https:\S+/, u => `<a href="${u}">${u}</a>`)).join("<br>");
    const div = `<div class="moz-signature">${sep ? "-- <br>" : ""}${enHtml}</div>`;
    serie(`signature ${nom}, ${titre}, HTML`, html, [
      ["seule", div, false, enHtml],
      ["après le message", `<p>Oui.</p>${div}`, false, enHtml],
      ["au-dessus de la citation", `<p>Oui.</p>${div}${CITE_HTML}`, false, enHtml],
      ["sous la citation", `${CITE_HTML}<p>Oui.</p>${div}`, false, enHtml],
      ["question juste sous la signature", `<p>Oui.</p>${div}<p>Et demain ?</p>`, true, enHtml],
      ["au-dessus de la citation, question sous la citation", `<p>Oui.</p>${div}${CITE_HTML}<p>Et demain ?</p>`, true, enHtml]
    ]);
  }
}
serie("signature « Paul »", texte, [
  ["le prénom dans une question", "Paul a-t-il répondu ?", true, "Paul"],
  ["le prénom dans une question, puis la signature", "Paul a-t-il répondu ?\n\n-- \nPaul", true, "Paul"],
  ["le prénom en fin de question", "As-tu vu Paul ?", true, "Paul"]
]);
test("signature « Paul », HTML : le prénom dans une question", () =>
  assert.equal(html(`<p>Paul a-t-il répondu ?</p><div class="moz-signature">Paul</div>`, "Paul"), true));
test("signature HTML indentée sur plusieurs lignes de code", () =>
  assert.equal(html(`<p>Oui.</p><p>Paul Durand</p><p>Besoin d'aide ?</p>`, "<div>\n  <p>\n    Paul   Durand\n  </p>\n  <p>Besoin d'aide ?</p>\n</div>"), false));

// Une signature écartée ne doit pas emporter ce que l'utilisateur a écrit.
serie("texte écrit sous la signature sans « -- »", texte, [
  ["post-scriptum sous la signature", "Voici le devis.\n\nPaul Durand\n01 02 03\n\nPS : tu viens demain ?", true, "Paul Durand\n01 02 03"],
  ["sous la citation : signature, puis question", `${CITE}\n\nOui.\n\nPaul Durand\n01 02 03\n\nEt demain ?`, true, "Paul Durand\n01 02 03"]
]);
serie("ligne tapée identique au début de la signature", texte, [
  ["message adressé à un homonyme", "Paul\n\nPeux-tu confirmer ta venue demain ?\n\n-- \nPaul\n01 02 03", true, "Paul\n01 02 03"]
]);
serie("ligne tapée identique au début de la signature, HTML", html, [
  ["« Cordialement, » tapé à la main, puis post-scriptum",
    `<p>Voici.</p><p>Cordialement,</p><p>PS : tu viens demain ?</p><div class="moz-signature">-- <br>Cordialement,<br>Paul Durand</div>`, true, "Cordialement,<br>Paul Durand"]
]);
serie("signature en texte brut contenant <adresse>", texte, [
  ["sans « -- », au-dessus de la citation", `Bonjour, voici le devis demandé.\n\nPaul Durand <paul@exemple.fr>\nBesoin d'aide ? Appelez-moi\n\n${CITE}`, false,
    "Paul Durand <paul@exemple.fr>\nBesoin d'aide ? Appelez-moi"]
]);

/* ----------------- Questions du correspondant -------------------- */

serie("question du correspondant après une signature, texte", texte, [
  ["message transféré", "Pour info.\n\n-- \nPaul\n\n-------- Message transféré --------\nSujet : Devis ?\n\n> Citation\nPrêt ?", false],
  ["message transféré par Gmail", "Pour info.\n\n-- \nPaul\n\n---------- Forwarded message ---------\n\n> a\nPrêt ?", false],
  ["message d'origine Outlook", "Oui.\n\n-- \nPaul\n\n-----Message d'origine-----\nDe : Alice\n\n> a\nPrêt ?", false],
  ["séparateur Outlook", "Oui.\n\n-- \nPaul\n\n________________________________\nDe : Alice\n\n> a\nPrêt ?", false],
  ["marqueur supplémentaire", "Oui.\n\n-- \nPaul\n\n=== Suite ===\n> a\nPrêt ?", false, "", { extraCutMarkers: ["=== Suite ==="] }],
  ["signature de la citation", `Oui.\n\n${ATTR}\n> Voici.\n> -- \n> Alice\n> Besoin d'aide ?`, false],
  ["attribution contenant un ?", "Oui.\n\n-- \nPaul\n\nLe 12/03, Qui ? a écrit :\n> Voici.", false]
]);
serie("question du correspondant après une signature, HTML", html, [
  ["message transféré", `<p>Pour info</p><div class="moz-signature">-- <br>Paul</div><div class="moz-forward-container"><blockquote>a</blockquote><p>Prêt ?</p></div>`, false],
  ["repère Outlook divRplyFwdMsg", `<p>Oui.</p><div class="moz-signature">-- <br>Paul</div><hr><div id="divRplyFwdMsg">De : Alice</div><div><blockquote>a</blockquote><p>Prêt ?</p></div>`, false],
  ["repère Outlook appendonsend", `<div><p>Oui.</p><div class="moz-signature">Paul</div><div id="appendonsend"></div></div><p>Prêt ?</p>`, false],
  ["citation Gmail", `<p>Oui.</p><div class="moz-signature">Paul</div><div class="gmail_quote gmail_quote_container"><blockquote>a</blockquote>Prêt ?</div>`, false],
  ["question avant le transfert", `<p>Tu en penses quoi ?</p><div class="moz-signature">Paul</div><div class="moz-forward-container"><p>Prêt.</p></div>`, true]
]);

/* ------------------------ Essais aléatoires ---------------------- */

/* Générateur pseudo-aléatoire à graine (mulberry32). */
function hasard(graine) {
  let a = graine >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SANS = ["Voici le devis.", "D'accord pour lundi/mardi.", "Écrivez à alice@client.fr.", "Le code est a?b.", "Merci (vraiment) !",
  "Bonjour,", "- premier point", "Paul viendra.", "1 > 0 toujours", "Il a écrit : non", "--- fin ---", "a -- b"];
const AVEC = ["C'est prêt ?", "Tu viens demain?", "Vraiment ?!", "Paul a-t-il répondu ?", "Tu as vu https://exemple.fr/a?b=c ?",
  "Lundi/mardi ?", "« Quand ? »", "Quoi ??\u00a0Dis-moi", "On dit 10:30? Merci", "Alors ?…"];
const LIENS = ["https://exemple.fr/a?", "https://exemple.fr/a?_b=c", "www.exemple.fr?", "alice@client.fr?", "exemple.fr/recherche?", "mailto:a@b.fr?&cc=c"];
const AUTRE = ["Est-ce prêt ?", "Vous venez ?", "Voici.", "-- ", "Besoin d'aide ?", "https://e.fr/a?"];
const SIGS = ["Paul", "Paul Durand\n01 02 03 04 05", "Besoin d'aide ? Appelez Paul", LONGUE, "Paul Durand\nUn souci ? https://exemple.fr/aide?", "Paul Durand\n\nPrêt ?"];

const echapper = s => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

/* Assemble un message. `attendu` découle de la seule construction : vrai dès
   qu'un bloc « question » est placé avant tout message transféré.
   En texte brut, une signature est toujours suivie d'une citation, d'un
   transfert ou de la fin : le texte tapé juste dessous est testé plus haut. */
function construire(alea) {
  const un = liste => liste[Math.floor(alea() * liste.length)];
  const enHtml = alea() < 0.5;
  const signature = alea() < 0.7 ? un(SIGS) : "";
  const configuree = enHtml ? echapper(signature).replaceAll("\n", "<br>") : signature;
  const blocs = [], noms = [];
  let attendu = false, fini = false, citationObligatoire = false;
  const n = 1 + Math.floor(alea() * 7);
  for (let i = 0; i < n && !fini; i++) {
    let type = un(["sans", "sans", "question", "citation", "citation", "imbriquee", "signature", "transfert", "lien"]);
    if (citationObligatoire && !["citation", "imbriquee", "transfert"].includes(type)) type = un(["citation", "imbriquee"]);
    if (type === "signature" && !signature) type = "sans";
    if (type === "transfert" && alea() < 0.5) type = "citation";
    citationObligatoire = false;
    noms.push(type);
    const autre = [un(AUTRE), un(AUTRE), un(AUTRE)];
    if (type === "sans" || type === "question") {
      const t = type === "sans" ? un(SANS) : un(AVEC);
      if (type === "question") attendu = true;
      blocs.push(enHtml ? un([`<p>${echapper(t)}</p>`, `<div><span>${echapper(t)}</span></div>`, `${echapper(t)}<br>`]) : t);
    } else if (type === "lien") {
      const l = un(LIENS);
      blocs.push(enHtml ? un([`<p>Voir ${echapper(l)} ici</p>`, `<p>Voir <a href="${echapper(l)}">${echapper(l)}</a>.</p>`, `<p><a href="https://e.fr/x?"><b>Une question ?</b></a></p>`]) : `Voir ${l} ici`);
    } else if (type === "citation" || type === "imbriquee") {
      const avecAttribution = alea() < 0.7;
      if (enHtml) {
        const p = autre.map(t => `<p>${echapper(t)}</p>`);
        const dedans = type === "citation" ? p.join("") : `${p[0]}<blockquote type="cite">${p[1]}<blockquote>${p[2]}</blockquote></blockquote><p>Et là ?</p>`;
        blocs.push((avecAttribution ? `<div class="moz-cite-prefix">${ATTR}<br></div>` : "") + `<blockquote type="cite">${dedans}</blockquote>`);
      } else {
        const lignes = type === "citation" ? autre.map(t => "> " + t) : [">> " + autre[0], "> > " + autre[1], ">>> " + autre[2], "> Et là ?"];
        blocs.push((avecAttribution ? ATTR + "\n" + un(["", "\n"]) : "") + lignes.join("\n"));
      }
    } else if (type === "signature") {
      const separateur = alea() < 0.5;
      if (enHtml) blocs.push(`<div class="moz-signature">${separateur ? "-- <br>" : ""}${configuree}</div>`);
      else { blocs.push((separateur ? "-- \n" : "") + signature); citationObligatoire = true; }
    } else {
      fini = true;
      const suite = [...autre, un(AVEC)];
      if (enHtml) {
        const p = suite.map(t => `<p>${echapper(t)}</p>`).join("");
        blocs.push(un([
          `<div class="moz-forward-container"><br>-------- Message transféré --------<br>${p}</div>`,
          `<hr><div id="divRplyFwdMsg"><b>De :</b> Alice</div><div><blockquote>a</blockquote>${p}</div>`,
          `<div id="appendonsend"></div>${p}`,
          `<div class="gmail_quote"><blockquote>a</blockquote>${p}</div>`
        ]));
      } else {
        blocs.push(un(["-------- Message transféré --------", "---------- Forwarded message ---------", "-----Message d'origine-----", "-----Original Message-----", "________________________________"]) + "\n> a\n" + suite.join("\n"));
      }
    }
  }
  let corps = blocs.join(enHtml ? un(["", "\n", "<br>"]) : un(["\n", "\n\n"]));
  if (!enHtml && alea() < 0.3) corps = corps.replaceAll("\n", "\r\n");
  return { enHtml, corps, signature: configuree, attendu, noms };
}

const ESSAIS = Number(process.env.ESSAIS) || 1500;
const GRAINE = Number(process.env.GRAINE) || 20261223;
test(`essais aléatoires : ${ESSAIS} messages, graine ${GRAINE}`, () => {
  const alea = hasard(GRAINE);
  const ecarts = [], compte = { true: 0, false: 0 };
  for (let i = 0; i < ESSAIS; i++) {
    const cas = construire(alea);
    compte[cas.attendu]++;
    const obtenu = (cas.enHtml ? html : texte)(cas.corps, cas.signature);
    if (obtenu !== cas.attendu) ecarts.push({ essai: i, ...cas });
  }
  // Les deux résultats doivent être bien représentés, sinon l'essai ne prouve rien.
  assert.ok(Math.min(compte.true, compte.false) > ESSAIS / 5, JSON.stringify(compte));
  assert.equal(ecarts.length, 0, `${ecarts.length} écart(s), dont :\n${JSON.stringify(ecarts.slice(0, 5), null, 2)}`);
});
