"use strict";

const $ = (id) => document.getElementById(id);

/* ------------------------------------------------------------------ */
/* Language + theme picked in the app (passed by the main process).     */
/* ------------------------------------------------------------------ */

const params = new URLSearchParams(window.location.search);
const LANG = ["en", "ar", "hi"].includes(params.get("lang")) ? params.get("lang") : "en";
const THEME = ["purple", "midnight", "white"].includes(params.get("theme")) ? params.get("theme") : "purple";
document.documentElement.lang = LANG;
document.documentElement.dir = LANG === "ar" ? "rtl" : "ltr";
document.documentElement.dataset.theme = THEME;

const STRINGS = {
  ar: {
    "Desktop app": "تطبيق سطح المكتب",
    "Starting": "جارٍ البدء",
    "Starting…": "جارٍ البدء…",
    "Starting the local backend…": "جارٍ تشغيل الخدمة المحلية…",
    "Starting the app on this computer…": "جارٍ تشغيل التطبيق على هذا الكمبيوتر…",
    "Start the app": "تشغيل التطبيق",
    "Connect to the server": "الاتصال بالخادم",
    "Open the app": "فتح التطبيق",
    "Connecting": "جارٍ الاتصال",
    "Connecting to {host}…": "جارٍ الاتصال بـ {host}…",
    "Waiting for the server": "بانتظار الخادم",
    "Retrying automatically…": "إعادة المحاولة تلقائيًا…",
    "Ready": "جاهز",
    "Opening the app…": "جارٍ فتح التطبيق…",
    "Could not start": "تعذّر البدء",
    "Could not open the app": "تعذّر فتح التطبيق",
    "The app stopped": "توقف التطبيق",
    "This copy of the app is not configured": "هذه النسخة من التطبيق غير مُعدّة",
    "It does not know the address of the DB Backup & Restore server. Download the app again from the website.":
      "لا تعرف عنوان خادم DB Backup & Restore. نزّل التطبيق مرة أخرى من الموقع.",
    "Try again": "حاول مرة أخرى",
    "Try again now": "حاول الآن",
    "Open logs": "فتح السجلات",
    "Runs on this computer — restores into {localhost} work here.": "يعمل على هذا الكمبيوتر — الاستعادة إلى {localhost} تعمل هنا.",
  },
  hi: {
    "Desktop app": "डेस्कटॉप ऐप",
    "Starting": "शुरू हो रहा है",
    "Starting…": "शुरू हो रहा है…",
    "Starting the local backend…": "लोकल बैकएंड शुरू हो रहा है…",
    "Starting the app on this computer…": "इस कंप्यूटर पर ऐप शुरू हो रहा है…",
    "Start the app": "ऐप शुरू करें",
    "Connect to the server": "सर्वर से कनेक्ट करें",
    "Open the app": "ऐप खोलें",
    "Connecting": "कनेक्ट हो रहा है",
    "Connecting to {host}…": "{host} से कनेक्ट हो रहा है…",
    "Waiting for the server": "सर्वर का इंतज़ार",
    "Retrying automatically…": "अपने आप फिर से कोशिश हो रही है…",
    "Ready": "तैयार",
    "Opening the app…": "ऐप खुल रहा है…",
    "Could not start": "शुरू नहीं हो सका",
    "Could not open the app": "ऐप नहीं खुल सका",
    "The app stopped": "ऐप रुक गया",
    "This copy of the app is not configured": "ऐप की यह कॉपी कॉन्फ़िगर नहीं है",
    "It does not know the address of the DB Backup & Restore server. Download the app again from the website.":
      "इसे DB Backup & Restore सर्वर का पता नहीं मालूम। वेबसाइट से ऐप दोबारा डाउनलोड करें।",
    "Try again": "फिर से कोशिश करें",
    "Try again now": "अभी फिर से कोशिश करें",
    "Open logs": "लॉग खोलें",
    "Runs on this computer — restores into {localhost} work here.": "इस कंप्यूटर पर चलता है — {localhost} में रीस्टोर यहां काम करता है।",
  },
};

/** Translates a known text; "Connecting to example.com…" style messages are matched by their pattern. */
const t = (text) => {
  if (!text || LANG === "en") return text;
  const table = STRINGS[LANG];
  if (table[text]) return table[text];
  const connecting = /^Connecting to (.+)…$/.exec(text);
  if (connecting) return table["Connecting to {host}…"].replace("{host}", connecting[1]);
  return text; // technical details stay as they are
};

// Static texts of the page.
for (const el of document.querySelectorAll("[data-i18n]")) el.textContent = t(el.dataset.i18n);
const foot = $("footnote");
if (foot) {
  const [before, after] = (LANG === "en" ? "Runs on this computer — restores into {localhost} work here." : STRINGS[LANG]["Runs on this computer — restores into {localhost} work here."]).split("{localhost}");
  const code = document.createElement("code");
  code.textContent = "localhost";
  foot.replaceChildren(before, code, after);
}

/* ------------------------------------------------------------------ */
/* Startup state                                                         */
/* ------------------------------------------------------------------ */

const button = (label, onClick, primary = false) => {
  const el = document.createElement("button");
  el.type = "button";
  el.className = primary ? "btn btn-primary" : "btn";
  el.textContent = t(label);
  el.addEventListener("click", onClick);
  return el;
};

const render = (state) => {
  const busy = state.phase === "starting" || state.phase === "waiting" || state.phase === "ready";
  $("title").textContent = t(state.title) || "";
  $("message").textContent = t(state.message) || "";
  $("dots").hidden = !busy;

  const loader = $("loader");
  loader.classList.toggle("idle", false);
  loader.classList.toggle("error", state.phase === "error");

  for (const li of $("steps").children) {
    const index = Number(li.dataset.step);
    li.className = "";
    if (index < state.step || state.phase === "ready") li.classList.add("done");
    else if (index === state.step) li.classList.add(state.phase === "error" ? "failed" : "current");
  }

  const detail = $("detail");
  detail.hidden = !state.detail;
  detail.textContent = state.detail || "";
  detail.classList.toggle("warn", state.phase === "waiting");

  const actions = $("actions");
  actions.replaceChildren();
  if (state.phase === "error") {
    actions.append(
      button("Try again", () => window.desktop.retry(), true),
      button("Open logs", () => window.desktop.openLogs())
    );
  } else if (state.phase === "waiting") {
    actions.append(button("Try again now", () => window.desktop.retry(), true), button("Open logs", () => window.desktop.openLogs()));
  }
  document.title = state.phase === "ready" ? "DB Backup & Restore" : `${t(state.title)} — DB Backup & Restore`;
};

window.desktop.onState(render);
window.desktop.getState().then(render);
