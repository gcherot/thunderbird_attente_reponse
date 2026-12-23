"use strict";

const statusEl = document.getElementById("status");
const snoozeAllButton = document.getElementById("snoozeAll");

/* La fenêtre reste ouverte et se met à jour d'elle-même : un message qui
   arrive à échéance pendant qu'elle est affichée s'ajoute à la liste. */
const list = arCreateList({
  listEl: document.getElementById("list"),
  summaryEl: document.getElementById("summary"),
  variant: "reminder",
  filter: arIsOverdue,
  onRendered: ({ items, settings }) => {
    snoozeAllButton.disabled = items.length === 0;
    snoozeAllButton.title = "Reporter tous ces messages de " +
      arPlural(settings.snoozeDays, "jour", "jours");
  }
});

document.getElementById("close").addEventListener("click", () => window.close());

snoozeAllButton.addEventListener("click", async () => {
  const ids = list.visibleIds();
  if (!ids.length) return;
  const res = await messenger.runtime.sendMessage({ cmd: "snooze", ids });
  statusEl.textContent = res.ok
    ? arPlural(res.count, "rappel reporté", "rappels reportés") +
      " de " + arPlural(res.days, "jour", "jours") + "."
    : "Aucun rappel n'a été reporté.";
  await list.refresh();
});

list.watch();
list.refresh();
