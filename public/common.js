// Shared helpers for every My Lights screen.
const $ = (id) => document.getElementById(id);

const GLOW = { WHITE: "#f5f5f0", BLUE: "#2f7bff", GREEN: "#22c55e", RED: "#ef4444", PURPLE: "#a855f7",
  WARM_WHITE: "#ffc58a", ORANGE: "#ff8a1f", YELLOW: "#ffd60a", PINK: "#ff6fb5", TEAL: "#14b8a6" };
const NAMES = { WHITE: "White", BLUE: "Blue", GREEN: "Green", RED: "Red", PURPLE: "Purple",
  WARM_WHITE: "Warm White", ORANGE: "Orange", YELLOW: "Yellow", PINK: "Pink", TEAL: "Teal",
  OFF: "Off", UP: "Brighter", DN: "Dimmer" };
const DAY_SHORT = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

// Small per-device memory (localStorage can fail; ignore if so).
function remember(key, value) { try { localStorage.setItem(key, value); } catch {} }
function recall(key) { try { return localStorage.getItem(key); } catch { return null; } }

function getConfig() {
  return { url: recall("myLightsUrl") || window.location.origin, token: recall("myLightsToken") || "" };
}

// Pop-up message above the tab bar. Errors stay until the next action; others fade out.
let toastTimer = null;
function toast(text, kind = "info") {
  const el = $("toast");
  if (!el) return;
  clearTimeout(toastTimer);
  el.textContent = text;
  el.className = "toast show " + kind;
  if (kind !== "bad") toastTimer = setTimeout(() => { el.className = "toast"; }, 1800);
}
function clearToast() {
  const el = $("toast");
  if (el && el.classList.contains("bad")) el.className = "toast";
}

// Shows a problem once; repeated checks don't keep re-showing the same message.
let lastProblem = "";
function problem(text) {
  if (text === lastProblem) return;
  lastProblem = text;
  if (text) toast(text, "bad"); else clearToast();
}

// Checks the server every 5 seconds while the screen is open, so changes made on
// another phone show up. `refresh` gets called with quiet=true.
const REFRESH_MS = 5000;
let lastLocalChange = 0;
function markLocalChange() { lastLocalChange = Date.now(); }
function autoRefresh(refresh, canRun = () => true) {
  setInterval(() => { if (!document.hidden && canRun()) refresh(true); }, REFRESH_MS);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(true); });
}

async function getStatus() {
  const response = await fetch(getConfig().url + "/api/health", { cache: "no-store" });
  return await response.json();
}

// POST to the My Lights server with the app token. Throws with a readable message.
async function api(path, body) {
  const c = getConfig();
  if (!c.token) throw new Error("Add your app token in Settings (gear icon on the Lights screen).");
  const response = await fetch(c.url + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Authorization": "Bearer " + c.token },
    body: JSON.stringify(body)
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "Server returned " + response.status);
  return result;
}

function timeLeftText(endsAt) {
  const left = Math.ceil((endsAt - Date.now()) / 60000);
  return left <= 1 ? "Off in under 1 min" : "Off in " + left + " min";
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}
