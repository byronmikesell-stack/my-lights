// Sleep timer screen: presets, cancel, and the fade-out switch with its length buttons.
let endsAt = null;
let chosenMinutes = Number(recall("myLightsTimerMinutes")) || 0;
let fadeMinutes = Number(recall("myLightsFadeMin")) || 10;
$("fade").checked = recall("myLightsFade") === "1";

function show() {
  const running = endsAt && endsAt > Date.now();
  if (!running) endsAt = null;
  document.querySelectorAll(".preset").forEach(p => p.classList.toggle("selected", running && Number(p.dataset.minutes) === chosenMinutes));
  document.querySelectorAll(".fade-len").forEach(b => b.classList.toggle("selected", Number(b.dataset.fade) === fadeMinutes));
  $("fade-lengths").classList.toggle("dim", !$("fade").checked);
  $("cancel-timer").hidden = !running;
  if (!running) {
    $("countdown").textContent = "Off";
    $("countdown-sub").textContent = "Pick a time to turn the light off";
    return;
  }
  const left = Math.max(0, endsAt - Date.now());
  const m = Math.floor(left / 60000);
  $("countdown").textContent = m >= 1 ? m + " min" : "< 1 min";
  const at = new Date(endsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $("countdown-sub").textContent = "Light off at " + at + ($("fade").checked ? " · fades last " + fadeMinutes + " min" : "");
}
setInterval(show, 15000);

async function start(minutes, button) {
  clearToast();
  markLocalChange();
  // Light up the tapped preset right away, before the server answers.
  document.querySelectorAll(".preset").forEach(p => p.classList.toggle("selected", p === button));
  try {
    const result = await api("/api/timer", { minutes, fade: $("fade").checked, fadeMinutes });
    endsAt = result.timerEndsAt;
    chosenMinutes = minutes;
    remember("myLightsTimerMinutes", String(minutes));
    show();
    toast(minutes ? "Light off in " + minutes + " min" : "Timer canceled", "ok");
  } catch (error) {
    show();
    toast("Timer not set: " + error.message, "bad");
  }
}

async function saveFade() {
  markLocalChange();
  remember("myLightsFade", $("fade").checked ? "1" : "0");
  remember("myLightsFadeMin", String(fadeMinutes));
  show();
  if (!endsAt) return;
  try {
    await api("/api/timer", { fadeOnly: true, fade: $("fade").checked, fadeMinutes });
    toast($("fade").checked ? "Fades over the last " + fadeMinutes + " min" : "Fade off", "ok");
  } catch (error) {
    toast("Fade not changed: " + error.message, "bad");
  }
}

document.querySelectorAll(".preset").forEach(p => p.addEventListener("click", () => start(Number(p.dataset.minutes), p)));
$("cancel-timer").addEventListener("click", () => start(0, null));
$("fade").addEventListener("change", saveFade);
document.querySelectorAll(".fade-len").forEach(b => b.addEventListener("click", () => {
  fadeMinutes = Number(b.dataset.fade);
  $("fade").checked = true; // picking a length turns fading on
  saveFade();
}));

async function load(quiet = false) {
  const started = Date.now();
  try {
    const status = await getStatus();
    if (quiet && started < lastLocalChange) return;
    if (status.timer) {
      endsAt = status.timer.endsAt;
      $("fade").checked = Boolean(status.timer.fade);
      if (status.timer.fadeMinutes) fadeMinutes = status.timer.fadeMinutes;
    } else {
      endsAt = null;
    }
    problem("");
  } catch {
    problem("Can't reach the My Lights server.");
  }
  show();
}
show();
load();
autoRefresh(load);
