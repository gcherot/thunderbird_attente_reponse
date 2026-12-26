"use strict";

const AR_NUMBERS = ["delayDays", "snoozeDays", "checkIntervalMinutes"];
const AR_FLAGS = [
  "requireSentenceEnd", "ignoreUrls", "checkSubject",
  "confirmBeforeTracking", "looseReplyMatch"
];
const AR_TEXTS = ["tagName", "tagColor"];

const statusEl = document.getElementById("status");

function fill(settings) {
  for (const key of AR_NUMBERS) document.getElementById(key).value = settings[key];
  for (const key of AR_FLAGS) document.getElementById(key).checked = !!settings[key];
  for (const key of AR_TEXTS) document.getElementById(key).value = settings[key];
  document.getElementById("reminderMode").value = settings.reminderMode;
  document.getElementById("extraCutMarkers").value =
    (settings.extraCutMarkers || []).join("\n");
}

function collect(base) {
  const out = Object.assign({}, base);
  for (const key of AR_NUMBERS) {
    const input = document.getElementById(key);
    const n = parseInt(input.value, 10);
    if (n > 0) out[key] = Math.min(n, Number(input.max));
  }
  for (const key of AR_FLAGS) out[key] = document.getElementById(key).checked;
  for (const key of AR_TEXTS) {
    const v = document.getElementById(key).value.trim();
    if (v) out[key] = v;
  }
  out.reminderMode = document.getElementById("reminderMode").value;
  out.extraCutMarkers = document.getElementById("extraCutMarkers").value
    .split(/\r?\n/).map(s => s.trim()).filter(Boolean);

  if (!/^#[0-9a-f]{6}$/i.test(out.tagColor)) out.tagColor = AR_DEFAULTS.tagColor;
  return out;
}

async function load() {
  const { settings } = await messenger.storage.local.get("settings");
  fill(Object.assign({}, AR_DEFAULTS, settings || {}));
}

document.getElementById("save").addEventListener("click", async () => {
  const { settings } = await messenger.storage.local.get("settings");
  const merged = collect(Object.assign({}, AR_DEFAULTS, settings || {}));
  await messenger.runtime.sendMessage({ cmd: "saveSettings", settings: merged });
  fill(merged);
  statusEl.textContent = "Réglages enregistrés.";
  setTimeout(() => { statusEl.textContent = ""; }, 2500);
});

document.getElementById("reset").addEventListener("click", async () => {
  fill(AR_DEFAULTS);
  await messenger.runtime.sendMessage({ cmd: "saveSettings", settings: AR_DEFAULTS });
  statusEl.textContent = "Valeurs par défaut rétablies.";
  setTimeout(() => { statusEl.textContent = ""; }, 2500);
});

/* ---------------------- Exporter et importer ----------------------- */

const transferStatusEl = document.getElementById("transferStatus");
const importButton = document.getElementById("import");
const importFileInput = document.getElementById("importFile");

/* Date du jour sous la forme AAAA-MM-JJ, à l'heure locale */
function localDate() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return now.getFullYear() + "-" + month + "-" + day;
}

/* « 12 messages importés, 3 déjà suivis, 1 ignoré. Réglages repris. » */
function importReport(result, withSettings) {
  const counts = [arPlural(result.added, "message importé", "messages importés")];
  if (result.known) counts.push(arPlural(result.known, "déjà suivi", "déjà suivis"));
  if (result.ignored) counts.push(arPlural(result.ignored, "ignoré", "ignorés"));

  let report = counts.join(", ") + ".";
  if (withSettings) {
    report += " Réglages repris";
    if (result.rejectedSettings) {
      report += ", sauf " +
        arPlural(result.rejectedSettings, "valeur non valide", "valeurs non valides");
    }
    report += ".";
  }
  return report;
}

async function importFile(file, withSettings) {
  if (file.size > AR_FILE_MAX_SIZE) return AR_FILE_TOO_BIG + " Rien n'a été importé.";
  const text = await file.text();
  const result = await messenger.runtime.sendMessage({ cmd: "importData", text, withSettings });
  if (result.error) return result.error + " Rien n'a été importé.";
  if (!result.ok) throw new Error("import interrompu");
  if (withSettings) await load(); // afficher les réglages repris
  return importReport(result, withSettings);
}

document.getElementById("export").addEventListener("click", async () => {
  const result = await messenger.runtime.sendMessage({ cmd: "exportData" });
  if (!result.ok) {
    transferStatusEl.textContent = "L'export a échoué. Réessayez.";
    return;
  }
  const json = JSON.stringify(result.data, null, 2);
  const link = document.createElement("a");
  // Cette adresse est libérée par Thunderbird à la fermeture de la page.
  link.href = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  link.download = "attente-reponse-" + localDate() + ".json";
  link.click();
  transferStatusEl.textContent = "Fichier prêt à enregistrer : " +
    arPlural(result.data.tracked.length, "message suivi", "messages suivis") + ".";
});

importButton.addEventListener("click", () => importFileInput.click());

importFileInput.addEventListener("change", async () => {
  const file = importFileInput.files[0];
  if (!file) return;
  importButton.disabled = true;
  transferStatusEl.textContent = "Import en cours…";
  try {
    transferStatusEl.textContent =
      await importFile(file, document.getElementById("importSettings").checked);
  } catch (e) {
    transferStatusEl.textContent = "L'import n'a pas pu être terminé. " +
      "Vous pouvez le relancer : aucun message ne sera ajouté deux fois.";
  } finally {
    importFileInput.value = ""; // permet de choisir à nouveau le même fichier
    importButton.disabled = false;
  }
});

load();
