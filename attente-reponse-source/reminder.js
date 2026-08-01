"use strict";

const listEl = document.getElementById("list");
const summaryEl = document.getElementById("summary");
const statusEl = document.getElementById("status");

let current = [];

async function refresh() {
  const now = Date.now();
  const res = await arRender(listEl, summaryEl, "reminder", e =>
    e.state === "waiting" && Math.max(e.dueAt || 0, e.snoozedUntil || 0) <= now
  );
  current = res.items;
  document.getElementById("snoozeAll").disabled = current.length === 0;
  return res;
}

document.getElementById("close").addEventListener("click", () => window.close());

document.getElementById("snoozeAll").addEventListener("click", async () => {
  for (const entry of current) {
    await messenger.runtime.sendMessage({ cmd: "snooze", id: entry.headerMessageId });
  }
  statusEl.textContent = "Rappels reportés.";
  await refresh();
});

refresh();
