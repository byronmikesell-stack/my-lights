import { DurableObject } from "cloudflare:workers";
import { triggerRoutine } from "./alexa.js";

const LWA_TOKEN_URL = "https://api.amazon.com/auth/o2/token";
const LEVELS = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
const DEFAULT_LEVEL = 100;
const RAMP_MINUTES = 15;
const DEFAULT_FADE_MINUTES = 10;
const RAMP_MS = RAMP_MINUTES * 60000;

// One Durable Object holds the Alexa tokens and the brightness level.
// Unlike KV it never returns a stale copy, and every token refresh runs one
// at a time, so a rotated refresh token is never reused.
export class LightsStore extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.queue = Promise.resolve();
  }

  // Runs fn after every earlier queued call has finished.
  serial(fn) {
    const run = this.queue.then(fn, fn);
    this.queue = run.catch(() => {});
    return run;
  }

  async getAccount() {
    return (await this.ctx.storage.get("account")) || null;
  }

  async setAccount(account) {
    return this.serial(() => this.ctx.storage.put("account", account));
  }

  async clearAccount() {
    return this.serial(() => this.ctx.storage.delete("account"));
  }

  // Returns an account with a usable access token. With force=true the token
  // is refreshed unless someone already replaced staleAccessToken.
  async freshAccount(force = false, staleAccessToken = "") {
    return this.serial(async () => {
      const account = await this.ctx.storage.get("account");
      if (!account?.accessToken) throw new Error("Alexa has not been linked to My Lights yet.");
      if (force) {
        if (staleAccessToken && account.accessToken !== staleAccessToken) return account;
      } else if (account.expiresAt && Date.now() < account.expiresAt - 60000) {
        return account;
      }
      const updated = await refreshTokens(this.env, account);
      await this.ctx.storage.put("account", updated);
      return updated;
    });
  }

  async stepLevel(direction) {
    return this.serial(async () => {
      const stored = await this.ctx.storage.get("level");
      const current = LEVELS.includes(stored) ? stored : DEFAULT_LEVEL;
      const index = LEVELS.indexOf(current) + (direction === "UP" ? 1 : -1);
      const next = LEVELS[Math.min(LEVELS.length - 1, Math.max(0, index))];
      await this.ctx.storage.put("level", next);
      return next;
    });
  }

  async getLevel() {
    const stored = await this.ctx.storage.get("level");
    return LEVELS.includes(stored) ? stored : DEFAULT_LEVEL;
  }

  async setLevel(level) {
    if (!LEVELS.includes(level)) throw new Error("Unknown brightness level.");
    return this.serial(() => this.ctx.storage.put("level", level));
  }

  // ---- Shared "last set" light state (same on every phone) ----
  async getLight() {
    return (await this.ctx.storage.get("light")) || { color: "WHITE", on: true };
  }

  async setLight(change) {
    return this.serial(async () => {
      const light = (await this.ctx.storage.get("light")) || { color: "WHITE", on: true };
      await this.ctx.storage.put("light", { ...light, ...change });
    });
  }

  // ---- Sleep timer, optionally fading out 10% at a time ----
  async setTimer(minutes, fade = false, fadeMinutes = DEFAULT_FADE_MINUTES) {
    return this.serial(async () => {
      const now = Date.now();
      const level = await this.currentLevel();
      const timer = { endsAt: now + minutes * 60000, startedAt: now, fade: Boolean(fade), fadeMinutes, startLevel: level, step: 0 };
      await this.ctx.storage.put("timer", timer);
      await this.ctx.storage.delete("timerEndsAt"); // older format
      await this.reschedule();
      return timer.endsAt;
    });
  }

  // Turns fading on or off for a running timer, fading from the current level.
  async setTimerFade(fade, fadeMinutes = DEFAULT_FADE_MINUTES) {
    return this.serial(async () => {
      const timer = await this.ctx.storage.get("timer");
      if (!timer || timer.endsAt <= Date.now()) return null;
      Object.assign(timer, { fade: Boolean(fade), fadeMinutes, startedAt: Date.now(), startLevel: await this.currentLevel(), step: 0 });
      await this.ctx.storage.put("timer", timer);
      await this.reschedule();
      return timer.endsAt;
    });
  }

  // A brightness change by hand before the fade starts becomes the fade's starting
  // point; during the fade it stops the fade. The timer keeps running either way.
  async brightnessChangedByHand(level) {
    return this.serial(async () => {
      const timer = await this.ctx.storage.get("timer");
      if (!timer?.fade) return;
      if (Date.now() < fadeStart(timer) && timer.step === 0) {
        timer.startLevel = level;
      } else {
        timer.fade = false;
      }
      await this.ctx.storage.put("timer", timer);
      await this.reschedule();
    });
  }

  async cancelTimer() {
    return this.serial(async () => {
      await this.ctx.storage.delete("timer");
      await this.ctx.storage.delete("timerEndsAt");
      await this.reschedule();
    });
  }

  async getTimer() {
    const timer = await this.ctx.storage.get("timer");
    return timer && timer.endsAt > Date.now()
      ? { endsAt: timer.endsAt, fade: timer.fade, fadeMinutes: timer.fadeMinutes || DEFAULT_FADE_MINUTES }
      : null;
  }

  // ---- Wake-up light: brightens 10% -> 100% over RAMP_MINUTES before the set time ----
  async setWake(config) {
    return this.serial(async () => {
      await this.ctx.storage.put("wake", config);
      const startAt = config.enabled ? nextWakeStart(config, Date.now()) : null;
      if (startAt) await this.ctx.storage.put("wakeRun", { startAt, step: 0 });
      else await this.ctx.storage.delete("wakeRun");
      await this.reschedule();
      return await this.getWake();
    });
  }

  async getWake() {
    const config = (await this.ctx.storage.get("wake")) || null;
    const run = await this.ctx.storage.get("wakeRun");
    return { config, nextWakeAt: config?.enabled && run ? run.startAt + RAMP_MS : null };
  }

  async currentLevel() {
    const stored = await this.ctx.storage.get("level");
    return LEVELS.includes(stored) ? stored : DEFAULT_LEVEL;
  }

  // One alarm serves both the timer and the wake-up light: set it for whichever is next.
  async reschedule() {
    const times = [timerNextAt(await this.ctx.storage.get("timer")), wakeNextAt(await this.ctx.storage.get("wakeRun"))]
      .filter(t => t);
    if (times.length) await this.ctx.storage.setAlarm(Math.min(...times));
    else await this.ctx.storage.deleteAlarm();
  }

  // Sends one command through Alexa, waiting for the sensor to reset.
  async sendFromAlarm(command) {
    const pending = [];
    try {
      await triggerRoutine({ ...this.env, __store: this }, { waitUntil: p => pending.push(p) }, command);
      await Promise.all(pending);
      return true;
    } catch (error) {
      console.error(`Scheduled ${command} failed:`, error.message);
      return false;
    }
  }

  async alarm() {
    const now = Date.now() + 1000;
    // Decide what is due (inside the queue), then send it (outside, so token refreshes can run).
    const actions = await this.serial(async () => {
      const due = [];
      await this.ctx.storage.delete("timerEndsAt");
      const timer = await this.ctx.storage.get("timer");
      const timerAt = timerNextAt(timer);
      if (timerAt && timerAt <= now) {
        if (timer.fade && timer.step < fadeDrops(timer)) {
          timer.step += 1;
          const level = timer.startLevel - 10 * timer.step;
          due.push({ command: `LEVEL_${level}`, level });
          await this.ctx.storage.put("timer", timer);
        } else {
          due.push({ command: "OFF", off: true });
          await this.ctx.storage.delete("timer");
        }
      }
      const config = await this.ctx.storage.get("wake");
      const run = await this.ctx.storage.get("wakeRun");
      const wakeAt = config?.enabled ? wakeNextAt(run) : null;
      if (wakeAt && wakeAt <= now) {
        const level = 10 * (run.step + 1);
        if (run.step === 0 && config.color) due.push({ command: config.color, color: config.color });
        due.push({ command: `LEVEL_${level}`, level });
        run.step += 1;
        if (run.step >= LEVELS.length) {
          const next = nextWakeStart(config, Date.now() + 60000);
          if (next) await this.ctx.storage.put("wakeRun", { startAt: next, step: 0 });
          else await this.ctx.storage.delete("wakeRun");
        } else {
          await this.ctx.storage.put("wakeRun", run);
        }
      }
      await this.reschedule();
      return due;
    });
    for (const action of actions) {
      const sent = await this.sendFromAlarm(action.command);
      if (!sent) continue;
      if (action.off) await this.setLight({ on: false });
      if (action.color) await this.setLight({ color: action.color, on: true });
      if (action.level) {
        await this.setLevel(action.level);
        await this.setLight({ on: true });
      }
    }
  }

  async resetLevel() {
    return this.serial(() => this.ctx.storage.put("level", DEFAULT_LEVEL));
  }
}

async function refreshTokens(env, account) {
  const clientId = (env.ALEXA_SKILL_CLIENT_ID || "").trim();
  const clientSecret = (env.ALEXA_SKILL_CLIENT_SECRET || "").trim();
  if (!account.refreshToken || !clientId || !clientSecret) {
    throw new Error("Alexa Event Gateway refresh credentials are unavailable.");
  }
  const response = await fetch(LWA_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded;charset=UTF-8" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: account.refreshToken,
      client_id: clientId,
      client_secret: clientSecret
    })
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) {
    // Amazon's error code only; never log tokens or secrets.
    console.error("Alexa LWA refresh failed:", JSON.stringify({
      httpStatus: response.status,
      error: data.error || null,
      errorDescription: data.error_description || null
    }));
    throw new Error(`Amazon could not refresh the Alexa Event Gateway token (${data.error || "HTTP " + response.status}).`);
  }
  return {
    ...account,
    accessToken: data.access_token,
    refreshToken: data.refresh_token || account.refreshToken,
    expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000
  };
}

// ---- Schedule helpers ----

// Number of 10% dimming steps a fading timer takes before turning off.
function fadeDrops(timer) {
  return Math.max(0, Math.round(timer.startLevel / 10) - 1);
}

// The fade happens during the last fadeMinutes of the timer (or all of it, if shorter).
function fadeStart(timer) {
  const window = (timer.fadeMinutes || DEFAULT_FADE_MINUTES) * 60000;
  return Math.max(timer.startedAt, timer.endsAt - window);
}

// When the timer next needs to do something: a dimming step, or the final OFF.
function timerNextAt(timer) {
  if (!timer) return null;
  const drops = timer.fade ? fadeDrops(timer) : 0;
  if (timer.fade && timer.step < drops) {
    const start = fadeStart(timer);
    return start + ((timer.step + 1) * (timer.endsAt - start)) / (drops + 1);
  }
  return timer.endsAt;
}

// Steps 0..9 of the ramp (10% .. 100%) are spread evenly over RAMP_MS.
function wakeNextAt(run) {
  if (!run) return null;
  return run.startAt + (run.step * RAMP_MS) / (LEVELS.length - 1);
}

// Start of the next ramp (RAMP_MS before the wake time) on an allowed day, after `after`.
export function nextWakeStart(config, after) {
  if (!config?.enabled || !config.days?.length) return null;
  const [hh, mm] = config.time.split(":").map(Number);
  for (let d = 0; d < 9; d++) {
    const p = zonedParts(after + d * 86400000, config.tz);
    if (!config.days.includes(p.weekday)) continue;
    const wakeAt = zonedToUtc(p.year, p.month, p.day, hh, mm, config.tz);
    if (wakeAt - RAMP_MS > after) return wakeAt - RAMP_MS;
  }
  return null;
}

const WEEKDAYS = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function zonedParts(ms, tz) {
  const parts = {};
  new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", weekday: "short",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit"
  }).formatToParts(new Date(ms)).forEach(x => { parts[x.type] = x.value; });
  return {
    year: +parts.year, month: +parts.month, day: +parts.day,
    hour: +parts.hour, minute: +parts.minute, second: +parts.second, weekday: WEEKDAYS[parts.weekday]
  };
}

// Converts a wall-clock time in `tz` to UTC milliseconds (handles daylight saving).
function zonedToUtc(year, month, day, hour, minute, tz) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const offsetAt = ms => {
    const p = zonedParts(ms, tz);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  };
  let t = guess - offsetAt(guess);
  const second = guess - offsetAt(t);
  if (second !== t) t = second;
  return t;
}
