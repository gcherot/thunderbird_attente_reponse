"use strict";

/* ------------------------------------------------------------------
   ui.js — liste de messages suivis, partagée par le bouton de la barre
   d'outils (popup.html) et par la fenêtre de rappel (reminder.html).
   Nécessite common.js.
   ------------------------------------------------------------------ */

const AR_FMT_FULL = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long", day: "numeric", month: "long",
  hour: "2-digit", minute: "2-digit"
});
const AR_FMT_TIME = new Intl.DateTimeFormat("fr-FR", {
  hour: "2-digit", minute: "2-digit"
});

/* Un double clic ou une touche Entrée maintenue ne compte qu'une fois,
   pour tous les boutons de la page. La liste est reconstruite après
   chaque action : sans cela, la répétition agirait une seconde fois, ou
   sur la ligne suivante, remontée sous le pointeur.
   `detail` est le rang du clic dans une série rapide (0 au clavier).
   Écoute en phase de capture (`true`), donc avant celle des boutons. */
function arIgnoreRepeat(ev) {
  const repeated = ev.type === "click"
    ? ev.detail > 1
    : ev.key === "Enter" && ev.repeat;
  if (!repeated) return;
  ev.preventDefault();
  ev.stopPropagation();
}
document.addEventListener("click", arIgnoreRepeat, true);
document.addEventListener("keydown", arIgnoreRepeat, true);

/* Écart en jours de calendrier, et non en tranches de 24 h : un message
   envoyé hier soir est « envoyé hier » dès ce matin. */
function arCalendarDays(from, to) {
  const a = new Date(from); a.setHours(0, 0, 0, 0);
  const b = new Date(to); b.setHours(0, 0, 0, 0);
  return Math.round((b - a) / AR_DAY);
}

function arSentText(entry, now) {
  const d = arCalendarDays(entry.sentAt, now);
  if (d <= 0) return "envoyé aujourd'hui";
  if (d === 1) return "envoyé hier";
  return "envoyé il y a " + d + " jours";
}

function arReminderText(entry, now) {
  const at = arDueTime(entry);
  const d = arCalendarDays(now, at);
  if (d <= 0) return "rappel aujourd'hui à " + AR_FMT_TIME.format(at);
  if (d === 1) return "rappel demain";
  return "rappel dans " + d + " jours";
}

function arSummaryText(all, now) {
  const waiting = all.filter(e => e.state === "waiting").length;
  if (!waiting) return "Aucun message suivi pour le moment.";
  return arTrackedText(waiting, all.filter(e => arIsOverdue(e, now)).length) + ".";
}

/* Petit constructeur d'éléments : arEl("button", { text, className, onclick }) */
function arEl(tag, attrs, children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value === null || value === undefined || value === false) continue;
    if (key === "text") el.textContent = value;
    else if (key === "className") el.className = value;
    else if (key.startsWith("on")) el.addEventListener(key.slice(2), value);
    else el.setAttribute(key, value === true ? "" : value); // true : attribut sans valeur
  }
  for (const child of children || []) el.append(child);
  return el;
}

/* ------------------------------------------------------------------
   arCreateList({ listEl, summaryEl, variant, filter, onRendered })
     variant : "popup" ou "reminder"
     filter(entry, now) : quels messages afficher
     onRendered({ items, settings }) : appelée après chaque affichage
   Renvoie { refresh, watch, visibleIds }.
   ------------------------------------------------------------------ */
function arCreateList(options) {
  const { listEl, summaryEl, variant, filter, onRendered } = options;
  const rows = new Map();   // headerMessageId -> éléments de la ligne
  let openMenuId = null;    // message dont le choix de durée est ouvert
  let refreshPending = false;
  let focusAfterRender = null;
  let visible = [];

  const send = message => messenger.runtime.sendMessage(message);

  /* Une mise à jour qui arrive pendant que le choix de durée est ouvert
     est mise en attente : elle ne doit pas effacer ce que l'on tape. */
  async function refresh() {
    if (openMenuId !== null) { refreshPending = true; return; }
    refreshPending = false;
    const state = await send({ cmd: "getState" });
    if (openMenuId !== null) { refreshPending = true; return; }
    render(state);
  }

  function render(state) {
    const now = state.now;
    const all = Object.values(state.tracked || {});
    const items = all
      .filter(e => filter(e, now))
      .sort((a, b) => arDueTime(a) - arDueTime(b));
    const defaultDays = state.settings.snoozeDays;

    // Le bouton qui a le focus sera retrouvé après la reconstruction
    let restore = null;
    for (const [rowId, row] of rows) {
      for (const [key, el] of Object.entries(row.controls)) {
        if (el === document.activeElement) restore = { id: rowId, key };
      }
    }
    if (focusAfterRender) restore = { id: focusAfterRender, key: "snoozeButton" };

    rows.clear();
    listEl.replaceChildren();
    items.forEach((entry, i) => {
      listEl.appendChild(buildRow(entry, now, defaultDays, i));
    });

    if (!items.length) {
      listEl.appendChild(arEl("li", {
        className: "empty",
        text: variant === "reminder"
          ? "Plus rien en retard. Vous pouvez fermer cette fenêtre."
          : "Aucun message en attente. Les questions que vous enverrez apparaîtront ici."
      }));
    }

    if (summaryEl) summaryEl.textContent = arSummaryText(all, now);
    visible = items.map(e => e.headerMessageId);

    if (restore && rows.has(restore.id)) rows.get(restore.id).controls[restore.key].focus();
    focusAfterRender = null;
    if (onRendered) onRendered({ items, settings: state.settings });
  }

  function buildRow(entry, now, defaultDays, index) {
    const id = entry.headerMessageId;
    const late = arIsOverdue(entry, now);
    const li = arEl("li", { className: "item" + (late ? " late" : "") });

    li.append(arEl("span", { className: "subject", text: entry.subject || "(sans objet)" }));

    const who = (entry.recipients || []).join(", ") || "destinataire inconnu";
    const meta = arEl("div", { className: "meta" });
    meta.append(who + " — " + arSentText(entry, now) + " — ");
    if (late) {
      meta.append(arEl("span", { className: "badge-late", text: "sans réponse" }));
    } else {
      meta.append(arReminderText(entry, now));
      meta.title = "Rappel prévu le " + AR_FMT_FULL.format(arDueTime(entry));
    }
    li.append(meta);

    /* Bouton « Reporter » (durée par défaut) + flèche (autre durée) */
    const menuId = "ar-snooze-" + index;
    const snoozeButton = arEl("button", {
      text: "Reporter",
      title: "Reporter de " + arPlural(defaultDays, "jour", "jours"),
      onclick: () => snooze(id, defaultDays)
    });
    const arrow = arEl("button", {
      className: "split-arrow",
      text: "▾",
      title: "Choisir la durée du report",
      "aria-label": "Choisir la durée du report",
      "aria-expanded": "false",
      "aria-controls": menuId,
      onclick: () => (openMenuId === id ? closeMenu(true) : openMenu(id))
    });

    const openButton = arEl("button", {
      className: variant === "reminder" ? "primary" : null,
      text: "Ouvrir",
      onclick: () => send({ cmd: "open", id })
    });
    const doneButton = arEl("button", {
      text: "Réponse reçue",
      onclick: () => act({ cmd: "markDone", id })
    });
    const untrackButton = arEl("button", {
      text: "Ne plus suivre",
      onclick: () => act({ cmd: "untrack", id })
    });
    li.append(arEl("div", { className: "actions" }, [
      openButton,
      arEl("span", { className: "split" }, [snoozeButton, arrow]),
      doneButton,
      untrackButton
    ]));

    const { menu, input, error } = buildSnoozeMenu(id, defaultDays, menuId);
    li.append(menu);

    rows.set(id, {
      menu, arrow, input, error, defaultDays,
      controls: { openButton, snoozeButton, arrow, doneButton, untrackButton }
    });
    return li;
  }

  function buildSnoozeMenu(id, defaultDays, menuId) {
    const presets = AR_SNOOZE_PRESETS.map(d => arEl("button", {
      className: "preset" + (d === defaultDays ? " is-default" : ""),
      text: d + " j",
      title: "Reporter de " + arPlural(d, "jour", "jours") +
        (d === defaultDays ? " (durée par défaut)" : ""),
      onclick: () => snooze(id, d)
    }));

    const input = arEl("input", {
      type: "number",
      min: "1",
      max: String(AR_MAX_DAYS),
      step: "1",
      inputmode: "numeric",
      value: String(defaultDays),
      "aria-label": "Nombre de jours"
    });
    const error = arEl("span", {
      className: "snooze-error",
      role: "alert",
      hidden: true,
      text: "Indiquez un nombre entier de jours, de 1 à " + AR_MAX_DAYS + "."
    });

    const submit = () => {
      const days = arParseDays(input.value);
      if (!days) {
        input.setAttribute("aria-invalid", "true");
        error.hidden = false;
        input.focus();
        input.select();
        return;
      }
      snooze(id, days);
    };
    input.addEventListener("keydown", ev => {
      if (ev.key === "Enter") { ev.preventDefault(); submit(); }
    });
    input.addEventListener("input", () => {
      input.removeAttribute("aria-invalid");
      error.hidden = true;
    });

    const menu = arEl("div", {
      className: "snooze-menu",
      id: menuId,
      role: "group",
      "aria-label": "Durée du report",
      hidden: true
    }, [
      arEl("div", { className: "snooze-row" }, [
        arEl("span", { className: "lead", text: "Reporter de" }),
        ...presets
      ]),
      arEl("div", { className: "snooze-row" }, [
        arEl("span", { className: "lead", text: "ou de" }),
        input,
        arEl("span", { text: "jours" }),
        arEl("button", { className: "primary", text: "OK", onclick: submit })
      ]),
      error
    ]);
    return { menu, input, error };
  }

  function openMenu(id) {
    if (openMenuId !== null) closeMenu(false);
    const row = rows.get(id);
    if (!row) return;
    openMenuId = id;
    row.menu.hidden = false;
    row.arrow.setAttribute("aria-expanded", "true");
    row.arrow.classList.add("is-open");
    row.input.value = String(row.defaultDays);
    row.input.removeAttribute("aria-invalid");
    row.error.hidden = true;
    row.menu.scrollIntoView({ block: "nearest" });
    row.input.focus();
    row.input.select();
  }

  function closeMenu(focusArrow) {
    if (openMenuId === null) return;
    const row = rows.get(openMenuId);
    openMenuId = null;
    if (row) {
      row.menu.hidden = true;
      row.arrow.setAttribute("aria-expanded", "false");
      row.arrow.classList.remove("is-open");
      if (focusArrow) row.arrow.focus();
    }
    if (refreshPending) refresh();
  }

  document.addEventListener("keydown", ev => {
    if (ev.key === "Escape" && openMenuId !== null) {
      ev.preventDefault();
      ev.stopPropagation();
      closeMenu(true);
    }
  });

  async function snooze(id, days) {
    openMenuId = null; // la ligne est reconstruite juste après
    focusAfterRender = id;
    await send({ cmd: "snooze", id, days });
    await refresh();
  }

  async function act(message) {
    openMenuId = null;
    await send(message);
    await refresh();
  }

  /* Se met à jour d'elle-même quand la liste change, y compris quand le
     changement vient d'ailleurs (rappel, autre fenêtre, réponse reçue). */
  function watch() {
    let timer = null;
    messenger.storage.onChanged.addListener((changes, area) => {
      if (area !== "local" || !(changes.tracked || changes.settings)) return;
      clearTimeout(timer);
      timer = setTimeout(refresh, 150);
    });
  }

  return { refresh, watch, visibleIds: () => visible.slice() };
}
