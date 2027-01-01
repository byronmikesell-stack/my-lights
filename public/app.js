// Lights screen: colors, brightness, power and the "last set" card.
const power = $("power");
const meter = $("meter");
let currentLevel = 0;

for (let i = 0; i < 10; i++) {
  const seg = document.createElement("i");
  seg.style.backgroundPosition = (i * 11.1) + "% 0";
  meter.appendChild(seg);
}

function showLevel(level) {
  const n = Number(level);
  if (!n) return;
  $("level-text").textContent = n + "%";
  $("now-level").textContent = n + "%";
  [...meter.children].forEach((seg, i) => seg.classList.toggle("on", i < n / 10));
  $("now-bar-fill").style.width = n + "%";
  $("now-knob").style.left = n + "%";
  meter.setAttribute("aria-valuenow", n);
  $("now-slider").setAttribute("aria-valuenow", n);
  document.documentElement.style.setProperty("--dot-bright", (0.45 + 0.55 * n / 100).toFixed(2));
}

function showLight(color, isOn) {
  document.querySelectorAll(".swatch").forEach(s => s.classList.toggle("selected", isOn && s.dataset.command === color));
  power.classList.toggle("off", !isOn);
  power.setAttribute("aria-label", isOn ? "Turn light off" : "Turn light on (white)");
  $("now").classList.toggle("off", !isOn);
  $("now-color").textContent = isOn ? (NAMES[color] || "White") : "Off";
  document.documentElement.style.setProperty("--glow", GLOW[color] || GLOW.WHITE);
}
function restoreLight() {
  showLight(recall("myLightsColor") || "WHITE", recall("myLightsOn") !== "0");
}

// Timer line on the card
let timer = null;
function showTimerLine() {
  const el = $("now-timer");
  if (!timer || timer.endsAt <= Date.now()) { el.hidden = true; return; }
  el.textContent = "☾ " + timeLeftText(timer.endsAt) + (timer.fade ? " · fade " + timer.fadeMinutes + " min" : "");
  el.hidden = false;
}
setInterval(showTimerLine, 15000);

let sending = 0;
window.dragging = false;

async function send(command, button) {
  clearToast();
  markLocalChange();
  sending++;
  try {
    const result = await api("/api/command", { command });
    if (command === "OFF") {
      remember("myLightsOn", "0");
      timer = null;
    } else {
      remember("myLightsOn", "1");
      if (GLOW[command]) remember("myLightsColor", command);
    }
    if (command === "WHITE") { currentLevel = 100; showLevel(100); }
    if (result.level) { currentLevel = result.level; showLevel(result.level); }
    restoreLight();
    showTimerLine();
    const target = button.querySelector(".chip") || button;
    target.classList.remove("flash"); void target.offsetWidth; target.classList.add("flash");
    markLocalChange();
    return true;
  } catch (error) {
    toast("Didn't send: " + error.message, "bad");
    button.classList.add("shake");
    setTimeout(() => button.classList.remove("shake"), 450);
    return false;
  } finally {
    sending--;
  }
}

document.querySelectorAll("[data-command]").forEach(button => {
  button.addEventListener("click", () => send(button.dataset.command, button));
});
power.addEventListener("click", () => send(power.classList.contains("off") ? "WHITE" : "OFF", power));

// Drag (or tap) either brightness bar. It snaps to 10% steps and sends when you let go.
function levelAt(el, clientX) {
  const r = el.getBoundingClientRect();
  const frac = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  return Math.min(10, Math.max(1, Math.ceil(frac * 10))) * 10;
}
function makeDraggable(el) {
  let dragging = false;
  let level = 0;
  el.addEventListener("pointerdown", e => {
    dragging = true;
    window.dragging = true;
    el.setPointerCapture(e.pointerId);
    el.classList.add("dragging");
    level = levelAt(el, e.clientX);
    showLevel(level);
  });
  el.addEventListener("pointermove", e => {
    if (!dragging) return;
    const next = levelAt(el, e.clientX);
    if (next !== level) { level = next; showLevel(level); }
  });
  const finish = async () => {
    if (!dragging) return;
    dragging = false;
    window.dragging = false;
    el.classList.remove("dragging");
    if (level === currentLevel) return;
    const before = currentLevel;
    const ok = await send("LEVEL_" + level, el);
    if (!ok && before) showLevel(before);
  };
  el.addEventListener("pointerup", finish);
  el.addEventListener("pointercancel", finish);
}
makeDraggable(meter);
makeDraggable($("now-slider"));

async function refreshStatus(quiet = false) {
  const started = Date.now();
  try {
    const status = await getStatus();
    // Don't overwrite what you just tapped or are dragging with an older answer.
    if (quiet && (sending || window.dragging || started < lastLocalChange)) return;
    if (status.level) { currentLevel = status.level; showLevel(status.level); }
    if (status.light) {
      if (status.light.color) remember("myLightsColor", status.light.color);
      remember("myLightsOn", status.light.on ? "1" : "0");
    }
    restoreLight();
    timer = status.timer || null;
    showTimerLine();
    if (!getConfig().token) problem("Add your app token in Settings to control the light.");
    else if (!status.alexaConnected) problem("Alexa isn't linked. Relink the My Lights skill in the Alexa app.");
    else problem("");
  } catch {
    problem("Can't reach the My Lights server. Check your connection.");
  }
}

// Settings dialog: opens locked; editing needs "Change…", and a blank token is never saved.
const dialog = $("settings");
function showSettingsView() {
  const c = getConfig();
  $("view-url").textContent = c.url.replace(/^https:\/\//, "");
  $("view-token").textContent = c.token ? "••••••••" + c.token.slice(-4) : "Not set";
  $("copy-token").hidden = !c.token;
  $("settings-view").hidden = false;
  $("settings-edit").hidden = true;
}
$("open-settings").addEventListener("click", () => {
  showSettingsView();
  dialog.showModal();
});
$("done-settings").addEventListener("click", () => dialog.close());
$("copy-token").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(getConfig().token);
    $("copy-token").textContent = "Copied";
    setTimeout(() => { $("copy-token").textContent = "Copy"; }, 1500);
  } catch {
    $("copy-token").textContent = "Can't copy";
  }
});
$("edit-settings").addEventListener("click", () => {
  const c = getConfig();
  $("api-url").value = c.url;
  $("api-token").value = c.token;
  $("settings-view").hidden = true;
  $("settings-edit").hidden = false;
});
$("cancel-settings").addEventListener("click", showSettingsView);
$("save-settings").addEventListener("click", () => {
  const url = $("api-url").value.trim().replace(/\/+$/, "");
  const token = $("api-token").value.trim();
  if (!url.startsWith("https://")) { toast("Use a secure https:// address.", "bad"); return; }
  if (!token) { toast("The app token can't be blank. Nothing was changed.", "bad"); return; }
  remember("myLightsUrl", url);
  remember("myLightsToken", token);
  dialog.close();
  clearToast();
  refreshStatus();
});

restoreLight();
refreshStatus();
autoRefresh(refreshStatus, () => !dialog.open);
