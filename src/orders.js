/* طلبات الدفع اليدوي + لوحة الأدمن */

import { DEFAULT_PRICE, BUNDLE, PRICE_BY_COUNT } from "./pricing.js";
import { cGet, cPut, cCount } from "./cacheapi.js";
import { CATALOG } from "./catalog.js";
import { quotaToday } from "./quota.js";

// رقم الدفع هو هوية العميل: بناخد آخر ١١ رقم
export function normPayer(v) {
  const d = String(v || "").replace(/\D/g, "");
  return d.length > 11 ? d.slice(-11) : d;
}

/** رقم موبايل مصري (واتساب): بنقبل 0020 / +20 / 20 في الأول، والباقي 01[0125] + ٨ أرقام */
export function normEgMobile(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(2);
  if (d.startsWith("20") && d.length >= 12) d = "0" + d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return /^01[0125]\d{8}$/.test(d) ? d : "";
}

/** سعر البحث: ٤٠ للبحث الواحد، و١٠٠ للأربع مع بعض — نفس السعر لأي رقم دفع */
// وضع الدفع: مفتاح واحد في KV (pay_mode) بيشغّل الدفع كله ويطفيه من غير نشر.
// القيمة الافتراضية: مقفول — الموقع مجاني زي دلوقتي.
export const PAY_WALLET = "01132328370";

export async function readPayMode(env) {
  let o = null;
  try {
    const raw = await env.RATE_KV.get("pay_mode");
    o = raw ? JSON.parse(raw) : null;
  } catch {
    o = null;
  }
  const active = !!(o && o.active === true);
  return {
    active,
    wallet: (o && typeof o.wallet === "string" && o.wallet) || PAY_WALLET,
    prices: PRICE_BY_COUNT,
    bundle: BUNDLE,
    default: DEFAULT_PRICE
  };
}

// تشغيل/إيقاف الدفع من لوحة الأدمن: مفتاح واحد في KV، من غير نشر
export async function adminPayModeSet(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const b = await request.json().catch(() => ({}));
  const active = b.active === true;
  const wallet = normEgMobile(b.wallet) || PAY_WALLET;
  await env.RATE_KV.put("pay_mode", JSON.stringify({ active, wallet, updatedAt: new Date().toISOString() }));
  return jsonRes({ ok: true, ...(await readPayMode(env)) });
}

export async function payModeGet(request, env) {
  return jsonRes(await readPayMode(env));
}

export async function priceQuote(request, env) {
  const payer = normPayer(new URL(request.url).searchParams.get("number"));
  return jsonRes({ amount: DEFAULT_PRICE, bundle: BUNDLE, prices: PRICE_BY_COUNT, known: payer.length >= 9 });
}

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeCode() {
  let s = "";
  const buf = crypto.getRandomValues(new Uint8Array(5));
  for (const b of buf) s += CHARS[b % CHARS.length];
  return `SR-${s}`;
}

const enc = new TextEncoder();
function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}
function unhex(h) {
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(i * 2, i * 2 + 2), 16);
  return out;
}

async function pbkdf2(password, saltHex, iters = 100000) {
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt: unhex(saltHex), iterations: iters, hash: "SHA-256" }, key, 256);
  return hex(bits);
}

function jsonRes(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers }
  });
}

function cookie(name, value, maxAge) {
  return `${name}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`;
}
function readCookie(request, name) {
  const c = request.headers.get("cookie") || "";
  const m = c.match(new RegExp(`(?:^|;\\s*)${name}=([^;]+)`));
  return m ? m[1] : null;
}

async function getAdmin(env) {
  const raw = await env.RATE_KV.get("admin:user");
  return raw ? JSON.parse(raw) : null;
}

export async function hasAdmin(env) {
  return !!(await getAdmin(env));
}

export async function isAdminSession(request, env) {
  return requireAdmin(request, env);
}

export async function adminState(env) {
  const a = await getAdmin(env);
  return jsonRes({ hasAdmin: !!a, amount: DEFAULT_PRICE, bundle: BUNDLE, prices: PRICE_BY_COUNT });
}

export async function adminSetup(request, env) {
  const existing = await getAdmin(env);
  if (existing) return jsonRes({ error: "not_found" }, 404);
  const body = await request.json().catch(() => ({}));
  const token = String(body.token || "").trim();
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  if (!token || token !== env.ADMIN_SETUP_TOKEN) return jsonRes({ error: "bad_token" }, 403);
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return jsonRes({ error: "bad_email" }, 400);
  if (password.length < 8) return jsonRes({ error: "weak_password" }, 400);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pbkdf2(password, salt);
  await env.RATE_KV.put("admin:user", JSON.stringify({ email, salt, hash, createdAt: new Date().toISOString() }));
  return jsonRes({ ok: true });
}

export async function adminReset(request, env) {
  const body = await request.json().catch(() => ({}));
  const token = String(body.token || "").trim();
  if (!env.ADMIN_RESET_TOKEN) return jsonRes({ error: "reset_disabled" }, 403);
  if (!token || token !== env.ADMIN_RESET_TOKEN) return jsonRes({ error: "bad_token" }, 403);
  await env.RATE_KV.delete("admin:user");
  const list = await env.RATE_KV.list({ prefix: "session:" });
  for (const k of list.keys) await env.RATE_KV.delete(k.name);
  return jsonRes({ ok: true });
}

export async function adminLogin(request, env) {
  const body = await request.json().catch(() => ({}));
  const email = String(body.email || "").trim().toLowerCase();
  const password = String(body.password || "");
  const admin = await getAdmin(env);
  if (!admin) return jsonRes({ error: "no_admin" }, 409);
  const hash = await pbkdf2(password, admin.salt);
  if (email !== admin.email || hash !== admin.hash) {
    await new Promise((r) => setTimeout(r, 400));
    return jsonRes({ error: "bad_credentials" }, 401);
  }
  const token = hex(crypto.getRandomValues(new Uint8Array(24)));
  // الجلسة ٣٠ يوم، وبتتحفظ في الـKV: النشر مش بيلمسها ومش بيطرد حد
  const SESSION_TTL = 60 * 60 * 24 * 30;
  await env.RATE_KV.put(`session:${token}`, JSON.stringify({ email, createdAt: new Date().toISOString() }), { expirationTtl: SESSION_TTL });
  return jsonRes({ ok: true }, 200, { "set-cookie": cookie("srsess", token, SESSION_TTL) });
}

export async function adminLogout(request, env) {
  const t = readCookie(request, "srsess");
  if (t) await env.RATE_KV.delete(`session:${t}`);
  return jsonRes({ ok: true }, 200, { "set-cookie": "srsess=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0" });
}

async function requireAdmin(request, env) {
  // ممكن يكون فيه أكتر من كوكي بنفس الاسم (جلسة قديمة + جديدة): بنقبل أي واحدة صالحة
  const c = request.headers.get("cookie") || "";
  const tokens = [...c.matchAll(/(?:^|;\s*)srsess=([^;]+)/g)].map((m) => m[1]).filter(Boolean);
  if (!tokens.length) return false;
  for (const t of tokens) {
    const s = await env.RATE_KV.get(`session:${t}`);
    if (s) return true;
  }
  return false;
}

export async function adminOrders(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const sp = new URL(request.url).searchParams;
  const showTests = sp.get("tests") === "1";
  // الطلبات المجانية الإدارية مسجلة لوحدها ومش بتظهر مع الطلبات المدفوعة ولا بتتحسب في أي إجمالي
  const showFree = sp.get("free") === "1";
  const list = await env.RATE_KV.list({ prefix: "order:", limit: 200 });
  const rows = [];
  for (const k of list.keys) {
    const raw = await env.RATE_KV.get(k.name);
    if (!raw) continue;
    const o = JSON.parse(raw);
    if (o.test && !showTests) continue;
    const isFree = o.kind === "admin_free";
    if (isFree !== showFree) continue;
    // نص كلمة السر الصريح من السجلات القديمة مابيتعرضش خلاص
    delete o.pinPlain;
    rows.push(o);
  }
  rows.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  // علامة «مكرر محتمل»: نفس الرقم + نفس المدرسة + نفس الطلاب + نفس المواد في نفس اليوم
  const fpOf = (o) => [
    String(o.createdAt || "").slice(0, 10),
    o.whatsapp || "",
    o.school || "",
    (o.names || []).join("|"),
    (o.subjects || []).map((x) => `${x.subjectKey}:${x.topicIndex}`).sort().join(","),
    o.count || 0
  ].join("\u00a7");
  const groups = new Map();
  for (const o of rows) {
    const k = fpOf(o);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(o.code);
  }
  for (const o of rows) {
    const g = groups.get(fpOf(o)) || [];
    if (g.length > 1) o.dupe = g.filter((c) => c !== o.code);
  }
  let quota = null;
  try { quota = await quotaToday(); } catch {}
  return jsonRes({ orders: rows, amount: DEFAULT_PRICE, bundle: BUNDLE, prices: PRICE_BY_COUNT, quota });
}

// إعادة تعيين كلمة سر طلب: بتولّد ٤ أرقام جديدة، بتخزن الهاش بس، وبترجع الرقم
// للأدمن مرة واحدة عشان يقوله للطالب. مفيش نص صريح بيتحفظ.
export async function adminResetPin(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const body = await request.json().catch(() => ({}));
  const code = String(body.code || "").toUpperCase();
  const raw = await env.RATE_KV.get(`order:${code}`);
  if (!raw) return jsonRes({ error: "not_found" }, 404);
  const o = JSON.parse(raw);
  const pin = String(Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] % 10000)).padStart(4, "0");
  const salt = hex(crypto.getRandomValues(new Uint8Array(8)));
  o.pinSalt = salt;
  o.pinHash = await pinHash(pin, salt);
  delete o.pinPlain;
  o.pinResetAt = new Date().toISOString();
  await env.RATE_KV.put(`order:${code}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
  recoverLog({ ip: request.headers.get("cf-connecting-ip") || "unknown", payer: "admin", outcome: "pin_reset", step: "admin", code });
  return jsonRes({ ok: true, code, pin });
}

// كتالوج المواد والمواضيع للأدمن (نفس اللي في الفورم العادي) عشان طلب مجاني
// يتعمل من اللوحة بنفس الاختيارات بالظبط.
export async function adminCatalog(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const subjects = Object.values(CATALOG).map((s) => ({
    key: s.key,
    name: s.name,
    lang: s.lang === "en" ? "en" : "ar",
    mode: s.mode || "parts",
    topics: (s.topics || []).map((t, i) => ({ index: i, title: t.title }))
  }));
  return jsonRes({ subjects });
}

// تحويل التاريخ لأي صيغة يقبلها الباني: dd/mm/yyyy أو yyyy-mm-dd -> yyyy-mm-dd
function isoDate(v, fallback) {
  const s = String(v || "").trim();
  let y, m, d;
  let mm = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (mm) { y = Number(mm[1]); m = Number(mm[2]); d = Number(mm[3]); }
  else {
    mm = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
    if (mm) { d = Number(mm[1]); m = Number(mm[2]); y = Number(mm[3]); }
  }
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > new Date(Date.UTC(y, m, 0)).getUTCDate()) return fallback;
  return `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

// طلب مجاني من لوحة الأدمن: من غير دفع ومن غير موافقة، ومسجل بـ kind=admin_free
// عشان يفضل لوحده وميتحسبش مع الطلبات المدفوعة.
export async function adminFreeOrder(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const b = await request.json().catch(() => ({}));
  const dueInput = String(b.dueDate || "").trim().replace(/[٠-٩۰-۹]/g, (ch) => String(ch.charCodeAt(0) % 16));
  const dueDate = isoDate(dueInput, "");
  if (dueInput && !dueDate) return jsonRes({ error: "bad_due_date", message: "اكتب ميعاد صحيح (يوم/شهر/سنة) أو سيبه فاضي." }, 400);
  const subsIn = Array.isArray(b.subjects) ? b.subjects : [];
  const subjects = [];
  for (const s of subsIn.slice(0, BUNDLE.count)) {
    const sk = String((s && s.subjectKey) || "");
    const ti = Number(s && s.topicIndex);
    const sub = CATALOG[sk];
    if (!sub || !Number.isInteger(ti) || ti < 0 || ti >= (sub.topics || []).length) {
      return jsonRes({ error: "bad_subject", message: "اختار مادة وموضوع صحيحين من الكتالوج." }, 400);
    }
    const t = sub.topics[ti];
    subjects.push({
      subjectKey: sk,
      subjectName: sub.name,
      topicIndex: ti,
      topicTitle: t.title,
      lang: sub.lang === "en" ? "en" : "ar",
      mode: sub.mode || "parts"
    });
  }
  if (!subjects.length) return jsonRes({ error: "no_subjects", message: "اختار مادة واحدة على الأقل." }, 400);

  const names = (Array.isArray(b.names) ? b.names : [])
    .map((x) => String(x || "").trim().slice(0, 60))
    .filter(Boolean)
    .slice(0, 5);
  const count = Math.min(Math.max(Number(b.count) || Math.max(3, names.length), 3), 5);
  const now = new Date().toISOString();
  const code = makeCode();
  const order = {
    code,
    kind: "admin_free",
    status: "approved",
    amount: 0,
    admin: true,
    createdAt: now,
    approvedAt: now,
    decidedAt: now,
    decidedBy: "admin",
    notice: "طلب إداري مجاني — الملفات جاهزة",
    plan: subjects.length === 1 ? "single" : subjects.length === BUNDLE.count ? "bundle" : "multi",
    subjectKey: subjects[0].subjectKey,
    subjectName: subjects[0].subjectName,
    topicIndex: subjects[0].topicIndex,
    topicTitle: subjects[0].topicTitle,
    lang: subjects[0].lang,
    mode: subjects[0].mode,
    subjects,
    count,
    names,
    school: String(b.school || "").slice(0, 120),
    dept: String(b.dept || "").slice(0, 120),
    teacher: String(b.teacher || "").slice(0, 120),
    group: String(b.group || "").slice(0, 120),
    startDate: isoDate(b.startDate, new Date().toISOString().slice(0, 10)),
    dueDate,
    // الأدمن بيفتح الملفات بجلسته، فمفيش مفتاح جهاز ومفيش حد تاني يقدر يفتحها
    deviceKeys: [],
    // سقف التوليد واسع عشان الأدمن يقدر يعيد التوليد وقت الحاجة
    gensMax: 5 * subjects.length + 5,
    free: true
  };
  await env.RATE_KV.put(`order:${code}`, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 * 180 });
  return jsonRes({ ok: true, order: publicOrder(order) });
}

export async function adminDecide(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const body = await request.json().catch(() => ({}));
  const code = String(body.code || "").toUpperCase();
  const action = body.action === "approve" ? "approved" : body.action === "reject" ? "rejected" : null;
  if (!action) return jsonRes({ error: "bad_action" }, 400);
  const raw = await env.RATE_KV.get(`order:${code}`);
  if (!raw) return jsonRes({ error: "not_found" }, 404);
  const o = JSON.parse(raw);
  o.status = action;
  if (action === "approved") {
    o.approvedAt = new Date().toISOString();
    o.notice = "تمت الموافقة، جاري توليد الملف";
  }
  o.decidedAt = new Date().toISOString();
  o.decidedBy = "admin";
  await env.RATE_KV.put(`order:${code}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
  return jsonRes({ ok: true, order: o });
}

/** توليد مجاني للأدمن فقط: الطلب بيتقبل على طول، من غير دفع ومن غير رقم محفظة */
export async function adminGenerate(request, env) {
  if (!(await requireAdmin(request, env))) return jsonRes({ error: "not_found" }, 404);
  const b = await request.json().catch(() => ({}));
  const code = makeCode();
  const now = new Date().toISOString();
  // الطلب اللي بيتعمل من لوحة الأدمن بقى طلب مدفوع عادي: سعره من عدد المواد، pending، ومش «إدارة»
  const subjList = Array.isArray(b.subjects) && b.subjects.length ? b.subjects : null;
  const nSubjects = subjList ? subjList.length : 1;
  const order = {
    code,
    // طلب الإدارة كمان بيبدأ «قيد المراجعة»: مفيش أي موافقة تلقائية، كريم بس اللي يقبله من اللوحة
    status: "pending",
    amount: 0,   // طلب اللوحة مش مربوط بالدفع
    plan: nSubjects === 1 ? "single" : nSubjects === BUNDLE.count && BUNDLE.enabled ? "bundle" : "multi",
    firstTime: false,
    gensMax: 3 * nSubjects,
    gens: 0,
    subjects: subjList || undefined,
    subjectKey: String(b.subjectKey || ""),
    subjectName: String(b.subjectName || ""),
    topicIndex: Number(b.topicIndex) || 0,
    topicTitle: String(b.topicTitle || ""),
    lang: b.lang === "en" ? "en" : "ar",
    count: Math.min(Math.max(Number(b.count) || 3, 3), 5),
    names: [],
    school: schoolName,
    dept: String(b.dept || ""),
    teacher: String(b.teacher || ""),
    group: String(b.group || ""),
    startDate: String(b.startDate || ""),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.dueDate || "")) ? String(b.dueDate) : "",
    whatsapp: String(b.whatsapp || ""),
    notice: null,
    createdAt: now,
    approvedAt: null,
    decidedAt: null,
    decidedBy: null,
    downloads: 0
  };
  await env.RATE_KV.put(`order:${code}`, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 * 180 });
  return jsonRes({ ok: true, code, order: publicOrder(order) });
}

/** تغيير باسورد الأدمن من صفحة محمية بتوكن (لما كريم ينسى باسورده) */
export async function adminSetPassword(request, env) {
  const b = await request.json().catch(() => ({}));
  if (!env.ADMIN_SET_TOKEN || String(b.k || "") !== env.ADMIN_SET_TOKEN) return jsonRes({ error: "not_found" }, 404);
  const email = String(b.email || "").trim().toLowerCase();
  const password = String(b.password || "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return jsonRes({ error: "bad_email", message: "الإيميل مش مظبوط." }, 400);
  if (password.length < 8) return jsonRes({ error: "weak_password", message: "الباسورد لازم ٨ حروف على الأقل." }, 400);
  const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
  const hash = await pbkdf2(password, salt);
  await env.RATE_KV.put("admin:user", JSON.stringify({ email, salt, hash, createdAt: new Date().toISOString() }));
  const list = await env.RATE_KV.list({ prefix: "session:" });
  for (const k of list.keys) await env.RATE_KV.delete(k.name);
  return jsonRes({ ok: true });
}

/* ---------- مفتاح الجهاز ----------
   الكود اللي على الشاشة (SR-XXXXX) رقم مرجعي بس. اللي بيفتح الطلب هو مفتاح طويل
   بيتولد في متصفح الطالب وقت الطلب وبيتخزن عندنا مشفّر. الكود لوحده مش كفاية،
   عشان خمس خانات يتخمنوا بسكربت. */

async function sigHash(txt) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("sig:" + String(txt)));
  return hex(new Uint8Array(buf)).slice(0, 32);
}

async function keyHash(key) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("dk:" + String(key)));
  return hex(new Uint8Array(buf));
}

function newDeviceKey() {
  return hex(crypto.getRandomValues(new Uint8Array(24))); // ٤٨ حرف
}

// الكود لوحده مايفتحش أي طلب، حتى الطلبات القديمة اللي اتعملت قبل المفتاح:
// اللي مفيش عنده مفتاح مخزّن مايقدرش يفتحها بالكود، ويروح لطريق الواتساب.
// جلسة الأدمن بس هي اللي بتعدّي من غير مفتاح (لوحة الإدارة).
async function orderKeyOk(o, key) {
  const keys = Array.isArray(o.deviceKeys) ? o.deviceKeys : [];
  if (!keys.length) return false;
  if (!key) return false;
  const h = await keyHash(key);
  return keys.includes(h);
}

/** بوابة الدفع: لازم الطلب موجود ومقبول، والمفتاح صح (أو جلسة أدمن) */
export async function orderGate(env, code, key, adminOk) {
  const c = String(code || "").toUpperCase().trim();
  if (!c) return { ok: false };
  const raw = await env.RATE_KV.get(`order:${c}`);
  if (!raw) return { ok: false };
  let o;
  try { o = JSON.parse(raw); } catch { return { ok: false }; }
  if (!adminOk && !(await orderKeyOk(o, key))) return { ok: false, keyBad: true };
  if (o.status !== "approved") return { ok: false };
  return { ok: true, order: o };
}

/** تحميل/توليد: بيعدّ الاستخدام ويمنع بعد الحد */
export async function orderConsume(env, code, kind, key, adminOk) {
  const g = await orderGate(env, code, key, adminOk);
  if (!g.ok) return { ok: false };
  const o = g.order;
  const max = Number(o.gensMax || 3);
  // العدّادات بقت في Cache API مش KV: صفر كتابة على كل توليد أو تحميل
  if (kind === "gen") {
    const used = Number((await cGet(`gens:${o.code}`)) || 0);
    if (used >= max) return { ok: false, limited: true };
    const n = await cCount(`gens:${o.code}`, 60 * 60 * 24 * 30);
    await cPut(`laststart:${o.code}`, String(Date.now()), 60 * 60 * 24 * 30);
    return { ok: true, order: { ...o, gens: n } };
  }
  await cCount(`dl:${o.code}`, 60 * 60 * 24 * 30);
  return { ok: true, order: o };
}

/** بداية توليد واحدة (بحد أقصى ٣ مرات للطلب المقبول) */
export async function orderStart(request, env) {
  const body = await request.json().catch(() => ({}));
  const code0 = String(body.code || "").toUpperCase().trim();
  // لو التوليد كان شغال قبل ريفريش، بنكمّل من غير ما نخصم محاولة جديدة
  if (code0 && body.resume) {
    const raw0 = await env.RATE_KV.get(`order:${code0}`);
    if (raw0) {
      let o0 = null;
      try { o0 = JSON.parse(raw0); } catch {}
      const last = Date.parse((await cGet(`laststart:${code0}`)) || "") || 0;
      if (o0 && o0.status === "approved" && Date.now() - last < 20 * 60 * 1000) {
        await cPut(`laststart:${code0}`, String(Date.now()), 60 * 60 * 24 * 30);
        return jsonRes({ ok: true, gens: Number((await cGet(`gens:${code0}`)) || 0), resumed: true });
      }
    }
  }
  const adminOk = await isAdminSession(request, env);
  const r = await orderConsume(env, body.code, "gen", body.key, adminOk);
  if (!r.ok) {
    return jsonRes(
      { error: r.limited ? "limit" : "payment_required", message: r.limited ? "الطلب ده استنفد مرات التوليد المسموحة." : "لازم الموافقة على الطلب الأول." },
      r.limited ? 429 : 403
    );
  }
  return jsonRes({ ok: true, gens: r.order.gens });
}

/* المواد المطلوبة: مادة واحدة أو الأربع مواد.
   المادة والموضوع بيتأكدوا من الكتالوج بتاع السيرفر، مش من اللي جاي من المتصفح. */
function normSubjects(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const key = String((raw && raw.subjectKey) || "");
    const subject = CATALOG[key];
    if (!subject || seen.has(key)) continue;
    const ti = Number(raw && raw.topicIndex);
    if (!Number.isInteger(ti) || ti < 0 || ti >= subject.topics.length) continue;
    seen.add(key);
    out.push({
      subjectKey: key,
      subjectName: String(subject.name || ""),
      topicIndex: ti,
      topicTitle: String(subject.topics[ti].title || ""),
      lang: subject.lang === "en" ? "en" : "ar"
    });
    if (out.length >= 4) break;
  }
  return out;
}

export async function orderCreate(request, env) {
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const day = new Date().toISOString().slice(0, 10);
  // حد الطلبات اليومي على مستوى الشبكة (IP) مش الجهاز: شبكات الموبايل في مصر
  // كتير منها CGNAT، يعني عشرات الطلاب بيطلعوا بنفس الـIP. 20 كان قليل وممكن
  // يقفل طلاب حقيقيين، فبقى 60 (والتوليد ليه حدوده لوحده في checkLimit).
  // حماية الطلبات: شبكات الموبايل في مصر CGNAT، يعني عشرات الطلبة على نفس الـIP.
  // الحد اليومي بقى 2000 لكل IP، والحماية الحقيقية على مستوى الدقيقة (30 طلب/دقيقة)
  // + منع التكرار المتطابق (attemptId) اللي بيرجّع نفس الطلب بدل ما يعمل واحد جديد.

  const b = await request.json().catch(() => ({}));
  const adminOk = await isAdminSession(request, env);
  // رقم الواتساب بقى رقم التواصل الوحيد (مفيش دفع ولا رقم محفظة)
  const whatsapp = normEgMobile(b.whatsapp);
  if (!whatsapp) {
    return jsonRes(
      { error: "bad_whatsapp", message: "اكتب رقم واتساب مصري صح (01xxxxxxxxx) عشان نقدر نبلّغك." },
      400
    );
  }

  // المواد: الطلب الجديد بيبعت subjects (مادة واحدة أو الأربع)، والقديم بيبعت subjectKey
  let subjects = normSubjects(b.subjects);
  if (!subjects.length && b.subjectKey) subjects = normSubjects([{ subjectKey: b.subjectKey, topicIndex: b.topicIndex }]);
  if (!subjects.length) return jsonRes({ error: "bad_subject", message: "اختار المادة والموضوع الأول." }, 400);
  if (subjects.length < 1 || subjects.length > 4) {
    return jsonRes({ error: "bad_subjects", message: "اختار من مادة واحدة لأربع مواد." }, 400);
  }
  const schoolName = String(b.school || "").trim();
  if (schoolName.length < 2) {
    return jsonRes({ error: "bad_school", message: "اكتب اسم المدرسة اللي هيظهر على الغلاف." }, 400);
  }
  const nSubjects = subjects.length;
  // الدفع (لو المفتاح شغال): المبلغ من جدول الأسعار ورقم المحفظة اللي حوّل منه إجباري
  const payMode = await readPayMode(env);
  let amount = 0;
  let payerNumber = "";
  if (payMode.active) {
    payerNumber = normEgMobile(b.payerNumber);
    if (!payerNumber) {
      return jsonRes({ error: "bad_payer", message: "اكتب رقم المحفظة اللي هتحوّل منه." }, 400);
    }
    amount = nSubjects >= BUNDLE.count ? BUNDLE.amount : PRICE_BY_COUNT[nSubjects] || DEFAULT_PRICE;
  }
  const first = subjects[0];
  const code = makeCode();
  // رقم سري اختياري من ٤ أرقام: بيتخزن مشفّر، وبس هو اللي بيفتح الطلب من جهاز تاني
  const pin = String(b.pin || "").replace(/\D/g, "").slice(0, 4);
  const hasPin = /^\d{4}$/.test(pin);
  const pinSalt = hasPin ? hex(crypto.getRandomValues(new Uint8Array(8))) : "";
  const pinHashV = hasPin ? await pinHash(pin, pinSalt) : "";
  const dk = String(b.deviceKey || "").trim() || newDeviceKey();
  // منع الدبل-سبميت: المتصفح بيبعت attemptId عشوائي لكل محاولة طلب، والطلب المكرر
  // بنفس الـattemptId بيرجع نفس الكود. مفيش اعتماد على المحتوى ولا رقم الموبايل،
  // عشان محدش يقدر يبعت نفس بيانات طلب حد تاني وياخد كوده.
  const namesArr = Array.isArray(b.names) ? b.names.slice(0, 5).map((x) => String(x || "").trim()) : [];
  const countN = Math.min(Math.max(Number(b.count) || 3, 3), 5);
  const attemptId = String(b.attemptId || "").trim();
  const attemptOk = /^[A-Za-z0-9_-]{12,64}$/.test(attemptId);
  let idemKey = attemptOk ? `idem:${attemptId}` : "";
  if (idemKey) {
    try {
      const prevCode = await env.RATE_KV.get(idemKey);
      if (prevCode && /^SR-/.test(prevCode)) {
        const prevRaw = await env.RATE_KV.get(`order:${prevCode}`);
        const prevOrder = prevRaw ? JSON.parse(prevRaw) : null;
        // لازم نفس الـattemptId اللي اتخزن على الطلب: مش أي حد يعرف المحتوى
        if (prevOrder && prevOrder.status !== "rejected" && prevOrder.attemptId === attemptId) {
          const kh = await keyHash(dk);
          if (!Array.isArray(prevOrder.deviceKeys)) prevOrder.deviceKeys = [];
          if (!prevOrder.deviceKeys.includes(kh)) prevOrder.deviceKeys.push(kh);
          await env.RATE_KV.put(`order:${prevCode}`, JSON.stringify(prevOrder), { expirationTtl: 60 * 60 * 24 * 180 });
          return jsonRes({ ok: true, duplicate: true, order: publicOrder(prevOrder), deviceKey: dk });
        }
      }
    } catch (err) {
      // فشل فحص التكرار مش سبب نرفض الطلب
      idemKey = "";
    }
  }
  // فحص تكرار تاني على Cache API: قراية KV ممكن تتأخر ثواني، فضغطة مزدوجة
  // بسرعة كانت بتعمل أكتر من طلب. الكاش في نفس مركز البيانات وبيتشاف فورًا.
  // ١) نفس attemptId، ٢) نفس المحتوى (نفس الرقم + نفس المواد والأسماء) في ٣ دقايق.
  const sig = await sigHash(
    [whatsapp, subjects.map((x) => x.subjectKey + ":" + x.topicIndex).join(","), namesArr.join("|"), countN, String(b.dueDate || "")].join("~")
  );
  const dupKeys = [];
  if (attemptOk) dupKeys.push(`cidem:${attemptId}`);
  dupKeys.push(`cdup:${sig}`);
  for (const k of dupKeys) {
    try {
      let prevCode = await cGet(k);
      // «PENDING» معناها طلب شغّال دلوقتي بنفس البصمة: بنستنى لحظة وبنقرا تاني
      for (let t = 0; prevCode === "PENDING" && t < 6; t++) {
        await new Promise((r) => setTimeout(r, 150));
        prevCode = await cGet(k);
      }
      if (prevCode === "PENDING") prevCode = null;
      if (prevCode && /^SR-/.test(prevCode)) {
        const prevRaw = await env.RATE_KV.get(`order:${prevCode}`);
        const prevOrder = prevRaw ? JSON.parse(prevRaw) : null;
        if (prevOrder && prevOrder.status !== "rejected" && (prevOrder.attemptId === attemptId || k.startsWith("cdup:"))) {
          const kh = await keyHash(dk);
          if (!Array.isArray(prevOrder.deviceKeys)) prevOrder.deviceKeys = [];
          if (!prevOrder.deviceKeys.includes(kh)) {
            prevOrder.deviceKeys.push(kh);
            await env.RATE_KV.put(`order:${prevCode}`, JSON.stringify(prevOrder), { expirationTtl: 60 * 60 * 24 * 180 });
          }
          return jsonRes({ ok: true, duplicate: true, order: publicOrder(prevOrder), deviceKey: dk });
        }
      }
    } catch {}
  }
  // حجز فوري بالبصمة قبل إنشاء الطلب: أي ضغطة تانية بتيجي في نفس اللحظة
  // بتلاقي «PENDING» فبتستنى الكود بدل ما تعمل طلب تاني.
  for (const k of dupKeys) {
    try { await cPut(k, "PENDING", 60); } catch {}
  }
  // العدّاد بيتحرك بعد فحص التكرار: الضغط المتكرر على نفس الطلب مبياخدش من
  // ميزانية الدقيقة، فالطالب اللي بيدوس كذا مرة مش بيتقفل.
  const minute = new Date().toISOString().slice(0, 16);
  const perMin = await cCount(`ordercount:${ip}:m:${minute}`, 120);
  if (perMin > 30) return jsonRes({ error: "limit", message: "محاولات كتير في وقت قصير. استنى دقيقة وجرّب تاني." }, 429);
  const n = await cCount(`ordercount:${ip}:${day}`, 90000);
  if (n > 2000) return jsonRes({ error: "limit", message: "وصلت للحد اليومي من الطلبات من نفس الشبكة. جرّب تاني بكرة." }, 429);
  // طلب تجريبي: بيتعلّم عليه test وبيتشال من اللوحة تلقائيًا (اختباراتنا بس)
  // الفلاج مش بيتقبل من العميل لوحده: لازم مفتاح سيرفر (TEST_ORDER_TOKEN)،
  // عشان أي طالب ما يقدرش يخفي طلبه من اللوحة
  const testHeader = b.test === true || b.test === "1" || request.headers.get("x-test-order") === "1";
  const testToken = request.headers.get("x-test-token") || "";
  const isTest = testHeader && !!env.TEST_ORDER_TOKEN && testToken === env.TEST_ORDER_TOKEN;
  const order = {
    code,
    // مفيش أي موافقة تلقائية: كل طلب جديد بيبدأ pending، حتى لو اتعمل من جلسة أدمن.
    // الموافقة بتحصل بس بضغط «موافقة» من لوحة الإدارة (/api/admin/decide).
    status: "pending",
    test: isTest || undefined,
    attemptId: attemptOk ? attemptId : undefined,
    pinSalt,
    pinHash: pinHashV,
    // كلمة السر بتتخزن هاش بس. مفيش نص صريح في السجل خلاص؛ لو الأدمن محتاج
    // كلمة سر جديدة بيضغط «إعادة تعيين كلمة السر» والجديدة بتتعرض له مرة واحدة.
    deviceKeys: [await keyHash(dk)],
    // الدفع: المبلغ من عدد المواد ورقم المحفظة اللي حوّل منه (صفر لو الدفع مقفول)
    amount,
    payerNumber: payerNumber || undefined,
    wallet: payMode.active ? payMode.wallet : undefined,
    plan: nSubjects === 1 ? "single" : nSubjects === BUNDLE.count && BUNDLE.enabled ? "bundle" : "multi",
    firstTime: false,
    gensMax: 3 * nSubjects,
    subjectKey: first.subjectKey,
    subjectName: first.subjectName,
    topicIndex: first.topicIndex,
    topicTitle: first.topicTitle,
    lang: first.lang,
    subjects,
    count: countN,
    names: namesArr,
    school: String(b.school || ""),
    dept: String(b.dept || ""),
    teacher: String(b.teacher || ""),
    group: String(b.group || ""),
    startDate: String(b.startDate || ""),
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(String(b.dueDate || "")) ? String(b.dueDate) : "",
    whatsapp,
    createdAt: new Date().toISOString(),
    downloads: 0
  };
  try {
    await env.RATE_KV.put(`order:${code}`, JSON.stringify(order), { expirationTtl: 60 * 60 * 24 * 180 });
  } catch (err) {
    // KV خلص رصيد الكتابة اليومي: بنقول للطالب إن الموقع مشغول بدل خطأ غامض،
    // ومنعملش طلب نصّه محفوظ ونصّه لأ.
    try { console.log(JSON.stringify({ ev: "order_kv_full", at: new Date().toISOString(), code })); } catch {}
    for (const k of dupKeys) { try { await cPut(k, "", 1); } catch {} }
    return jsonRes(
      { error: "busy", message: "الموقع مشغول دلوقتي ومش قادر يسجّل الطلب. جرّب تاني بعد شوية." },
      503
    );
  }
  if (idemKey) {
    try { await env.RATE_KV.put(idemKey, code, { expirationTtl: 300 }); } catch {}
  }
  try {
    if (attemptOk) await cPut(`cidem:${attemptId}`, code, 300);
    await cPut(`cdup:${sig}`, code, 180);
  } catch {}
  // بنسجّل رقم الدفع أول ما يطلب، عشان الاسترجاع يلاقي طلبات الرقم ده
  if (whatsapp.length >= 11) {
    const pk = `wa:${whatsapp}`;
    try {
      let prev = null;
      try { prev = JSON.parse((await env.RATE_KV.get(pk)) || "null"); } catch {}
      // بنحفظ آخر ٥ أكواد لنفس الرقم عشان الاسترجاع يلاقي الطلب المدفوع مش آخر طلب بس
      const prevCodes = prev ? (Array.isArray(prev.codes) ? prev.codes : [prev.last, prev.code].filter(Boolean)) : [];
      const codes = [code, ...prevCodes.filter((c) => c !== code)].slice(0, 5);
      const rec = prev
        ? { ...prev, last: code, codes, count: Number(prev.count || 1) + 1 }
        : { code, first: code, last: code, codes, count: 1, at: order.createdAt };
      await env.RATE_KV.put(pk, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 365 });
    } catch (err) {
      // فشل تسجيل الرقم مش سبب نخسّر فيه الطلب نفسه (الطلب اتحفظ خلاص فوق)
      try { console.log(JSON.stringify({ ev: "payer_kv_failed", at: new Date().toISOString(), code })); } catch {}
    }
  }
  // من غير pinHash/pinSalt: الاتنين دول سيرفر بس. المفتاح بيرجع للمتصفح مرة واحدة بس.
  return jsonRes({ ok: true, order: publicOrder(order), deviceKey: dk });
}

export async function orderUpdate(request, env) {
  const b = await request.json().catch(() => ({}));
  const code = String(b.code || "").toUpperCase();
  const raw = await env.RATE_KV.get(`order:${code}`);
  if (!raw) return jsonRes({ error: "not_found" }, 404);
  const o = JSON.parse(raw);
  if (!(await isAdminSession(request, env)) && !(await orderKeyOk(o, b.key))) return jsonRes({ error: "not_found" }, 404);
  if (b.downloaded) o.downloads = (o.downloads || 0) + 1;
  await env.RATE_KV.put(`order:${code}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
  return jsonRes({ ok: true, order: o });
}

// الحقول اللي بتتبعت للطالب عن طلبه (من غير أي بيانات داخلية)
function publicOrder(o) {
  return {
    code: o.code,
    // الحالة زي ما هي مخزنة: الطالب لازم يعرف إن طلبه اترفض بدل ما يفضل «قيد المراجعة» للأبد
    status: o.status,
    notice: o.status === "approved" ? o.notice || "تمت الموافقة، جاري توليد الملف" : null,
    approved: o.status === "approved",
    admin: !!o.admin,
    plan: o.plan || "single",
    gens: Number(o.gens || 0),
    gensMax: Number(o.gensMax || 3),
    // بيانات البحث نفسه، عشان الصفحة تقدر ترجّع الملف كامل بعد ريفريش أو من جهاز تاني
    subjectKey: o.subjectKey || "",
    subjectName: o.subjectName || "",
    topicIndex: Number(o.topicIndex) || 0,
    topicTitle: o.topicTitle || "",
    lang: o.lang === "en" ? "en" : "ar",
    // المواد المطلوبة (مادة واحدة أو الأربع): بيانات البحث بس، من غير أي حاجة داخلية
    subjects: Array.isArray(o.subjects)
      ? o.subjects.map((s) => ({
          subjectKey: s.subjectKey,
          subjectName: s.subjectName || "",
          topicIndex: Number(s.topicIndex) || 0,
          topicTitle: s.topicTitle || "",
          lang: s.lang === "en" ? "en" : "ar"
        }))
      : [],
    count: Math.min(Math.max(Number(o.count) || 3, 3), 5),
    // الدفع: بيظهر للطالب بس لو الطلب عليه مبلغ (الدفع شغال وقت إنشائه)
    amount: Number(o.amount || 0),
    wallet: o.wallet || "",
    payerNumber: o.payerNumber ? String(o.payerNumber).slice(0, 4) + "****" + String(o.payerNumber).slice(-2) : "",
    names: Array.isArray(o.names) ? o.names : [],
    school: o.school || "",
    dept: o.dept || "",
    teacher: o.teacher || "",
    group: o.group || "",
    startDate: o.startDate || "",
    dueDate: o.dueDate || "",
    createdAt: o.createdAt,
    downloads: o.downloads || 0
  };
}

export async function orderGet(request, env) {
  const url = new URL(request.url);
  const code = String(url.searchParams.get("code") || "").toUpperCase();
  const key = url.searchParams.get("key") || "";
  const raw = await env.RATE_KV.get(`order:${code}`);
  if (!raw) return jsonRes({ error: "not_found" }, 404);
  let o;
  try { o = JSON.parse(raw); } catch { return jsonRes({ error: "not_found" }, 404); }
  if (!(await isAdminSession(request, env)) && !(await orderKeyOk(o, key))) return jsonRes({ error: "not_found" }, 404);
  return jsonRes(publicOrder(o));
}

/* ---------- استرجاع الطلب من جهاز تاني: رقم المحفظة + رقم سري ٤ أرقام ---------- */
// الرقم السري بيتخزن مشفّر (SHA-256 مع ملح مختلف لكل طلب)، ومش بيتبعت ولا بيترجع لأي حد.

async function pinHash(pin, salt) {
  const data = new TextEncoder().encode(`${salt}:${pin}`);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return hex(new Uint8Array(buf));
}

function orderCodes(rec) {
  const ids = [];
  const add = (c) => { if (c && !ids.includes(c)) ids.push(c); };
  if (rec) {
    add(rec.last); add(rec.code); add(rec.first);
    (Array.isArray(rec.codes) ? rec.codes : []).forEach(add);
  }
  return ids;
}

// حد على المحاولات لكل IP ولكل رقم، على الساعة
async function recoverGuard(env, ip, payer, kind) {
  const hour = new Date().toISOString().slice(0, 13);
  const byIp = await cCount(`rc:${kind}:ip:${ip}:${hour}`, 7200);
  const byNum = await cCount(`rc:${kind}:num:${payer}:${hour}`, 7200);
  // الرقم الواحد محدود بشدة (٦ في الساعة) عشان مفيش تخمين للرقم السري،
  // والـIP واسع شوية لأن مدرسة كلها بتخرج من نفس الشبكة
  // pinonly: مفيش «رقم» هنا، فحد الرقم مكانش بيعدّي حد معيّن — كان بيقفل الكل بعد ٦
  // محاولات غلط. بقى الحد على الـIP لوحده (١٠ في الساعة زي ما كريم طلب).
  if (kind === "pinonly") return { ok: byIp <= 10 };
  return kind === "find"
    ? { ok: byIp <= 40 && byNum <= 10 }
    : { ok: byIp <= 30 && byNum <= 10 };
}

function recoverLog(fields) {
  try { console.log(JSON.stringify({ ev: "recover", at: new Date().toISOString(), ...fields })); } catch {}
}

function maskNum(p) {
  const s = String(p || "");
  return s.length >= 7 ? s.slice(0, 4) + "****" + s.slice(-2) : "****";
}

// الخطوة الأولى: بنطلب الرقم السري على طول.
// الرقم لوحده مش بيثبت وجود طلب، فمفيش أي إشارة هنا عن وجود الطلب أو عدمه:
// نفس الرد بالحرف لكل الأرقام، والتحقق الحقيقي في /api/order/recover.
export async function orderFind(request, env) {
  const url = new URL(request.url);
  const payer = normEgMobile(url.searchParams.get("wa") || url.searchParams.get("payer") || "");
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  if (payer.length < 11) return jsonRes({ error: "bad_payer", message: "اكتب رقم الواتساب اللي كتبته في الطلب بالكامل (١١ رقم)." }, 400);
  const g = await recoverGuard(env, ip, payer, "find");
  if (!g.ok) {
    recoverLog({ ip, payer: maskNum(payer), outcome: "rate_limited", step: "find" });
    return jsonRes({ error: "limit", message: "محاولات كتير. استنى ساعة وجرّب تاني." }, 429);
  }
  recoverLog({ ip, payer: maskNum(payer), outcome: "ack", step: "find" });
  return jsonRes({ ok: true });
}

// الخطوة التانية: الرقم السري. أي فشل بيرجع نفس الرد بالظبط، سواء الرقم غلط أو السري غلط.
export async function orderRecover(request, env) {
  if (request.method !== "POST") return jsonRes({ error: "method" }, 405);
  const b = await request.json().catch(() => ({}));
  const payer = normEgMobile(b.wa || b.payer || "");
  const pin = String(b.pin || "").replace(/\D/g, "").slice(0, 4);
  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const fail = (msg) =>
    jsonRes({ found: false, message: msg || "الرقم أو كلمة السر مش مظبوطين. جرّب تاني." }, 404);
  if (pin.length !== 4) {
    recoverLog({ ip, payer: maskNum(payer), outcome: "bad_input", step: "recover" });
    return fail();
  }
  // كلمة السر لوحدها اتقفلت: 4 أرقام لوحدها مش عامل أمان كفاية (أي حد يخمّن
  // 1234 يفتح طلب غيره)، وصندوق «معاك طلب؟» اتشال من الصفحة الرئيسية خلاص.
  if (!payer.length) {
    return jsonRes(
      { found: false, message: "اكتب رقم الواتساب اللي كتبته في الطلب مع كلمة السر." },
      400
    );
  }
  if (false) {
    const gp = await recoverGuard(env, ip, "pinonly", "pinonly");
    if (!gp.ok) return jsonRes({ error: "limit", message: "محاولات كتير. استنى ساعة وجرّب تاني." }, 429);
    const all = await env.RATE_KV.list({ prefix: "order:", limit: 200 });
    for (const k of all.keys) {
      const raw = await env.RATE_KV.get(k.name);
      if (!raw) continue;
      let o = null;
      try { o = JSON.parse(raw); } catch { continue; }
      if (!o || !o.pinHash || !o.pinSalt) continue;
      if ((await pinHash(pin, o.pinSalt)) !== o.pinHash) continue;
      const dk = newDeviceKey();
      const keys = Array.isArray(o.deviceKeys) ? o.deviceKeys.slice(-2) : [];
      keys.push(await keyHash(dk));
      o.deviceKeys = keys;
      await env.RATE_KV.put(k.name, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
      recoverLog({ ip, payer: "pin", outcome: "ok", step: "pinonly", code: o.code });
      return jsonRes({ found: true, order: publicOrder(o), deviceKey: dk });
    }
    recoverLog({ ip, payer: "pin", outcome: "bad_pin", step: "pinonly" });
    return fail("كلمة السر غلط. جرّب تاني.");
  }
  if (payer.length < 11) {
    recoverLog({ ip, payer: maskNum(payer), outcome: "bad_input", step: "recover" });
    return fail();
  }
  const g = await recoverGuard(env, ip, payer, "recover");
  if (!g.ok) {
    recoverLog({ ip, payer: maskNum(payer), outcome: "rate_limited", step: "recover" });
    return jsonRes({ error: "limit", message: "محاولات كتير. استنى ساعة وجرّب تاني." }, 429);
  }
  let rec = null;
  try { rec = JSON.parse((await env.RATE_KV.get(`wa:${payer}`)) || "null"); } catch {}
  const list = [];
  for (const c of orderCodes(rec)) {
    const raw = await env.RATE_KV.get(`order:${c}`);
    if (!raw) continue;
    try { list.push(JSON.parse(raw)); } catch {}
  }
  list.sort((a, b2) => (a.createdAt < b2.createdAt ? 1 : -1));
  const approved = list.filter((o) => o.status === "approved");
  const pool = approved.length ? approved : list.filter((o) => o.status !== "rejected");
  for (const o of pool) {
    if (!o.pinHash || !o.pinSalt) continue;
    if ((await pinHash(pin, o.pinSalt)) === o.pinHash) {
      // جهاز جديد = مفتاح جديد (بنحتفظ بآخر ٣ مفاتيح عشان الأجهزة القديمة تفضل شغالة)
      const dk = newDeviceKey();
      const keys = Array.isArray(o.deviceKeys) ? o.deviceKeys.slice(-2) : [];
      keys.push(await keyHash(dk));
      o.deviceKeys = keys;
      await env.RATE_KV.put(`order:${o.code}`, JSON.stringify(o), { expirationTtl: 60 * 60 * 24 * 180 });
      recoverLog({ ip, payer: maskNum(payer), outcome: "ok", step: "recover", code: o.code });
      return jsonRes({ found: true, order: publicOrder(o), deviceKey: dk });
    }
  }
  recoverLog({ ip, payer: maskNum(payer), outcome: "bad_pin", step: "recover" });
  return fail();
}
