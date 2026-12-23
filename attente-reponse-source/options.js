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
    const el = document.getElementById(key);
    const n = parseInt(el.value, 10);
    const max = Number(el.max) || Infinity;
    if (Number.isFinite(n) && n > 0) out[key] = Math.min(n, max);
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

load();
