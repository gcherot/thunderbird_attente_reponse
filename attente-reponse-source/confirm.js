"use strict";

// Message concerné : chaque fenêtre ne traite que le sien.
const messageId = new URLSearchParams(location.search).get("id");
const detail = document.getElementById("detail");

async function init() {
  const key = arConfirmKey(messageId);
  const pending = (await messenger.storage.local.get(key))[key];
  if (!pending) {
    detail.textContent = "Aucun message à confirmer : la demande a déjà été " +
      "traitée, ou elle a expiré.";
    document.getElementById("yes").disabled = true;
    return;
  }
  const { info } = pending;
  const who = (info.recipients || []).join(", ") || "destinataire inconnu";
  detail.textContent = `« ${info.subject || "(sans objet)"} » à ${who} contient une question.`;
}

async function answer(accept) {
  // Une seule réponse possible : un double clic afficherait une erreur à tort.
  for (const button of document.querySelectorAll("button")) button.disabled = true;

  const res = await messenger.runtime.sendMessage({
    cmd: "confirmTracking", id: messageId, accept
  });
  if (accept && !res.ok) {
    detail.textContent = "Ce message n'a pas pu être suivi. Vous pouvez le suivre " +
      "par un clic droit dans la liste des messages.";
    return;
  }
  window.close();
}

document.getElementById("yes").addEventListener("click", () => answer(true));
document.getElementById("no").addEventListener("click", () => answer(false));

init();
