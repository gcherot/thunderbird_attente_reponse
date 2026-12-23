"use strict";

/* ------------------------------------------------------------------
   background.js — logique principale de « Attente de réponse »
   ------------------------------------------------------------------ */

const AR_ALARM_SWEEP = "ar-sweep";
const AR_ALARM_RETAG = "ar-retag";
const AR_DAY = 86400000;
const AR_REMIND_COOLDOWN = 6 * 3600000; // ne pas re-rappeler avant 6 h
const AR_KEEP_DONE = 30 * AR_DAY;       // purge de l'historique

/* Attention : en Manifest V3, Thunderbird met ce script en veille après
   une trentaine de secondes d'inactivité et le relance au prochain
   événement, en réexécutant tout le fichier. Les variables ci-dessous ne
   vivent donc que le temps d'un réveil : tout ce qui doit durer plus
   longtemps est rangé dans messenger.storage. */
const arComposeCache = new Map();
let arIdentityEmails = null;
let arReminderOpening = null;   // évite deux ouvertures simultanées
let arReminderWindowMem = null; // repli si storage.session est indisponible
let arInitPromise = null;

function arLog(...a) { console.log("[Attente de réponse]", ...a); }
function arWarn(...a) { console.warn("[Attente de réponse]", ...a); }

/* ---------------------- Réglages et stockage ---------------------- */

async function arGetSettings() {
  const { settings } = await messenger.storage.local.get("settings");
  return Object.assign({}, AR_DEFAULTS, settings || {});
}

async function arGetTracked() {
  const { tracked } = await messenger.storage.local.get("tracked");
  return tracked || {};
}

async function arSetTracked(tracked) {
  await messenger.storage.local.set({ tracked });
}

/* ---------------------- Comptes et identités ---------------------- */

async function arGetIdentityEmails() {
  if (arIdentityEmails) return arIdentityEmails;
  const emails = new Set();
  try {
    const accounts = await messenger.accounts.list(false);
    for (const acc of accounts) {
      for (const id of acc.identities || []) {
        if (id.email) emails.add(id.email.toLowerCase());
      }
    }
  } catch (e) { arWarn("identités indisponibles", e); }
  arIdentityEmails = emails;
  return emails;
}

/* ---------------------- Étiquette ---------------------------------- */

async function arEnsureTag(settings) {
  try {
    const tags = await messenger.messages.tags.list();
    const existing = tags.find(t => t.key === settings.tagKey);
    if (!existing) {
      await messenger.messages.tags.create(
        settings.tagKey, settings.tagName, settings.tagColor
      );
    } else if (existing.tag !== settings.tagName || existing.color !== settings.tagColor) {
      await messenger.messages.tags.update(settings.tagKey, {
        tag: settings.tagName,
        color: settings.tagColor
      });
    }
  } catch (e) {
    arWarn("impossible de créer ou mettre à jour l'étiquette", e);
  }
  return settings.tagKey;
}

async function arFindMessage(headerMessageId) {
  try {
    const list = await messenger.messages.query({ headerMessageId });
    const msgs = (list && list.messages) || [];
    return msgs[0] || null;
  } catch (e) {
    arWarn("recherche du message échouée", headerMessageId, e);
    return null;
  }
}

async function arApplyTag(headerMessageId, on, settings) {
  const msg = await arFindMessage(headerMessageId);
  if (!msg) return false;
  try {
    const current = new Set(msg.tags || []);
    if (on) current.add(settings.tagKey); else current.delete(settings.tagKey);
    await messenger.messages.update(msg.id, { tags: Array.from(current) });
    return true;
  } catch (e) {
    arWarn("mise à jour de l'étiquette échouée", e);
    return false;
  }
}

/* ---------------------- Suivi d'un message ------------------------- */

async function arTrack(headerMessageId, info, settings) {
  if (!headerMessageId) return;
  const tracked = await arGetTracked();
  const now = Date.now();

  const entry = tracked[headerMessageId] || {};
  tracked[headerMessageId] = Object.assign(entry, {
    headerMessageId,
    subject: info.subject || entry.subject || "(sans objet)",
    recipients: (info.recipients && info.recipients.length)
      ? info.recipients
      : (entry.recipients || []),
    sentAt: entry.sentAt || info.sentAt || now,
    dueAt: now + settings.delayDays * AR_DAY,
    state: "waiting",
    tagged: false,
    snoozedUntil: 0,
    lastRemindedAt: 0,
    lastScanAt: 0
  });

  await arSetTracked(tracked);
  await arEnsureTag(settings);
  await arRetagPending();
  await arUpdateBadge();
}

async function arUntrack(headerMessageId, removeTag = true) {
  const settings = await arGetSettings();
  const tracked = await arGetTracked();
  if (!tracked[headerMessageId]) return;
  if (removeTag) await arApplyTag(headerMessageId, false, settings);
  delete tracked[headerMessageId];
  await arSetTracked(tracked);
  await arUpdateBadge();
}

async function arMarkDone(headerMessageId, reason) {
  const settings = await arGetSettings();
  const tracked = await arGetTracked();
  const entry = tracked[headerMessageId];
  if (!entry || entry.state === "done") return;
  await arApplyTag(headerMessageId, false, settings);
  entry.state = "done";
  entry.doneAt = Date.now();
  entry.doneReason = reason || "reply";
  await arSetTracked(tracked);
  await arUpdateBadge();
  arLog("réponse détectée :", entry.subject);
}

/* La copie dans « Envoyés » n'est pas toujours disponible tout de
   suite (comptes IMAP). On réessaie tant qu'il reste des messages
   suivis non étiquetés. */
async function arRetagPending() {
  const settings = await arGetSettings();
  const tracked = await arGetTracked();
  let remaining = 0;
  let changed = false;

  for (const entry of Object.values(tracked)) {
    if (entry.state !== "waiting" || entry.tagged) continue;
    const ok = await arApplyTag(entry.headerMessageId, true, settings);
    if (ok) { entry.tagged = true; changed = true; }
    else if (Date.now() - entry.sentAt < 2 * 3600000) remaining++;
    else { entry.tagged = true; changed = true; } // on renonce après 2 h
  }
  if (changed) await arSetTracked(tracked);

  if (remaining > 0) {
    if (!(await messenger.alarms.get(AR_ALARM_RETAG))) {
      await messenger.alarms.create(AR_ALARM_RETAG, { periodInMinutes: 1 });
    }
  } else {
    await messenger.alarms.clear(AR_ALARM_RETAG);
  }
}

/* Crée le minuteur de vérification s'il manque, sans jamais relancer un
   minuteur en cours. Ce fichier étant réexécuté à chaque réveil, la 1.0
   relançait le minuteur à chaque fois et le faisait sonner toutes les
   minutes au lieu de l'intervalle réglé. */
async function arEnsureSweepAlarm(settings) {
  const period = Math.max(1, settings.checkIntervalMinutes);
  const existing = await messenger.alarms.get(AR_ALARM_SWEEP);
  if (existing && existing.periodInMinutes === period) return;
  await messenger.alarms.create(AR_ALARM_SWEEP, {
    delayInMinutes: 1,
    periodInMinutes: period
  });
}

/* ---------------------- Détection des réponses --------------------- */

async function arReferencesOf(messageId) {
  try {
    const full = await messenger.messages.getFull(messageId);
    const h = (full && full.headers) || {};
    return []
      .concat(h["in-reply-to"] || [], h["references"] || [])
      .join(" ");
  } catch (e) {
    return "";
  }
}

async function arIsReplyTo(msg, entry, settings, mine) {
  if (msg.headerMessageId === entry.headerMessageId) return false;
  const author = arExtractEmail(msg.author);
  if (mine.has(author)) return false; // c'est encore moi qui écris

  const base = arNormalizeSubject(entry.subject);
  const sameSubject = base !== "" && arNormalizeSubject(msg.subject) === base;
  const fromRecipient = (entry.recipients || []).includes(author);
  if (!sameSubject && !fromRecipient) return false;

  // Preuve certaine : les en-têtes de conversation citent notre message.
  // On ne lit le message complet que si la piste est déjà plausible,
  // pour éviter de télécharger inutilement des messages IMAP.
  const refs = await arReferencesOf(msg.id);
  if (refs && refs.includes(entry.headerMessageId)) return true;

  // Repli pour les logiciels qui n'envoient pas ces en-têtes.
  return settings.looseReplyMatch && sameSubject && fromRecipient;
}

/* Messages qui viennent d'arriver */
async function arCheckIncoming(messages) {
  const settings = await arGetSettings();
  const tracked = await arGetTracked();
  const waiting = Object.values(tracked).filter(e => e.state === "waiting");
  if (!waiting.length) return;
  const mine = await arGetIdentityEmails();

  for (const msg of messages.slice(0, 100)) {
    for (const entry of waiting) {
      if (entry.state !== "waiting") continue;
      if (msg.date && new Date(msg.date).getTime() < entry.sentAt - 60000) continue;
      if (await arIsReplyTo(msg, entry, settings, mine)) {
        entry.state = "done";
        await arMarkDone(entry.headerMessageId, "reply");
      }
    }
  }
}

/* Recherche rétrospective, pour les réponses arrivées pendant que
   Thunderbird était fermé ou synchronisées depuis un autre appareil. */
async function arLookForReply(entry, settings, mine) {
  const base = arNormalizeSubject(entry.subject);
  const queries = [];

  if (base) {
    queries.push({
      fromDate: new Date(entry.sentAt - 60000),
      subject: base
    });
  }
  const firstRecipient = (entry.recipients || [])[0];
  if (firstRecipient) {
    queries.push({
      fromDate: new Date(entry.sentAt - 60000),
      author: firstRecipient
    });
  }

  for (const q of queries) {
    let candidates = [];
    try {
      const list = await messenger.messages.query(q);
      candidates = (list && list.messages) || [];
    } catch (e) { continue; }

    for (const msg of candidates.slice(0, 25)) {
      if (await arIsReplyTo(msg, entry, settings, mine)) return true;
    }
  }
  return false;
}

/* ---------------------- Balayage périodique ------------------------ */

async function arSweep(force = false) {
  arIdentityEmails = null; // le cache peut être périmé (nouveau compte)
  const settings = await arGetSettings();
  const tracked = await arGetTracked();
  const now = Date.now();
  const mine = await arGetIdentityEmails();
  let changed = false;

  // 1. Chercher des réponses passées inaperçues
  for (const entry of Object.values(tracked)) {
    if (entry.state !== "waiting") continue;
    if (!force && now - (entry.lastScanAt || 0) < 3600000) continue;
    entry.lastScanAt = now;
    changed = true;
    if (await arLookForReply(entry, settings, mine)) {
      await arApplyTag(entry.headerMessageId, false, settings);
      entry.state = "done";
      entry.doneAt = now;
      entry.doneReason = "reply";
    }
  }

  // 2. Purger l'historique
  for (const [key, entry] of Object.entries(tracked)) {
    if (entry.state === "done" && now - (entry.doneAt || 0) > AR_KEEP_DONE) {
      delete tracked[key];
      changed = true;
    }
  }
  if (changed) await arSetTracked(tracked);

  // 3. Rappeler les messages échus
  const fresh = await arGetTracked();
  const due = Object.values(fresh).filter(e =>
    e.state === "waiting" &&
    arPlannedAt(e) <= now &&
    now - (e.lastRemindedAt || 0) > AR_REMIND_COOLDOWN
  );
  if (due.length) await arShowReminder(due, settings);

  // 4. Oublier les confirmations restées sans réponse depuis un jour
  const { pendingConfirms } = await messenger.storage.local.get("pendingConfirms");
  if (pendingConfirms) {
    let purged = false;
    for (const [key, p] of Object.entries(pendingConfirms)) {
      if (now - (p.at || 0) > AR_DAY) { delete pendingConfirms[key]; purged = true; }
    }
    if (purged) await messenger.storage.local.set({ pendingConfirms });
  }

  await arRetagPending();
  await arUpdateBadge();
}

/* ---------------------- Rappel ------------------------------------- */

async function arShowReminder(due, settings) {
  const tracked = await arGetTracked();
  const now = Date.now();
  for (const e of due) {
    if (tracked[e.headerMessageId]) tracked[e.headerMessageId].lastRemindedAt = now;
  }
  await arSetTracked(tracked);

  if (settings.reminderMode === "notification") {
    const titre = due.length === 1
      ? "1 message sans réponse"
      : due.length + " messages sans réponse";
    try {
      await messenger.notifications.create("ar-due", {
        type: "basic",
        title: titre,
        message: due.slice(0, 3).map(e => "• " + e.subject).join("\n"),
        iconUrl: messenger.runtime.getURL("icons/icon-64.png")
      });
    } catch (e) { arWarn("notification impossible", e); }
    return;
  }

  await arOpenReminderWindow();
}

/* L'identifiant de la fenêtre de rappel est rangé dans storage.session :
   il survit à la mise en veille du script (la 1.0 le gardait en mémoire,
   le perdait, et ouvrait donc une nouvelle fenêtre à chaque rappel), et
   il s'efface à la fermeture de Thunderbird, où il n'a plus de sens. */
async function arGetReminderWindowId() {
  try {
    const { reminderWindowId } = await messenger.storage.session.get("reminderWindowId");
    return typeof reminderWindowId === "number" ? reminderWindowId : null;
  } catch (e) {
    return arReminderWindowMem;
  }
}

async function arSetReminderWindowId(id) {
  arReminderWindowMem = id;
  try {
    if (id === null) await messenger.storage.session.remove("reminderWindowId");
    else await messenger.storage.session.set({ reminderWindowId: id });
  } catch (e) { /* repli en mémoire */ }
}

async function arFindReminderWindow() {
  const id = await arGetReminderWindowId();
  if (id === null) return null;
  try {
    return await messenger.windows.get(id);
  } catch (e) {
    await arSetReminderWindowId(null); // fermée entre-temps
    return null;
  }
}

/* Ouvre la fenêtre de rappel, ou ramène au premier plan celle qui est
   déjà ouverte. Elle ne se ferme jamais d'elle-même : elle se met à jour
   toute seule quand la liste change (voir ui.js). */
function arOpenReminderWindow() {
  if (!arReminderOpening) {
    arReminderOpening = (async () => {
      const existing = await arFindReminderWindow();
      if (existing) {
        const update = { focused: true };
        if (existing.state === "minimized") update.state = "normal";
        try { await messenger.windows.update(existing.id, update); }
        catch (e) { arWarn("impossible de ramener le rappel", e); }
        return;
      }
      try {
        const win = await messenger.windows.create({
          url: "reminder.html",
          type: "popup",
          width: 620,
          height: 540
        });
        await arSetReminderWindowId(win.id);
      } catch (e) { arWarn("ouverture du rappel impossible", e); }
    })().finally(() => { arReminderOpening = null; });
  }
  return arReminderOpening;
}

messenger.windows.onRemoved.addListener(async (id) => {
  if (id === await arGetReminderWindowId()) await arSetReminderWindowId(null);
});

messenger.notifications.onClicked.addListener(id => {
  if (id === "ar-due") arOpenReminderWindow();
});

/* ---------------------- Pastille du bouton ------------------------- */

/* Texte affiché à côté de l'icône. Thunderbird affiche le titre comme
   libellé tant qu'aucun libellé n'est défini : en 1.0, la phrase longue
   du titre s'affichait donc dans la barre d'outils. Le libellé est
   maintenant court, et la phrase complète ne sert plus que d'infobulle.
   Sans message suivi, le libellé est vide : seule l'icône reste. */
function arButtonLabel(waiting, overdue) {
  if (!waiting) return "";
  return arPlural(waiting, "suivi", "suivis") + ", " + arPlural(overdue, "échu", "échus");
}

function arButtonTitle(waiting, overdue) {
  if (!waiting) return "Attente de réponse : aucun message suivi";
  return "Attente de réponse : " +
    arPlural(waiting, "message suivi", "messages suivis") + ", " +
    (overdue ? "dont " + arPlural(overdue, "échu", "échus") : "aucun échu");
}

async function arUpdateBadge() {
  const tracked = await arGetTracked();
  const now = Date.now();
  const waiting = Object.values(tracked).filter(e => e.state === "waiting");
  const overdue = waiting.filter(e => arPlannedAt(e) <= now).length;

  try {
    await messenger.action.setBadgeText({
      text: waiting.length ? String(waiting.length) : ""
    });
    await messenger.action.setBadgeBackgroundColor({
      color: overdue ? "#C0392B" : "#5B7B9A"
    });
    await messenger.action.setTitle({ title: arButtonTitle(waiting.length, overdue) });
  } catch (e) { /* le bouton peut ne pas être présent */ }
  try {
    await messenger.action.setLabel({ label: arButtonLabel(waiting.length, overdue) });
  } catch (e) { /* libellé indisponible : l'infobulle reste correcte */ }
}

/* ---------------------- Envoi de messages -------------------------- */

function arRecipientsFromCompose(details) {
  const out = [];
  for (const field of ["to", "cc"]) {
    let value = details[field];
    if (!value) continue;
    if (!Array.isArray(value)) value = [value];
    for (const r of value) {
      if (typeof r === "string") out.push(arExtractEmail(r));
    }
  }
  return out.filter(Boolean);
}

messenger.compose.onBeforeSend.addListener(async (tab, details) => {
  try {
    const settings = await arGetSettings();
    let signature = "";
    try {
      if (details.identityId) {
        const identity = await messenger.identities.get(details.identityId);
        signature = (identity && identity.signature) || "";
      }
    } catch (e) { /* propriété absente selon les versions */ }

    const result = arAnalyzeCompose(details, settings, signature);
    const info = {
      hasQuestion: result.hasQuestion,
      subject: details.subject || "",
      recipients: arRecipientsFromCompose(details)
    };
    arComposeCache.set(tab.id, info);
    await messenger.storage.local.set({ ["compose:" + tab.id]: info });
  } catch (e) {
    arWarn("analyse avant envoi échouée", e);
  }
  return {};
});

messenger.compose.onAfterSend.addListener(async (tab, sendInfo) => {
  try {
    if (!sendInfo || sendInfo.error) return;
    const headerMessageId = sendInfo.headerMessageId;
    if (!headerMessageId) return; // « Envoyer plus tard » : rien à suivre encore

    const key = "compose:" + tab.id;
    const stored = (await messenger.storage.local.get(key))[key];
    await messenger.storage.local.remove(key);
    const info = arComposeCache.get(tab.id) || stored;
    arComposeCache.delete(tab.id);
    if (!info || !info.hasQuestion) return;

    // Compléter les destinataires depuis la copie enregistrée
    const copies = sendInfo.messages || [];
    if (copies.length) {
      const c = copies[0];
      const rcpt = []
        .concat(c.recipients || [], c.ccList || [])
        .map(arExtractEmail)
        .filter(Boolean);
      if (rcpt.length) info.recipients = rcpt;
      if (!info.subject) info.subject = c.subject || "";
    }

    const settings = await arGetSettings();
    if (settings.confirmBeforeTracking) {
      // Une entrée par message : en 1.0, une case unique faisait que deux
      // envois rapprochés se marchaient dessus et que le premier était perdu.
      const { pendingConfirms } = await messenger.storage.local.get("pendingConfirms");
      const pending = pendingConfirms || {};
      pending[headerMessageId] = { headerMessageId, info, at: Date.now() };
      await messenger.storage.local.set({ pendingConfirms: pending });
      await messenger.windows.create({
        url: "confirm.html?id=" + encodeURIComponent(headerMessageId),
        type: "popup",
        width: 460,
        height: 260
      });
      return;
    }
    await arTrack(headerMessageId, info, settings);
    arLog("suivi ouvert :", info.subject);
  } catch (e) {
    arWarn("traitement après envoi échoué", e);
  }
});

/* ---------------------- Nouveaux messages -------------------------- */

messenger.messages.onNewMailReceived.addListener(async (folder, messageList) => {
  try {
    const messages = (messageList && messageList.messages) || [];
    if (messages.length) await arCheckIncoming(messages);
  } catch (e) {
    arWarn("analyse du courrier entrant échouée", e);
  }
});

/* ---------------------- Menu contextuel ---------------------------- */

async function arCreateMenus() {
  try {
    await messenger.menus.removeAll();
    messenger.menus.create({
      id: "ar-track",
      title: "Suivre la réponse à ce message",
      contexts: ["message_list"]
    });
    messenger.menus.create({
      id: "ar-untrack",
      title: "Ne plus suivre ce message",
      contexts: ["message_list"]
    });
  } catch (e) { arWarn("menus indisponibles", e); }
}

messenger.menus.onClicked.addListener(async (info) => {
  const messages = (info.selectedMessages && info.selectedMessages.messages) || [];
  if (!messages.length) return;
  const settings = await arGetSettings();

  for (const msg of messages.slice(0, 20)) {
    if (!msg.headerMessageId) continue;
    if (info.menuItemId === "ar-track") {
      await arTrack(msg.headerMessageId, {
        subject: msg.subject || "",
        recipients: [].concat(msg.recipients || [], msg.ccList || [])
          .map(arExtractEmail).filter(Boolean),
        sentAt: msg.date ? new Date(msg.date).getTime() : Date.now()
      }, settings);
    } else if (info.menuItemId === "ar-untrack") {
      await arUntrack(msg.headerMessageId, true);
    }
  }
});

/* ---------------------- Messages internes -------------------------- */

messenger.runtime.onMessage.addListener((msg, sender, respond) => {
  (async () => {
    const settings = await arGetSettings();
    switch (msg && msg.cmd) {
      case "getState": {
        const tracked = await arGetTracked();
        respond({ tracked, settings, now: Date.now() });
        break;
      }
      case "snooze": {
        // msg.id pour un message, msg.ids pour « Tout reporter »
        const ids = Array.isArray(msg.ids) ? msg.ids : [msg.id];
        const days = arParseDays(msg.days)
          || arParseDays(settings.snoozeDays)
          || AR_DEFAULTS.snoozeDays;
        const tracked = await arGetTracked();
        const now = Date.now();
        let count = 0;
        for (const id of ids) {
          const e = tracked[id];
          if (!e || e.state !== "waiting") continue;
          e.snoozedUntil = arSnoozeTarget(e, days, now);
          e.lastRemindedAt = now;
          count++;
        }
        if (count) await arSetTracked(tracked);
        await arUpdateBadge();
        respond({ ok: count > 0, count, days });
        break;
      }
      case "untrack":
        await arUntrack(msg.id, true);
        respond({ ok: true });
        break;
      case "markDone":
        await arMarkDone(msg.id, "manual");
        respond({ ok: true });
        break;
      case "open": {
        const found = await arFindMessage(msg.id);
        if (found) {
          try { await messenger.messageDisplay.open({ messageId: found.id }); }
          catch (e) { arWarn("ouverture impossible", e); }
        }
        respond({ ok: !!found });
        break;
      }
      case "sweep":
        await arSweep(true);
        respond({ ok: true });
        break;
      case "getPendingConfirm": {
        const { pendingConfirms } = await messenger.storage.local.get("pendingConfirms");
        respond({ pending: (pendingConfirms || {})[msg.id] || null });
        break;
      }
      case "confirmTracking": {
        const { pendingConfirms } = await messenger.storage.local.get("pendingConfirms");
        const pending = pendingConfirms || {};
        const entry = pending[msg.id];
        delete pending[msg.id];
        await messenger.storage.local.set({ pendingConfirms: pending });
        if (msg.accept && entry) {
          await arTrack(entry.headerMessageId, entry.info, settings);
        }
        respond({ ok: !!entry });
        break;
      }
      case "saveSettings": {
        await messenger.storage.local.set({
          settings: Object.assign({}, AR_DEFAULTS, msg.settings || {})
        });
        const fresh = await arGetSettings();
        await arEnsureTag(fresh);
        await arEnsureSweepAlarm(fresh); // recréé seulement si l'intervalle change
        await arUpdateBadge();
        respond({ ok: true });
        break;
      }
      default:
        respond({ ok: false });
    }
  })().catch(e => { arWarn("commande échouée", e); respond({ ok: false }); });
  return true;
});

/* ---------------------- Démarrage ---------------------------------- */

messenger.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === AR_ALARM_SWEEP) await arSweep(false);
  else if (alarm.name === AR_ALARM_RETAG) await arRetagPending();
});

/* Exécuté à chaque réveil du script : chaque étape doit donc pouvoir
   être répétée sans effet de bord (en particulier, ne pas relancer le
   minuteur). */
async function arInit() {
  const settings = await arGetSettings();
  await arEnsureTag(settings);
  await arCreateMenus();
  await arEnsureSweepAlarm(settings);
  await arUpdateBadge();
}

function arInitOnce() {
  if (!arInitPromise) {
    arInitPromise = arInit().catch(e => arWarn("initialisation échouée", e));
  }
  return arInitPromise;
}

messenger.runtime.onInstalled.addListener(() => arInitOnce());
messenger.runtime.onStartup.addListener(() => arInitOnce());
arInitOnce();
