"use strict";

const statusEl = document.getElementById("status");
const snoozeAllButton = document.getElementById("snoozeAll");
let defaultDays = AR_DEFAULTS.snoozeDays;

/* La fenêtre reste ouverte et se met à jour d'elle-même : un message qui
   arrive à échéance pendant qu'elle est affichée s'ajoute à la liste. */
const list = arCreateList({
  listEl: document.getElementById("list"),
  summaryEl: document.getElementById("summary"),
  variant: "reminder",
  filter: (e, now) => e.state === "waiting" && arPlannedAt(e) <= now,
  onRendered: ({ items, settings }) => {
    defaultDays = arParseDays(settings.snoozeDays) || AR_DEFAULTS.snoozeDays;
    snoozeAllButton.disabled = items.length === 0;
    snoozeAllButton.title = "Reporter tous ces messages de " +
      arPlural(defaultDays, "jour", "jours");
  }
});

document.getElementById("close").addEventListener("click", () => window.close());

snoozeAllButton.addEventListener("click", async () => {
  const ids = list.visibleIds();
  if (!ids.length) return;
  const res = await messenger.runtime.sendMessage({ cmd: "snooze", ids });
  statusEl.textContent = arPlural(res.count || 0, "rappel reporté", "rappels reportés") +
    " de " + arPlural(res.days || defaultDays, "jour", "jours") + ".";
  await list.refresh();
});

list.watch();
list.refresh();
