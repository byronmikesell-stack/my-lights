// Wake-up screen. Every change saves right away; there is no Save button.
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
let days = new Set([1, 2, 3, 4, 5]);
let color = "WARM_WHITE";

function showChoices() {
  document.querySelectorAll(".day").forEach(d => d.classList.toggle("selected", days.has(Number(d.dataset.day))));
  document.querySelectorAll(".wake-colors .swatch").forEach(s => s.classList.toggle("selected", s.dataset.color === color));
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
    if (Array.isArray(c.days)) days = new Set(c.days);
    if (c.color) color = c.color;
  }
  showChoices();
  showNext(wake);
}

let saveTimer = null;
function saveSoon() { markLocalChange(); clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); }
async function save() {
  clearToast();
  markLocalChange();
  if ($("wake-on").checked && days.size === 0) { toast("Pick at least one day.", "bad"); return; }
  try {
    const result = await api("/api/wake", {
      enabled: $("wake-on").checked,
      time: $("wake-time").value,
      days: [...days],
      color,
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone
    });
    showSaved(result.wake);
    toast(result.wake?.config?.enabled ? "Wake-up saved" : "Wake-up off", "ok");
  } catch (error) {
    toast("Not saved: " + error.message, "bad");
  }
}

document.querySelectorAll(".day").forEach(d => d.addEventListener("click", () => {
  const n = Number(d.dataset.day);
  if (days.has(n)) days.delete(n); else days.add(n);
  showChoices();
  saveSoon();
}));
document.querySelectorAll(".wake-colors .swatch").forEach(s => s.addEventListener("click", () => {
  color = s.dataset.color;
  showChoices();
  saveSoon();
}));
$("wake-on").addEventListener("change", save);
$("wake-time").addEventListener("change", saveSoon);

async function load(quiet = false) {
  const started = Date.now();
  try {
    const status = await getStatus();
    // Leave your edits alone while you're changing things on this screen.
    if (quiet && (started < lastLocalChange + 3000 || document.activeElement === $("wake-time"))) return;
    showSaved(status.wake);
    problem("");
  } catch {
    if (!quiet) showSaved(null);
    problem("Can't reach the My Lights server.");
  }
}
showChoices();
load();
autoRefresh(load);
