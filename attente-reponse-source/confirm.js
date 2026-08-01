"use strict";

async function init() {
  const { pendingConfirm } = await messenger.storage.local.get("pendingConfirm");
  const detail = document.getElementById("detail");
  if (!pendingConfirm) {
    detail.textContent = "Aucun message à confirmer.";
    return;
  }
  const info = pendingConfirm.info || {};
  const who = (info.recipients || []).join(", ") || "destinataire inconnu";
  detail.textContent = `« ${info.subject || "(sans objet)"} » à ${who} contient une question.`;
}

async function answer(accept) {
  await messenger.runtime.sendMessage({ cmd: "confirmTracking", accept });
  window.close();
}

document.getElementById("yes").addEventListener("click", () => answer(true));
document.getElementById("no").addEventListener("click", () => answer(false));

init();
