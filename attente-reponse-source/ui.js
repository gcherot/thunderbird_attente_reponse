"use strict";

const AR_DAY_MS = 86400000;

function arDays(ms) {
  return Math.max(0, Math.floor(ms / AR_DAY_MS));
}

function arDelayLabel(entry, now) {
  const elapsed = arDays(now - entry.sentAt);
  if (elapsed === 0) return "envoyé aujourd'hui";
  if (elapsed === 1) return "envoyé hier";
  return "envoyé il y a " + elapsed + " jours";
}

/* Construit une ligne de la liste. `variant` vaut "popup" ou "reminder". */
function arBuildItem(entry, now, variant, handlers) {
  const li = document.createElement("li");
  const late = Math.max(entry.dueAt || 0, entry.snoozedUntil || 0) <= now;
  li.className = "item" + (entry.state === "done" ? " done" : late ? " late" : "");

  const subject = document.createElement("span");
  subject.className = "subject";
  subject.textContent = entry.subject || "(sans objet)";
  li.appendChild(subject);

  const meta = document.createElement("div");
  meta.className = "meta";
  const who = (entry.recipients || []).join(", ") || "destinataire inconnu";
  meta.textContent = who + " — " + arDelayLabel(entry, now);
  if (entry.state === "done") {
    meta.textContent += " — réponse reçue";
  } else if (late) {
    const flag = document.createElement("span");
    flag.className = "badge-late";
    flag.textContent = "  · sans réponse";
    meta.appendChild(flag);
  } else {
    const left = arDays(Math.max(entry.dueAt, entry.snoozedUntil || 0) - now);
    meta.textContent += " — rappel dans " + (left === 0 ? "moins d'un jour" : left + " jour(s)");
  }
  li.appendChild(meta);

  if (entry.state === "done") return li;

  const actions = document.createElement("div");
  actions.className = "actions";

  const mk = (label, fn, primary) => {
    const b = document.createElement("button");
    if (primary) b.className = "primary";
    b.textContent = label;
    b.addEventListener("click", () => fn(entry.headerMessageId));
    actions.appendChild(b);
  };

  mk("Ouvrir", handlers.open, variant === "reminder");
  mk("Reporter", handlers.snooze);
  mk("Réponse reçue", handlers.markDone);
  mk("Ne plus suivre", handlers.untrack);

  li.appendChild(actions);
  return li;
}

async function arRender(listEl, summaryEl, variant, filter) {
  const state = await messenger.runtime.sendMessage({ cmd: "getState" });
  const now = state.now;
  const all = Object.values(state.tracked || {});
  const items = all
    .filter(filter)
    .sort((a, b) => (a.dueAt || 0) - (b.dueAt || 0));

  const handlers = {
    open: async id => { await messenger.runtime.sendMessage({ cmd: "open", id }); },
    snooze: async id => {
      await messenger.runtime.sendMessage({ cmd: "snooze", id, days: state.settings.snoozeDays });
      await arRender(listEl, summaryEl, variant, filter);
    },
    markDone: async id => {
      await messenger.runtime.sendMessage({ cmd: "markDone", id });
      await arRender(listEl, summaryEl, variant, filter);
    },
    untrack: async id => {
      await messenger.runtime.sendMessage({ cmd: "untrack", id });
      await arRender(listEl, summaryEl, variant, filter);
    }
  };

  listEl.replaceChildren();
  for (const entry of items) {
    listEl.appendChild(arBuildItem(entry, now, variant, handlers));
  }

  if (!items.length) {
    const empty = document.createElement("li");
    empty.className = "empty";
    empty.textContent = variant === "reminder"
      ? "Plus rien en retard. Vous pouvez fermer cette fenêtre."
      : "Aucun message en attente. Les questions que vous enverrez apparaîtront ici.";
    listEl.appendChild(empty);
  }

  if (summaryEl) {
    const waiting = all.filter(e => e.state === "waiting").length;
    const late = all.filter(e =>
      e.state === "waiting" && Math.max(e.dueAt || 0, e.snoozedUntil || 0) <= now
    ).length;
    summaryEl.textContent = waiting
      ? `${waiting} message(s) suivi(s), dont ${late} sans réponse depuis plus de ${state.settings.delayDays} jours.`
      : "Aucun message suivi pour le moment.";
  }

  return { items, settings: state.settings };
}
