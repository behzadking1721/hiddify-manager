const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];

const fa = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 1 });
const fa0 = new Intl.NumberFormat("fa-IR", { maximumFractionDigits: 0 });
const faDate = new Intl.DateTimeFormat("fa-IR", { year: "numeric", month: "short", day: "numeric" });
const MODE_LABELS = { no_reset: "بدون بازنشانی", monthly: "ماهانه", weekly: "هفتگی", daily: "روزانه" };
const DAY = 86_400_000;

const state = { users: [], subscriptionBase: null, filter: "all", query: "", editing: null };

// ---------- api ----------
async function api(path, { method = "GET", body } = {}) {
  const res = await fetch(path, {
    method,
    headers: body ? { "content-type": "application/json" } : {},
    body: body ? JSON.stringify(body) : undefined,
    credentials: "same-origin",
  });
  let data = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (res.status === 401 && path !== "/api/login") {
    showLogin();
    throw new Error("نشست شما تمام شد؛ دوباره وارد شوید");
  }
  if (!res.ok) throw new Error(data?.error || `خطای ${res.status}`);
  return data;
}

// ---------- formatting ----------
function bytes(n) {
  if (!Number.isFinite(n) || n <= 0) return "۰";
  const units = ["بایت", "کیلوبایت", "مگابایت", "گیگابایت", "ترابایت"];
  let i = 0;
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++; }
  return `${fa.format(n)} ${units[i]}`;
}
const gb = (n) => fa.format(Number(n) || 0);
function parseDate(v) {
  if (!v) return null;
  const s = String(v).trim();
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00` : s.replace(" ", "T"));
  return Number.isNaN(d.getTime()) ? null : d;
}
function ago(date) {
  if (!date) return "هرگز";
  const diff = Date.now() - date.getTime();
  if (diff < 0 || diff < 60_000) return "همین حالا";
  const m = Math.floor(diff / 60_000);
  if (m < 60) return `${fa0.format(m)} دقیقه پیش`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${fa0.format(h)} ساعت پیش`;
  const d = Math.floor(h / 24);
  if (d < 60) return `${fa0.format(d)} روز پیش`;
  return faDate.format(date);
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

function describe(u) {
  const limit = Number(u.usage_limit_GB) || 0;
  const used = Number(u.current_usage_GB) || 0;
  const pct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  const start = parseDate(u.start_date);
  let remaining = null;
  if (start && Number.isFinite(u.package_days)) {
    remaining = Math.ceil((start.getTime() + u.package_days * DAY - Date.now()) / DAY);
  }
  const lastOnline = parseDate(u.last_online);
  const online = lastOnline && Date.now() - lastOnline.getTime() < 5 * 60_000 && Date.now() - lastOnline.getTime() > -60 * 60_000 * 5;
  const outOfData = limit > 0 && used >= limit;
  const outOfTime = remaining !== null && remaining <= 0;
  let status;
  if (u.enable === false) status = { key: "disabled", label: "غیرفعال", cls: "idle" };
  else if (outOfData) status = { key: "expired", label: "حجم تمام شد", cls: "bad" };
  else if (outOfTime) status = { key: "expired", label: "زمان تمام شد", cls: "bad" };
  else if (u.is_active === false) status = { key: "expired", label: "متوقف", cls: "bad" };
  else if (!start) status = { key: "active", label: "شروع نشده", cls: "warn" };
  else status = { key: "active", label: "فعال", cls: "ok" };
  return { limit, used, pct, start, remaining, lastOnline, online, status };
}

// ---------- toast ----------
let toastTimer;
function toast(msg, isError = false) {
  const el = $("#toast");
  el.textContent = msg;
  el.classList.toggle("error", isError);
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), isError ? 4200 : 2400);
}

// ---------- screens ----------
function show(id) {
  for (const s of ["boot", "login", "app"]) $(`#${s}`).hidden = s !== id;
}

function setupNotice(session) {
  const missing = [];
  if (!session.passwordSet) missing.push("<code>DASHBOARD_PASSWORD</code> (رمز ورود به این داشبورد)");
  if (!session.panelConfigured) missing.push(`<code>HIDDIFY_ADMIN_LINK</code> (لینک ادمین پنل)${session.panelError ? ` — ${esc(session.panelError)}` : ""}`);
  const el = $("#setup-notice");
  if (!missing.length) { el.hidden = true; return; }
  el.hidden = false;
  el.innerHTML = `<strong>راه‌اندازی کامل نیست.</strong> این متغیرها را در تنظیمات پروژه وارد کنید و دوباره منتشر کنید:<br>${missing.join("<br>")}`;
}

let sessionInfo = null;
function showLogin() {
  show("login");
  if (sessionInfo) setupNotice(sessionInfo);
  setTimeout(() => $("#password").focus(), 50);
}

async function boot() {
  try {
    sessionInfo = await api("/api/session");
  } catch (e) {
    show("login");
    $("#login-error").textContent = e.message;
    return;
  }
  if (sessionInfo.authenticated) enterApp();
  else showLogin();
}

function enterApp() {
  show("app");
  $("#panel-host").textContent = sessionInfo?.panelHost || "";
  $("#panel-error").hidden = true;
  const demo = $("#demo-banner");
  demo.hidden = !sessionInfo?.demo;
  if (sessionInfo?.demo) {
    $("#panel-host").textContent = "نسخهٔ نمایشی";
    demo.innerHTML = `<strong>نسخهٔ نمایشی با دادهٔ نمونه.</strong> هنوز پنلی وصل نشده؛ کاربران و آمار زیر ساختگی‌اند و تغییرات ذخیره نمی‌شوند.
      برای اتصال به سرور خودتان، متغیر <code>HIDDIFY_ADMIN_LINK</code> (لینک ادمین پنل) و <code>DASHBOARD_PASSWORD</code> (رمز ورود) را تنظیم کنید و دوباره منتشر کنید.`;
  }
  $("#logout-btn").hidden = !sessionInfo?.passwordSet;
  loadAll();
}

$("#login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.submitter || $("#login-form button");
  btn.disabled = true;
  $("#login-error").textContent = "";
  try {
    await api("/api/login", { method: "POST", body: { password: $("#password").value } });
    $("#password").value = "";
    sessionInfo = await api("/api/session");
    enterApp();
  } catch (err) {
    $("#login-error").textContent = err.message;
  } finally {
    btn.disabled = false;
  }
});

$("#logout-btn").addEventListener("click", async () => {
  await api("/api/logout", { method: "POST", body: {} }).catch(() => {});
  state.users = [];
  showLogin();
});

$("#refresh-btn").addEventListener("click", () => loadAll());

// ---------- overview ----------
function meterClass(p) { return p >= 85 ? "hot" : p >= 65 ? "warn" : ""; }
function vital({ label, value, unit = "", sub = "", pct = null, lead = false }) {
  return `<div class="vital${lead ? " lead" : ""}">
    <span class="vital-label">${label}</span>
    <span class="vital-value">${value}${unit ? `<small>${unit}</small>` : ""}</span>
    ${pct !== null ? `<div class="meter ${meterClass(pct)}"><i style="width:${Math.max(2, Math.min(100, pct))}%"></i></div>` : ""}
    ${sub ? `<span class="vital-sub">${sub}</span>` : ""}
  </div>`;
}

function renderOverview(data) {
  const s = data.system;
  const u = data.usage || {};
  const today = u.today || {};
  const h24 = u.h24 || {};
  const total = u.total || {};
  if (data.admin) {
    const chip = $("#admin-chip");
    chip.hidden = false;
    chip.textContent = data.admin.name || "ادمین";
  }
  const cards = [
    vital({
      label: "مصرف امروز",
      value: bytes(today.usage),
      sub: `۲۴ ساعت اخیر: ${bytes(h24.usage)} · ۳۰ روز: ${bytes(u.last_30_days?.usage)}`,
      lead: true,
    }),
    vital({
      label: "آنلاین الان",
      value: fa0.format(u.m5?.online ?? 0),
      unit: "کاربر",
      sub: `امروز ${fa0.format(today.online ?? 0)} نفر`,
    }),
  ];
  if (s) {
    const ramPct = s.ram_total ? (s.ram_used / s.ram_total) * 100 : 0;
    const diskPct = s.disk_total ? (s.disk_used / s.disk_total) * 100 : 0;
    cards.push(
      vital({ label: "پردازنده", value: fa0.format(s.cpu_percent ?? 0), unit: "٪", pct: s.cpu_percent ?? 0, sub: `${fa0.format(s.num_cpus ?? 0)} هسته · بار ${fa.format((s.load_avg_5min ?? 0) * 100)}٪` }),
      vital({ label: "حافظه", value: fa.format(s.ram_used ?? 0), unit: `از ${fa.format(s.ram_total ?? 0)} گیگ`, pct: ramPct }),
      vital({ label: "دیسک", value: fa.format(s.disk_used ?? 0), unit: `از ${fa0.format(s.disk_total ?? 0)} گیگ`, pct: diskPct }),
      vital({ label: "اتصال‌ها", value: fa0.format(s.total_connections ?? 0), sub: `${fa0.format(s.total_unique_ips ?? 0)} IP یکتا` }),
    );
  }
  $("#vitals").innerHTML = cards.join("");
  const bits = [];
  if (s) {
    bits.push(`ترافیک کل سرور:<b>${fa.format(s.net_total_cumulative_GB ?? 0)} گیگ</b>`);
    bits.push(`ارسال:<b>${fa.format(s.net_sent_cumulative_GB ?? 0)} گیگ</b>`);
  }
  if (total.users !== undefined) bits.push(`کل کاربران پنل:<b>${fa0.format(total.users)}</b>`);
  if (total.usage !== undefined) bits.push(`مصرف کل:<b>${bytes(total.usage)}</b>`);
  $("#traffic").innerHTML = bits.map((b) => `<span>${b}</span>`).join("");
  $("#vitals-stamp").textContent = `به‌روز: ${new Intl.DateTimeFormat("fa-IR", { hour: "2-digit", minute: "2-digit" }).format(new Date())}`;
}

// ---------- users ----------
function userRow(u) {
  const d = describe(u);
  const usageCls = d.pct >= 90 ? "hot" : d.pct >= 70 ? "warn" : "";
  let days;
  if (!d.start) days = `<b>${fa0.format(u.package_days ?? 0)}</b> روز<small>از اولین اتصال</small>`;
  else if (d.remaining <= 0) days = `<b>۰</b> روز<small>پایان ${faDate.format(new Date(d.start.getTime() + (u.package_days || 0) * DAY))}</small>`;
  else days = `<b>${fa0.format(d.remaining)}</b> روز مانده<small>از ${fa0.format(u.package_days ?? 0)} روز</small>`;
  const sub = [u.comment, MODE_LABELS[u.mode] && u.mode !== "no_reset" ? `بازنشانی ${MODE_LABELS[u.mode]}` : ""].filter(Boolean).join(" · ");
  return `<div class="user-row" data-uuid="${esc(u.uuid)}">
    <div class="u-name">
      <span class="dot ${d.online ? "on" : u.enable === false ? "off" : ""}" title="${d.online ? "آنلاین" : "آفلاین"}"></span>
      <div style="min-width:0"><strong>${esc(u.name)}</strong><small>${esc(sub) || `<span dir="ltr">${esc(u.uuid.slice(0, 8))}…</span>`}</small></div>
    </div>
    <div class="u-usage">
      <div class="usage-text"><span>${gb(d.used)} / ${d.limit ? gb(d.limit) : "∞"} گیگ</span><b>${d.limit ? `${fa0.format(d.pct)}٪` : ""}</b></div>
      <div class="usage-bar ${usageCls}"><i style="width:${d.limit ? Math.max(1.5, d.pct) : 0}%"></i></div>
    </div>
    <div class="days">${days}</div>
    <div><span class="badge ${d.status.cls}">${d.status.label}</span><span class="last-seen">${d.online ? "آنلاین" : `دیده شده: ${ago(d.lastOnline)}`}</span></div>
    <div class="row-actions">
      ${state.subscriptionBase ? `<button class="icon-btn" data-act="copy" title="کپی لینک کاربر"><svg viewBox="0 0 24 24" class="icon"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a1 1 0 0 1 1-1h10"/></svg></button>
      <a class="icon-btn" data-act="open" title="باز کردن صفحهٔ کاربر" target="_blank" rel="noopener noreferrer" href="${esc(`${state.subscriptionBase}/${u.uuid}/`)}"><svg viewBox="0 0 24 24" class="icon"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg></a>` : ""}
      <button class="icon-btn" data-act="renew" title="تمدید: صفر کردن مصرف و شروع دوره از امروز"><svg viewBox="0 0 24 24" class="icon"><path d="M3 12a9 9 0 0 1 15.5-6.2L21 8M21 3v5h-5M21 12a9 9 0 0 1-15.5 6.2L3 16M3 21v-5h5"/></svg></button>
      <button class="icon-btn" data-act="toggle" title="${u.enable === false ? "فعال کردن" : "غیرفعال کردن"}">${u.enable === false
        ? `<svg viewBox="0 0 24 24" class="icon"><path d="M8 5v14l11-7z"/></svg>`
        : `<svg viewBox="0 0 24 24" class="icon"><path d="M9 5v14M15 5v14"/></svg>`}</button>
      <button class="icon-btn" data-act="edit" title="ویرایش"><svg viewBox="0 0 24 24" class="icon"><path d="M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4"/></svg></button>
      <button class="icon-btn danger" data-act="delete" title="حذف"><svg viewBox="0 0 24 24" class="icon"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg></button>
    </div>
  </div>`;
}

function renderUsers() {
  const q = state.query.trim().toLowerCase();
  const list = state.users
    .filter((u) => {
      if (q && !`${u.name} ${u.comment ?? ""} ${u.uuid} ${u.telegram_id ?? ""}`.toLowerCase().includes(q)) return false;
      if (state.filter === "all") return true;
      const d = describe(u);
      if (state.filter === "online") return d.online;
      return d.status.key === state.filter;
    })
    .sort((a, b) => (parseDate(b.last_online)?.getTime() || 0) - (parseDate(a.last_online)?.getTime() || 0));

  $("#user-count").textContent = state.users.length ? `${fa0.format(list.length)} از ${fa0.format(state.users.length)}` : "";

  if (!state.users.length) {
    $("#user-list").innerHTML = `<div class="empty"><strong>هنوز کاربری ندارید</strong>اولین کاربر را بسازید تا لینک اتصالش را بگیرید.<br><button class="btn btn-primary" type="button" data-empty-new>ساخت کاربر</button></div>`;
    return;
  }
  if (!list.length) {
    $("#user-list").innerHTML = `<div class="empty"><strong>نتیجه‌ای نیست</strong>جستجو یا فیلتر را تغییر دهید.</div>`;
    return;
  }
  const head = `<div class="user-row head"><span>کاربر</span><span>مصرف</span><span>زمان</span><span>وضعیت</span><span></span></div>`;
  $("#user-list").innerHTML = head + list.map(userRow).join("");
}

async function loadUsers() {
  const data = await api("/api/users");
  state.users = data.users || [];
  state.subscriptionBase = data.subscriptionBase;
  renderUsers();
}

async function loadAll() {
  $("#refresh-btn").disabled = true;
  if (!state.users.length) $("#user-list").innerHTML = Array.from({ length: 5 }, () => `<div class="skeleton-row skeleton"></div>`).join("");
  const results = await Promise.allSettled([
    api("/api/overview").then(renderOverview),
    loadUsers(),
  ]);
  $("#refresh-btn").disabled = false;
  const failed = results.find((r) => r.status === "rejected");
  const banner = $("#panel-error");
  if (failed) {
    banner.hidden = false;
    banner.textContent = `خطا در ارتباط با پنل: ${failed.reason?.message || "نامشخص"}`;
    if (results[1].status === "rejected") $("#user-list").innerHTML = `<div class="empty"><strong>کاربران بارگذاری نشدند</strong>${esc(failed.reason?.message)}</div>`;
    if (results[0].status === "rejected") $("#vitals").innerHTML = "";
  } else {
    banner.hidden = true;
  }
}

$("#search").addEventListener("input", (e) => { state.query = e.target.value; renderUsers(); });
$$(".filter").forEach((b) => b.addEventListener("click", () => {
  $$(".filter").forEach((x) => x.classList.toggle("is-on", x === b));
  state.filter = b.dataset.filter;
  renderUsers();
}));

// ---------- confirm ----------
function confirmBox(title, text, okLabel = "تأیید") {
  const dlg = $("#confirm-dialog");
  $("#confirm-title").textContent = title;
  $("#confirm-text").textContent = text;
  $("#confirm-ok").textContent = okLabel;
  dlg.returnValue = "";
  dlg.showModal();
  return new Promise((resolve) => dlg.addEventListener("close", () => resolve(dlg.returnValue === "ok"), { once: true }));
}

// ---------- row actions ----------
$("#user-list").addEventListener("click", async (e) => {
  if (e.target.closest("[data-empty-new]")) return openEditor(null);
  const btn = e.target.closest("[data-act]");
  if (!btn) return;
  const row = btn.closest(".user-row");
  const user = state.users.find((u) => u.uuid === row?.dataset.uuid);
  if (!user) return;
  const act = btn.dataset.act;
  if (act === "open") return;

  if (act === "copy") {
    const link = `${state.subscriptionBase}/${user.uuid}/`;
    try { await navigator.clipboard.writeText(link); toast("لینک کاربر کپی شد"); }
    catch { window.prompt("لینک کاربر:", link); }
    return;
  }
  if (act === "edit") return openEditor(user);

  const run = async (fn, okMsg) => {
    btn.disabled = true;
    try { await fn(); toast(okMsg); await loadUsers(); }
    catch (err) { toast(err.message, true); }
    finally { btn.disabled = false; }
  };

  if (act === "toggle") {
    const enable = user.enable === false;
    return run(() => api(`/api/users/${user.uuid}`, { method: "PATCH", body: { enable } }), enable ? "کاربر فعال شد" : "کاربر غیرفعال شد");
  }
  if (act === "renew") {
    const ok = await confirmBox(`تمدید «${user.name}»`, `مصرف صفر می‌شود و دورهٔ ${fa0.format(user.package_days ?? 0)} روزه از امروز شروع می‌شود.`, "تمدید");
    if (ok) run(() => api(`/api/users/${user.uuid}/renew`, { method: "POST", body: {} }), "کاربر تمدید شد");
    return;
  }
  if (act === "delete") {
    const ok = await confirmBox(`حذف «${user.name}»`, "این کاربر از پنل حذف می‌شود و دیگر نمی‌تواند وصل شود. این کار برگشت‌پذیر نیست.", "حذف");
    if (ok) run(() => api(`/api/users/${user.uuid}`, { method: "DELETE" }), "کاربر حذف شد");
  }
});

// ---------- editor ----------
const form = $("#user-form");
const dialog = $("#user-dialog");

function openEditor(user) {
  state.editing = user;
  form.reset();
  $("#user-form-error").textContent = "";
  $("#dialog-title").textContent = user ? `ویرایش «${user.name}»` : "کاربر جدید";
  $("#presets").hidden = Boolean(user);
  const f = form.elements;
  f.name.value = user?.name ?? "";
  f.usage_limit_GB.value = user?.usage_limit_GB ?? 30;
  f.package_days.value = user?.package_days ?? 30;
  f.mode.value = user?.mode && MODE_LABELS[user.mode] ? user.mode : "no_reset";
  f.telegram_id.value = user?.telegram_id || "";
  f.comment.value = user?.comment ?? "";
  f.enable.checked = user ? user.enable !== false : true;
  dialog.showModal();
  setTimeout(() => f.name.focus(), 30);
}

$("#new-user-btn").addEventListener("click", () => openEditor(null));
$$("[data-close]", dialog).forEach((b) => b.addEventListener("click", () => dialog.close()));
$("#presets").addEventListener("click", (e) => {
  const b = e.target.closest("button");
  if (!b) return;
  form.elements.usage_limit_GB.value = b.dataset.gb;
  form.elements.package_days.value = b.dataset.days;
});

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const f = form.elements;
  const err = $("#user-form-error");
  err.textContent = "";
  if (!f.name.value.trim()) { err.textContent = "نام را وارد کنید"; f.name.focus(); return; }
  if (f.usage_limit_GB.value === "" || Number(f.usage_limit_GB.value) < 0) { err.textContent = "حجم را درست وارد کنید"; return; }
  if (f.package_days.value === "" || !Number.isInteger(Number(f.package_days.value))) { err.textContent = "تعداد روز باید عدد صحیح باشد"; return; }
  if (f.telegram_id.value && !/^\d+$/.test(f.telegram_id.value.trim())) { err.textContent = "شناسهٔ تلگرام فقط عدد است"; return; }

  const body = {
    name: f.name.value.trim(),
    usage_limit_GB: Number(f.usage_limit_GB.value),
    package_days: Number(f.package_days.value),
    mode: f.mode.value,
    comment: f.comment.value.trim(),
    telegram_id: f.telegram_id.value.trim() || null,
    enable: f.enable.checked,
  };
  if (!state.editing && !body.telegram_id) delete body.telegram_id;

  const submit = $("#user-submit");
  submit.disabled = true;
  try {
    if (state.editing) {
      await api(`/api/users/${state.editing.uuid}`, { method: "PATCH", body });
      toast("تغییرات ذخیره شد");
    } else {
      const res = await api("/api/users", { method: "POST", body });
      toast("کاربر ساخته شد");
      dialog.close();
      await loadUsers();
      if (state.subscriptionBase && res?.user?.uuid) {
        navigator.clipboard?.writeText(`${state.subscriptionBase}/${res.user.uuid}/`).then(() => toast("کاربر ساخته شد و لینکش کپی شد")).catch(() => {});
      }
      return;
    }
    dialog.close();
    await loadUsers();
  } catch (ex) {
    err.textContent = ex.message;
  } finally {
    submit.disabled = false;
  }
});

boot();
