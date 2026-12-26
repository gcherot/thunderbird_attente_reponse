"use strict";

/* ------------------------------------------------------------------
   background.js — main logic of "Attente de réponse"

   Overview (code comments are in French, as is the interface):
   1. compose.onBeforeSend: analyzer.js looks for a question in the
      text typed by the user. The message is never modified.
   2. compose.onAfterSend: if there is one, the message is added to the
      "tracked" list and tagged in the Sent folder.
   3. messages.onNewMailReceived and a periodic alarm: look for replies.
      When a reply is found, the tag is removed.
   4. The same alarm shows a reminder for messages without a reply.
      There is only one reminder window; it can snooze a message.
   5. The toolbar button shows how many messages are tracked and overdue.

   Permissions:
   - accountsRead:      user's own addresses, to ignore their own messages;
                        recognise the Sent folder; read the signature, to skip it
   - messagesRead:      find sent messages, read headers of replies
   - messagesUpdate:    set or remove the tag on a sent message
   - messagesTags:      create the tag
   - messagesTagsList:  check whether the tag already exists
   - compose:           read the message when it is sent (read only)
   - storage:           settings, list of tracked messages and number of
                        the reminder window, local only
   - alarms:            periodic check
   - notifications:     optional form of the reminder
   - menus:             "track / stop tracking" in the message list

   No network request is made: the extension sends no data anywhere.
   Thunderbird itself may sync the tag with the mail server.
   ------------------------------------------------------------------ */

const AR_ALARM_SWEEP = "ar-sweep";
const AR_ALARM_RETAG = "ar-retag";
const AR_REMIND_COOLDOWN = 6 * 3600000; // ne pas re-rappeler avant 6 h
const AR_RETAG_TIMEOUT = 2 * 3600000;   // renoncer à étiqueter après 2 h
const AR_SCAN_COOLDOWN = 3600000;       // une recherche par message et par heure
const AR_SCAN_MARGIN = 2 * AR_DAY;      // chevauchement entre deux recherches
const AR_KEEP_DONE = 30 * AR_DAY;       // purge de l'historique
const AR_KEEP_PENDING = AR_DAY;         // purge des données d'envoi inutilisées

const arReplyHeaders = new Map(); // en-têtes déjà lus, par numéro de message
let arReminderOpening = null;     // ouverture du rappel en cours
let arIdentityEmails = null;

function arWarn(...a) { console.warn("[Attente de réponse]", ...a); }

/* ---------------------- Réglages et stockage ---------------------- */

async function arGetSettings() {
  const { settings } = await messenger.storage.local.get("settings");
  const merged = Object.assign({}, AR_DEFAULTS, settings || {});
  merged.snoozeDays = arParseDays(merged.snoozeDays) || AR_DEFAULTS.snoozeDays;
  return merged;
}

async function arGetTracked() {
  const { tracked } = await messenger.storage.local.get("tracked");
  return tracked || {};
}

/* Seule fonction qui modifie la liste des messages suivis.
   Les modifications passent l'une après l'autre et relisent la liste
   juste avant d'écrire : deux événements simultanés ne peuvent donc pas
   s'écraser. `change` doit être synchrone ; les opérations lentes
   (recherche de messages, étiquettes) se font en dehors. */
let arUpdateQueue = Promise.resolve();

function arUpdateTracked(change) {
  const update = arUpdateQueue.then(async () => {
    const tracked = await arGetTracked();
    const result = change(tracked);
    await messenger.storage.local.set({ tracked });
    return result;
  });
  arUpdateQueue = update.catch(() => {}); // un échec ne bloque pas la suite
  return update;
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

/* Tous les messages d'une recherche : Thunderbird les donne par pages. */
async function arQueryMessages(query) {
  const messages = [];
  try {
    let page = await messenger.messages.query(query);
    messages.push(...page.messages);
    while (page.id) {
      page = await messenger.messages.continueList(page.id);
      messages.push(...page.messages);
    }
  } catch (e) {
    arWarn("recherche de messages échouée", e);
  }
  return messages;
}

/* Un message peut exister en plusieurs copies (message envoyé à soi-même,
   liste de diffusion) : préférer celle du dossier « Envoyés ». */
function arPickSentCopy(copies) {
  const isSent = msg => msg.folder?.specialUse?.includes("sent");
  return copies.find(isSent) || copies[0] || null;
}

/* Pose l'étiquette sur la copie envoyée, ou la retire de toutes les
   copies qui la portent. Renvoie false si le message est introuvable. */
async function arApplyTag(headerMessageId, on, settings) {
  const copies = await arQueryMessages({ headerMessageId });
  if (!copies.length) return false;
  const targets = on
    ? [arPickSentCopy(copies)]
    : copies.filter(msg => (msg.tags || []).includes(settings.tagKey));
  try {
    for (const msg of targets) {
      const tags = new Set(msg.tags || []);
      if (on) tags.add(settings.tagKey); else tags.delete(settings.tagKey);
      await messenger.messages.update(msg.id, { tags: Array.from(tags) });
    }
    return true;
  } catch (e) {
    arWarn("mise à jour de l'étiquette échouée", e);
    return false;
  }
}

/* ---------------------- Suivi d'un message ------------------------- */

async function arTrack(headerMessageId, info, settings) {
  if (!headerMessageId) return;
  const now = Date.now();

  await arUpdateTracked(tracked => {
    const previous = tracked[headerMessageId] || {};
    tracked[headerMessageId] = {
      headerMessageId,
      subject: info.subject || previous.subject || "(sans objet)",
      recipients: (info.recipients && info.recipients.length)
        ? info.recipients
        : (previous.recipients || []),
      sentAt: previous.sentAt || info.sentAt || now,
      trackedAt: now,
      dueAt: now + settings.delayDays * AR_DAY,
      state: "waiting",
      tagged: false,
      snoozedUntil: 0,
      lastRemindedAt: 0,
      lastScanAt: 0
    };
  });

  await arEnsureTag(settings);
  await arRetagPending();
  await arUpdateBadge();
}

async function arUntrack(headerMessageId) {
  const existed = await arUpdateTracked(tracked => {
    const found = headerMessageId in tracked;
    delete tracked[headerMessageId];
    return found;
  });
  if (!existed) return;
  await arApplyTag(headerMessageId, false, await arGetSettings());
  await arUpdateBadge();
}

/* Clôt un suivi : réponse détectée, ou « Réponse reçue » cliqué. */
async function arMarkDone(headerMessageId) {
  const closed = await arUpdateTracked(tracked => {
    const entry = tracked[headerMessageId];
    if (!entry || entry.state === "done") return false;
    entry.state = "done";
    entry.doneAt = Date.now();
    return true;
  });
  if (!closed) return;
  await arApplyTag(headerMessageId, false, await arGetSettings());
  await arUpdateBadge();
}

/* Reporte le rappel de chaque message de la liste `ids`. Renvoie le
   nombre de messages reportés. */
async function arSnooze(ids, days) {
  const count = await arUpdateTracked(tracked => {
    const now = Date.now();
    const entries = ids.map(id => tracked[id]).filter(e => e && e.state === "waiting");
    for (const entry of entries) {
      entry.snoozedUntil = arSnoozeTarget(entry, days, now);
      entry.lastRemindedAt = now;
    }
    return entries.length;
  });
  await arUpdateBadge();
  return count;
}

/* Ajoute les suivis lus dans un fichier. Un message déjà présent, en
   attente ou clos, n'est pas modifié. Renvoie le nombre d'ajouts. */
function arAddImported(entries) {
  return arUpdateTracked(tracked => {
    const added = entries.filter(e => !Object.hasOwn(tracked, e.headerMessageId));
    for (const entry of added) tracked[entry.headerMessageId] = entry;
    return added.length;
  });
}

function arNeedsTag(entry) {
  return entry.state === "waiting" && !entry.tagged;
}

/* La copie dans « Envoyés » n'est pas toujours disponible tout de
   suite (comptes IMAP). On réessaie tant qu'il reste des messages
   suivis non étiquetés. */
async function arRetagPending() {
  const settings = await arGetSettings();
  const pending = Object.values(await arGetTracked()).filter(arNeedsTag);

  for (const { headerMessageId, sentAt, trackedAt, importedAt } of pending) {
    const applied = await arApplyTag(headerMessageId, true, settings);
    const since = importedAt || trackedAt || sentAt;
    const giveUp = Date.now() - since >= AR_RETAG_TIMEOUT;
    if (!applied && !giveUp) continue;

    const stillWaiting = await arUpdateTracked(tracked => {
      const entry = tracked[headerMessageId];
      if (!entry || entry.state !== "waiting") return false;
      entry.tagged = true;
      return true;
    });
    // Le suivi a été clos pendant l'étiquetage : ne pas laisser l'étiquette.
    if (applied && !stillWaiting) await arApplyTag(headerMessageId, false, settings);
  }

  // Relire la liste : un autre message a pu s'ajouter entre-temps.
  if (Object.values(await arGetTracked()).some(arNeedsTag)) {
    await arEnsureAlarm(AR_ALARM_RETAG, 1);
  } else {
    await messenger.alarms.clear(AR_ALARM_RETAG);
  }
}

/* Crée une alarme, sauf si elle existe déjà avec la même période : la
   recréer ferait repartir son délai de zéro. */
async function arEnsureAlarm(name, periodInMinutes) {
  const existing = await messenger.alarms.get(name);
  if (existing && existing.periodInMinutes === periodInMinutes) return;
  await messenger.alarms.create(name, { delayInMinutes: 1, periodInMinutes });
}

/* ---------------------- Détection des réponses --------------------- */

/* En-têtes utiles d'un message reçu : identifiants cités, et indication
   qu'il s'agit d'un envoi automatique (absence, accusé de lecture). */
async function arReadReplyHeaders(messageId) {
  if (arReplyHeaders.has(messageId)) return arReplyHeaders.get(messageId);
  try {
    const full = await messenger.messages.getFull(messageId);
    const headers = (full && full.headers) || {};
    const read = name => [].concat(headers[name] || []).join(" ").trim();

    const autoSubmitted = read("auto-submitted");
    const result = {
      references: read("in-reply-to") + " " + read("references"),
      automatic: (autoSubmitted !== "" && !/^no\b/i.test(autoSubmitted)) ||
        /^multipart\/report\b/i.test(read("content-type"))
    };
    arReplyHeaders.set(messageId, result);
    return result;
  } catch (e) {
    return { references: "", automatic: false };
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
  const { references, automatic } = await arReadReplyHeaders(msg.id);
  if (automatic) return false;
  if (references.includes(entry.headerMessageId)) return true;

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
        entry.state = "done"; // copie locale : ne plus tester ce suivi ici
        await arMarkDone(entry.headerMessageId);
      }
    }
  }
}

/* Recherche rétrospective, pour les réponses arrivées pendant que
   Thunderbird était fermé ou synchronisées depuis un autre appareil.
   `since` : date à partir de laquelle parcourir les autres messages des
   destinataires. Ceux qui ont le même objet sont toujours tous relus. */
async function arLookForReply(entry, settings, mine, since = 0) {
  const sentAt = entry.sentAt - 60000;
  const queries = [];

  const subject = arStripReplyPrefix(entry.subject);
  if (subject) queries.push({ fromDate: new Date(sentAt), subject });
  for (const author of new Set(entry.recipients || [])) {
    if (mine.has(author)) continue;
    queries.push({ fromDate: new Date(Math.max(sentAt, since)), author });
  }

  const seen = new Set(); // un même message peut répondre à plusieurs recherches
  for (const query of queries) {
    for (const msg of await arQueryMessages(query)) {
      const id = msg.headerMessageId || msg.id;
      if (seen.has(id)) continue;
      seen.add(id);
      if (await arIsReplyTo(msg, entry, settings, mine)) return true;
    }
  }
  return false;
}

/* ---------------------- Balayage périodique ------------------------ */

async function arSweep(force = false) {
  arIdentityEmails = null; // le cache peut être périmé (nouveau compte)
  const settings = await arGetSettings();
  await arCloseAnswered(settings, force);
  await arPurgeHistory();
  await arPurgePending(AR_KEEP_PENDING);
  await arRemindOverdue(settings);
  await arRetagPending();
  await arUpdateBadge();
}

/* Chercher des réponses passées inaperçues */
async function arCloseAnswered(settings, force) {
  const mine = await arGetIdentityEmails();
  const now = Date.now();
  const toScan = Object.values(await arGetTracked()).filter(e =>
    e.state === "waiting" &&
    (force || now - (e.lastScanAt || 0) >= AR_SCAN_COOLDOWN)
  );

  for (const entry of toScan) {
    // Les messages plus anciens ont été lus lors d'une recherche précédente,
    // sauf si l'utilisateur demande une vérification complète.
    const since = force ? 0 : (entry.lastScanAt || 0) - AR_SCAN_MARGIN;
    if (await arLookForReply(entry, settings, mine, since)) {
      await arMarkDone(entry.headerMessageId);
      continue;
    }
    await arUpdateTracked(tracked => {
      const current = tracked[entry.headerMessageId];
      if (current) current.lastScanAt = now;
    });
  }
}

/* Effacer les suivis clos depuis longtemps */
async function arPurgeHistory() {
  const now = Date.now();
  await arUpdateTracked(tracked => {
    for (const [id, entry] of Object.entries(tracked)) {
      if (entry.state === "done" && now - (entry.doneAt || 0) > AR_KEEP_DONE) {
        delete tracked[id];
      }
    }
  });
}

/* Effacer les données d'un envoi resté sans suite (envoi annulé ou
   interrompu, confirmation fermée sans réponse) depuis plus de `maxAge`
   millisecondes, y compris sous les noms employés par les versions 1.0.0
   (« pendingConfirm ») et 1.1.0 (« pendingConfirms »). */
async function arPurgePending(maxAge) {
  const limit = Date.now() - maxAge;
  const isOld = value => (value.at || 0) <= limit;
  const stored = await messenger.storage.local.get(null);
  const old = Object.keys(stored).filter(key =>
    key === "pendingConfirm" ||
    (key === "pendingConfirms" && Object.values(stored[key]).every(isOld)) ||
    (/^(compose|confirm):/.test(key) && isOld(stored[key]))
  );
  if (old.length) await messenger.storage.local.remove(old);
}

/* Rappeler les messages échus */
async function arRemindOverdue(settings) {
  const now = Date.now();
  const due = await arUpdateTracked(tracked => {
    const list = Object.values(tracked).filter(e =>
      arIsOverdue(e, now) && now - (e.lastRemindedAt || 0) > AR_REMIND_COOLDOWN
    );
    for (const entry of list) entry.lastRemindedAt = now;
    return list;
  });
  if (due.length) await arShowReminder(due, settings);
}

/* ---------------------- Rappel ------------------------------------- */

async function arShowReminder(due, settings) {
  if (settings.reminderMode === "notification") {
    try {
      await messenger.notifications.create("ar-due", {
        type: "basic",
        title: arPlural(due.length, "message", "messages") + " sans réponse",
        message: due.slice(0, 3).map(e => "• " + e.subject).join("\n"),
        iconUrl: messenger.runtime.getURL("icons/icon-64.png")
      });
    } catch (e) { arWarn("notification impossible", e); }
    return;
  }

  await arOpenReminderWindow();
}

/* Une seule fenêtre de rappel à la fois, même si deux ouvertures sont
   demandées en même temps. */
function arOpenReminderWindow() {
  if (!arReminderOpening) {
    arReminderOpening = arShowReminderWindow()
      .catch(e => arWarn("ouverture du rappel impossible", e))
      .finally(() => { arReminderOpening = null; });
  }
  return arReminderOpening;
}

/* Ramène au premier plan la fenêtre déjà ouverte, ou en ouvre une. Sa
   liste se met à jour toute seule (voir ui.js). */
async function arShowReminderWindow() {
  const existing = await arFindReminderWindow();
  if (existing) {
    const change = { focused: true };
    if (existing.state === "minimized") change.state = "normal";
    await messenger.windows.update(existing.id, change);
    return;
  }
  const win = await messenger.windows.create({
    url: "reminder.html",
    type: "popup",
    width: 620,
    height: 540
  });
  await messenger.storage.session.set({ reminderWindowId: win.id });
}

/* Le numéro de la fenêtre est gardé dans storage.session : il survit au
   déchargement de cette page et s'efface à la fermeture de Thunderbird. */
async function arFindReminderWindow() {
  try {
    const { reminderWindowId } = await messenger.storage.session.get("reminderWindowId");
    return await messenger.windows.get(reminderWindowId);
  } catch (e) {
    return null; // jamais ouverte, ou fermée depuis
  }
}

messenger.notifications.onClicked.addListener(id => {
  if (id === "ar-due") arOpenReminderWindow();
});

/* ---------------------- Pastille du bouton ------------------------- */

async function arUpdateBadge() {
  const tracked = await arGetTracked();
  const now = Date.now();
  const waiting = Object.values(tracked).filter(e => e.state === "waiting").length;
  const overdue = Object.values(tracked).filter(e => arIsOverdue(e, now)).length;

  try {
    await messenger.action.setBadgeText({ text: waiting ? String(waiting) : "" });
    await messenger.action.setBadgeBackgroundColor({
      color: overdue ? "#C0392B" : "#5B7B9A"
    });
    // Infobulle : phrase complète.
    await messenger.action.setTitle({
      title: "Attente de réponse : " +
        (waiting ? arTrackedText(waiting, overdue) : "aucun message suivi")
    });
    // Texte à côté de l'icône : court, ou vide s'il n'y a rien à suivre.
    await messenger.action.setLabel({
      label: waiting
        ? arPlural(waiting, "suivi", "suivis") + ", " + arPlural(overdue, "échu", "échus")
        : ""
    });
  } catch (e) { /* le bouton peut ne pas être présent */ }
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

/* Entre les deux événements d'envoi, le résultat de l'analyse est gardé
   sous la clé « compose:<onglet> » : Thunderbird peut décharger cette
   page pendant l'envoi. */
messenger.compose.onBeforeSend.addListener(async (tab, details) => {
  const key = "compose:" + tab.id;
  try {
    await messenger.storage.local.remove(key); // reste d'un envoi précédent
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
      recipients: arRecipientsFromCompose(details),
      at: Date.now()
    };
    await messenger.storage.local.set({ [key]: info });
  } catch (e) {
    arWarn("analyse avant envoi échouée", e);
  }
  return {};
});

messenger.compose.onAfterSend.addListener(async (tab, sendInfo) => {
  try {
    // Effacer d'abord : ces données ne servent plus, même si l'envoi a échoué.
    const key = "compose:" + tab.id;
    const info = (await messenger.storage.local.get(key))[key];
    await messenger.storage.local.remove(key);

    if (!sendInfo || sendInfo.error) return;
    const headerMessageId = sendInfo.headerMessageId;
    if (!headerMessageId) return; // « Envoyer plus tard » : pas d'identifiant, donc pas de suivi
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
      await messenger.storage.local.set({
        [arConfirmKey(headerMessageId)]: { info, at: Date.now() }
      });
      await messenger.windows.create({
        url: "confirm.html?id=" + encodeURIComponent(headerMessageId),
        type: "popup",
        width: 460,
        height: 260
      });
      return;
    }
    await arTrack(headerMessageId, info, settings);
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
      await arUntrack(msg.headerMessageId);
    }
  }
});

/* ---------------------- Messages internes --------------------------
   Commandes envoyées par les pages de l'extension (popup, rappel,
   confirmation, réglages). Chaque fonction renvoie la réponse. */

const AR_COMMANDS = {
  async getState() {
    return {
      tracked: await arGetTracked(),
      settings: await arGetSettings(),
      now: Date.now()
    };
  },

  /* `id` pour un seul message, `ids` pour « Tout reporter ». */
  async snooze({ id, ids = [id], days }) {
    const duration = arParseDays(days) || (await arGetSettings()).snoozeDays;
    const count = await arSnooze(ids, duration);
    return { ok: count > 0, count, days: duration };
  },

  async untrack({ id }) {
    await arUntrack(id);
    return { ok: true };
  },

  async markDone({ id }) {
    await arMarkDone(id);
    return { ok: true };
  },

  async open({ id }) {
    const found = arPickSentCopy(await arQueryMessages({ headerMessageId: id }));
    if (!found) return { ok: false };
    await messenger.messageDisplay.open({ messageId: found.id });
    return { ok: true };
  },

  async sweep() {
    await arSweep(true);
    return { ok: true };
  },

  async confirmTracking({ id, accept }) {
    const key = arConfirmKey(id);
    const pending = (await messenger.storage.local.get(key))[key];
    await messenger.storage.local.remove(key);
    if (!pending) return { ok: false };
    if (accept) {
      // Partir de l'heure d'envoi : une réponse a pu arriver avant ce clic.
      const info = { ...pending.info, sentAt: pending.at };
      await arTrack(id, info, await arGetSettings());
    }
    return { ok: true };
  },

  async saveSettings({ settings }) {
    const saved = Object.assign({}, AR_DEFAULTS, settings || {});
    await messenger.storage.local.set({ settings: saved });
    await arEnsureTag(saved);
    await arScheduleSweep(saved);
    return { ok: true };
  },

  async exportData() {
    const { version } = messenger.runtime.getManifest();
    const data = arBuildExport(
      await arGetTracked(), await arGetSettings(), version, Date.now()
    );
    return { ok: true, data };
  },

  /* `text` : contenu du fichier choisi. Rien n'est écrit s'il est refusé. */
  async importData({ text, withSettings }) {
    const file = arReadExport(text, Date.now());
    if (file.error) return { ok: false, error: file.error };

    const added = await arAddImported(file.entries);
    const current = await arGetSettings();
    let rejectedSettings = 0;
    if (withSettings) {
      const { settings, rejected } = arCheckSettings(file.settings, current);
      rejectedSettings = rejected;
      await AR_COMMANDS.saveSettings({ settings });
    } else {
      await arEnsureTag(current);
    }
    await arUpdateBadge();

    // Retrouver chaque message peut être long : ne pas faire attendre la
    // page. Si la pose est interrompue, la vérification suivante la reprend.
    arRetagPending().catch(e => arWarn("pose des étiquettes échouée", e));

    return {
      ok: true,
      added,
      known: file.entries.length - added,
      ignored: file.ignored,
      rejectedSettings
    };
  }
};

messenger.runtime.onMessage.addListener((msg, sender, respond) => {
  const known = msg && Object.hasOwn(AR_COMMANDS, msg.cmd);
  if (!known) return false;
  AR_COMMANDS[msg.cmd](msg).then(respond, e => {
    arWarn("commande échouée", e);
    respond({ ok: false });
  });
  return true; // la réponse est asynchrone
});

/* ---------------------- Démarrage ---------------------------------- */

messenger.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === AR_ALARM_SWEEP) await arSweep(false);
  else if (alarm.name === AR_ALARM_RETAG) await arRetagPending();
});

async function arScheduleSweep(settings) {
  await arEnsureAlarm(AR_ALARM_SWEEP, Math.max(1, settings.checkIntervalMinutes));
}

/* Installation ou mise à jour. Les menus sont ensuite conservés par
   Thunderbird : inutile de les recréer à chaque démarrage. */
messenger.runtime.onInstalled.addListener(async (details) => {
  await arEnsureTag(await arGetSettings());
  await arCreateMenus();
  if (details.reason === "update" && arNeverTagged(details.previousVersion)) {
    await arTagOldTracked();
  }
});

/* Les versions 1.0.x et 1.1.x n'avaient pas la permission
   messagesTagsList : elles ne pouvaient pas créer l'étiquette, mais
   notaient quand même les messages comme étiquetés. */
function arNeverTagged(previousVersion) {
  return !previousVersion || /^1\.[01](\.|$)/.test(previousVersion);
}

/* Pose l'étiquette manquante sur les messages déjà suivis. Seul
   `tagged` change : les dates et les reports sont conservés. */
async function arTagOldTracked() {
  await arUpdateTracked(tracked => {
    for (const entry of Object.values(tracked)) {
      if (entry.state === "waiting") entry.tagged = false;
    }
  });
  await arRetagPending();
}

/* Démarrage de Thunderbird. Cet écouteur fait aussi charger cette page,
   ce qui exécute arStart() ci-dessous. Les numéros d'onglet repartent de
   zéro : les données d'envoi de la session précédente sont effacées. */
messenger.runtime.onStartup.addListener(() => arPurgePending(0));

/* Exécuté à chaque chargement de cette page. Thunderbird la décharge
   quand elle est inactive et la recharge à chaque événement : tout ce qui
   est fait ici doit pouvoir être répété sans effet. */
async function arStart() {
  await arScheduleSweep(await arGetSettings());
  await arUpdateBadge();
}

arStart().catch(e => arWarn("initialisation échouée", e));
