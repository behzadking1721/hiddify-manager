// Dashboard backend: signs the owner in with a password and talks to the
// Hiddify panel API on their behalf. The panel's admin link never reaches the browser.
import crypto, { createHmac, timingSafeEqual } from "node:crypto";

export const config = { path: "/api/*" };

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COOKIE = "hd_session";
const SESSION_SECONDS = 60 * 60 * 12;
const UPSTREAM_TIMEOUT_MS = 15_000;
const USER_MODES = new Set(["no_reset", "monthly", "weekly", "daily"]);

// ---------- configuration ----------

function readPanel() {
  const raw = (process.env.HIDDIFY_ADMIN_LINK || "").trim();
  if (!raw) return { error: "HIDDIFY_ADMIN_LINK تنظیم نشده است" };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { error: "HIDDIFY_ADMIN_LINK یک آدرس معتبر نیست" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { error: "HIDDIFY_ADMIN_LINK باید با https:// شروع شود" };
  }
  const segments = url.pathname.split("/").filter(Boolean);
  const uuidIndex = segments.findIndex((s) => UUID_RE.test(s));
  const apiKey = (process.env.HIDDIFY_API_KEY || "").trim() || (uuidIndex >= 0 ? segments[uuidIndex] : "");
  const proxyPath = uuidIndex > 0 ? segments[0] : uuidIndex === -1 ? segments[0] : "";
  if (!proxyPath) return { error: "مسیر ادمین در HIDDIFY_ADMIN_LINK پیدا نشد" };
  if (!apiKey) return { error: "UUID ادمین در HIDDIFY_ADMIN_LINK پیدا نشد" };
  return {
    origin: url.origin,
    apiBase: `${url.origin}/${proxyPath}/api/v2/admin`,
    apiKey,
  };
}

const panel = readPanel();
const password = process.env.DASHBOARD_PASSWORD || "";
// Demo mode: no panel link configured, so sample data is served instead of a real panel.
// The real panel takes over automatically once HIDDIFY_ADMIN_LINK is set.
const demo = Boolean(panel.error);
// Session signatures are keyed by the password and the panel key, so changing
// either one signs everyone out.
const sessionKey = createHmac("sha256", "hiddify-dashboard").update(`${password}\u0000${panel.apiKey || ""}`).digest();

// ---------- demo data (used only while HIDDIFY_ADMIN_LINK is unset) ----------

const daysAgo = (d) => new Date(Date.now() - d * 86_400_000).toISOString().slice(0, 10);
const minutesAgo = (m) => new Date(Date.now() - m * 60_000).toISOString();
const demoUsers = [
  ["نگار - موبایل", 50, 18.4, 30, daysAgo(9), minutesAgo(1), true, "تمدید ماهانه"],
  ["کامیار", 30, 27.9, 30, daysAgo(22), minutesAgo(3), true, ""],
  ["دفتر - لپ‌تاپ", 100, 41.27, 90, daysAgo(40), minutesAgo(180), true, "اینترنت محل کار"],
  ["مامان", 10, 2.6, 60, daysAgo(14), minutesAgo(60 * 26), true, ""],
  ["رهام", 20, 20.1, 30, daysAgo(25), minutesAgo(60 * 50), true, "حجم تمام شد"],
  ["مهمان تست", 5, 0, 7, null, null, true, "هنوز وصل نشده"],
  ["پرستو", 40, 12.85, 30, daysAgo(34), minutesAgo(60 * 24 * 5), true, ""],
  ["تلویزیون خانه", 200, 63.4, 30, daysAgo(3), minutesAgo(12), false, "موقتاً قطع"],
].map(([name, limit, used, days, start, online, enable, comment], i) => ({
  uuid: `0d3a${String(i).padStart(4, "0")}-5c1e-4b7a-9f2d-${(0x1a2b3c4d5e6f + i * 7919).toString(16).padStart(12, "0").slice(-12)}`,
  name,
  usage_limit_GB: limit,
  current_usage_GB: used,
  package_days: days,
  start_date: start,
  last_online: online,
  mode: i === 0 ? "monthly" : "no_reset",
  comment,
  telegram_id: null,
  enable,
  is_active: enable,
}));

function mockHiddify(path, { method = "GET", body } = {}) {
  if (path === "/me/") return { name: "نمایشی", mode: "super_admin", lang: "fa" };
  if (path === "/server_status/") {
    const wobble = (base, spread) => Math.round((base + (Math.random() - 0.5) * spread) * 10) / 10;
    return {
      stats: {
        system: {
          cpu_percent: wobble(23.6, 8), num_cpus: 2, load_avg_5min: 0.31,
          ram_used: wobble(1.37, 0.1), ram_total: 3.83, disk_used: 14.2, disk_total: 39.3,
          total_connections: 214, total_unique_ips: 37,
          net_total_cumulative_GB: 812.6, net_sent_cumulative_GB: 401.9,
        },
        top5: [],
      },
      usage_history: {
        today: { usage: 9.42 * 1024 ** 3, online: 5 },
        h24: { usage: 13.7 * 1024 ** 3, online: 6 },
        m5: { usage: 0.21 * 1024 ** 3, online: 3 },
        yesterday: { usage: 11.3 * 1024 ** 3, online: 6 },
        last_30_days: { usage: 287.4 * 1024 ** 3, online: 8 },
        total: { usage: 812.6 * 1024 ** 3, online: 8, users: demoUsers.length },
      },
    };
  }
  if (path === "/user/" && method === "GET") return demoUsers;
  if (path === "/user/" && method === "POST") {
    const user = { uuid: crypto.randomUUID(), current_usage_GB: 0, start_date: null, last_online: null, is_active: true, telegram_id: null, comment: "", ...body };
    demoUsers.unshift(user);
    return user;
  }
  const m = path.match(/^\/user\/([0-9a-f-]{36})\/$/);
  const idx = m ? demoUsers.findIndex((u) => u.uuid === m[1]) : -1;
  if (idx === -1) throw new UpstreamError(404, "کاربر پیدا نشد");
  if (method === "PATCH") {
    Object.assign(demoUsers[idx], body);
    if ("enable" in body) demoUsers[idx].is_active = body.enable;
    return demoUsers[idx];
  }
  if (method === "DELETE") {
    demoUsers.splice(idx, 1);
    return { status: 200, msg: "ok" };
  }
  return demoUsers[idx];
}

// ---------- helpers ----------

const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers },
  });

const sign = (value) => createHmac("sha256", sessionKey).update(value).digest("base64url");

function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  if (ab.length !== bb.length) {
    timingSafeEqual(ab, ab);
    return false;
  }
  return timingSafeEqual(ab, bb);
}

function readCookie(req, name) {
  const header = req.headers.get("cookie") || "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return "";
}

function isAuthed(req) {
  // Without a password the dashboard is only open in demo mode; a real panel is never exposed unprotected.
  if (!password) return demo;
  const token = readCookie(req, COOKIE);
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < Date.now() / 1000) return false;
  return safeEqual(sig, sign(exp));
}

function sessionCookie(req, value, maxAge) {
  const secure = new URL(req.url).protocol === "https:" ? "; Secure" : "";
  return `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`;
}

// Login throttling per IP. Kept in memory: it resets on restart, which is acceptable
// for slowing down guessing on a single-owner dashboard.
const attempts = new Map();
function tooManyAttempts(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || now - entry.first > 15 * 60_000) return false;
  return entry.count >= 8;
}
function recordFailure(ip) {
  const now = Date.now();
  const entry = attempts.get(ip);
  if (!entry || now - entry.first > 15 * 60_000) attempts.set(ip, { first: now, count: 1 });
  else entry.count += 1;
  if (attempts.size > 5000) attempts.clear();
}

class UpstreamError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function hiddify(path, options = {}) {
  if (demo) return mockHiddify(path, options);
  return realHiddify(path, options);
}

async function realHiddify(path, { method = "GET", body } = {}) {
  let res;
  try {
    res = await fetch(`${panel.apiBase}${path}`, {
      method,
      headers: {
        "Hiddify-API-Key": panel.apiKey,
        accept: "application/json",
        ...(body ? { "content-type": "application/json" } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    });
  } catch (err) {
    const reason = err?.name === "TimeoutError" ? "پنل در زمان مقرر پاسخ نداد" : "اتصال به پنل برقرار نشد";
    throw new UpstreamError(502, reason);
  }
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
    // Some panel endpoints return JSON encoded as a string.
    if (typeof data === "string" && /^[[{]/.test(data.trim())) data = JSON.parse(data);
  } catch {
    data = null;
  }
  if (!res.ok) {
    const msg =
      (data && (data.message || data.msg || data.detail?.json?.message)) ||
      (res.status === 401 || res.status === 403 ? "کلید API پنل پذیرفته نشد" : `پنل خطای ${res.status} برگرداند`);
    const err = new UpstreamError(res.status, typeof msg === "string" ? msg : JSON.stringify(msg));
    err.data = data;
    throw err;
  }
  return data;
}

// Whitelist of user fields the dashboard may write.
function cleanUserInput(input, { partial }) {
  const out = {};
  const errors = [];
  if (!input || typeof input !== "object") return { errors: ["بدنهٔ درخواست نامعتبر است"] };

  if ("name" in input) {
    const name = String(input.name ?? "").trim();
    if (!name || name.length > 128) errors.push("نام باید بین ۱ تا ۱۲۸ نویسه باشد");
    else out.name = name;
  } else if (!partial) errors.push("نام الزامی است");

  for (const [key, label, min, max, integer] of [
    ["usage_limit_GB", "حجم", 0, 100000, false],
    ["package_days", "تعداد روز", 0, 10000, true],
    ["current_usage_GB", "مصرف فعلی", 0, 100000, false],
  ]) {
    if (!(key in input) || input[key] === "" || input[key] === null) continue;
    const n = Number(input[key]);
    if (!Number.isFinite(n) || n < min || n > max || (integer && !Number.isInteger(n))) errors.push(`${label} نامعتبر است`);
    else out[key] = n;
  }

  if ("mode" in input && input.mode) {
    if (!USER_MODES.has(input.mode)) errors.push("نوع بازنشانی نامعتبر است");
    else out.mode = input.mode;
  }
  if ("comment" in input) out.comment = String(input.comment ?? "").slice(0, 1000);
  if ("telegram_id" in input) {
    if (input.telegram_id === "" || input.telegram_id === null) out.telegram_id = null;
    else if (!/^\d{1,20}$/.test(String(input.telegram_id))) errors.push("شناسهٔ تلگرام باید عدد باشد");
    else out.telegram_id = Number(input.telegram_id);
  }
  if ("enable" in input) out.enable = Boolean(input.enable);
  if ("start_date" in input) {
    if (input.start_date === null || input.start_date === "") out.start_date = null;
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.start_date))) errors.push("تاریخ شروع نامعتبر است");
    else out.start_date = String(input.start_date);
  }
  return { out, errors };
}

// The client (subscription) path differs from the admin path. Look it up once
// and keep only that value; nothing else from the config dump is used.
let clientPathPromise = null;
function findKey(obj, key, depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 6) return undefined;
  if (Object.prototype.hasOwnProperty.call(obj, key) && typeof obj[key] === "string") return obj[key];
  for (const v of Object.values(obj)) {
    const found = findKey(v, key, depth + 1);
    if (found) return found;
  }
  return undefined;
}
async function subscriptionBase() {
  if (demo) return "https://panel.example.com/CLIENT_PATH";
  const override = (process.env.HIDDIFY_USER_LINK_BASE || "").trim().replace(/\/+$/, "");
  if (override) return override;
  clientPathPromise ??= hiddify("/all-configs/")
    .then((cfg) => findKey(cfg, "proxy_path_client") || null)
    .catch(() => {
      clientPathPromise = null;
      return null;
    });
  const clientPath = await clientPathPromise;
  return clientPath ? `${panel.origin}/${clientPath}` : null;
}

async function readJson(req) {
  try {
    return await req.json();
  } catch {
    return null;
  }
}

// ---------- routes ----------

async function route(req, context, path) {
  const method = req.method;

  if (path === "/api/session" && method === "GET") {
    return json({
      authenticated: isAuthed(req),
      passwordSet: Boolean(password),
      panelConfigured: !panel.error,
      demo,
      panelError: panel.error || null,
      panelHost: panel.error ? null : new URL(panel.origin).host,
    });
  }

  if (path === "/api/login" && method === "POST") {
    if (!password) return json({ error: "DASHBOARD_PASSWORD تنظیم نشده است" }, 503);
    const ip = context?.ip || "unknown";
    if (tooManyAttempts(ip)) return json({ error: "تلاش‌های ناموفق زیاد بود. ۱۵ دقیقه بعد دوباره امتحان کنید" }, 429);
    const body = await readJson(req);
    if (!body || !safeEqual(String(body.password ?? ""), password)) {
      recordFailure(ip);
      await new Promise((r) => setTimeout(r, 600));
      return json({ error: "رمز عبور اشتباه است" }, 401);
    }
    attempts.delete(ip);
    const exp = String(Math.floor(Date.now() / 1000) + SESSION_SECONDS);
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(req, `${exp}.${sign(exp)}`, SESSION_SECONDS) });
  }

  if (path === "/api/logout" && method === "POST") {
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(req, "", 0) });
  }

  // Everything below requires a session and a configured panel.
  if (!isAuthed(req)) return json({ error: "ابتدا وارد شوید" }, 401);

  // Mutations must be same-origin JSON requests.
  if (method !== "GET") {
    const ct = req.headers.get("content-type") || "";
    const origin = req.headers.get("origin");
    if (origin && origin !== new URL(req.url).origin) return json({ error: "درخواست از مبدأ نامعتبر" }, 403);
    if (method !== "DELETE" && !ct.includes("application/json")) return json({ error: "نوع محتوا باید JSON باشد" }, 415);
  }

  if (path === "/api/overview" && method === "GET") {
    const [me, status] = await Promise.all([
      hiddify("/me/").catch(() => null),
      hiddify("/server_status/"),
    ]);
    return json({
      admin: me ? { name: me.name, mode: me.mode, lang: me.lang } : null,
      system: status?.stats?.system || null,
      top: Array.isArray(status?.stats?.top5) ? status.stats.top5.slice(0, 5) : [],
      usage: status?.usage_history || null,
    });
  }

  if (path === "/api/users" && method === "GET") {
    let users;
    try {
      users = await hiddify("/user/");
    } catch (err) {
      // The panel answers 404 when the admin has no users yet.
      if (err.status === 404) users = [];
      else throw err;
    }
    const base = await subscriptionBase();
    return json({
      subscriptionBase: base,
      users: (Array.isArray(users) ? users : []).map((u) => ({
        uuid: u.uuid,
        name: u.name,
        usage_limit_GB: u.usage_limit_GB,
        current_usage_GB: u.current_usage_GB,
        package_days: u.package_days,
        start_date: u.start_date,
        last_online: u.last_online,
        last_reset_time: u.last_reset_time,
        mode: u.mode,
        comment: u.comment,
        telegram_id: u.telegram_id,
        enable: u.enable,
        is_active: u.is_active,
      })),
    });
  }

  if (path === "/api/users" && method === "POST") {
    const { out, errors } = cleanUserInput(await readJson(req), { partial: false });
    if (errors.length) return json({ error: errors.join("، ") }, 400);
    const created = await hiddify("/user/", { method: "POST", body: { enable: true, mode: "no_reset", ...out } });
    return json({ user: created }, 201);
  }

  const userMatch = path.match(/^\/api\/users\/([0-9a-f-]{36})(\/reset|\/renew)?$/i);
  if (userMatch && UUID_RE.test(userMatch[1])) {
    const uuid = userMatch[1].toLowerCase();
    const action = userMatch[2];

    if (!action && method === "PATCH") {
      const { out, errors } = cleanUserInput(await readJson(req), { partial: true });
      if (errors.length) return json({ error: errors.join("، ") }, 400);
      if (!Object.keys(out).length) return json({ error: "تغییری ارسال نشد" }, 400);
      return json({ user: await hiddify(`/user/${uuid}/`, { method: "PATCH", body: out }) });
    }
    if (!action && method === "DELETE") {
      await hiddify(`/user/${uuid}/`, { method: "DELETE" });
      return json({ ok: true });
    }
    if (action === "/reset" && method === "POST") {
      return json({ user: await hiddify(`/user/${uuid}/`, { method: "PATCH", body: { current_usage_GB: 0 } }) });
    }
    if (action === "/renew" && method === "POST") {
      const today = new Date().toISOString().slice(0, 10);
      return json({
        user: await hiddify(`/user/${uuid}/`, { method: "PATCH", body: { current_usage_GB: 0, start_date: today, enable: true } }),
      });
    }
  }

  return json({ error: "مسیر پیدا نشد" }, 404);
}

export default async function handler(req, context) {
  const path = new URL(req.url).pathname.replace(/\/+$/, "") || "/";
  try {
    return await route(req, context, path);
  } catch (err) {
    if (err instanceof UpstreamError) {
      const status = err.status >= 400 && err.status < 500 ? err.status : 502;
      return json({ error: err.message, upstreamStatus: err.status }, status === 401 || status === 403 ? 502 : status);
    }
    console.error("Unhandled error", err);
    return json({ error: "خطای داخلی سرور" }, 500);
  }
}
