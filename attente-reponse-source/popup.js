"use strict";

const list = arCreateList({
  listEl: document.getElementById("list"),
  summaryEl: document.getElementById("summary"),
  variant: "popup",
  filter: e => e.state === "waiting"
});

document.getElementById("sweep").addEventListener("click", async (ev) => {
  const button = ev.currentTarget;
  button.disabled = true;
  button.textContent = "Vérification…";
  await messenger.runtime.sendMessage({ cmd: "sweep" });
  await list.refresh();
  button.disabled = false;
  button.textContent = "Vérifier maintenant";
});

document.getElementById("options").addEventListener("click", () => {
  messenger.runtime.openOptionsPage();
  window.close();
});

list.watch();
list.refresh();
