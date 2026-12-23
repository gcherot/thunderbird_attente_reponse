"use strict";

/* Chaque fenêtre de confirmation porte l'identifiant de son message dans
   son adresse (confirm.html?id=…) : deux envois rapprochés ouvrent deux
   fenêtres indépendantes, sans se mélanger. */
const arConfirmId = new URLSearchParams(location.search).get("id") || "";

async function init() {
  const detail = document.getElementById("detail");
  const { pending } = await messenger.runtime.sendMessage({
    cmd: "getPendingConfirm",
    id: arConfirmId
  });
  if (!pending) {
    detail.textContent = "Ce message a déjà été traité.";
    document.getElementById("yes").disabled = true;
    return;
  }
  const info = pending.info || {};
  const who = (info.recipients || []).join(", ") || "destinataire inconnu";
  detail.textContent = `« ${info.subject || "(sans objet)"} » à ${who} contient une question.`;
}

async function answer(accept) {
  await messenger.runtime.sendMessage({ cmd: "confirmTracking", id: arConfirmId, accept });
  window.close();
}

document.getElementById("yes").addEventListener("click", () => answer(true));
document.getElementById("no").addEventListener("click", () => answer(false));

init();
