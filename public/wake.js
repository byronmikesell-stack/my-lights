const $ = (id) => document.getElementById(id);
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function recall(key) { try { return localStorage.getItem(key); } catch { return null; } }
function getConfig() {
  return { url: recall("myLightsUrl") || window.location.origin, token: recall("myLightsToken") || "" };
}
function setPill(state, text, note = "") {
  $("pill").className = "pill " + state;
  $("pill-text").textContent = text;
  $("detail").textContent = note;
}

// Current choices on screen
let days = new Set([1, 2, 3, 4, 5]);
let color = "WARM_WHITE";

function showDays() {
  document.querySelectorAll(".day").forEach(d => d.classList.toggle("selected", days.has(Number(d.dataset.day))));
}
function showColor() {
  document.querySelectorAll("#wake-colors .swatch").forEach(s => s.classList.toggle("selected", s.dataset.color === color));
}
function showNext(wake) {
  if (!wake?.config?.enabled || !wake.nextWakeAt) { $("next-wake").textContent = "Off"; return; }
  const when = new Date(wake.nextWakeAt);
  $("next-wake").textContent = "Next: " + DAY_NAMES[when.getDay()] + " at " +
    when.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function showSaved(wake) {
  const c = wake?.config;
  if (c) {
    $("wake-on").checked = Boolean(c.enabled);
    if (c.time) $("wake-time").value = c.time;
    if (Array.isArray(c.days) && c.days.length) days = new Set(c.days);
    if (c.color) color = c.color;
  }
  showDays();
  showColor();
  showNext(wake);
}

async function load() {
  try {
    const response = await fetch(getConfig().url + "/api/health", { cache: "no-store" });
    const status = await response.json();
    showSaved(status.wake);
    if (!getConfig().token) setPill("bad", "Token needed", "Set your app token on the main screen first.");
    else setPill(status.alexaConnected ? "ok" : "bad", status.alexaConnected ? "Connected" : "Not linked");
  } catch {
    showSaved(null);
    setPill("bad", "Offline", "Can't reach the My Lights server.");
  }
}

async function save() {
  const c = getConfig();
  if (!c.token) { setPill("bad", "Token needed", "Set your app token on the main screen first."); return; }
  if ($("wake-on").checked && days.size === 0) { setPill("bad", "Pick a day", "Choose at least one day."); return; }
  setPill("busy", "Saving…");
  try {
    const response = await fetch(c.url + "/api/wake", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Authorization": "Bearer " + c.token },
      body: JSON.stringify({
        enabled: $("wake-on").checked,
        time: $("wake-time").value,
        days: [...days],
        color,
        tz: Intl.DateTimeFormat().resolvedOptions().timeZone
      })
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || "Server returned " + response.status);
    showSaved(result.wake);
    setPill("ok", result.wake?.config?.enabled ? "Saved" : "Wake-up off");
  } catch (error) {
    setPill("bad", "Not saved", error.message);
  }
}

document.querySelectorAll(".day").forEach(d => d.addEventListener("click", () => {
  const n = Number(d.dataset.day);
  if (days.has(n)) days.delete(n); else days.add(n);
  showDays();
}));
document.querySelectorAll("#wake-colors .swatch").forEach(s => s.addEventListener("click", () => {
  color = s.dataset.color;
  showColor();
}));
$("wake-on").addEventListener("change", save);
$("save").addEventListener("click", save);
load();
