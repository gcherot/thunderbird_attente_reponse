"use strict";

const listEl = document.getElementById("list");
const summaryEl = document.getElementById("summary");

function refresh() {
  return arRender(listEl, summaryEl, "popup", e => e.state === "waiting");
}

document.getElementById("sweep").addEventListener("click", async (ev) => {
  ev.target.disabled = true;
  ev.target.textContent = "Vérification…";
  await messenger.runtime.sendMessage({ cmd: "sweep" });
  await refresh();
  ev.target.disabled = false;
  ev.target.textContent = "Vérifier maintenant";
});

document.getElementById("options").addEventListener("click", () => {
  messenger.runtime.openOptionsPage();
  window.close();
});

refresh();
