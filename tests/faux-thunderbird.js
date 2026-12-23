"use strict";

/* Faux Thunderbird : juste assez de l'API `messenger` pour exécuter les vrais
   fichiers de l'extension. Il survit aux « rechargements » de la page
   d'arrière-plan (stockage, storage.session, alarmes, fenêtres et messages sont
   conservés). redemarrer() imite un redémarrage de Thunderbird : storage.session,
   alarmes et fenêtres sont alors perdus.

   Comportements repris du code de Thunderbird esr128 (mail/components/extensions) :
   - messages.tags.list n'existe qu'avec la permission messagesTagsList ;
   - messages.update ignore sans erreur une étiquette qui n'a pas été créée ;
   - action.setLabel accepte une chaîne vide, qui n'affiche que l'icône. */

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { JSDOM, VirtualConsole } = require("jsdom");

const DOSSIER = path.join(__dirname, "..", "attente-reponse-source");
const JOUR = 86400000;
const HEURE = 3600000;
const lire = nom => fs.readFileSync(path.join(DOSSIER, nom), "utf8");
const manifeste = JSON.parse(lire("manifest.json"));
const attendre = ms => new Promise(r => setTimeout(r, ms));
const cloner = v => (v === undefined ? undefined : structuredClone(JSON.parse(JSON.stringify(v))));

const adresse = s => {
  const m = String(s).match(/<([^>]+)>/);
  return (m ? m[1] : String(s)).trim().toLowerCase();
};

/* Correspondance d'adresse de messages.query : adresse entière, sans casse. */
const memeAdresse = (cherche, liste) => liste.some(a =>
  cherche.includes("@")
    ? adresse(a) === adresse(cherche)
    : a.toLowerCase().includes(cherche.toLowerCase()));

class Monde {
  constructor(options = {}) {
    this.stockage = cloner(options.stockage || {});
    this.session = {};
    this.pages = [];             // pages ouvertes : { w, ecouteurs }
    this.code = options.code || { lire, manifeste }; // version de l'extension
    this.alarmes = new Map();
    this.alarmesCreees = [];
    this.fenetres = new Map();
    this.fenetresCreees = [];
    this.fenetresModifiees = [];
    this.notifications = [];
    this.messages = [];
    this.etiquettes = [{ key: "$label1", tag: "Important", color: "#FF0000", ordinal: "" }];
    this.misesAJour = [];
    this.ouverts = [];
    this.requetes = [];
    this.menus = [];
    this.badge = "";
    this.couleurBadge = "";
    this.libelle = manifeste.action.default_label;
    this.infobulle = manifeste.action.default_title;
    this.console = [];
    this.reseau = [];
    this.erreurs = [];
    this.optionsOuvertes = 0;
    this.delais = {};            // délai imposé, par nom d'API
    this.pannes = {};            // nom d'API -> fonction(args) pouvant lever
    this.taillePage = options.taillePage || 100;
    this.maintenant = options.maintenant || Date.UTC(2026, 2, 12, 9, 0, 0);
    this.reel = Date.now();
    this.listes = new Map();
    this.suivant = 1;
    this.enCours = 0;
    this.hasard = 1;
    this.comptes = [{
      id: "account1", type: "imap", name: "Travail",
      identities: [{ id: "id1", email: "Moi@Exemple.fr", name: "Moi", signature: "", signatureIsPlainText: true }]
    }];
  }

  avancer(ms) { this.maintenant += ms; }
  now() { return this.maintenant + (Date.now() - this.reel); }

  ajouterMessage(m) {
    const complet = {
      id: this.suivant++,
      headerMessageId: "auto-" + this.suivant + "@exemple.fr",
      author: "Alice <alice@client.fr>",
      recipients: ["moi@exemple.fr"], ccList: [], bccList: [],
      subject: "Sujet", date: this.now(), tags: [], dossier: ["inbox"], entetes: {},
      contentType: "text/plain",
      ...m
    };
    complet.date = +complet.date;
    this.messages.push(complet);
    return complet;
  }

  vue(m) {
    return {
      id: m.id, headerMessageId: m.headerMessageId, author: m.author,
      recipients: [...m.recipients], ccList: [...m.ccList], bccList: [...m.bccList],
      subject: m.subject, date: new Date(m.date), tags: [...m.tags], external: false,
      folder: { id: "account1://" + m.dossier.join(), path: "/" + m.dossier.join(), name: m.dossier.join(), specialUse: [...m.dossier], accountId: "account1" }
    };
  }

  filtrer(q) {
    const connus = ["headerMessageId", "subject", "author", "recipients", "fromDate", "toDate",
      "messagesPerPage", "tags", "folderId", "accountId", "includeSubFolders", "autoPaginationTimeout"];
    for (const k of Object.keys(q)) if (!connus.includes(k)) throw new Error("Unexpected property " + k);
    return this.messages.filter(m => {
      if (q.headerMessageId && m.headerMessageId !== q.headerMessageId) return false;
      if (q.subject && !m.subject.includes(q.subject)) return false;   // respecte la casse
      if (q.author && !memeAdresse(q.author, [m.author])) return false;
      if (q.recipients && !memeAdresse(q.recipients, [...m.recipients, ...m.ccList, ...m.bccList])) return false;
      if (q.fromDate && m.date < +new Date(q.fromDate)) return false;
      if (q.toDate && m.date > +new Date(q.toDate)) return false;
      if (q.tags) {
        const oui = Object.entries(q.tags.tags).filter(([, v]) => v).map(([k]) => k);
        if (oui.length && !oui.some(k => m.tags.includes(k))) return false;
      }
      return true;
    });
  }

  page(restants, taille) {
    const page = restants.slice(0, taille);
    const suite = restants.slice(taille);
    let id = null;
    if (suite.length) {
      id = "liste-" + this.suivant++;
      this.listes.set(id, { suite, taille });
    }
    return { id, messages: page.map(m => this.vue(m)) };
  }

  /* Enrobe une fonction : délai asynchrone, panne éventuelle, suivi d'activité. */
  api(nom, fn) {
    return async (...args) => {
      this.enCours++;
      try {
        // Suite pseudo-aléatoire fixe : les tests sont reproductibles.
        this.hasard = (this.hasard * 16807) % 2147483647;
        await attendre(this.delais[nom] ?? this.hasard % 3);
        if (this.pannes[nom]) this.pannes[nom](...args);
        return await fn(...args);
      } finally {
        this.enCours--;
      }
    };
  }

  /* Attend que l'extension n'ait plus rien en cours. */
  async calme() {
    let tranquille = 0;
    while (tranquille < 6) {
      await attendre(1);
      tranquille = this.enCours === 0 ? tranquille + 1 : 0;
    }
  }

  /* storage.onChanged : prévient la page d'arrière-plan et les pages ouvertes. */
  prevenir(changements, zone) {
    const pages = this.pages.filter(p => !p.w.fermee).map(p => p.ecouteurs);
    for (const e of [this.ecouteurs, ...pages]) {
      for (const fn of e["storage.onChanged"] || []) fn(cloner(changements), zone);
    }
  }

  /* storage.local ou storage.session. `lireDonnees` donne l'objet qui contient
     les données ; `prefixe` sert à nommer l'API (délais et pannes). */
  zoneStockage(prefixe, zone, lireDonnees) {
    const a = (nom, fn) => this.api(prefixe + "." + nom, fn);
    return {
      get: a("get", cles => {
        const donnees = lireDonnees();
        if (cles === null || cles === undefined) return cloner(donnees);
        const defauts = typeof cles === "object" && !Array.isArray(cles) ? cles : {};
        const noms = typeof cles === "string" ? [cles] : Array.isArray(cles) ? cles : Object.keys(cles);
        const out = {};
        for (const n of noms) {
          if (n in donnees) out[n] = cloner(donnees[n]);
          else if (n in defauts) out[n] = cloner(defauts[n]);
        }
        return out;
      }),
      set: valeurs => {
        const copie = cloner(valeurs);
        return a("set", () => {
          const donnees = lireDonnees(), changements = {};
          for (const [k, v] of Object.entries(copie)) {
            changements[k] = { oldValue: donnees[k], newValue: v };
            donnees[k] = v;
          }
          this.prevenir(changements, zone);
        })();
      },
      remove: a("remove", cles => {
        const donnees = lireDonnees(), changements = {};
        for (const k of [].concat(cles)) {
          if (!(k in donnees)) continue;
          changements[k] = { oldValue: donnees[k] };
          delete donnees[k];
        }
        if (Object.keys(changements).length) this.prevenir(changements, zone);
      })
    };
  }

  creerMessenger(ecouteurs) {
    const m = this;
    const evenement = nom => ({
      addListener: fn => { (ecouteurs[nom] ||= []).push(fn); },
      removeListener: fn => { ecouteurs[nom] = (ecouteurs[nom] || []).filter(f => f !== fn); },
      hasListener: fn => (ecouteurs[nom] || []).includes(fn)
    });
    const a = (nom, fn) => m.api(nom, fn);
    const trouver = id => {
      const msg = m.messages.find(x => x.id === id);
      if (!msg) throw new Error("Message not found: " + id);
      return msg;
    };
    return {
      storage: {
        local: m.zoneStockage("storage", "local", () => m.stockage),
        session: m.zoneStockage("session", "session", () => m.session),
        onChanged: evenement("storage.onChanged")
      },
      alarms: {
        create: a("alarms.create", (nom, info) => {
          m.alarmesCreees.push(nom);
          m.alarmes.set(nom, {
            name: nom, periodInMinutes: info.periodInMinutes,
            scheduledTime: info.when ?? m.now() + (info.delayInMinutes ?? info.periodInMinutes) * 60000
          });
        }),
        get: a("alarms.get", nom => cloner(m.alarmes.get(nom))),
        getAll: a("alarms.getAll", () => cloner([...m.alarmes.values()])),
        clear: a("alarms.clear", nom => m.alarmes.delete(nom)),
        onAlarm: evenement("alarme")
      },
      accounts: { list: a("accounts.list", () => cloner(m.comptes)), get: a("accounts.get", id => cloner(m.comptes.find(c => c.id === id))) },
      identities: { get: a("identities.get", id => cloner(m.comptes.flatMap(c => c.identities).find(i => i.id === id) || null)) },
      messages: {
        query: a("messages.query", q => {
          m.requetes.push(q);
          return m.page(m.filtrer(q || {}), q.messagesPerPage || m.taillePage);
        }),
        continueList: a("messages.continueList", id => {
          const l = m.listes.get(id);
          if (!l) throw new Error("No message list for id " + id);
          m.listes.delete(id);
          return m.page(l.suite, l.taille);
        }),
        abortList: a("messages.abortList", id => { m.listes.delete(id); }),
        get: a("messages.get", id => m.vue(trouver(id))),
        getFull: a("messages.getFull", id => {
          const msg = trouver(id);
          return { contentType: "message/rfc822", headers: cloner(msg.entetes), parts: [{ contentType: msg.contentType, headers: {} }] };
        }),
        update: a("messages.update", (id, props) => {
          const msg = trouver(id);
          m.misesAJour.push({ id, ...cloner(props) });
          if (!props.tags) return;
          const connues = m.etiquettes.map(t => t.key);
          msg.tags = [
            ...msg.tags.filter(k => !connues.includes(k)),
            ...props.tags.filter(k => connues.includes(k))
          ];
        }),
        tags: {
          ...(m.code.manifeste.permissions.includes("messagesTagsList")
            && { list: a("tags.list", () => cloner(m.etiquettes)) }),
          create: a("tags.create", (key, tag, color) => {
            if (m.etiquettes.some(t => t.key === key)) throw new Error("Specified key already exists: " + key);
            if (m.etiquettes.some(t => t.tag === tag)) throw new Error("Specified tag already exists: " + tag);
            m.etiquettes.push({ key, tag, color, ordinal: "" });
          }),
          update: a("tags.update", (key, props) => {
            const t = m.etiquettes.find(x => x.key === key);
            if (!t) throw new Error("Specified key does not exist: " + key);
            Object.assign(t, props);
          })
        },
        onNewMailReceived: evenement("courrier")
      },
      messageDisplay: { open: a("messageDisplay.open", o => { m.ouverts.push(cloner(o)); return {}; }) },
      compose: { onBeforeSend: evenement("avantEnvoi"), onAfterSend: evenement("apresEnvoi") },
      notifications: {
        create: a("notifications.create", (...args) => { m.notifications.push(cloner(args)); return "n"; }),
        clear: a("notifications.clear", () => true),
        onClicked: evenement("notification")
      },
      windows: {
        create: a("windows.create", o => {
          const f = { id: 1000 + m.suivant++, type: o.type, url: o.url, state: "normal", focused: true };
          m.donnerFocus(f);
          m.fenetres.set(f.id, f); m.fenetresCreees.push(f);
          return cloner(f);
        }),
        get: a("windows.get", id => cloner(m.fenetre(id))),
        update: a("windows.update", (id, props) => {
          const f = m.fenetre(id);
          m.fenetresModifiees.push({ id, ...cloner(props) });
          if (props.state) f.state = props.state;
          if (props.focused) m.donnerFocus(f);
          return cloner(f);
        }),
        onRemoved: evenement("fenetreFermee")
      },
      menus: {
        create: (o, cb) => { m.menus.push(o); if (cb) cb(); return o.id; },
        removeAll: a("menus.removeAll", () => { m.menus = []; }),
        onClicked: evenement("menu")
      },
      action: {
        setBadgeText: a("setBadgeText", o => { m.badge = o.text; }),
        setBadgeBackgroundColor: a("setBadgeBackgroundColor", o => { m.couleurBadge = o.color; }),
        setTitle: a("setTitle", o => { m.infobulle = o.title; }),
        setLabel: a("setLabel", o => { m.libelle = o.label; })
      },
      runtime: {
        id: m.code.manifeste.browser_specific_settings.gecko.id, lastError: null,
        getURL: p => "moz-extension://abc/" + p.replace(/^\//, ""),
        getManifest: () => cloner(m.code.manifeste),
        openOptionsPage: async () => { m.optionsOuvertes++; },
        sendMessage: a("sendMessage", async msg => {
          return m.repondre(cloner(msg));
        }),
        onMessage: evenement("message"),
        onInstalled: evenement("installation"),
        onStartup: evenement("demarrage")
      }
    };
  }

  creerConsole() {
    const c = {};
    for (const n of ["log", "warn", "error", "info", "debug", "trace"]) {
      c[n] = (...args) => this.console.push(args.map(x => x instanceof Error || x?.message ? x.message + "\n" + x.stack : typeof x === "string" ? x : JSON.stringify(x)).join(" "));
    }
    return c;
  }

  creerDate() {
    const m = this;
    return class extends Date {
      constructor(...a) { if (a.length) super(...a); else super(m.now()); }
      static now() { return m.now(); }
    };
  }

  pieges() {
    const p = nom => function () { this_.reseau.push(nom); throw new Error("Requête réseau interdite : " + nom); };
    const this_ = this;
    return { fetch: p("fetch"), XMLHttpRequest: p("XMLHttpRequest"), WebSocket: p("WebSocket"), EventSource: p("EventSource") };
  }

  /* (Re)charge la page d'arrière-plan : nouvelle mémoire, mêmes données. */
  async charger({ evenement = null, details = { reason: "install" } } = {}) {
    this.ecouteurs = {};
    const dom = new JSDOM("");
    const messenger = this.creerMessenger(this.ecouteurs);
    const contexte = vm.createContext({
      messenger, browser: messenger, console: this.creerConsole(),
      DOMParser: dom.window.DOMParser, Node: dom.window.Node, NodeFilter: dom.window.NodeFilter,
      URL, URLSearchParams, setTimeout, clearTimeout, structuredClone,
      Date: this.creerDate(), ...this.pieges()
    });
    contexte.globalThis = contexte; contexte.self = contexte; contexte.window = contexte;
    for (const f of this.code.manifeste.background.scripts) {
      vm.runInContext(this.code.lire(f), contexte, { filename: path.join(DOSSIER, f) });
    }
    this.contexte = contexte;
    if (evenement) this.emettre(evenement, evenement === "installation" ? details : undefined);
    await this.calme();
    return contexte;
  }

  /* Redémarrage de Thunderbird : storage.local, menus et messages restent,
     storage.session, alarmes et fenêtres disparaissent. */
  async redemarrer() {
    this.oublierSession();
    return this.charger({ evenement: "demarrage" });
  }

  /* Mise à jour par-dessus une version précédente. */
  async mettreAJour(previousVersion, code = { lire, manifeste }) {
    this.oublierSession(); // l'ancienne version est arrêtée, ses pages sont fermées
    this.code = code;
    return this.charger({ evenement: "installation", details: { reason: "update", previousVersion } });
  }

  oublierSession() {
    this.session = {};
    this.alarmes.clear();
    this.fenetres.clear();
    for (const p of this.pages) p.w.fermee = true;
    this.pages = [];
  }

  fenetre(id) {
    const f = this.fenetres.get(id);
    if (!f) throw new Error("Invalid window ID: " + id);
    return f;
  }

  donnerFocus(fenetre) {
    for (const f of this.fenetres.values()) f.focused = false;
    fenetre.focused = true;
  }

  /* Déclenche un événement de Thunderbird, sans attendre la fin. */
  emettre(nom, ...args) {
    const resultats = (this.ecouteurs[nom] || []).map(async fn => {
      this.enCours++;
      try { return await fn(...args); }
      catch (e) { this.erreurs.push(e); throw e; }
      finally { this.enCours--; }
    });
    const tout = Promise.all(resultats);
    tout.catch(() => {});
    return tout;
  }

  async declencher(nom, ...args) {
    const r = await this.emettre(nom, ...args);
    await this.calme();
    return r;
  }

  /* Remet un message interne à l'extension. La réponse arrive par le retour
     de l'écouteur (promesse) ou par `respond` si l'écouteur renvoie true. */
  repondre(msg) {
    return new Promise((ok, non) => {
      let asynchrone = false;
      for (const fn of this.ecouteurs.message || []) {
        const r = fn(msg, { id: "ext" }, v => ok(cloner(v)));
        if (r === true) asynchrone = true;
        else if (r && typeof r.then === "function") { asynchrone = true; r.then(v => ok(cloner(v)), non); }
      }
      if (!asynchrone) ok(undefined);
    });
  }

  async commande(cmd, params = {}) {
    this.enCours++;
    try { return await this.repondre({ cmd, ...params }); } finally { this.enCours--; }
  }

  /* Envoie un message comme le ferait la fenêtre de rédaction. */
  async envoyer(o = {}) {
    const tab = { id: o.onglet || 7 };
    const details = {
      from: "Moi <moi@exemple.fr>", to: ["Alice <alice@client.fr>"], cc: [], bcc: [],
      subject: "Devis", isPlainText: true, plainTextBody: "Quand est-ce prêt ?", body: "", identityId: "id1", type: "new",
      ...o.details
    };
    const avant = await this.emettre("avantEnvoi", tab, details);
    const annule = avant.find(r => r && r.cancel);
    if (annule) return annule;
    if (o.seulementAvant) return;
    const id = o.id || "envoi-" + this.suivant++ + "@exemple.fr";
    if (o.copie !== false && !o.echec) {
      const base = { headerMessageId: id, author: details.from, recipients: [].concat(details.to), ccList: [].concat(details.cc), subject: details.subject };
      for (const dossier of o.dossiers || [["sent"]]) this.ajouterMessage({ ...base, dossier });
    }
    const info = o.echec
      ? { mode: o.mode || "sendNow", messages: [], error: "Message operation failed" }
      : o.mode === "sendLater"
        ? { mode: "sendLater", messages: [] }
        : { mode: "sendNow", messages: [], headerMessageId: id };
    const fin = this.emettre("apresEnvoi", tab, info);
    if (o.sansAttendre) return id;
    await fin;
    await this.calme();
    return id;
  }

  suivi(id) { return (this.stockage.tracked || {})[id]; }
  cles(prefixe) { return Object.keys(this.stockage).filter(k => k.startsWith(prefixe)); }
  etiquetes() { return this.messages.filter(m => m.tags.includes("attente-reponse")); }

  /* Ouvre une vraie page HTML de l'extension dans jsdom. */
  async ouvrirPage(url) {
    const nom = new URL(url, "moz-extension://abc/").pathname.replace(/^\//, "");
    const vc = new VirtualConsole();
    vc.on("jsdomError", e => this.erreurs.push(e));
    const dom = new JSDOM(this.code.lire(nom).replace(/<script src="[^"]+"><\/script>/g, ""), {
      url: url.includes("://") ? url.replace("moz-extension://abc/", "http://extension.test/") : "http://extension.test/" + url,
      runScripts: "outside-only", virtualConsole: vc
    });
    const w = dom.window;
    const ecouteurs = {};
    this.pages.push({ w, ecouteurs });
    w.messenger = this.creerMessenger(ecouteurs);
    w.HTMLElement.prototype.scrollIntoView = () => {}; // absent de jsdom
    w.console = this.creerConsole();
    w.Date = this.creerDate();
    Object.assign(w, this.pieges());
    w.fermee = false;
    w.close = () => { w.fermee = true; };
    const scripts = [...this.code.lire(nom).matchAll(/<script src="([^"]+)"/g)].map(x => x[1]);
    // Un seul bloc : const et let restent partagés entre fichiers, comme dans une vraie page.
    w.eval(scripts.map(this.code.lire).map((s, i) => i ? s.replace('"use strict";', "") : s).join("\n;\n"));
    await this.calme();
    const page = {
      w, document: w.document,
      texte: sel => w.document.querySelector(sel).textContent,
      cliquer: async sel => {
        const el = typeof sel === "string" ? w.document.querySelector(sel) : sel;
        el.click(); await this.calme();
      },
      touche: async (el, key) => {
        const ev = new w.KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
        el.dispatchEvent(ev);
        await this.calme();
        return ev;
      },
      saisir: (el, valeur) => {
        el.value = valeur;
        el.dispatchEvent(new w.Event("input", { bubbles: true }));
      },
      ligne: objet => [...w.document.querySelectorAll("li.item")]
        .find(li => li.querySelector(".subject").textContent === objet),
      bouton: (libelle, n = 0) => [...w.document.querySelectorAll("button")].filter(b => b.textContent === libelle)[n]
    };
    return page;
  }

  /* Laisse passer le délai (150 ms) des mises à jour automatiques des pages. */
  async majAutomatique() {
    await attendre(200);
    await this.calme();
  }

  /* Fermeture d'une fenêtre par l'utilisateur. */
  async fermer(id) { this.fenetres.delete(id); await this.declencher("fenetreFermee", id); }
}

async function monde(options = {}) {
  const m = new Monde(options);
  if (options.reglages) m.stockage.settings = { ...options.reglages };
  await m.charger({ evenement: options.evenement });
  return m;
}

module.exports = { Monde, monde, manifeste, lire, attendre, JOUR, HEURE, DOSSIER };
