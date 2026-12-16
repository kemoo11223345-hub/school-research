const state = {
  catalog: null,
  subjectKey: null,
  topicIndex: null,
  selected: [],         // المواد المختارة (1 لـ4) بالترتيب
  picks: {},            // subjectKey -> topicIndex (وضع الأربع مواد)
  school: "",
  dept: "",            // الإدارة التعليمية (خانة مستقلة تحت المدرسة)
  teacher: "",
  startDate: "",
  dueDate: "",
  groupName: "",
  count: 5,
  lang: "ar",
  names: [],
  namesBlank: false,
  result: null,         // نتيجة مادة واحدة (أو أول مادة في وضع الأربع)
  results: {},          // subjectKey -> نتيجة البحث بتاع المادة
  printResult: null
};


// رقم واتساب للتواصل: اكتبه بأرقام إنجليزي من غير + ومن غير مسافات (مثال: 201001234567)
const WHATSAPP_NUMBER = "201159363240";

// إعدادات الاتصال (مفيش دفع خلاص)
const PAYMENT = {
  defaultAmount: 50,    // سعر البحث الواحد
  currentAmount: 50,    // السعر الحالي
  bundle: { enabled: true, amount: 160, count: 4 },
  prices: { 1: 50, 2: 100, 3: 150, 4: 160 },   // سعر الطلب حسب عدد المواد
  wallet: "01132328370",
  label: "فودافون كاش / اتصالات كاش / إنستا باي"
};
// الأسعار بتيجي من السيرفر (/api/pricing) — المصدر الوحيد هو src/pricing.js
const PRICING = { default: 50, bundle: { enabled: true, amount: 160, count: 4 }, prices: { 1: 50, 2: 100, 3: 150, 4: 160 } };
const money = (n) => Number(n).toLocaleString("ar-EG");
// الأرقام الكبيرة (المبلغ في صندوق الدفع وأسعار الخطط) بأرقام غربية،
// عشان الصفر في خط العرض بيتقري نقطة و«٤٠» تبان «٤».
const amountW = (n) => String(Number(n) || 0);
// وضع الدفع: بيقراه من /api/paymode (مفتاح واحد في KV). مقفول = الموقع مجاني زي دلوقتي.
// الحالة الأولية بتيجي من السيرفر نفسه (data-pay على البلوك)، مش من طلب لاحق
const __PAY_FROM_HTML = (() => { try { const el = document.getElementById("payBlock"); return !!(el && el.dataset && el.dataset.pay === "1"); } catch { return false; } })();
let PAYMODE = {
  active: __PAY_FROM_HTML,
  wallet: "01132328370",
  prices: { "1": 50, "2": 100, "3": 150, "4": 160 },
  bundle: { enabled: true, amount: 160, count: 4 },
  default: 50
};

async function loadPricing() {
  try {
    const d = await (await fetch("/api/pricing")).json();
    if (d && d.default != null) {
      PRICING.default = Number(d.default);
      if (d.bundle) PRICING.bundle = d.bundle;
      if (d.prices) { PRICING.prices = d.prices; PAYMENT.prices = d.prices; }
      PAYMENT.defaultAmount = PRICING.default;
      PAYMENT.currentAmount = PRICING.default;
      PAYMENT.bundle = { enabled: !!PRICING.bundle.enabled, amount: Number(PRICING.bundle.amount), count: Number(PRICING.bundle.count) };
      if (!PAYMENT.bundle.enabled) plan = "single";
    }
  } catch {}
  renderPriceCopy();
}

// كل نصوص السعر في الصفحة بتتكتب من هنا، عشان تغيير السعر في ملف واحد يكفي
function renderPriceCopy() {
  // مفيش أسعار خلاص: كل طلب مجاني، والملف بيتفتح بعد موافقة الإدارة
  const note = $("planNote");
  if (note) {
    const n = state.selected.length;
    note.textContent = n > 1 ? `${n} مواد — ولكل مادة ملفها لوحده.` : "لكل مادة ملفها لوحده.";
  }
}

// صفحة الطلب المنفصلة: نفس التطبيق بس في وضع الطلب لوحده (مفيش فورم ولا مقدمة)
// لو النسخة اللي شغالة مش مطابقة لنسخة الصفحة (كاش قديم)، بنعيد التحميل مرة واحدة
const APP_V = "183";
try {
  if (typeof window !== "undefined" && window.__APPV && window.__APPV !== APP_V) {
    const k = "sr-v-reload";
    if (sessionStorage.getItem(k) !== window.__APPV) {
      sessionStorage.setItem(k, window.__APPV);
      location.reload();
    }
  }
} catch {}

const ORDER_PAGE = /^\/order\/?$/.test(location.pathname);
let ADMIN_MODE = false;   // بيتحدد من السيرفر: جلسة أدمن حقيقية على نفس المتصفح

let currentOrder = null;
let resultsCode = null;   // كود الطلب اللي ملفاته محمّلة في state.results
let pollTimer = null;
let plan = "single";


const SEC_ICONS = {
  data: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9.5h17M9 9.5V19.5"/></svg>`,
  book: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 6.4S10.2 4.8 6.8 4.8c-1.2 0-2 .3-2 .3v12.6s.8-.3 2-.3c3.4 0 5.2 1.6 5.2 1.6s1.8-1.6 5.2-1.6c1.2 0 2 .3 2 .3V5.1s-.8-.3-2-.3C13.8 4.8 12 6.4 12 6.4z"/><path d="M12 6.4v12.2"/></svg>`,
  goal: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="8.4"/><circle cx="12" cy="12" r="4.4"/><circle cx="12" cy="12" r="1"/></svg>`,
  refs: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M6 4.5h9l3 3v12H6z"/><path d="M9 9h6M9 12.5h6M9 16h4"/></svg>`
};
function secTitle(icon, text) {
  return `<h3 class="sheet-title"><span class="ico">${SEC_ICONS[icon] || ""}</span>${text}</h3>`;
}
function conceptMap(dir) {
  const t = dir === "ltr" ? ["Topic", "Tools", "Sources", "Findings"] : ["الموضوع", "الأدوات", "المصادر", "النتائج"];
  const [c, a, b, d] = t;
  const box = (x, y, w, h, txt, bold) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" fill="${bold ? "#1f3a6e" : "#eef2f8"}" stroke="#1f3a6e" stroke-width="1.2"/>` +
    `<text x="${x + w / 2}" y="${y + h / 2 + 4}" text-anchor="middle" font-size="11" font-family="Cairo,sans-serif" fill="${bold ? "#fff" : "#16233c"}">${txt}</text>`;
  return `<div class="diagram"><svg viewBox="0 0 480 120" preserveAspectRatio="xMidYMid meet">
    <line x1="120" y1="60" x2="175" y2="24" stroke="#9aa7bb" stroke-width="1.2"/>
    <line x1="120" y1="60" x2="175" y2="60" stroke="#9aa7bb" stroke-width="1.2"/>
    <line x1="120" y1="60" x2="175" y2="96" stroke="#9aa7bb" stroke-width="1.2"/>
    <line x1="305" y1="24" x2="340" y2="60" stroke="#9aa7bb" stroke-width="1.2"/>
    <line x1="305" y1="60" x2="340" y2="60" stroke="#9aa7bb" stroke-width="1.2"/>
    <line x1="305" y1="96" x2="340" y2="60" stroke="#9aa7bb" stroke-width="1.2"/>
    ${box(10, 42, 110, 36, c, true)}
    ${box(175, 8, 130, 32, a)}
    ${box(175, 44, 130, 32, b)}
    ${box(175, 80, 130, 32, d)}
    ${box(340, 42, 110, 36, dir === "ltr" ? "Report" : "التقرير", true)}
  </svg></div>`;
}

const ICONS = {
  ar: `<img class="ico-img" src="/icons/ar2.svg" alt="" loading="eager">`,
  en: `<img class="ico-img" src="/icons/en.svg" alt="" loading="eager">`,
  history: `<img class="ico-img" src="/icons/hist2.svg" alt="" loading="eager">`,
  math: `<img class="ico-img" src="/icons/math.svg" alt="" loading="eager">`,
  physics: `<svg class='ico-img' viewBox='0 0 48 48' aria-hidden='true'><g fill='none' stroke='#0f6d8f' stroke-width='2.2'><ellipse cx='24' cy='24' rx='19' ry='7.5'/><ellipse cx='24' cy='24' rx='19' ry='7.5' transform='rotate(60 24 24)'/><ellipse cx='24' cy='24' rx='19' ry='7.5' transform='rotate(-60 24 24)'/></g><circle cx='24' cy='24' r='3.6' fill='#0d9488'/></svg>`,
  psy: `<svg class='ico-img' viewBox='0 0 48 48' aria-hidden='true'><g fill='none' stroke='#0f6d8f' stroke-width='2.2' stroke-linejoin='round'><path d='M18 11c-4.6 0-8 3.3-8 7.4 0 2.2 1 4.1 2.6 5.5-1 1.2-1.6 2.7-1.6 4.3 0 3.8 3.1 6.8 7 6.8 1.4 0 2.7-.4 3.8-1.1V12.6c-1.1-.9-2.4-1.6-3.8-1.6z'/><path d='M30 11c4.6 0 8 3.3 8 7.4 0 2.2-1 4.1-2.6 5.5 1 1.2 1.6 2.7 1.6 4.3 0 3.8-3.1 6.8-7 6.8-1.4 0-2.7-.4-3.8-1.1V12.6c1.1-.9 2.4-1.6 3.8-1.6z'/><path d='M24 12.6v21.9'/></g><circle cx='24' cy='24' r='2.6' fill='#0d9488'/></svg>`,
  soon: `<svg class="ico-img" viewBox="0 0 48 48" aria-hidden="true"><g fill="none" stroke="#8aa4bd" stroke-width="2.2"><ellipse cx="24" cy="24" rx="19" ry="7.5"/><ellipse cx="24" cy="24" rx="19" ry="7.5" transform="rotate(60 24 24)"/><ellipse cx="24" cy="24" rx="19" ry="7.5" transform="rotate(-60 24 24)"/></g><circle cx="24" cy="24" r="3.6" fill="#8aa4bd"/></svg>`
};

function toDMY(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
function asciiDigits(value) {
  return String(value ?? "").replace(/[٠-٩۰-۹]/g, (ch) => String(ch.charCodeAt(0) & 15));
}

function fromDMY(txt) {
  const m = /^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/.exec((txt || "").trim());
  if (!m) return "";
  const d = +m[1], mo = +m[2], y = +m[3];
  if (d < 1 || mo < 1 || mo > 12 || y < 2000 || y > 2100 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return "";
  return `${y}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const $ = (id) => document.getElementById(id);

init();

async function checkMaintenance() {
  try {
    const r = await fetch("/maintenance.json?t=" + Date.now(), { cache: "no-store" });
    const d = await r.json();
    if (d && d.on) {
      location.replace("/updating.html?t=" + Date.now());
      return true;
    }
  } catch {}
  return false;
}

function setupContact() {
  const link = document.getElementById("waLink");
  if (!link) return;
  const digits = String(WHATSAPP_NUMBER).replace(/\D/g, "");
  if (digits.length < 8) return;
  link.href = `https://wa.me/${digits}`;
  link.hidden = false;
}

async function init() {
  if (await checkMaintenance()) return;
  setupContact();
  // بنجيب فهرس المواد بس (خفيف)، ومواضيع كل مادة بتتحمّل لما تتختار
  let idx = null;
  try {
    // الطلب بيبدأ من <head> عشان ينزل بالتوازي مع app.js
    idx = await (window.__catP || fetch("/api/catalog").then((r) => r.json()));
    if (!idx) throw new Error("no catalog");
  } catch {
    $("hint").textContent = "مش قادر أجيب كتالوج المواضيع. حدّث الصفحة.";
    return;
  }
  const list = Array.isArray(idx && idx.subjects) ? idx.subjects : [];
  state.catalog = {};
  list.forEach((s) => {
    state.catalog[s.key] = { key: s.key, name: s.name, topics: [], loaded: false, count: s.count || 0, mode: s.mode || null, lang: s.lang || null };
  });
  fetch("/api/admin/state", { credentials: "same-origin" })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => { if (d && d.admin) { ADMIN_MODE = true; const n = $("adminNote"); if (n) n.hidden = false; } })
    .catch(() => {});
  // كل فتح جديد للموقع = فورم نضيف: بنمسح أي مسودة قديمة، فالخانات (الأسماء، المدرسة،
  // الإدارة، المشرف، اسم المجموعة، المادة والموضوع) بترجع فاضية. الطلبات نفسها مش هنا:
  // بتتفتح من «افتح آخر طلب» أو من لينك /order?code=، والملفات المحفوظة (sr-doc-*) مابتتمسحش.
  try { localStorage.removeItem("sr-draft"); } catch {}
  renderSubjects();
  syncPlanModeUI();
  $("count").value = String(state.count);
  $("lang").value = state.lang || "ar";
  renderNames();

  document.querySelectorAll('input[name="namesMode"]').forEach((r) => {
    r.addEventListener("change", () => {
      state.namesBlank = r.value === "blank";
      if (state.namesBlank) state.names = [];
      renderNames();
      updateReady();
      saveDraft();
    });
  });

  $("count").addEventListener("change", () => {
    state.count = Number($("count").value);
    state.names = state.names.slice(0, state.count);
    renderNames();
    updateReady();
    saveDraft();
  });
  $("lang").addEventListener("change", () => {
    state.lang = $("lang").value;
    saveDraft();
  });
  if (!state.startDate) state.startDate = cairoToday();
  {
    const sd = $("startDate");
    sd.value = toDMY(state.startDate);
    // الطالب مش بيكتب التاريخ: بيتكتب لوحده بتاريخ النهاردة (توقيت القاهرة)
    sd.readOnly = true;
    sd.setAttribute("aria-readonly", "true");
    sd.addEventListener("focus", () => sd.blur());
    sd.addEventListener("click", () => sd.blur());
  }
  startDateWatcher();
  ["school", "dept", "teacher", "groupName"].forEach((id) => {
    const el = $(id);
    el.value = state[id] || "";
    el.addEventListener("input", () => {
      state[id] = el.value.trim();
      saveDraft();
      updateReady();
    });
  });
  // تاريخ التسليم: كتابة بصيغة يوم/شهر/سنة (زي باقي الملفات) أو اختيار من التقويم
  const ddEl = $("dueDate");
  const dpEl = $("duePicker");
  if (ddEl) {
    ddEl.value = state.dueDate ? toDMY(state.dueDate) : "";
    const applyText = (raw) => {
      const digits = asciiDigits(raw).replace(/\D/g, "").slice(0, 8);
      let txt = digits.slice(0, 2);
      if (digits.length > 2) txt += "/" + digits.slice(2, 4);
      if (digits.length > 4) txt += "/" + digits.slice(4, 8);
      if (ddEl.value !== txt) ddEl.value = txt;
      const iso = digits.length === 8 ? fromDMY(txt) : "";
      state.dueDate = iso || "";
      fieldMsg("dueDate", "");
      saveDraft();
      updateReady();
    };
    ddEl.addEventListener("input", () => applyText(ddEl.value));
    ddEl.addEventListener("blur", () => { if (ddEl.value && !state.dueDate) fieldMsg("dueDate", "التاريخ مش مظبوط — اكتبه زي 15/02/2027"); });
    if (dpEl) {
      dpEl.value = state.dueDate || "";
      dpEl.addEventListener("change", () => {
        if (!dpEl.value) return;
        state.dueDate = dpEl.value;
        ddEl.value = toDMY(dpEl.value);
        fieldMsg("dueDate", "");
        saveDraft(); updateReady();
      });
      const pb = $("duePickBtn");
      if (pb) pb.addEventListener("click", () => {
        try { dpEl.showPicker(); } catch { try { dpEl.focus(); dpEl.click(); } catch {} }
      });
    }
  }
  // الزرار بقى type=submit جوه <form>: لو الجافاسكريبت وقع، الصفحة بتعمل submit عادي مش بتقف ساكتة
  const formEl = $("orderForm");
  const onSubmit = (e) => {
    if (e) e.preventDefault();
    try {
      if (ADMIN_MODE) {
        // الأدمن بيفوت خطوة الدفع، بس مش فحص البيانات: نفس الرسالة ونفس المنع
        const p = firstProblem();
        if (p) { showProblem(p); return; }
        clearFieldMsgs();
        createOrder();
        return;
      }
      openPay();
    } catch (err) {
      try { console.error("[BA7H] خطأ في متابعة الطلب:", err); } catch {}
      showProblem({ id: "hint", msg: "حصل خطأ غير متوقع — حدّث الصفحة وجرّب تاني. (" + (err && err.message ? err.message : err) + ")" });
    }
  };
  if (formEl) formEl.addEventListener("submit", onSubmit);
  const genEl = $("generate");
  if (genEl && !formEl) genEl.addEventListener("click", () => onSubmit());
  $("printBtn").addEventListener("click", () => downloadPdf(null));
  const pickAll = $("pickAllBtn");
  if (pickAll) pickAll.addEventListener("click", () => toggleAllSubjects());
  const pdfRetryBtn = $("pdfRetry");
  if (pdfRetryBtn) pdfRetryBtn.addEventListener("click", () => { const b = $("pdfErr"); if (b) b.hidden = true; downloadPdf(); });
  const pdfPrintBtn = $("pdfPrint");
  if (pdfPrintBtn) pdfPrintBtn.addEventListener("click", () => printDoc());
  // وضع الدفع + زراير نسخ رقم المحفظة
  loadPayMode();
  const cp = (btnId, targetId) => {
    const btn = $(btnId);
    if (!btn) return;
    btn.addEventListener("click", async () => {
      const txt = (($(targetId) || {}).textContent || "").trim();
      if (!txt || txt === "—") return;
      try {
        await navigator.clipboard.writeText(txt);
        btn.textContent = "اتنسخ";
        setTimeout(() => { btn.textContent = "نسخ"; }, 1500);
      } catch {}
    });
  };
  // رسالة رقم المحفظة تختفي أول ما الرقم يبقى صح (ومن غير ما يستنى ضغطة)
  const pnIn = $("payerNumber");
  if (pnIn) {
    pnIn.addEventListener("input", () => {
      const v = payerFieldVal();
      if (/^01[0125]\d{8}$/.test(v)) {
        pnIn.classList.remove("bad");
        fieldMsg("payerNumber", "");
      }
    });
  }
  cp("copyWallet", "walletNumber");
  cp("orderCopyWallet", "orderWalletNumber");
  $("createOrder").addEventListener("click", () => {
    try { createOrder(); } catch (err) {
      try { console.error("[BA7H] خطأ في إنشاء الطلب:", err); } catch {}
      const ph = $("payHint"); if (ph) ph.textContent = "حصل خطأ غير متوقع — حدّث الصفحة وجرّب تاني. (" + (err && err.message ? err.message : err) + ")";
    }
  });
  const trackEl = $("trackLink");
  if (trackEl) trackEl.addEventListener("click", (e) => {
    e.preventDefault();
    try { trackGo(); } catch (err) {
      try { console.error("[BA7H] خطأ في متابعة الطلب:", err); } catch {}
      showProblem({ id: "hint", msg: "حصل خطأ غير متوقع — حدّث الصفحة وجرّب تاني. (" + (err && err.message ? err.message : err) + ")" });
    }
  });
  // الخطة بقت تلقائية: مادة واحدة = 50، والأربع مواد = 160.
  // الراديو بقى عرض للحالة بس، مش اختيار يدوي من الطالب.
  const planPickEl = $("planPick");
  if (planPickEl) planPickEl.classList.add("auto");
  $("startGen").addEventListener("click", () => {
    if (genBusy) return;
    if (!generationTargets().length) {
      $("pay").hidden = true;
      $("setup").hidden = false;
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    $("pay").hidden = true;
    generate();
  });
  $("lookupBtn").addEventListener("click", () => lookupOrder($("lookupCode").value));

  $("againBtn").addEventListener("click", () => {
    document.body.classList.remove("pay-mode");
    $("result").hidden = true;
    $("setup").hidden = false;
    $("pay").hidden = true;
    $("orderBox").hidden = true;
    currentOrder = null;
    resultsCode = null;
    state.results = {};
    state.result = null;
    $("dlList").innerHTML = "";
    const waReset = $("whatsappNumber");
    if (waReset) { waReset.disabled = false; waReset.value = ""; }
    $("createOrder").hidden = false;
    const nb2 = $("newOrderBox");
    if (nb2) nb2.hidden = false;
    $("payHint").textContent = "";
    history.replaceState(null, "", location.pathname);
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  const openLast = $("openLastBtn");
  if (openLast) openLast.addEventListener("click", () => {
    const c = savedOrderCode();
    if (!c) return;
    openLast.hidden = true;
    $("setup").hidden = true;
    $("pay").hidden = false;
    syncPlan();
    lookupOrder(c);
  });

  // خانات الأرقام: أرقام بس وبالطول الصح، عشان المتصفح ما يقترحش أسماء محفوظة فيها
  const NUM_FIELDS = { payerNumber: 11, whatsappNumber: 11, orderPin: 4, recoverPayer: 11, recoverPin: 4, startDate: 10 };
  document.addEventListener("input", (e) => {
    const el = e.target;
    if (!el || !el.id || !(el.id in NUM_FIELDS)) return;
    const max = NUM_FIELDS[el.id];
    const clean = (v) => asciiDigits(v).replace(/\D/g, "").slice(0, max);
    const raw = el.value;
    const v = clean(raw);
    if (v !== raw) {
      const start = el.selectionStart, end = el.selectionEnd;
      el.value = v;
      if (start != null && end != null) el.setSelectionRange(clean(raw.slice(0, start)).length, clean(raw.slice(0, end)).length);
    }
  }, { capture: true });
  // رقم الواتساب وكلمة السر: سطر «جاهز» بيتحدّث وانت بتكتب، والرسالة بتتشال أول ما يبقى صح
  ["whatsappNumber", "orderPin"].forEach((id) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener("input", () => {
      const v = String(el.value || "").replace(/\D/g, "");
      const good = id === "whatsappNumber" ? egMobileOk(v) : (!v || v.length === 4);
      if (good) fieldMsg(id, "");
      updateReady();
    });
  });

  $("recoverBtn").addEventListener("click", recoverOrder);
  $("recoverPayer").addEventListener("keydown", (e) => {
    if (e.key === "Enter") recoverOrder();
  });
  const rp = $("recoverPin");
  if (rp) rp.addEventListener("keydown", (e) => { if (e.key === "Enter") recoverWithPin(); });

  // الطلب بيفتح بس لو الكود في اللينك (بعد ما صاحبه يعمله) أو لو صاحبه ضغط بنفسه.
  // مفيش أي طلب قديم بيتفتح لوحده، ومفيش ملف بيظهر قبل ما الطلب يتفتح.
  if (ORDER_PAGE) {
    document.body.classList.add("order-mode");
    const hint = $("orderPageHint");
    if (hint) hint.hidden = !!new URLSearchParams(location.search).get("code");
  }
  const qs = new URLSearchParams(location.search);
  // الريفريش بيرجّع الطالب لشاشة البداية (الاختيارين والموضوع).
  // الطلب القديم بيفتح بس من زرار «افتح آخر طلب» أو من لينك /order?code=...
  const deep = ORDER_PAGE ? (qs.get("code") || qs.get("order") || "") : "";
  if (!ORDER_PAGE && (qs.get("code") || qs.get("order"))) {
    history.replaceState(null, "", location.pathname);
  }
  if (deep) {
    $("setup").hidden = true;
    $("pay").hidden = false;
    // صفحة الطلب مستقلة: صناديق «معاك طلب؟» و«الكود ضاع؟» مكانها الصفحة الرئيسية
    ["pinLookupCard", "recoverCard"].forEach((id) => { const el = $(id); if (el) el.hidden = true; });
    syncPlan();
    lookupOrder(deep);
  } else if (ORDER_PAGE) {
    // صفحة طلب من غير كود: مفيش حاجة نعرضها، نرجّع للبداية
    location.replace("/");
    return;
  } else if (savedOrderCode()) {
    // فيه طلب محفوظ على الجهاز: بنعرض زر بس، والطلب مايتفتحش غير لما صاحبه يضغط
    const ol = $("openLastBtn");
    if (ol) ol.hidden = false;
  }

  loadPricing();
  if (state.subjectKey) renderTopics();
  updateReady();
  // الصفحة الرئيسية بتبدأ دايماً من خطوة 1. مفيش أي استرجاع تلقائي لطلب أو نتيجة،
  // مهما كان فيه محفوظ على الجهاز. الطلب بيتفتح بس بزرار «افتح آخر طلب» أو لينك /order?code=
  if (!ORDER_PAGE) resetToStart();
}

// بترجّع الصفحة الرئيسية لحالتها الأولى: الهيرو + اختيار المادة، من غير أي نتيجة أو طلب
function resetToStart() {
  document.body.classList.remove("pay-mode");
  const setup = $("setup"), pay = $("pay"), result = $("result"), box = $("orderBox");
  if (result) result.hidden = true;
  if (pay) pay.hidden = true;
  if (box) box.hidden = true;
  if (setup) setup.hidden = false;
  const dl = $("dlList");
  if (dl) dl.innerHTML = "";
}

function saveDraft() {
  // الملف المتولد بيتحفظ لوحده لكل طلب (sr-doc-<code>)، مش في المسودة،
  // عشان طلب جديد ميعرضش ملف طلب قديم
  const { catalog, result, results, printResult, ...rest } = state;
  try {
    localStorage.setItem("sr-draft", JSON.stringify(rest));
  } catch {}
}
function restoreDraft() {
  try {
    const d = JSON.parse(localStorage.getItem("sr-draft") || "null");
    if (d) { delete d.result; delete d.allSubjects; Object.assign(state, d); if (!Array.isArray(state.selected)) state.selected = []; }
  } catch {}
}

/* ------------------------------- الفورم ------------------------------- */

function renderSubjects() {
  const box = $("subjects");
  box.innerHTML = "";
  Object.values(state.catalog).forEach((s) => {
    const on = state.selected.includes(s.key);
    const el = document.createElement("div");
    el.className = "subject" + (on ? " on" : "");
    el.setAttribute("role", "button");
    el.setAttribute("aria-pressed", on ? "true" : "false");
    el.innerHTML = `<span class="tick">${on ? "\u2713" : ""}</span><span class="ic">${ICONS[s.key] || ICONS.ar}</span><span class="sname">${s.name}</span>`;
    el.onclick = () => {
      const i = state.selected.indexOf(s.key);
      if (i >= 0) {
        state.selected.splice(i, 1);
      } else if (state.selected.length >= 4) {
        // الطلب الواحد أقصاه ٤ مواد حتى لو الكتالوج فيه ٥
        const h = $('hint');
        if (h) h.textContent = 'الطلب الواحد بياخد ٤ مواد كتير — شيل مادة الأول لو عايز تغيّرها.';
        return;
      } else {
        state.selected.push(s.key);
      }
      state.selected = Object.keys(state.catalog).filter((k) => state.selected.includes(k));
      state.subjectKey = state.selected[0] || null;
      state.topicIndex = state.selected.length ? (state.picks[state.selected[0]] != null ? state.picks[state.selected[0]] : null) : null;
      state.lang = s.lang === "en" ? "en" : "ar";
      $("lang").value = state.lang;
      renderSubjects();
      renderTopics();
      ensureSelected();
      updateReady();
      syncPlan();
      saveDraft();
    };
    box.appendChild(el);
  });
  syncAllNote();
}

// نوع الطلب: «بحث واحد» أو «الأربع مواد» — الاختيار ده فوق خالص قبل كروت المواد
function syncPlanModeUI() {
  const ss = $("stepSubject");
  const st = $("stepTopic");
  if (ss) ss.hidden = false;   // كروت المواد ظاهرة دايمًا (اختيار متعدد)
  if (st) st.hidden = false;
  const pa = $("pickAllBtn");
  if (pa) {
    const all = Object.keys(state.catalog || {});
    const isAll = all.length > 0 && state.selected.length >= (PRICING.bundle.count || 4);
    pa.classList.toggle("on", isAll);
    pa.textContent = isAll ? "شيل الاختيار عن الكل" : "اختار ٤ مواد";
  }
}

// زرار «اختار الأربع»: بيختار الكل أو بيشيل الكل — الاختيار الفردي من الكروت
function toggleAllSubjects() {
  const all = Object.keys(state.catalog || {});
  const cap = 4;
  // الكتالوج بقى فيه ٥ مواد، والطلب أقصاه ٤: الزرار بيكمّل لـ٤ بس
  if (state.selected.length >= cap) {
    state.selected = [];
  } else {
    const keep = state.selected.slice();
    for (const k of all) {
      if (keep.length >= cap) break;
      if (!keep.includes(k)) keep.push(k);
    }
    state.selected = all.filter((k) => keep.includes(k));
  }
  if (state.selected.length) {
    state.subjectKey = state.selected[0];
    state.topicIndex = state.picks[state.selected[0]] != null ? state.picks[state.selected[0]] : null;
  } else {
    state.subjectKey = null;
    state.topicIndex = null;
  }
  renderSubjects();
  renderTopics();
  ensureSelected();
  updateReady();
  syncPlan();
  saveDraft();
}

function syncAllNote() {
  const n = $("allNote");
  if (n) n.hidden = state.selected.length < 2;
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

// تاريخ النهاردة بتوقيت القاهرة (مش توقيت جهاز الطالب). الطالب مش بيكتبه،
// وبيتثبت مع الطلب وقت الإنشاء عشان الملف يفضل بتاريخ الطلب الأصلي.
function cairoToday() {
  try {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    if (/^\d{4}-\d{2}-\d{2}$/.test(p)) return p;
  } catch {}
  return localToday();
}
// التاريخ بيمشي لوحده لو الصفحة فاضلة مفتوحة وعدّى نص الليل.
// بيقف لو فيه طلب مفتوح (تاريخه ثابت) أو لو التاريخ اتغيّر لأي سبب تاني.
let autoStartDate = "";
function startDateWatcher() {
  autoStartDate = state.startDate || "";
  setInterval(() => {
    const t = cairoToday();
    if (!autoStartDate || t === autoStartDate) return;
    if (currentOrder) return;
    if (state.startDate !== autoStartDate) return;
    autoStartDate = t;
    state.startDate = t;
    saveDraft();
    const el = $("startDate");
    if (el) el.value = toDMY(t);
    updateReady();
  }, 30000);
}

// تحميل مواضيع مادة واحدة عند الحاجة، مع منع تكرار الطلب
const catLoads = {};
async function ensureSubject(key) {
  const c = (state.catalog || {})[key];
  if (!c) return null;
  if (c.loaded) return c;
  if (!catLoads[key]) {
    // 3 محاولات: لو النت قطع أو السيرفر رجّع خطأ لحظة التحديث، بنعيد بدل ما
    // العميل يفضل واقف على «بيجهّز المواضيع» للأبد
    catLoads[key] = (async () => {
      for (let attempt = 0; attempt < 3; attempt++) {
        try {
          const r = await fetch(`/api/catalog?s=${encodeURIComponent(key)}`, { cache: "no-store" });
          const d = r.ok ? await r.json() : null;
          if (d && Array.isArray(d.topics) && d.topics.length) {
            c.topics = d.topics;
            if (d.name) c.name = d.name;
            if (d.mode) c.mode = d.mode;
            if (d.lang) c.lang = d.lang;
            c.loaded = true;
            c.loadError = false;
            return c;
          }
        } catch {}
        await new Promise((res) => setTimeout(res, 400 * (attempt + 1)));
      }
      c.loadError = true;
      delete catLoads[key];
      return c;
    })();
  }
  await catLoads[key];
  return c;
}

// لو العميل رجع للتاب تاني وفيه مادة ناقصة، بنعيد المحاولة لوحدنا
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  const missing = (state.selected || []).filter((k) => state.catalog[k] && !state.catalog[k].loaded);
  if (missing.length) ensureSelected();
});

// بنحمّل مواد الاختيار الحالي، وبنعيد الرسم لما توصل
let ensureRun = 0;
async function ensureSelected() {
  const keys = (state.selected || []).slice();
  if (!keys.length) return;
  const mine = ++ensureRun;
  await Promise.all(keys.map((k) => ensureSubject(k)));
  if (mine !== ensureRun) return;
  renderTopics();
  updateReady();
  syncPlan();
}

function currentSubject() {
  return state.catalog[state.subjectKey] || null;
}
function currentTopic() {
  const s = currentSubject();
  if (!s || state.topicIndex === null) return null;
  return s.topics[state.topicIndex] || null;
}
function isQuestions() {
  return (currentSubject() || {}).mode !== "parts";
}

function renderTopics() {
  const s = currentSubject();
  const box = $("topics");
  box.innerHTML = "";
  if (state.selected.length > 1) return renderAllTopics(box);
  if (!s) {
    box.innerHTML = '<p class="hint">اختار مادة (أو أكتر) الأول</p>';
    $("topicQuestion").hidden = true;
    $("anglesPreview").hidden = true;
    return;
  }
  if (!s.topics.length) {
    $("topicQuestion").hidden = true;
    $("anglesPreview").hidden = true;
    if (s.loadError) {
      box.innerHTML = '<p class="hint">مش قادر أحمّل مواضيع المادة دي. اتأكد من النت وجرّب تاني.</p><button type="button" class="btn-ghost small" id="retryTopics">جرّب تاني</button>';
      const rb = $("retryTopics");
      if (rb) rb.onclick = () => { s.loadError = false; box.innerHTML = '<p class="hint loading">بنجهّز مواضيع المادة… ثانية واحدة</p>'; ensureSelected(); };
    } else {
      box.innerHTML = '<p class="hint loading">بنجهّز مواضيع المادة… ثانية واحدة</p>';
    }
    return;
  }
  s.topics.forEach((t, i) => {
    const row = document.createElement("button");
    row.type = "button";
    row.className = "topic" + (state.topicIndex === i ? " on" : "");
    row.innerHTML = `<span class="tnum">${i + 1}</span><span class="tname">${esc(t.title)}</span>`;
    row.onclick = () => {
      state.topicIndex = i;
      if (state.subjectKey) { state.picks = state.picks || {}; state.picks[state.subjectKey] = i; }
      renderTopics();
      showTopic();
      updateReady();
      saveDraft();
    };
    box.appendChild(row);
  });
  showTopic();
}

// وضع «الأربع مواد»: قائمة موضوعات لكل مادة، ولازم موضوع لكل مادة قبل الدفع
function renderAllTopics(box) {
  $("topicQuestion").hidden = true;
  $("anglesPreview").hidden = true;
  const waiting = state.selected.filter((k) => state.catalog[k] && !state.catalog[k].topics.length);
  if (waiting.length) {
    if (waiting.some((k) => state.catalog[k].loadError)) {
      box.innerHTML = '<p class="hint">مش قادر أحمّل مواضيع مادة من المواد المختارة. اتأكد من النت وجرّب تاني.</p><button type="button" class="btn-ghost small" id="retryTopics">جرّب تاني</button>';
      const rb = $("retryTopics");
      if (rb) rb.onclick = () => { waiting.forEach((k) => { state.catalog[k].loadError = false; }); box.innerHTML = '<p class="hint loading">بنجهّز مواضيع المواد… ثانية واحدة</p>'; ensureSelected(); };
    } else {
      box.innerHTML = '<p class="hint loading">بنجهّز مواضيع المواد… ثانية واحدة</p>';
    }
    return;
  }
  Object.values(state.catalog).filter((s) => state.selected.includes(s.key)).forEach((s) => {
    const picked = state.picks[s.key];
    const wrap = document.createElement("div");
    wrap.className = "mtopic";
    wrap.dataset.key = s.key;
    const head = document.createElement("div");
    head.className = "mtopic-head";
    head.innerHTML = `<span>${esc(s.name)}</span><span class="pick">${picked != null ? "الموضوع " + (picked + 1) : "اختار موضوع"}</span>`;
    wrap.appendChild(head);
    const list = document.createElement("div");
    list.className = "topics";
    s.topics.forEach((t, i) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "topic" + (picked === i ? " on" : "");
      row.innerHTML = `<span class="tnum">${i + 1}</span><span class="tname">${esc(t.title)}</span>`;
      row.onclick = () => {
        state.picks[s.key] = i;
        renderTopics();
        updateReady();
        saveDraft();
      };
      list.appendChild(row);
    });
    wrap.appendChild(list);
    if (picked != null && s.topics[picked]) {
      const q = document.createElement("div");
      q.className = "mtopic-q";
      q.innerHTML = `<b>السؤال البحثي الرئيسي</b>${esc(s.topics[picked].question)}`;
      wrap.appendChild(q);
    }
    box.appendChild(wrap);
  });
}

function showTopic() {
  const t = currentTopic();
  const q = $("topicQuestion");
  const a = $("anglesPreview");
  if (!t) {
    q.hidden = true;
    a.hidden = true;
    return;
  }
  q.hidden = false;
  q.innerHTML = `<b>السؤال البحثي الرئيسي</b>${esc(t.question)}`;
  a.hidden = false;
  const head = isQuestions() ? "الأسئلة الفرعية الخمسة (كل طالب ياخد سؤال)" : "خمسة أجزاء من المشكلة البحثية (كل طالب ياخد جزء)";
  a.innerHTML = `<div class="ahead">${head}</div><ol>` + t.angles.map((x) => `<li>${esc(x)}</li>`).join("") + "</ol>";
}

function renderNames() {
  const box = $("names");
  const note = $("namesNote");
  box.innerHTML = "";
  if (note) note.hidden = !state.namesBlank;
  box.hidden = !!state.namesBlank;
  const typed = document.querySelector('input[name="namesMode"][value="typed"]');
  const blank = document.querySelector('input[name="namesMode"][value="blank"]');
  if (typed && blank) {
    typed.checked = !state.namesBlank;
    blank.checked = !!state.namesBlank;
  }
  if (state.namesBlank) return;
  for (let i = 0; i < state.count; i++) {
    const row = document.createElement("div");
    row.className = "row";
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.textContent = `الطالب ${i + 1}`;
    const inp = document.createElement("input");
    inp.className = "field";
    inp.placeholder = "اسم الطالب بالكامل";
    inp.value = state.names[i] || "";
    inp.addEventListener("input", () => {
      state.names[i] = inp.value.trim();
      saveDraft();
      syncNamesCount();
      updateReady();
    });
    row.append(tag, inp);
    box.appendChild(row);
  }
  syncNamesCount();
}

function pickedSubjects() {
  if (!state.catalog) return [];
  return state.selected.filter((k) => {
    const i = state.picks[k];
    return i != null && state.catalog[k] && state.catalog[k].topics[i];
  });
}

// عدد أفراد المجموعة الفعلي: كل اسم مكتوب = فرد واحد. لو الأسماء كلها فاضية
// (وضع «هكتبها بالقلم») بنستخدم العدد المختار من القائمة. القاعدة: عدد الأبحاث
// الفردية في الملف = عدد الأفراد اللي العميل دخّلهم بالظبط، مفيش فرد زيادة.
function effCount() {
  const n = Math.max(1, Number(state.count) || 5);
  if (state.namesBlank) return n;
  const list = (state.names || []).slice(0, n);
  let last = -1;
  list.forEach((v, i) => { if (String(v || "").trim()) last = i; });
  return last >= 0 ? last + 1 : n;
}

function syncNamesCount() {
  const el = $("namesCount");
  if (!el) return;
  const eff = effCount();
  const total = Math.max(1, Number(state.count) || 5);
  el.hidden = false;
  el.textContent = state.namesBlank
    ? `هيتم توليد ${eff} أبحاث فردية — سطر فاضي لكل طالب يتكتب بالقلم.`
    : eff < total
      ? `هيتم توليد ${eff} أبحاث فردية بس — على عدد الأسماء المكتوبة. الخانات الفاضية مش بتتحسب.`
      : `هيتم توليد ${eff} أبحاث فردية — بحث لكل طالب.`;
}

/* ---------- رسايل الحقول: مفيش return ساكت في أي زرار ---------- */
function fieldErrEl(id) {
  let m = document.getElementById("err-" + id);
  if (m) return m;
  const el = $(id);
  if (!el) return null;
  const wrap = el.closest("label") || el.parentElement;
  if (!wrap) return null;
  m = document.createElement("span");
  m.id = "err-" + id;
  m.className = "field-err";
  m.hidden = true;
  wrap.appendChild(m);
  return m;
}
function fieldMsg(id, msg) {
  const m = fieldErrEl(id);
  if (!m) return;
  m.textContent = msg || "";
  m.hidden = !msg;
}
function clearFieldMsgs() {
  document.querySelectorAll(".field-err").forEach((m) => { m.textContent = ""; m.hidden = true; });
}
function scrollToField(id) {
  const el = $(id);
  if (!el) { window.scrollTo({ top: 0, behavior: "smooth" }); return; }
  const wrap = el.closest("label") || el;
  const y = wrap.getBoundingClientRect().top + window.scrollY - 130;
  window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  try { el.focus({ preventScroll: true }); } catch {}
}
// أول حاجة ناقصة في الفورم — بترجع {id, msg} أو null
function firstProblem() {
  const need = state.selected.length;
  const got = pickedSubjects().length;
  if (!need) return { id: "subjects", msg: "اختار مادة واحدة على الأقل الأول" };
  if (got < need) {
    // لازم نقول اسم المادة نفسها: الطالب بيختار ٣ مواد وينسى موضوع واحدة،
    // والطلب يتسجل بـ٢ والمبلغ يتحسب ٢ من غير ما يعرف
    const missing = state.selected.filter((k) => {
      const i = state.picks[k];
      return !(i != null && state.catalog[k] && state.catalog[k].topics[i]);
    });
    const names = missing.map((k) => (state.catalog[k] || {}).name || k);
    return { id: "topics", msg: `مادة ${names.join(" و ")} من غير موضوع — اختار موضوعها أو شيلها` };
  }
  if ((state.school || "").trim().length < 3) return { id: "school", msg: "اكتب اسم المدرسة" };
  if ((state.dept || "").trim().length < 3) return { id: "dept", msg: "اكتب الإدارة التعليمية" };
  if (invalidDueDate()) return { id: "dueDate", msg: "اكتب ميعاد صحيح (يوم/شهر/سنة) أو سيبه فاضي" };
  // رقم الواتساب وكلمة السر جزء من «جاهز»: السطر ما يقولش جاهز والرقم غلط
  if (!egMobileOk(waFieldVal())) {
    return { id: "whatsappNumber", msg: "اكتب رقم واتساب صح (11 رقم يبدأ بـ 010 أو 011 أو 012 أو 015)" };
  }
  const pinNow = pinFieldVal();
  if (pinNow && pinNow.length !== 4) {
    return { id: "orderPin", msg: "كلمة السر 4 أرقام، أو سيبها فاضية" };
  }
  return null;
}
function showProblem(p) {
  clearFieldMsgs();
  if (p && p.id) fieldMsg(p.id, p.msg);
  const h = $("hint");
  if (h) h.textContent = p && p.msg ? p.msg : "";
  if (p && p.id) scrollToField(p.id);
  try { console.warn("[BA7H] اتمنع الانتقال — الحقل:", p && p.id, "| السبب:", p && p.msg); } catch {}
}

// سطر «مواد مختارة» بصياغة عربية صح حسب العدد (مادة واحدة / مادتين / 3 مواد)
function missingTopicsLine(need, got, missingNow) {
  const head = need === 1 ? "مادة واحدة مختارة" : need === 2 ? "مادتين مختارتين" : `${need} مواد مختارة`;
  if (need === 1) return "مادة واحدة مختارة — لسه مااختارتش موضوعها";
  if (got === 0) return `${head} — لسه مااختاروش مواضيعهم`;
  const gotTxt = got === 1 ? "واحدة بس ليها موضوع" : got === 2 ? "اتنين بس ليهم موضوع" : `${got} بس ليهم موضوع`;
  const missTxt = missingNow === 1 ? "(واحدة ناقصة)" : `(${missingNow} ناقصة)`;
  return `${head} — ${gotTxt} ${missTxt}`;
}

function invalidDueDate() {
  return !!$("dueDate")?.value.trim() && !state.dueDate;
}

function updateReady() {
  // وضع «الأربع مواد»: لازم موضوع لكل مادة من الأربع، وبعدها بيانات الطالب
  const need = state.selected.length;
  const got = pickedSubjects().length;
  // نفس فحص الإرسال بالظبط: الرقم وكلمة السر داخلين في «جاهز»
  // حتى لو فاتح بجلسة أدمن: السطر لازم يقول الحقيقة، مش «جاهز» ورقم غلط
  const waOk = egMobileOk(waFieldVal());
  const pinNow = pinFieldVal();
  const pinOk = !pinNow || pinNow.length === 4;
  const ok = need > 0 && got >= need && state.school.length > 2 && state.dept.length > 2 && !invalidDueDate() && waOk && pinOk;
  // الزرار مش بيتقفل خالص: لو فيه حاجة ناقصة بنقولها وننزل عليها بدل ما الصفحة تبان واقفة
  $("generate").disabled = false;
  $("generate").setAttribute("aria-disabled", ok ? "false" : "true");
  const missingNow = need - got;
  $("hint").textContent = ok
    ? (need === 1 ? "جاهز — اضغط متابعة" : `جاهز — ${got} مواد هتتسجل، اضغط متابعة`)
    : need === 0
      ? "اختار مادة واحدة على الأقل"
      : missingNow > 0
        ? missingTopicsLine(need, got, missingNow)
        : state.school.length < 3
          ? "ناقص: اسم المدرسة"
          : state.dept.length < 3
            ? "ناقص: الإدارة التعليمية"
            : invalidDueDate()
              ? "اكتب ميعاد تسليم صحيح أو سيبه فاضي"
              : !waOk
                ? "ناقص: رقم واتساب صح (11 رقم)"
                : "ناقص: كلمة السر 4 أرقام";
  syncPlan();
}

/* ------------------------------- التوليد ------------------------------- */

// السعر تلقائي حسب عدد المواد (src/pricing.js). مفيش اختيار يدوي.
function planAmount() {
  return 0;   // مفيش دفع خلاص
}
// مجموع الاختيار بيتحدّث مع كل ضغطة — وفي الأربع مواد بيبان سعر الباقة
function syncSelTotal() {
  const el = $("selTotal");
  if (el) { el.textContent = ""; el.hidden = true; }
}
function syncUpsell() {
  const el = $("upsellNote");
  if (el) el.hidden = true;
}
function syncPlan() {
  try { refreshPayAmount(); } catch {}
  const nSel = state.selected.length;
  plan = nSel === 4 ? "bundle" : nSel === 1 ? "single" : "multi";
  syncPlanModeUI();
  syncSelTotal();
  syncUpsell();
  renderPriceCopy();
}


// خطوة تأكيد الطلب: بيانات التواصل + إنشاء الطلب
function showPayStep() {
  // مفيش شاشة منفصلة: بنعرض كارت الطلب تحت الفورم على طول
  try { syncPlan(); } catch {}
  $("pay").hidden = false;
  $("newOrderBox").hidden = true;
  $("orderBox").hidden = !(currentOrder && currentOrder.code);
  const box = $("orderBox");
  if (box && !box.hidden) {
    const y = box.getBoundingClientRect().top + window.scrollY - 130;
    window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  }
}

// أي فشل في إنشاء الطلب لازم يبان في وش الطالب، مش سطر صغير تحت
function hideOrderCard() {
  const ob = $("orderBox");
  if (ob) ob.hidden = true;
  const oc = $("orderCode");
  if (oc) oc.textContent = "—";
  const os = $("orderStatus");
  if (os) os.textContent = "";
}

function showPayError(text) {
  // لو الخطأ عن المحفظة، لازم خانة الرقم تبان (حتى لو الصفحة كانت نسخة قديمة)
  if (/محفظة/.test(String(text || ""))) {
    const pb = $("payBlock");
    if (pb) pb.hidden = false;
    const wn = $("walletNumber");
    if (wn && (!wn.textContent || wn.textContent === "—")) wn.textContent = PAYMODE.wallet || "01132328370";
    const pa = $("payAmount");
    if (pa && (!pa.textContent || pa.textContent === "50")) pa.textContent = amountW(payAmountFor(Math.max(1, state.selected.length)));
  }
  const ph = $("payHint");
  // الفشل لازم يبان: نفتح قسم الطلب وصندوق الإنشاء، ونشيل كارت أي طلب قديم
  const paySec = $("pay");
  if (paySec) paySec.hidden = false;
  const nb = $("newOrderBox");
  if (nb) nb.hidden = false;
  hideOrderCard();
  if (!ph) return;
  ph.textContent = text || "حصلت مشكلة. جرّب تاني.";
  ph.classList.add("err-strong");
  ph.hidden = false;
  try { ph.scrollIntoView({ block: "center", behavior: "smooth" }); } catch {}
  try { console.warn("[BA7H] فشل إنشاء الطلب:", text); } catch {}
}

// «معاك طلب؟»: كلمة السر لوحدها بتفتح الطلب (السيرفر بيرفض لو المحاولات كتير)
async function openByPin() {
  const hint = $("pinLookupHint");
  const box = $("pinLookup");
  if (!box) return; // الصندوق اتشال من الصفحة الرئيسية
  const pin = (box.value || "").replace(/\D/g, "");
  if (pin.length !== 4) { if (hint) hint.textContent = "كلمة السر 4 أرقام."; return; }
  if (hint) hint.textContent = "بندوّر على طلبك…";
  try {
    const res = await fetch("/api/order/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ pin })
    });
    const d = await res.json().catch(() => ({}));
    if (res.status === 429) { if (hint) hint.textContent = d.message || "محاولات كتير. استنى شوية وجرّب تاني."; return; }
    if (!res.ok || !d.found || !d.order) { if (hint) hint.textContent = "مفيش طلب بكلمة السر دي."; return; }
    if (hint) hint.textContent = "";
    saveDeviceKey(d.order.code, d.deviceKey);
    applyOrderToState(d.order);
    saveOrderCode(d.order.code);
    showOrder({ ...d.order });
    startPolling(d.order.code);
    history.replaceState(null, "", "/order?code=" + d.order.code);
    $("setup").hidden = true;
    $("pay").hidden = false;
  } catch {
    if (hint) hint.textContent = "مش قادر أوصل للسيرفر دلوقتي. جرّب تاني.";
  }
}


// كل حالة ليها وجهة: معلّق -> الدفع، مقبول -> الملفات، مرفوض -> كارت الحالة + واتساب، مفيش طلب -> خطوة الدفع
function scrollToEl(el) {
  if (!el || el.hidden) return false;
  const y = el.getBoundingClientRect().top + window.scrollY - 130;
  window.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
  return true;
}

function trackGo() {
  const o = currentOrder;
  if (!o || !o.code) { showPayStep(); return; }
  if (o.status === "approved") {
    if (scrollToEl($("result"))) return;
    const box = $("orderBox");
    if (box) { $("pay").hidden = false; box.hidden = false; scrollToEl(box); }
    return;
  }
  if (o.status === "rejected") {
    const box = $("orderBox");
    if (box) { $("pay").hidden = false; box.hidden = false; scrollToEl(box); }
    return;
  }
  showPayStep();   // قيد المراجعة: كارت الطلب تحته على طول
}

async function loadPayMode() {
  try {
    const r = await fetch("/api/paymode?t=" + Date.now(), { cache: "no-store" });
    const d = await r.json();
    if (d && typeof d.active === "boolean") {
      // الصفحة نفسها بقت جاية من السيرفر ومعاها الحالة (data-pay). لو قال «شغال»
      // مينفعش رد /api/paymode (اللي ممكن يكون متخزن) يطفيها.
      PAYMODE = { ...PAYMODE, ...d, active: __PAY_FROM_HTML || d.active === true };
    }
  } catch {}
  const wn = $("walletNumber");
  if (wn) wn.textContent = PAYMODE.wallet || "—";
  try { refreshPayAmount(); } catch {}
  const own = $("orderWalletNumber");
  if (own) own.textContent = PAYMODE.wallet || "—";
}

// المبلغ بيتحدّث لحظيًا مع عدد المواد المختارة
function refreshPayAmount() {
  const el = $("payAmount");
  if (!el) return;
  const n = Math.max(1, state.selected.length);
  el.textContent = amountW(payAmountFor(n));
}

function payAmountFor(n) {
  const p = PAYMODE.prices || {};
  if (n >= 4 && PAYMODE.bundle && PAYMODE.bundle.amount) return Number(PAYMODE.bundle.amount);
  return Number(p[String(n)] || PAYMODE.default || 50);
}

// خطوة الدفع (لما المفتاح شغال): المبلغ + رقم المحفظة + رقم اللي حوّل منه
function showPayBlock() {
  const n = Math.max(1, state.selected.length);
  const amount = payAmountFor(n);
  const pb = $("payBlock");
  if (pb) pb.hidden = false;
  const pa = $("payAmount");
  if (pa) pa.textContent = amountW(amount);
  const note = $("planNote");
  if (note) note.textContent = n >= 4 ? "الأربع مواد مع بعض — حوّل المبلغ على المحفظة دي." : "حوّل المبلغ على المحفظة دي، وبعدين اكتب رقم المحفظة اللي حوّلت منها.";
  $("pay").hidden = false;
  $("newOrderBox").hidden = false;
  $("orderBox").hidden = true;
  try { pb.scrollIntoView({ block: "center", behavior: "smooth" }); } catch {}
}

function openPay() {
  const p = firstProblem();
  if (p) { showProblem(p); return; }
  clearFieldMsgs();
  // الدفع شغال؟ بنعرض خطوة الدفع الأول، والطلب بيتعمل بعد ما يكتب رقم المحفظة
  if (PAYMODE.active) { showPayBlock(); return; }
  const h0 = $("hint"); if (h0) h0.textContent = "بنعمل طلبك…";
  createOrder();   // مفيش شاشة تأكيد: الطلب بيتعمل والنتيجة تظهر تحت الفورم على طول
}

function orderWaLink(o) {
  const lines = [
    `طلب بحث — ${o.code}`,
    `المادة: ${o.subjectName || ""}`,
    `الموضوع: ${o.topicTitle || ""}`,
    `عدد الطلاب: ${o.count || ""}`,
    `الرقم السري: ${o.hasPin === false ? "مفيش" : "زي ما كتبته وقت الطلب"}`
  ];
  return `https://wa.me/${WHATSAPP_NUMBER}?text=${encodeURIComponent(lines.join("\n"))}`;
}

function showOrder(o) {
  currentOrder = o;
  if (o && o.code) saveOrderCode(o.code);
  // ملفات طلب تاني متظهرش على الطلب ده: كل طلب ليه ملفاته المحفوظة باسمه
  if (o && o.code && o.code !== resultsCode) {
    resultsCode = o.code;
    state.results = {};
    state.result = null;
    const saved = savedDoc(o.code);
    if (savedCount(saved)) adoptSaved(saved);
  }
  if (o.amount) {
    const pa = $("payAmount");
    if (pa) pa.textContent = amountW(o.amount);
    const oa = $("orderAmount");
    if (oa) oa.textContent = amountW(o.amount);
    const ow = $("orderWalletNumber");
    if (ow && o.wallet) ow.textContent = o.wallet;
    const ob = $("orderPayBox");
    if (ob) ob.hidden = false;
  } else {
    const ob = $("orderPayBox");
    if (ob) ob.hidden = true;
  }
  $("orderBox").hidden = false;
  $("orderCode").textContent = o.code;
  const st = $("orderStatus");
  let filesReady = false;
  if (o.status === "approved") {
    st.textContent = o.notice || "تمت الموافقة، جاري توليد الملف";
    if (o.plan === "bundle" || o.plan === "multi") {
      st.textContent = "تمت الموافقة — بنجهّز ملفات المواد";
    }
    st.className = "order-status ok";
    $("startGen").hidden = false;
    // الملفات كانت متولدة قبل كده: نرجّعها على طول من غير توليد جديد
    filesReady = hasResults();
    if (filesReady) {
      if ($("result").hidden) {
        // في صفحة الطلب: كارت الطلب (الكود + «الملفات جاهزة») يفضل ظاهر فوق الملفات
        if (ORDER_PAGE) {
          $("pay").hidden = false;
          $("newOrderBox").hidden = true;
        } else {
          $("pay").hidden = true;
        }
        $("setup").hidden = true;
        renderResultList();
        $("result").hidden = false;
      }
      st.textContent = "تمت الموافقة — الملفات جاهزة";
      st.className = "order-status ok";
      $("startGen").hidden = true;
      // الملفات جاهزة: ننزل على قسم التحميل على طول
      setTimeout(() => { try { const rEl = $("result"); const y = rEl.getBoundingClientRect().top + window.scrollY - 130; window.scrollTo({ top: Math.max(0, y), behavior: "smooth" }); } catch {} }, 400);
    } else {
      autoStartGeneration();
    }
  } else if (o.status === "rejected") {
    st.textContent = "الطلب مرفوض — تواصل مع الدعم الفني";
    st.className = "order-status bad";
    $("startGen").hidden = true;
    // طالب مرفوض مينفعش يتقاله حوّل فلوس: بلوك التحويل وزرار المتابعة بيتشالوا خالص
    const obR = $("orderPayBox");
    if (obR) obR.hidden = true;
    const tlR = $("trackLink");
    if (tlR) tlR.hidden = true;
  } else {
    st.textContent = "قيد المراجعة";
    st.className = "order-status";
    $("startGen").hidden = true;
  }
  const note = $("orderNote");
  if (note) {
    note.textContent = o.status === "approved"
      ? (filesReady
          ? "طلبك متوافق عليه والملفات جاهزة. تقدر تنزّلهم وتطبعهم في أي وقت من نفس اللينك."
          : "تمت الموافقة على طلبك. سيب الصفحة مفتوحة لحد ما الملف يجهز، أو ارجع لنفس اللينك في أي وقت.")
      : o.status === "rejected"
        ? "الطلب مرفوض — تواصل مع الدعم الفني على واتساب من الزرار اللي تحت."
        : "طلبك قيد المراجعة. الصفحة بتتحدث لوحدها كل 10 ثواني، وتقدر تقفل وتيجي تاني بنفس الكود.";
  }
  // في صفحة الطلب: بنعرض الطلب وحالته وبس، مش خانة إنشاء طلب جديد
  if (o.code) { const nb = $("newOrderBox"); if (nb) nb.hidden = true; }
  // كارت الطلب لوحده: عمود واحد بدل نص فاضي
  const pg = document.querySelector("#pay .pay-grid");
  if (pg) pg.classList.toggle("order-only", !!($("newOrderBox") && $("newOrderBox").hidden));
  $("waOrder").href = orderWaLink(o);
  const track = $("trackLink");
  if (track) {
    track.hidden = !o.code;
    track.setAttribute("href", ORDER_PAGE ? `/order?code=${o.code}#pay` : "/#pay");
  }
  // فيه طلب بالفعل: منع إنشاء طلب تاني بالغلط من نفس الصفحة
  if (o.code) {
    $("createOrder").hidden = true;
    const waEl = $("whatsappNumber");
    if (waEl) waEl.disabled = true;
  }
}

/* المواد اللي الطلب هيتعمل عليها: واحدة أو الأربع */
function orderPicks() {
  return state.selected
    .filter((k) => state.picks[k] != null && state.catalog[k] && state.catalog[k].topics[state.picks[k]])
    .map((k) => ({ subjectKey: k, topicIndex: state.picks[k] }));
}

/* رقم واتساب مصري: بنشيل أي رموز، ونقبل 0020 / +20 / 20 في الأول،
   وبعدين لازم يبقى 01[0125] + 8 أرقام (موبايل). */
function normEgMobile(v) {
  let d = String(v || "").replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(2);
  if (d.startsWith("20") && d.length >= 12) d = "0" + d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return d;
}
function egMobileOk(v) {
  return /^01[0125]\d{8}$/.test(normEgMobile(v));
}
function waFieldVal() {
  const el = $("whatsappNumber");
  return normEgMobile(el ? el.value : "");
}
function payerFieldVal() {
  return asciiDigits($("payerNumber")?.value).replace(/\D/g, "");
}
function pinFieldVal() {
  const el = $("orderPin");
  return String((el && el.value) || "").replace(/\D/g, "");
}

let orderInFlight = false;
async function createOrder() {
  if (orderInFlight) return;
  const picks = orderPicks();
  if (!picks.length) { showProblem(firstProblem() || { id: "subjects", msg: "اختار مادة وموضوع الأول" }); return; }
  const firstSubj = state.catalog[picks[0].subjectKey];
  const firstTopic = firstSubj.topics[picks[0].topicIndex];
  const pinVal = ($("orderPin").value || "").replace(/\D/g, "");
  if (!ADMIN_MODE && pinVal && pinVal.length !== 4) {
    $("payHint").textContent = "الرقم السري لازم 4 أرقام، أو سيبه فاضي";
    $("orderPin").focus();
    return;
  }
  const wa = normEgMobile(($("whatsappNumber").value || ""));
  if (!ADMIN_MODE && !egMobileOk(wa)) {
    $("payHint").textContent = "اكتب رقم واتساب مصري صح (01xxxxxxxxx) عشان نقدر نبلّغك";
    $("whatsappNumber").focus();
    return;
  }
  // رقم المحفظة: لازم يتأكد قبل ما نعلّم إن الطلب شغال (وإلا الزرار يقفل للأبد)
  if (PAYMODE.active) {
    const pn = payerFieldVal();
    if (!/^01[0125]\d{8}$/.test(pn)) {
      // الرسالة تحت الخانة نفسها + إطار أحمر + تركيز + نزول عليها
      const msg = "اكتب رقم المحفظة اللي حوّلت منه (11 رقم).";
      const inp = $("payerNumber");
      fieldMsg("payerNumber", msg);
      if (inp) {
        inp.classList.add("bad");
        try { inp.focus({ preventScroll: true }); } catch { try { inp.focus(); } catch {} }
        try { inp.scrollIntoView({ block: "center", behavior: "smooth" }); } catch {}
      }
      const paySec = $("pay");
      if (paySec) paySec.hidden = false;
      const nb = $("newOrderBox");
      if (nb) nb.hidden = false;
      hideOrderCard();
      const h = $("payHint");
      if (h) h.textContent = "";
      return;
    }
  }
  const pnEl = $("payerNumber");
  if (pnEl) pnEl.classList.remove("bad");
  fieldMsg("payerNumber", "");
  const ph0 = $("payHint");
  if (ph0) { ph0.classList.remove("err-strong"); }
  $("payHint").textContent = "بنعمل الطلب…";
  orderInFlight = true;
  const btnOrder = $("createOrder");
  const oldLabel = btnOrder ? btnOrder.textContent : "";
  if (btnOrder) { btnOrder.disabled = true; btnOrder.textContent = "ثانية واحدة…"; }
  const dk = newDeviceKey();
  let madeOrder = false;
  // رقم محاولة ثابت للطلب ده: لو المستخدم ضغط مرتين أو النت قطع وأعاد،
  // السيرفر يعرف إنها نفس المحاولة ويرجّع نفس الطلب بدل ما يعمل واحد جديد
  const attemptId = attemptIdFor({
    subjects: picks.map((p) => `${p.subjectKey}:${p.topicIndex}`).sort().join(","),
    count: effCount(),
    wa,
    names: state.names.slice(0, effCount()).join("|"),
    school: state.school,
    dept: state.dept
  });
  try {
    const res = await fetch("/api/order", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        subjectKey: picks[0].subjectKey,
        subjectName: firstSubj.name,
        topicIndex: picks[0].topicIndex,
        topicTitle: firstTopic.title,
        lang: firstSubj.lang === "en" ? "en" : "ar",
        subjects: picks,
        count: effCount(),
        names: state.names.slice(0, effCount()),
        school: state.school,
        dept: state.dept,
        teacher: state.teacher,
        group: state.groupName,
        startDate: state.startDate,
        dueDate: state.dueDate,
        whatsapp: wa,
        payerNumber: PAYMODE.active ? payerFieldVal() : "",
        pin: ($("orderPin").value || "").replace(/\D/g, "").slice(0, 4),
        deviceKey: dk,
        attemptId,
        plan: picks.length > 1 ? "bundle" : "single"
      })
    });
    const d = await res.json();
    if (!res.ok) throw new Error(d.message || d.error || "فشل إنشاء الطلب");
    madeOrder = true;
    // نفس الطلب اتعمل قبل كده بنفس المحتوى: بنفتح الطلب القديم بدل ما نعمل واحد جديد
    $("payHint").textContent = d.duplicate ? "الطلب ده كان اتسجل قبل كده — فتحناه لك." : "";
    const hEl = $("hint");
    if (hEl) hEl.textContent = d.duplicate ? "الطلب مفتوح تحت" : "اتسجل الطلب — كارت الطلب تحت";
    saveDeviceKey(d.order.code, d.deviceKey || dk);
    saveOrderCode(d.order.code);
    showOrder(d.order);
    showPayStep();          // كارت الطلب بيظهر تحت الفورم في نفس الصفحة
    startPolling(d.order.code);
    // بنفضل على نفس الصفحة واللينك نضيف، عشان الريفريش يرجّع لشاشة البداية
    if (ORDER_PAGE) history.replaceState(null, "", `/order?code=${d.order.code}`);
    else history.replaceState(null, "", location.pathname);
  } catch (err) {
    const msg = String(err.message || err);
    const arMsg = /[\u0600-\u06FF]/.test(msg);
    const text = /^(TypeError|Failed to fetch|NetworkError)/i.test(msg) || !navigator.onLine
      ? "النت قطع. الطلب ما اتعملش — اتأكد من الاتصال وجرّب تاني."
      : arMsg
        ? msg
        : "حصلت مشكلة عندنا وإحنا بنسجّل الطلب. جرّب تاني بعد شوية.";
    showPayError(text);
  } finally {
    orderInFlight = false;
    // بعد ما الطلب يتعمل الزرار بيفضل مقفول، عشان مفيش ضغطة تانية تعمل طلب مكرر
    if (btnOrder) {
      if (madeOrder) { btnOrder.disabled = true; btnOrder.textContent = "تم إنشاء الطلب"; }
      else { btnOrder.disabled = false; btnOrder.textContent = oldLabel; }
    }
  }
}

/* ---------- حفظ الطلب على الجهاز، عشان الريفريش ما يضيّعش حاجة ---------- */
// رقم محاولة الطلب: بيفضل ثابت ٥ دقايق لو نفس البيانات، وبيتجدد لو البيانات اتغيرت
function attemptIdFor(sigObj) {
  const AT = "sr-attempt";
  let sig = "";
  try { sig = JSON.stringify(sigObj); } catch {}
  try {
    const prev = JSON.parse(localStorage.getItem(AT) || "null");
    if (prev && prev.sig === sig && prev.id && Date.now() - (prev.ts || 0) < 5 * 60 * 1000) return prev.id;
  } catch {}
  let id = "";
  try {
    const b = new Uint8Array(16);
    crypto.getRandomValues(b);
    id = Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
  } catch {
    id = "a" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
  try { localStorage.setItem(AT, JSON.stringify({ sig, id, ts: Date.now() })); } catch {}
  return id;
}
const ORDER_KEY = "sr-order-code";
const GEN_KEY = (code) => "sr-gen:" + code;
function saveOrderCode(code) {
  try { localStorage.setItem(ORDER_KEY, String(code || "").toUpperCase()); } catch {}
}
function savedOrderCode() {
  try { return localStorage.getItem(ORDER_KEY) || ""; } catch { return ""; }
}
function markGenRunning(code) {
  try { localStorage.setItem(GEN_KEY(code), String(Date.now())); } catch {}
}
function genWasRunning(code) {
  try {
    const t = Number(localStorage.getItem(GEN_KEY(code)) || 0);
    return !!t && Date.now() - t < 20 * 60 * 1000;
  } catch { return false; }
}
function clearGenRunning(code) {
  try { localStorage.removeItem(GEN_KEY(code)); } catch {}
}

/* الملف اللي اتولد بيتحفظ على الجهاز، عشان الريفريش يرجّعه زي ما هو من غير توليد جديد */
function docKey(code) { return "sr-doc-" + String(code || "").toUpperCase(); }
function saveDoc(code, data) { try { localStorage.setItem(docKey(code), JSON.stringify(data)); } catch {} }
function savedDoc(code) { try { const v = localStorage.getItem(docKey(code)); return v ? JSON.parse(v) : null; } catch { return null; } }

/* بياخد بيانات الطلب من السيرفر ويرجّع الفورم زي ما كان (حتى على جهاز تاني) */
function applyOrderToState(o) {
  if (!o) return;
  if (Array.isArray(o.subjects) && o.subjects.length) {
    state.picks = {};
    o.subjects.forEach((s) => {
      if (state.catalog && state.catalog[s.subjectKey]) state.picks[s.subjectKey] = Number(s.topicIndex);
    });
    state.selected = Object.keys(state.catalog || {}).filter((k) => state.picks[k] != null);
  }
  if (o.subjectKey && state.catalog && state.catalog[o.subjectKey]) state.subjectKey = o.subjectKey;
  if (o.topicIndex != null && o.subjectKey) state.topicIndex = Number(o.topicIndex);
  if (o.lang) state.lang = o.lang;
  if (o.count) state.count = Number(o.count);
  if (Array.isArray(o.names) && o.names.length) state.names = o.names.slice(0, state.count);
  if (o.school) state.school = o.school;
  if (o.dept) state.dept = o.dept;
  if (o.teacher) state.teacher = o.teacher;
  if (o.group) state.groupName = o.group;
  if (o.startDate) state.startDate = o.startDate;
  state.dueDate = o.dueDate || "";
  saveDraft();
  // نعكس البيانات على الفورم
  try {
    $("count").value = String(state.count);
    $("lang").value = state.lang || "ar";
    if ($("school")) $("school").value = state.school || "";
    if ($("dept")) $("dept").value = state.dept || "";
    if ($("teacher")) $("teacher").value = state.teacher || "";
    if ($("groupName")) $("groupName").value = state.groupName || "";
    if ($("startDate") && state.startDate) $("startDate").value = toDMY(state.startDate);
    if ($("dueDate")) $("dueDate").value = state.dueDate ? toDMY(state.dueDate) : "";
    if ($("duePicker")) $("duePicker").value = state.dueDate;
    renderSubjects();
    renderTopics();
    renderNames();
    updateReady();
  } catch {}
}

/* استرجاع الطلب برقم المحفظة: الطالب اللي دفع ومش معاه كود */
let recoverPayer = "";
let recoverStage = "payer";   // payer | pin

// الطالب اللي على نفس الجهاز: مفيش أي رقم ولا كود مطلوب، الطلب محفوظ في المتصفح.
// اللي على جهاز تاني: رقم المحفظة بيفتح خانة الرقم السري بس، ومفيش أي بيانات قبل ما الرقم السري يظبط.
let recoverBusy = false;
async function recoverOrder() {
  if (recoverBusy) return;
  recoverBusy = true;
  try {
    return await recoverOrderInner();
  } finally {
    recoverBusy = false;
  }
}

async function recoverOrderInner() {
  const hint = $("recoverHint");
  const pinRow = $("recoverPinRow");
  const btn = $("recoverBtn");

  if (recoverStage === "pin") return recoverWithPin();

  btn.hidden = false;
  btn.textContent = "استرجع طلبي";
  const payer = ($("recoverPayer").value || "").replace(/\D/g, "");
  if (!egMobileOk(payer)) {
    hint.textContent = "اكتب رقم الواتساب اللي كتبته في الطلب كامل (11 رقم ويبدأ بـ 01)";
    return;
  }
  hint.textContent = "ثانية واحدة…";
  try {
    const res = await fetch("/api/order/find?wa=" + encodeURIComponent(payer));
    const d = await res.json().catch(() => ({}));
    if (res.status === 429) { hint.textContent = d.message || "محاولات كتير. استنى ساعة وجرّب تاني."; return; }
    if (!res.ok) { hint.textContent = d.message || "حصلت مشكلة، جرّب تاني."; return; }
    // السيرفر مش بيقول إذا كان فيه طلب على الرقم أو لأ (الخصوصية).
    // بنطلب الرقم السري على طول، والتحقق الحقيقي بيحصل في /api/order/recover.
    recoverPayer = payer;
    recoverStage = "pin";
    pinRow.hidden = false;
    $("recoverPayer").readOnly = true;
    btn.textContent = "استرجع طلبي";
    hint.textContent = "اكتب الرقم السري (4 أرقام) اللي حطيته وقت الطلب.";
    try { $("recoverPin").focus(); } catch {}
  } catch {
    hint.textContent = "مش قادر أوصل للسيرفر دلوقتي. جرّب تاني.";
  }
}

async function recoverWithPin() {
  const hint = $("recoverHint");
  const pin = ($("recoverPin").value || "").replace(/\D/g, "");
  if (pin.length !== 4) { hint.textContent = "الرقم السري 4 أرقام."; return; }
  hint.textContent = "بنتأكد…";
  try {
    const res = await fetch("/api/order/recover", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ wa: recoverPayer, pin })
    });
    const d = await res.json().catch(() => ({}));
    if (res.status === 429) { hint.textContent = d.message || "محاولات كتير. استنى ساعة وجرّب تاني."; return; }
    if (!res.ok || !d.found || !d.order) {
      hint.innerHTML = 'مفيش طلب بالرقم والرقم السري دول.<br>لو متأكد إن الطلب ليك، كلّم الدعم على واتساب من نفس الرقم اللي كتبته.<br><a class="btn-primary" style="display:inline-block;margin-top:10px;text-decoration:none" href="https://wa.me/201159363240" target="_blank" rel="noopener">كلّم الدعم على واتساب</a>';
      $("recoverPin").value = "";
      return;
    }
    hint.textContent = "";
    saveDeviceKey(d.order.code, d.deviceKey);
    applyOrderToState(d.order);
    saveOrderCode(d.order.code);
    showOrder({ ...d.order });
    startPolling(d.order.code);
    history.replaceState(null, "", "?order=" + d.order.code);
    $("recoverPinRow").hidden = true;
    $("recoverPayer").readOnly = false;
    $("recoverBtn").textContent = "استرجع طلبي";
    recoverStage = "payer";
  } catch {
    hint.textContent = "مش قادر أوصل للسيرفر دلوقتي. جرّب تاني.";
  }
}

let autoGenStarted = false;
/* مواد التوليد: من الطلب نفسه (اللي جاي من السيرفر) لو موجود، وإلا من اختيار الطالب */
function generationTargets() {
  const o = currentOrder || {};
  const list = Array.isArray(o.subjects) && o.subjects.length ? o.subjects : [];
  const out = [];
  const push = (key, ti) => {
    const s = (state.catalog || {})[key];
    const idx = Number(ti);
    if (!s || ti == null || !s.topics[idx]) return;
    out.push({ key, name: s.name, mode: s.mode, lang: s.lang === "en" ? "en" : "ar", topicIndex: idx, topic: s.topics[idx] });
  };
  if (list.length) list.forEach((x) => push(x.subjectKey, x.topicIndex));
  else orderPicks().forEach((x) => push(x.subjectKey, x.topicIndex));
  return out;
}

function hasResults() {
  return Object.keys(state.results || {}).length > 0;
}

function savedCount(saved) {
  if (!saved) return 0;
  if (saved.results) return Object.keys(saved.results).filter((k) => saved.results[k]).length;
  return ((saved.sections || []).filter(Boolean).length || saved.intro) ? 1 : 0;
}

function adoptSaved(saved) {
  if (saved && saved.results) {
    state.results = saved.results;
    const keys = Object.keys(saved.results).filter((k) => saved.results[k]);
    state.result = keys.length ? saved.results[keys[0]] : null;
  } else if (saved) {
    state.result = saved;
    state.results = saved.subjectKey ? { [saved.subjectKey]: saved } : {};
  }
}

async function autoStartGeneration() {
  if (!currentOrder || currentOrder.status !== "approved") return;
  if (hasResults() && Object.values(state.results || {}).every((r) => partsComplete(r))) return; // الملفات كاملة
  // لو البحث اتولد قبل كده على الجهاز، بنرجّعه زي ما هو من غير ما نولّد تاني
  const saved = savedDoc(currentOrder.code);
  if (savedCount(saved)) {
    adoptSaved(saved);
    $("progress").hidden = true;
    renderResultList();
    $("result").hidden = false;
    return;
  }
  if (autoGenStarted) return;
  // بنحمّل مواضيع المواد المطلوبة الأول (الكتالوج بقى بيتحمّل عند الطلب)
  const needKeys = (Array.isArray(currentOrder.subjects) && currentOrder.subjects.length)
    ? currentOrder.subjects.map((x) => x.subjectKey).filter(Boolean)
    : (state.selected || []);
  if (needKeys.length) await Promise.all(needKeys.map((k) => ensureSubject(k)));
  if (!generationTargets().length) return;
  // طلبات الإدارة بتتولد من غير بيانات مدرسة (معاينة)، أما الطالب فلازم اسم المدرسة
  // الإدارة التعليمية مطلوبة وقت إنشاء الطلب بس. الطلبات القديمة اللي اتعملت قبل الخانة
  // لازم تتولد عادي، فبنوقف على اسم المدرسة بس.
  if (!currentOrder.admin && (!state.school || state.school.length < 3)) {
    const h = $("hint");
    if (h) h.textContent = "اكتب اسم المدرسة والإدارة التعليمية الأول عشان البحث يتولد.";
    return;
  }
  autoGenStarted = true;
  setTimeout(() => {
    if (!$("progress").hidden) return;
    generate();
  }, 700);
}

function startPolling(code) {
  if (pollTimer) clearInterval(pollTimer);
  // خلاص: طلب مقبول أو مرفوض مفيش داعي نسأل عليه تاني
  if (currentOrder && currentOrder.status && currentOrder.status !== "pending") { pollTimer = null; return; }
  let polls = 0;
  pollTimer = setInterval(async () => {
    polls++;
    if (polls > 40 && pollTimer) { clearInterval(pollTimer); pollTimer = null; return; }
    try {
      const d = await (await fetch(`/api/order?code=${encodeURIComponent(code)}&key=${encodeURIComponent(deviceKeyFor(code))}`)).json();
      if (d && d.status) {
        showOrder({ ...(currentOrder || {}), ...d });
        if (d.status !== "pending" && pollTimer) {
          clearInterval(pollTimer);
          pollTimer = null;
        }
        // كريم طلب إن أول ما الطلب يتقبل، الصفحة تتنقل لوحدها لصفحة الطلب
        // (/order?code=SR-XXXX) اللي فيها الملف والتحميل — صفحة مستقلة بلينك ثابت
        if (d.status === "approved" && !ORDER_PAGE) {
          location.replace("/order?code=" + encodeURIComponent(code));
          return;
        }
      }
    } catch {}
  }, 10000);
}

async function lookupOrder(code) {
  const c = String(code || "").trim().toUpperCase();
  if (!c) {
    const ph = $("payHint");
    if (ph) ph.textContent = "اكتب كود الطلب الأول (زي SR-XXXXX).";
    return;
  }
  try {
    const res = await fetch(`/api/order?code=${encodeURIComponent(c)}&key=${encodeURIComponent(deviceKeyFor(c))}`);
    const d = await res.json();
    if (!res.ok) {
      const nb = $("newOrderBox");
      if (nb) nb.hidden = true;
      document.body.classList.add("order-locked");
      const ph = $("orderPageHint");
      if (ph) {
        ph.hidden = false;
        ph.textContent = "الطلب ده مش بيتفتح من الجهاز ده. لو انت صاحبه: اكتب رقم المحفظة اللي حوّلت منها والرقم السري تحت. لو مش صاحبه، ابدأ طلب جديد من صفحة البداية.";
      }
      $("payHint").textContent = "";
      return;
    }
    document.body.classList.remove("order-locked");
    applyOrderToState(d);
    saveOrderCode(d.code);
    showOrder({ ...d });
    startPolling(d.code);
    history.replaceState(null, "", ORDER_PAGE ? `/order?code=${d.code}` : `?order=${d.code}`);
  } catch {}
}

let genBusy = false;
// غلاف بيمنع تشغيل التوليد مرتين لو الطالب دوس الزرار مرتين بسرعة
async function generate() {
  if (genBusy) return;
  genBusy = true;
  try {
    return await generateInner();
  } finally {
    genBusy = false;
  }
}

async function generateInner() {
  if (!currentOrder || currentOrder.status !== "approved") {
    $("pay").hidden = false;
    $("setup").hidden = true;
    $("payHint").textContent = "لازم الموافقة على الطلب الأول قبل توليد البحث.";
    return;
  }
  // مواضيع المواد المطلوبة لازم تكون محمّلة قبل ما نبدأ التوليد (طلب قديم أو جهاز جديد)
  const needKeys = (Array.isArray(currentOrder && currentOrder.subjects) && currentOrder.subjects.length)
    ? currentOrder.subjects.map((x) => x.subjectKey).filter(Boolean)
    : (state.selected || []);
  if (needKeys.length) await Promise.all(needKeys.map((k) => ensureSubject(k)));
  const targets = generationTargets();
  if (!targets.length) return;
  const count = effCount();
  const code = currentOrder.code;

  // المواد اللي اتولدت قبل كده على الجهاز مش بنولّدها تاني
  // مادة موجودة بناقص؟ بنكمّلها، مش بنرمي اللي اتولد وبنعيده
  const pending = targets.filter((t) => !(state.results || {})[t.key] || !partsComplete((state.results || {})[t.key]));
  // المواضيع اللي ليها ملف نهائي جاهز (PDF + شرح صوتي) مابتتولدش خالص
  const storedPending = pending.filter((t) => (state.catalog[t.key] || {}).files !== false);
  if (storedPending.length && storedPending.length === pending.length) {
    storedPending.forEach((t) => {
      state.results[t.key] = {
        subjectKey: t.key, subjectName: t.name, lang: t.lang,
        dir: t.lang === "en" ? "ltr" : "rtl", mode: t.mode,
        topic: t.topic, topicIndex: t.topicIndex, stored: true
      };
    });
    $("progress").hidden = true;
    renderResultList();
    $("result").hidden = false;
    const os0 = $("orderStatus");
    if (os0 && currentOrder) { os0.textContent = "تمت الموافقة — الملفات جاهزة"; os0.className = "order-status ok"; }
    const sg0 = $("startGen"); if (sg0) sg0.hidden = true;
    return;
  }
  if (!pending.length) {
    $("progress").hidden = true;
    renderResultList();
    $("result").hidden = false;
    return;
  }

  // تسجيل بداية التوليد على السيرفر لكل مادة (وبيحدد عدد المرات المسموحة)
  // لو التوليد كان شغال قبل ريفريش، بنكمّل من غير ما نخصم محاولة جديدة
  const resume = genWasRunning(code);
  try {
    const st = await fetch("/api/order/start", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, resume, key: deviceKeyFor(code), subjects: pending.map((t) => t.key) })
    });
    if (!st.ok) {
      const d = await st.json().catch(() => ({}));
      $("pay").hidden = false;
      $("setup").hidden = true;
      $("payHint").textContent = d.message || "مش مسموح بتوليد البحث دلوقتي.";
      if (hasResults()) { renderResultList(); $("result").hidden = false; }
      return;
    }
  } catch (e) {
    $("payHint").textContent = "مش قادر أتأكد من الطلب. جرّب تاني.";
    return;
  }

  markGenRunning(code);
  const plan = [];
  pending.forEach((t) => {
    const r = (state.results || {})[t.key] || {};
    if (!r.intro) plan.push({ t, kind: "intro", label: `${t.name} — بيانات المشروع والمقدمة` });
    for (let i = 0; i < count; i++) if (!(r.plans || [])[i]) plan.push({ t, kind: "plan", index: i, label: `${t.name} — خطة الطالب ${i + 1}` });
    for (let i = 0; i < count; i++) if (!(r.sections || [])[i]) plan.push({ t, kind: "section", index: i, label: `${t.name} — بحث الطالب ${i + 1} — ${state.names[i]}` });
    if (!r.closing) plan.push({ t, kind: "closing", label: `${t.name} — النتائج والخاتمة والتوصيات` });
  });

  $("setup").hidden = true;
  $("progress").hidden = false;
  $("result").hidden = true;
  $("steps").innerHTML = plan.map((p, i) => `<li id="st-${i}"><span class="dot"></span><span>${esc(p.label)}</span></li>`).join("");
  setBar(3);

  const results = {};
  pending.forEach((t) => {
    const prev = (state.results || {})[t.key];
    if (prev && typeof prev === "object") { results[t.key] = prev; return; }
    results[t.key] = {
      subjectKey: t.key,
      topicIndex: t.topicIndex,
      lang: t.lang,
      dir: t.lang === "en" ? "ltr" : "rtl",
      subjectName: t.name,
      mode: t.mode,
      topic: t.topic,
      meta: (() => { const sd = splitSchoolDept(state.school); return { school: sd.school, dept: state.dept || sd.dept, teacher: state.teacher, group: state.groupName || "فريق البحث", start: state.startDate, due: state.dueDate }; })(),
      names: Array.from({ length: count }, (_, i) => {
        const n = (state.names[i] || "").trim();
        return n.length > 2 ? n : `الطالب ${i + 1}`;
      }),
      blanks: Array.from({ length: count }, (_, i) => !((state.names[i] || "").trim().length > 2)),
      intro: "",
      plans: [],
      sections: [],
      closing: "",
      failed: []
    };
  });

  let finished = 0;
  // ٦ أجزاء في نفس الوقت كحد أقصى (كان ١٢): الضغط العالي كان بيخلّي الموديل يرفض أجزاء
  const LIMIT = 6;
  let cursor = 0;
  const runPart = async (p, i) => {
      mark(i, "busy");
      const res0 = results[p.t.key];
      try {
        const body = { kind: p.kind, subjectKey: p.t.key, topicIndex: p.t.topicIndex, lang: p.t.lang, count, code };
        if (p.kind === "section" || p.kind === "plan") body.sectionIndex = p.index;
        let data = null;
        for (let attempt = 0; attempt < 3; attempt++) {
          const res = await fetch("/api/part", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ ...body, key: deviceKeyFor(code) })
          });
          const d = await res.json().catch(() => ({}));
          if (res.ok && d.text) { data = d; break; }
          if (attempt < 2) await sleep(6000);
          else throw new Error(d.message || d.error || "فشل التوليد");
        }
        if (!data) throw new Error("فشل التوليد");
        if (p.kind === "intro") {
          res0.intro = data.text;
          // مراجع الموضوع بتيجي من ملف المحتوى نفسه (مش من قايمة ثابتة في الكود)
          if (Array.isArray(data.sources) && data.sources.length) res0.refs = data.sources;
        }
        else if (p.kind === "closing") res0.closing = data.text;
        else if (p.kind === "plan") res0.plans[p.index] = parsePlan(data.text);
        else res0.sections[p.index] = { text: data.text };
        mark(i, "done");
      } catch (err) {
        res0.failed.push(p.label);
        mark(i, "fail", String(err.message || err));
      }
      finished++;
      setBar(Math.round((finished / plan.length) * 100));
  };
  const lane = async () => {
    while (cursor < plan.length) {
      const i = cursor++;
      await runPart(plan[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(LIMIT, plan.length) }, lane));

  // جولة تكميل: أي جزء فشل بنحاول فيه تاني بهدوء (٤ أجزاء بس في المرة)
  // عشان الطالب ما يشوفش أي رسالة داخلية ولا يستلم ملف ناقص
  for (let round = 0; round < 2; round++) {
    const retry = [];
    pending.forEach((t) => {
      const r = results[t.key];
      if (!r) return;
      if (!r.intro) retry.push({ t, kind: "intro", label: `${t.name} — المقدمة` });
      for (let i = 0; i < count; i++) if (!(r.plans || [])[i]) retry.push({ t, kind: "plan", index: i, label: `${t.name} — خطة الطالب ${i + 1}` });
      for (let i = 0; i < count; i++) if (!(r.sections || [])[i]) retry.push({ t, kind: "section", index: i, label: `${t.name} — بحث الطالب ${i + 1}` });
      if (!r.closing) retry.push({ t, kind: "closing", label: `${t.name} — الخاتمة` });
    });
    if (!retry.length) break;
    pending.forEach((t) => { if (results[t.key]) results[t.key].failed = []; });
    await sleep(8000);
    let c2 = 0;
    const lane2 = async () => {
      while (c2 < retry.length) {
        const p = retry[c2++];
        await runPart(p, -1);
      }
    };
    await Promise.all(Array.from({ length: Math.min(4, retry.length) }, lane2));
  }

  // بنحتفظ بالمواد اللي خلصت فعلًا، واللي فشلت بنسيبها للتوليد التاني
  let any = false;
  pending.forEach((t) => {
    const r = results[t.key];
    const got = (r.intro ? 1 : 0) + r.sections.filter(Boolean).length + (r.closing ? 1 : 0);
    if (!got) return;
    state.results[t.key] = r;
    any = true;
  });
  if (!any && !hasResults()) {
    $("progress").innerHTML = `<div class="err-card">
      <div class="err-ic">!</div>
      <h2>حصل ضغط على الخدمة دلوقتي</h2>
      <p>الطلبات كتير في نفس اللحظة، فما قدرناش نكتب البحث. استنى دقيقة وجرّب تاني — بياناتك محفوظة زي ما هي.</p>
      <button class="btn-primary" id="retryBtn">جرّب تاني</button>
    </div>`;
    $("progress").hidden = false;
    $("result").hidden = true;
    const rb = document.getElementById("retryBtn");
    if (rb) rb.addEventListener("click", () => location.reload());
    return;
  }

  const keys = Object.keys(state.results || {});
  state.result = keys.length ? state.results[keys[0]] : null;
  saveDraft();
  if (code) { saveDoc(code, { v: 2, results: state.results }); clearGenRunning(code); }
  $("progress").hidden = true;
  renderResultList();
  $("result").hidden = false;
  try { const rEl = $("result"); const y = rEl.getBoundingClientRect().top + window.scrollY - 130; window.scrollTo({ top: Math.max(0, y), behavior: "smooth" }); } catch {}
  const os = $("orderStatus");
  if (os && currentOrder) { os.textContent = "تمت الموافقة — الملفات جاهزة"; os.className = "order-status ok"; }
  const sg = $("startGen");
  if (sg) sg.hidden = true;   // الملفات بقت جاهزة: مفيش داعي لتوليد تاني
  const on = $("orderNote");
  if (on) on.textContent = "طلبك متوافق عليه والملفات جاهزة. تقدر تنزّلهم وتطبعهم في أي وقت من نفس اللينك.";
  // التنزيل التلقائي بس لما يكون ملف واحد؛ مع الأربع مواد الطالب بينزّل كل ملف بنفسه
  if (keys.length === 1 && currentOrder && currentOrder.status === "approved" && !window.__autoDl) {
    window.__autoDl = 1;
    setTimeout(() => { try { downloadPdf(keys[0]); } catch {} }, 1200);
  }
  const incomplete = Object.values(state.results || {}).filter((r) => r && !partsComplete(r));
  $("resultHint").textContent = incomplete.length
    ? "في ملفات لسه بتتجهز. سيب الصفحة مفتوحة واستنى شوية — زرار التحميل هيفتح لوحده لما الملف يبقى كامل."
    : "";
  window.scrollTo({ top: 0, behavior: "smooth" });
}

function doc() {
  return document.getElementById("doc");
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}
function mark(i, status, msg) {
  const li = $("st-" + i);
  if (!li) return;
  li.className = status;
  if (msg) li.lastElementChild.textContent += " — " + msg;
}
function setBar(pct) {
  $("barFill").style.width = pct + "%";
}

function parsePlan(text) {
  const keys = ["الأدوات", "مبررات اختيار الأدوات", "العينة أو الفترة الزمنية", "المصادر الأولية المقترحة", "التحديات المحتملة"];
  const enKeys = ["Tools", "Why these tools", "Sample or time period", "Primary sources", "Possible challenges"];
  const out = {};
  String(text || "")
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .forEach((line) => {
      const ar = keys.find((k) => line.startsWith(k));
      const en = enKeys.find((k) => line.toLowerCase().startsWith(k.toLowerCase()));
      if (ar) out[ar] = line.slice(ar.length).replace(/^\s*[:：]\s*/, "").trim();
      else if (en) out[en] = line.slice(en.length).replace(/^\s*[:：]\s*/, "").trim();
    });
  return out;
}

/* ------------------------------- العرض ------------------------------- */

function fmt(iso) {
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  const p = (n) => String(n).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}
function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00");
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

// المصادر اللي بتظهر في آخر كل ملف: كتاب الوزارة + مواقع معروفة وسهلة، مش أبحاث أكاديمية
const SUBJECT_REFS = {
  ar: [
    "كتاب الوزارة: اللغة العربية — الصف الثاني الثانوي (نظام البكالوريا)، وزارة التربية والتعليم المصرية (الكتاب المدرسي).",
    "بوابة وزارة التربية والتعليم والتعليم الفني: https://moe.gov.eg",
    "الموسوعة العربية: https://arab-ency.com.sy",
    "ويكيبيديا العربية (اكتب عنوان الموضوع في البحث): https://ar.wikipedia.org"
  ],
  history: [
    "كتاب الوزارة: التاريخ — الصف الثاني الثانوي (نظام البكالوريا)، وزارة التربية والتعليم المصرية (الكتاب المدرسي).",
    "بوابة وزارة التربية والتعليم والتعليم الفني: https://moe.gov.eg",
    "بي بي سي عربي — قسم الشرق الأوسط: https://www.bbc.com/arabic",
    "الأهرام اليومي: https://gate.ahram.org.eg",
    "ويكيبيديا العربية (اكتب عنوان الموضوع في البحث): https://ar.wikipedia.org"
  ],
  math: [
    "كتاب الوزارة: الرياضيات — الصف الثاني الثانوي (نظام البكالوريا)، وزارة التربية والتعليم المصرية (الكتاب المدرسي).",
    "بوابة وزارة التربية والتعليم والتعليم الفني: https://moe.gov.eg",
    "خان أكاديمي (شرح وأمثلة محلولة): https://www.khanacademy.org",
    "ويكيبيديا العربية (اكتب عنوان الموضوع في البحث): https://ar.wikipedia.org"
  ],
  en: [
    "Ministry of Education textbook: English — Second Secondary (Baccalaureate system), Egyptian Ministry of Education.",
    "Ministry of Education portal: https://moe.gov.eg",
    "BBC Learning English: https://www.bbc.co.uk/learningenglish",
    "Wikipedia (search the topic title): https://en.wikipedia.org"
  ],
  physics: [
    "كتاب الوزارة: الفيزياء — الصف الثاني الثانوي (نظام البكالوريا)، وزارة التربية والتعليم المصرية (الكتاب المدرسي).",
    "بوابة وزارة التربية والتعليم والتعليم الفني: https://moe.gov.eg",
    "PhET Interactive Simulations — جامعة كولورادو بولدر (محاكاة فيزيائية مجانية): https://phet.colorado.edu/ar/",
    "OpenStax — College Physics 2e (كتاب جامعي مجاني): https://openstax.org/details/books/college-physics-2e",
    "HyperPhysics — Georgia State University (مراجع فيزيائية مبسطة): http://hyperphysics.phy-astr.gsu.edu/hbase/hframe.html"
  ]
};

const TOPIC_REFS = {
  ar: [
    ["محمد أمارة — اللغة العربية ودورها في تشكيل الهوية الجماعية العربية. مجلة دراسات — مؤسسة الدراسات الفلسطينية. https://www.palestine-studies.org/sites/default/files/mdf-articles/113-134_1.pdf", "ربيعة رميشي — دور اللغة العربية في تنمية الهوية الوطنية (2023). مجلة القارئ للدراسات الأدبية والنقدية واللغوية — جامعة الوادي، الجزائر. https://archives.univ-eloued.dz/items/ecd38fe1-64f6-4549-9111-a356c3441a10/full"],
    ["محمد القضاة — الأدب والمجتمع: الرواية أنموذجًا — قراءة جديدة (2022). مجلة الدراسات اللغوية والأدبية — الجامعة الإسلامية العالمية بماليزيا. https://journals.iium.edu.my/arabiclang/index.php/jlls/article/view/949", "حسينة لوعجد — مرايا السرد وتحولات المجتمع: مقاربة نقدية في الرواية العربية المعاصرة (2024). مجلة حفريات المعرفة — الجزائر. https://asjp.cerist.dz/en/article/291997"],
    ["إبراهيم عبد الرحيم السعافين — الأصالة والحداثة في الشعر العربي الحديث (1990). مجلة الآداب — جامعة الملك سعود. https://direct.ksu.edu.sa/entities/journalarticle/9c761964-9ea7-44ee-8008-984aaaa75a25/full", "عطاطفة بن عودة — الشعر العربي بين الأصالة والمعاصرة (2010). المنصة الجزائرية للمجلات العلمية (ASJP). https://asjp.cerist.dz/en/article/34993"],
    ["محمد أحمد قاسم — علوم البلاغة: البديع والبيان والمعاني — باب الصورة الشعرية (ص 254). المكتبة الشاملة (نسخة إلكترونية من الكتاب). https://shamela.ws/book/17671", "هيئة تحرير حوليات كلية الآداب والعلوم الإنسانية — الصورة الفنية معيارًا للتقويم في النقد العربي: مقاربة في الوظيفة والمضمون (2014). حوليات كلية الآداب والعلوم الإنسانية — جامعة نواكشوط. https://ejournals.univ-nkc.mr/index.php/AFLSH/article/view/584"],
    ["هيئة تحرير المجلة — الأخطاء النحوية الشائعة في كتابات طلبة جامعة الملك عبد العزيز بجدة (2018). مجلة جامعة القدس المفتوحة للأبحاث والدراسات التربوية والنفسية. https://journals.qou.edu/index.php/nafsia/article/view/2189", "إسمهان بدّي — الأخطاء التركيبية الشائعة في الفصحى المعاصرة (2014). جامعة أبي بكر بلقايد تلمسان — مستودع الأطروحات. https://dspace.univ-tlemcen.dz/handle/112/6652"],
    ["هيئة تحرير المجلة — القراءة، التفكير النقدي، والوعي الميتامعرفي: نحو نموذج بيداغوجي لتنمية المهارات المعرفية العليا (2026). مجلة عطاء للدراسات والأبحاث (Revue Atae) — المغرب. https://journals.imist.ma/index.php/Atae/fr/article/view/12707", "هيئة تحرير مجلة الهلال — أثر القراءة في تنمية التفكير النقدي لدى الشباب (2026). مجلة الهلال — دار الهلال، القاهرة. https://elhellal.com/articles/%D8%A3%D8%AB%D8%B1-%D8%A7%D9%84%D9%82%D8%B1%D8%A7%D8%A1%D8%A9-%D9%81%D9%8A-%D8%AA%D9%86%D9%85%D9%8A%D8%A9-%D8%A7%D9%84%D8%AA%D9%81%D9%83%D9%8A%D8%B1-%D8%A7%D9%84%D9%86%D9%82%D8%AF%D9%8A-%D9%84%D8%AF%D9%89-%D8%A7%D9%84%D8%B4%D8%A8%D8%A7%D8%A8/"],
    ["هيئة تحرير مجلة العلوم الإنسانية — قيم التسامح والاعتدال الديني في تراثنا الشعري العربي (2014). مجلة العلوم الإنسانية — جامعة الملك خالد. https://journals.kku.edu.sa/lib/ar/node/920", "باحثو مستودع جامعة بغداد — القيم الإنسانية في الشعر العربي. مستودع جامعة بغداد للأبحاث. https://repository.uobaghdad.edu.iq/user/107190735112778027556/7cfa603c-e415-40ff-8327-576b8af9fd6d.pdf"],
    ["إدريس الخضراوي — الكتابة الأدبية بوصفها فعل مقاومة (2024). مجلة الكلمة — العدد 191. http://www.alkalimah.net/Articles/Read/23640", "زكي نجيب محمود — التوتر الدولي ومهمة الأديب — من كتاب «في فلسفة النقد». مؤسسة هنداوي (كتاب متاح مجانًا). https://www.safahat.org/books/16180462/19/"],
    ["عز الدين إسماعيل — عناصر الأدب — من كتاب «الأدب وفنونه: دراسة ونقد». مؤسسة هنداوي (كتاب متاح مجانًا). https://www.safahat.org/books/24682079/1.2/", "علي بولنوار — فعالية الخيال والعاطفة في تأويلية النص الشعبي (2018). المنصة الجزائرية للمجلات العلمية (ASJP). https://asjp.cerist.dz/en/article/73043"],
    ["هيئة تحرير مجلة جامعة أم القرى — تمكين اللغة العربية في التطبيقات الرقمية: مجالاته ومعاييره (2023). مجلة جامعة أم القرى لعلوم اللغات وآدابها — العدد 32. https://uqu.edu.sa/jll/138076", "مصطفى شعبان — اللغة العربية في العصر الرقمي (2020). منتدى مجمع اللغة العربية على الشبكة العالمية. https://www.m-a-arabia.com/vb/node/33441"],
  ],
  history: [
    ["باحث في مجلة هيرودوت — Egypt's Pivotal Role in Supporting the Algerian Revolution (1954-1962) (2026). Herodotus' Journal of the Human and Social Sciences — Vol. 10, No. 1. https://asjp.cerist.dz/en/downArticle/686/10/1/290725", "بوعافية هاجر، بوعزة مروة — مصر وحركة التحرر العربية: فلسطين أنموذجًا (2024). جامعة محمد بوضياف بالمسيلة — مستودع الأبحاث. https://depot.univ-msila.dz/items/f446bb07-75bd-4761-a80c-be5bb034d5b3/full"],
    ["الموسوعة التفاعلية للقضية الفلسطينية — حرب سنة 1956. مؤسسة الدراسات الفلسطينية. https://www.palquest.org/ar/highlight/286/%D8%AD%D8%B1%D8%A8-%D8%B3%D9%86%D8%A9-1956", "هيئة تحرير بي بي سي عربي — أزمة السويس: قصة الهجوم الثلاثي البريطاني الفرنسي الإسرائيلي على مصر (2021). BBC News عربي. https://www.bbc.com/arabic/middleeast-59166836"],
    ["مارك كارترايت — بريطانيا وقناة السويس: 75 عامًا من الاستعمار والأزمات (2026). موسوعة تاريخ العالم (World History Encyclopedia). https://www.worldhistory.org/trans/ar/2-2925/", "هيئة تحرير بي بي سي عربي — قناة السويس: بريطانيا وفرنسا خططتا للتحكم في الممر الملاحي عن طريق تحالف شركات غربية (2023). BBC News عربي. https://www.bbc.com/arabic/65004706"],
    ["وزارة السياحة والآثار المصرية — عصر الانتقال الثاني. بوابة «اكتشف الآثار المصرية» — وزارة السياحة والآثار. https://egymonuments.gov.eg/ar/historical-periods/second-intermediate-period/", "براءة صقور، داليا أحمد عبود — النشاط العسكري للملك أحمس الأول مؤسس الأسرة الثامنة عشرة المصرية (2018). مجلة جامعة تشرين للبحوث والدراسات العلمية — سلسلة الآداب والعلوم الإنسانية. https://journal.latakia-univ.edu.sy/index.php/humlitr/en/article/download/3824/3612/14614"],
    ["هيئة تحرير الموسوعة العربية — عين جالوت (معركة-). الموسوعة العربية — دمشق. https://arab-ency.com.sy/details/161222", "الهيئة الوطنية للإعلام — «عين جالوت» وكيف حمت مصر العالم من غزو المغول (2026). الهيئة الوطنية للإعلام (ماسبيرو). https://www.maspero.eg/articles/2026/03/15/934196/%D8%B9%D9%8A%D9%86-%D8%AC%D8%A7%D9%84%D9%88%D8%AA-%D9%88%D9%83%D9%8A%D9%81-%D8%AD%D9%85%D8%AA-%D9%85%D8%B5%D8%B1-%D8%A7%D9%84%D8%B9%D8%A7%D9%84%D9%85-%D9%85%D9%86-%D8%BA%D8%B2%D9%88-%D8%A7%D9%84%D9%85%D8%BA%D9%88%D9%84"],
    ["محمد جبريل — ثمار مجتمعية لثورة 1919 — من كتاب «مصر في قصص كُتابها المعاصرين». مؤسسة هنداوي (كتاب متاح مجانًا). https://www.safahat.org/books/74840315/47/", "هيئة تحرير مجلة الكلمة — ثورة 1919 وتوالد الهُويات الحديثة (2020). مجلة الكلمة. http://alkalimah.net/Articles/Read/21300"],
    ["وزارة الأوقاف المصرية — كيف غيرت ثورة 23 يوليو حياة المصريين (2026). وزارة الأوقاف — قطاع الثقافة الإسلامية. https://awkafonline.gov.eg/events-and-seasons-articles/168/11295/%D9%83%D9%8A%D9%81-%D8%BA%D9%8A%D8%B1%D8%AA-%D8%AB%D9%88%D8%B1%D8%A9-%D9%A2%D9%A3-%D9%8A%D9%88%D9%84%D9%8A%D9%88-%D8%AD%D9%8A%D8%A7%D8%A9-%D8%A7%D9%84%D9%85%D8%B5%D8%B1%D9%8A%D9%8A%D9%86", "هيئة تحرير مجلة مصر المحروسة — ثورة يوليو.. نهضة مصر (2020). الهيئة العامة لقصور الثقافة — مجلة مصر المحروسة. https://www.gocp.gov.eg/articles.aspx?ArticleID=109073"],
    ["وزارة الأوقاف المصرية — أبطال في مواجهة الاحتلال البريطاني.. قصص صنعت طريق الجلاء (2026). وزارة الأوقاف — قطاع الثقافة الإسلامية. https://awkafonline.gov.eg/events-and-seasons-articles/291/11012/%D8%A3%D8%A8%D8%B7%D8%A7%D9%84-%D9%81%D9%8A-%D9%85%D9%88%D8%A7%D8%AC%D9%87%D8%A9-%D8%A7%D9%84%D8%A7%D8%AD%D8%AA%D9%84%D8%A7%D9%84-%D8%A7%D9%84%D8%A8%D8%B1%D9%8A%D8%B7%D8%A7%D9%86%D9%8A-%D9%82%D8%B5%D8%B5-%D8%B5%D9%86%D8%B9%D8%AA-%D8%B7%D8%B1%D9%8A%D9%82-%D8%A7%D9%84%D8%AC%D9%84%D8%A7%D8%A1", "هيئة تحرير الأهرام اليومي — القصة المجهولة للمقاومة الشعبية للاحتلال البريطاني في سنواته الأولى (2019). الأهرام اليومي — مؤسسة الأهرام. https://gate.ahram.org.eg/daily/News/202976/152/703450/%D9%85%D8%B4%D9%88%D8%A7%D8%B1/%D8%A7%D9%84%D9%82%D8%B5%D8%A9-%D8%A7%D9%84%D9%85%D8%AC%D9%87%D9%88%D9%84%D8%A9-%D9%84%D9%84%D9%85%D9%82%D8%A7%D9%88%D9%85%D8%A9-%D8%A7%D9%84%D8%B4%D8%B9%D8%A8%D9%8A%D8%A9-%D9%84%D9%84%D8%A7%D8%AD%D8%AA%D9%84%D8%A7%D9%84-%D8%A7%D9%84%D8%A8%D8%B1%D9%8A%D8%B7%D8%A7%D9%86%D9%89.aspx"],
    ["يوسف رجب — The First World War and its repercussions on Egypt between 1914-1918 (2020). مجلة جامعة تشرين للبحوث والدراسات العلمية — سلسلة الآداب والعلوم الإنسانية. https://journal.latakia-univ.edu.sy/index.php/humlitr/en/article/download/9810/9429/38295", "باحث بالمركز الديمقراطي العربي — أثر الأحكام العرفية البريطانية على الاقتصاد المصري (1914-1918م) (2023). المركز الديمقراطي العربي. https://democraticac.de/?p=93019"],
    ["الهيئة الوطنية للإعلام — ما بين انكسار 1967 وانتصار 1973.. 6 سنوات من إعادة البناء (2023). الهيئة الوطنية للإعلام (ماسبيرو). https://www.maspero.eg/reports-egypt/2023/09/24/720966/%D9%85%D8%A7-%D8%A8%D9%8A%D9%86-%D8%A7%D9%86%D9%83%D8%B3%D8%A7%D8%B1-1967-%D9%88%D8%A7%D9%86%D8%AA%D8%B5%D8%A7%D8%B1-1973---6-%D8%B3%D9%86%D9%88%D8%A7%D8%AA-%D9%85%D9%86-%D8%A5%D8%B9%D8%A7%D8%AF%D8%A9-%D8%A7%D9%84%D8%A8%D9%86%D8%A7%D8%A1", "خالد الخمري — نصر أكتوبر 1973.. حكاية شعب (2024). المركز القومي لدراسات الشرق الأوسط. https://ncmes.org/3734/"],
  ],
  math: [
    ["Quanta Magazine — The Basic Algebra Behind Secret Codes and Space Communication (2023). Quanta Magazine. https://www.quantamagazine.org/the-basic-algebra-behind-secret-codes-and-space-communication-20230123/", "Sujit K. Bose — Application of Polynomials in Coding of Digital Data (2023). IntechOpen — كتاب محكم مفتوح الوصول. https://www.intechopen.com/chapters/1122545"],
    ["Jay Abramson — 9.3 Geometric Sequences — College Algebra 2e (2021). OpenStax — كتاب جامعي مجاني. https://openstax.org/books/college-algebra-2e/pages/9-3-geometric-sequences", "U.S. Energy Information Administration — Electricity use in homes. U.S. EIA — Energy Explained. https://www.eia.gov/energyexplained/use-of-energy/electricity-use-in-homes.php"],
    ["Robert Johnson (Physics 160, Caltech) — AC Circuits and Complex Impedances (2014). California Institute of Technology — مذكرة مقرر. https://www.its.caltech.edu/~jpelab/phys1cp/AC%20Circuits%20and%20Complex%20Impedances.pdf", "Open Yale Courses — PHYS 201 — Lecture 13: LCR Circuits — AC Voltage. Yale University — Open Yale Courses. https://oyc.yale.edu/physics/phys-201/lecture-13"],
    ["Lynn Marecek وAndrea Honeycutt Mathis — 11.1 Distance and Midpoint Formulas; Circles — Intermediate Algebra 2e (2020). OpenStax — كتاب جامعي مجاني. https://openstax.org/books/intermediate-algebra-2e/pages/11-1-distance-and-midpoint-formulas-circles", "S. Yakovlev, S. Shekhovtsov, وآخرون — Continuous Maximum Coverage Location Problem with Arbitrary Shape of Service Areas (2025). MDPI — Symmetry, 17(5), 676. https://www.mdpi.com/2073-8994/17/5/676"],
    ["Jay Abramson — 7.6 Modeling with Trigonometric Functions — Precalculus 2e (2021). OpenStax — كتاب جامعي مجاني. https://openstax.org/books/precalculus-2e/pages/7-6-modeling-with-trigonometric-functions", "NOAA National Data Buoy Center — How are ocean waves described?. NOAA — National Data Buoy Center. https://www.ndbc.noaa.gov/education/waves.shtml"],
    ["قسم الرياضيات — Worcester Polytechnic Institute — Exponential decay and effective medicine dosage. WPI — مختبر مقرر MA1022. https://www.math.wpi.edu/Course_Materials/MA1022C97/Labs/lab2_part1/node6.html", "Alex Best — Single intravenous bolus dose — Introducing Mathematical Biology (2023). University of Sheffield — كتاب مفتوح. https://sheffield.pressbooks.pub/introducingmathematicalbiology/chapter/single-intravenous-bolus-dose/"],
    ["قسم الرياضيات — University of Colorado Boulder — Calculus I Project: Solar energy, accumulation, and Riemann sums (2013). CU Boulder — Active Calculus. https://math.colorado.edu/activecalc1/SolarEnergy.pdf", "Victor Donnay — Using Solar Panels to Teach Integration (2014). MAA SIGMAA — مواد تعليمية. http://sigmaa.maa.org/em/USE_Math_2014/Donnay-SolarPanelsIntegrationRevisedReduced.pdf"],
    ["Barbara Illowsky وSusan Dean — 4.2 Mean or Expected Value and Standard Deviation — Introductory Statistics 2e (2023). OpenStax — كتاب جامعي مجاني. https://openstax.org/books/introductory-statistics-2e/pages/4-2-mean-or-expected-value-and-standard-deviation", "Jesper Lagergren, Matteo Bottai, وآخرون — Patient Age and Survival After Surgery for Esophageal Cancer (2020). PubMed Central (دورية محكمة مفتوحة الوصول). https://pmc.ncbi.nlm.nih.gov/articles/PMC7752878/"],
    ["منظمة الأغذية والزراعة (FAO) — Chapter 6: Drip Irrigation — Irrigation Manual. FAO — دليل الري. https://www.fao.org/4/S8684E/s8684e07.htm", "Sh. M. Al-Mehmdy وآخرون — Performance Field Evaluation of Drip Irrigation Systems under Conditions of the Desert Region in Western Iraq (2020). Iraqi Journal of Agricultural Sciences, 51(1). https://www.jcoagri.uobaghdad.edu.iq/index.php/intro/article/download/938/702/1727"],
    ["S. Jokic, V. Delic, Z. Peric — Efficient ECG Modeling using Polynomial Functions (2011). Elektronika ir Elektrotechnika. https://eejournal.ktu.lt/index.php/elt/article/view/304", "باحثون في جامعة الملك مونكوت — Discrete Least Square Estimation of Polynomial Models for ECG Data (2017). KMUTNB International Journal of Applied Science and Technology, 10(4). https://ojs.kmutnb.ac.th/index.php/ijst/article/view/938"],
  ],
  en: [
    ["Horniman Museum and Gardens — Egypt's Dispersed Heritage (2022). Horniman Museum and Gardens (متحف بريطاني). https://www.horniman.ac.uk/project/egypts-dispersed-heritage/", "Ahram Online — 'Stories of Our Village' safeguards the intangible heritage of two villages in Minya (2026). Ahram Online — مؤسسة الأهرام. https://english.ahram.org.eg/NewsContent/32/99/576845/Heritage/Heritage-special/%E2%80%98Stories-of-Our-Village%E2%80%99-safeguards-the-intangible.aspx"],
    ["Smithsonian Magazine — The Layered History of Koshary, Egypt's Most Beloved Street Food (2026). Smithsonian Magazine. https://www.smithsonianmag.com/travel/the-layered-history-of-koshary-egypts-most-beloved-street-food-180988262/", "NPR (The Salt) — Egypt's Beloved Koshary Is A Modern Mystery In An Ancient Cuisine (2017). NPR. https://www.npr.org/sections/thesalt/2017/02/22/512920687/egypts-beloved-koshary-is-a-modern-mystery-in-an-ancient-cuisine"],
    ["CDC (MMWR) — School Start Times for Middle School and High School Students — United States, 2011-12 School Year (2015). Centers for Disease Control and Prevention — MMWR. https://www.cdc.gov/mmwr/preview/mmwrhtml/mm6430a1.htm", "CDC (MMWR) — Short Sleep Duration Among Middle School and High School Students — United States, 2015 (2018). Centers for Disease Control and Prevention — MMWR. https://www.cdc.gov/mmwr/volumes/67/wr/mm6703a1.htm"],
    ["Eda Yılmazer, Zeynep Hamamci, Fulya Türk — Effects of mindfulness on test anxiety: a meta-analysis (2024). PubMed Central (دورية محكمة مفتوحة الوصول). https://pmc.ncbi.nlm.nih.gov/articles/PMC11238660/", "Xueyan Zhang, Wenhao Li, Jinghao Wang — Effects of Exercise Intervention on Students' Test Anxiety: A Systematic Review (2022). PubMed Central (دورية محكمة مفتوحة الوصول). https://pmc.ncbi.nlm.nih.gov/articles/PMC9180005/"],
    ["Alice Masini وآخرون — Investigating Facilitators and Barriers for Active Breaks among Secondary School Students (2024). PubMed Central (دورية محكمة مفتوحة الوصول). https://pmc.ncbi.nlm.nih.gov/articles/PMC10887277/", "Alice Masini وآخرون — Evaluation of feasibility, effectiveness, and sustainability of school-based physical activity interventions (2022). PubMed Central (دورية محكمة مفتوحة الوصول). https://pmc.ncbi.nlm.nih.gov/articles/PMC9481789/"],
    ["باحثون في Jurnal QOSIM — The Effect Of Escape Room Game On Tenth-Grade Students' Reading Comprehension Of Narrative Text. Jurnal QOSIM: Jurnal Pendidikan Sosial & Humaniora. https://ejournal.yayasanpendidikandzurriyatulquran.id/index.php/qosim/article/view/15956", "University of Auckland — What Kind Of Game Are You Playing? A Case Study on Escape Room Games (2022). University of Auckland — مستودع الأبحاث. https://researchspace.auckland.ac.nz/server/api/core/bitstreams/ad3ba989-5e73-4a8c-9778-b47d2c14eda3/content"],
    ["UNESCO — Culture and arts education: What you need to know (2024). UNESCO. https://www.unesco.org/en/articles/what-you-need-know-about-culture-and-arts-education", "UNESCO — Policy Monitoring Platform — Kenya Schools Music, Drama and Film Festivals. UNESCO (منصة رصد السياسات الثقافية). https://www.unesco.org/creativity/en/policy-monitoring-platform/kenya-schools-music-drama-and-film-festivals"],
    ["Common Sense Education — S.I.F.T. for Sources. Common Sense Education. https://www.commonsense.org/education/digital-literacy/sift-for-sources", "MediaSmarts — How to tell what's true. MediaSmarts — المركز الكندي لوسائل الإعلام الرقمية. https://mediasmarts.ca/break-fake/how-tell-whats-true"],
    ["U.S. Department of Energy — Guide to Operating and Maintaining EnergySmart Schools. ERIC — مكتبة التربية الأمريكية (ED511657). https://files.eric.ed.gov/fulltext/ED511657.pdf", "UK Government (DfE) — Energy efficiency: guidance for the school and further education college estate (2022). GOV.UK — وزارة التعليم البريطانية. https://www.gov.uk/government/publications/energy-efficiency-guidance-for-the-school-and-fe-college-estate/energy-efficiency-guidance-for-the-school-and-further-education-college-estate"],
    ["US EPA — Using Trees and Vegetation to Reduce Heat Islands (2026). U.S. Environmental Protection Agency. https://www.epa.gov/heatislands/using-trees-and-vegetation-reduce-heat-islands", "Ariane Middel, Saud AlKhaled, Florian A. Schneider وآخرون — 50 Grades of Shade (2021). Bulletin of the American Meteorological Society, 102(9). https://journals.ametsoc.org/view/journals/bams/102/9/BAMS-D-20-0193.1.xml"],
  ],
  physics: [
    ["معهد ماساتشوستس للتكنولوجيا (MIT) — الفصل الخامس: التقنية التعويضية والأطراف الصناعية المستوحاة من الطبيعة، من كتاب Biomechatronics الإلكتروني. https://aspirin.media.mit.edu/biomechatronics/wp-content/uploads/sites/8/2013/07/Biologicall_Inspired_Intell.pdf", "دراسة منشورة في Scientific Reports — التنبؤ بالقوة في القبضة الأسطوانية لنموذج طرف صناعي لليد (Force prediction in the cylindrical grip for a model of hand prosthesis)، 2023. https://www.nature.com/articles/s41598-023-43600-1"],
    ["المعهد الدولي لقصر النظر (IMI) — ملخص الأدلة السريرية حول قصر النظر، نسخة عربية بصيغة PDF. https://myopiainstitute.org/wp-content/uploads/2020/09/2024.01.29_IMI-Clinical-Myopia-Control-Trials-and-Instrumentation-Report_Arabic.pdf", "ويشفول — أيهما أهم: طول المحور البصري أم وصفة علاج قصر النظر؟ (مقال عربي). https://ar.wishful-optics.com/news/which-matters-more-axial-length-or-myopia-prescription/"],
    ["NetSpot — التداخل الترددي: ما هو وكيف يمكنك الحد منه (شرح عربي مبسط). https://www.netspotapp.com/ar/wifi-troubleshooting/what-is-rf-interference.html", "Miele — تحذير رسمي من أن أجهزة الميكروويف قد تؤثر على الأجهزة التي تعمل على شبكة واي فاي 2.4 جيجاهرتز. https://www.mieleusa.com/support/customer-assistance/system_integration-1332/all/microwave_function_can_impair_third_party_devices-93516919435"],
    ["كلية الهندسة، جامعة بني سويف — تقرير عن توربينات الرياح (ملف PDF). https://feng.stafpu.bu.edu.eg/Mechanical%20Engineering/4289/reports/Turbines%20May4_2009_1.pdf", "Wind Turbine Blade Design — مجلة Energies (MDPI): تصميم شفرات توربينات الرياح وزواياها (2012). https://www.mdpi.com/1996-1073/5/9/3425"],
    ["OpenStax بالعربية على LibreTexts — الطاقة في الحركة التوافقية البسيطة (الفصل 15). https://query.libretexts.org/%D8%A7%D9%84%D9%84%D8%BA%D8%A9_%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9/-_____(OpenStax)/15%3A_%D8%A7%D9%84%D8%AA%D8%B0%D8%A8%D8%B0%D8%A8%D8%A7%D8%AA/15.03%3A_%D8%A7%D9%84%D8%B7%D8%A7%D9%82%D8%A9_%D9%81%D9%8A_%D8%A7%D9%84%D8%AD%D8%B1%D9%83%D8%A9_%D8%A7%D9%84%D8%AA%D9%88%D8%A7%D9%81%D9%82%D9%8A%D8%A9_%D8%A7%D9%84%D8%A8%D8%B3%D9%8A%D8%B7%D8%A9", "PhET — محاكاة البندول (Pendulum Lab)، لتجربة طول البندول والجاذبية. https://phet.colorado.edu/ar/simulations/pendulum-lab"],
    ["الأكاديمية العربية للطاقة المتجددة — أيهما أفضل: الألواح الشمسية أحادية البلورية أم متعددة البلورات؟ https://www.arabrena.com/5976/", "سولارابيك — بولي أو مونو؟ الفرق بين أنواع الخلايا الشمسية (مقال عربي). https://solarabic.com/learn/2019/05/solar-pv-panels-cells-poly-mono/"],
    ["OpenStax بالعربية على LibreTexts — حواجز الحيود ومحزوز الحيود (الفصل 4). https://query.libretexts.org/%D8%A7%D9%84%D9%84%D8%BA%D8%A9_%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9/III_-____(OpenStax)/04%3A_%D8%A7%D9%84%D8%AD%D9%8A%D9%88%D8%AF/4.05%3A_%D8%AD%D9%88%D8%A7%D8%AC%D8%B2_%D8%A7%D9%84%D8%AD%D9%8A%D9%88%D8%AF", "Edgepedia — محزوز الحيود: شرح عربي لقوة الفصل وحساب عدد الشقوق. https://www.edgepedia.org/ar/diffraction-grating"],
    ["Gurumuda بالعربية — الحركة على مستوى مائل مع وجود قوة احتكاك: مسائل محلولة بتطبيق قوانين نيوتن. https://gurumuda.net/ar/physics/motion-on-rough-inclined-plane-with-friction-force-application-of-newtons-law-of-motion-problems-and-solutions.htm", "OpenStax — College Physics 2e، فصل القوى والحركة على المستوى المائل: https://openstax.org/books/college-physics-2e/pages/4-5-normal-tension-and-other-examples-of-forces"],
    ["الفريد في الفيزياء — السرعة المدارية للأقمار الصناعية حول الأرض (شرح عربي). https://www.alfreed-ph.com/2016/09/Orbital-speed.html", "NASA — أساسيات المدارات والأقمار الصناعية (بالإنجليزية المبسطة). https://www.nasa.gov/learning-resources/"],
    ["Science Buddies — Block That Noise! خطة درس تجريبية لعزل الصوت وقياسه (بالإنجليزية). https://www.sciencebuddies.org/teacher-resources/lesson-plans/sound-insulation", "PhET — محاكاة الموجات الصوتية (Sound Waves) لقياس شدة الصوت والتردد. https://phet.colorado.edu/ar/simulations/sound-waves"]
  ],
};

function renderDoc(res) {
  const r = res || state.result;
  if (!r) return;
  state.printResult = r;
  if (r.stored) {
    const dcode = (currentOrder && currentOrder.code) || "";
    const durl = `/api/file?code=${encodeURIComponent(dcode)}&key=${encodeURIComponent(r.subjectKey || "")}&t=pdf&dk=${encodeURIComponent(deviceKeyFor(dcode))}`;
    // مفيش معاينة ولا عارض جوه الصفحة: الطالب بيحمّل الملف بس
    const dEl = $("doc");
    if (dEl) { dEl.innerHTML = ""; dEl.hidden = true; dEl.className = ""; }
    const pb = $("printBtn"); if (pb) pb.hidden = true;
    return;
  }
  const doc = $("doc");
  doc.className = r.dir === "ltr" ? "ltr" : "";
  const isQ = r.mode !== "parts";

  const intro = parseHeadings(r.intro || "");
  const groupLine = intro.find((x) => /اسم المجموعة|Group name/i.test(x.title));
  const reasons = intro.find((x) => /أسباب|Reasons/i.test(x.title));
  const curriculum = intro.find((x) => /صلة|Curriculum/i.test(x.title));
  const introBody = intro.find((x) => /مقدمة|Introduction/i.test(x.title));
  const closing = parseHeadings(r.closing || "");
  const results = closing.find((x) => /نتائج|Results/i.test(x.title));
  const conclusion = closing.find((x) => /خاتمة|Conclusion/i.test(x.title));
  const recs = closing.find((x) => /توصيات|Recommendations/i.test(x.title));

  const groupName =
    r.meta.group ||
    (groupLine && groupLine.body.split("\n")[0].replace(/^[-•*]\s*/, "").trim()) ||
    (r.dir === "ltr" ? "The Research Team" : "فريق البحث");

  const today = state.startDate || localToday();
  // خانة منقطة للكتابة بالقلم لو معاد التسليم مش مكتوب.
  const deadline = state.dueDate || "";
  const deadlineText = deadline ? fmt(deadline) : "……………………………";
  const phases = [
    { n: 1, name: "التهيئة وإعداد الخطة", task: "تحديد العنوان والسؤال والأهداف والمنهجية والموارد", start: addDays(today, 0), end: addDays(today, 14), state: "منفذة" },
    { n: 2, name: "جمع المادة العلمية", task: "جمع المصادر وتصنيف المعلومات وتوثيقها وإعداد المسودة", start: addDays(today, 14), end: addDays(today, 34) },
    { n: 3, name: "التغذية الراجعة والتطبيق الميداني", task: "مراجعة المسودة، تعديلها، وتجريب الأدوات وتطبيقها عند الحاجة", start: addDays(today, 34), end: addDays(today, 64) },
    { n: 4, name: "التحليل والنتائج والتوصيات", task: "تنظيم البيانات وتحليلها ومناقشة النتائج واستخراج التوصيات", start: addDays(today, 64), end: addDays(today, 76) },
    { n: 5, name: "المنتج النهائي للبحث", task: "إعداد التقرير النهائي ومراجعته وتوثيق مصادره", start: addDays(today, 76), end: addDays(today, 98) },
    { n: 6, name: "العرض التقديمي", task: "إعداد الشرائح وتوزيع الأدوار والتدرب على العرض", start: addDays(today, 98), end: deadline }
  ];

  const head = `
    <div class="pagehead">
      <div>أول دفعة لنظام البكالوريا المصرية – الصف الثاني</div>
      <div>النشاط التعليمي "المشروع البحثي"</div>
      <div>وزارة التربية والتعليم والتعليم الفني</div>
    </div>`;

  const T = r.dir === "ltr"
    ? { data: "Project and team details", topic: "Project title", subject: "Subject", school: "School and education department", members: "Team members", teacher: "Teacher / supervisor", start: "Project start", deadline: "Final submission", mainQ: "Main research question", why: "Why the group chose this question", link: "Link to the curriculum and learning outcomes", dist: "Distribution of sub-questions", student: "Student name", sub: "Assigned sub-question", part: "Part", group: "Group name", tools: "Tools the student will use", whyTools: "Reasons for choosing the tools", sample: "Sample or time period", primary: "Suggested primary sources", chall: "Possible challenges", timeline: "Project timeline", phase: "Phase", tasks: "Tasks and activities", st: "Start", en: "Due", status: "Status / notes", stage1: "Stage one: preparation, choosing the project and drafting the plan", refs: "References", shared: "Shared research", results: "Results", conclusion: "Conclusion", recs: "Recommendations", intro: "Introduction", toolsNote: "Library research in the ministry textbook and well-known websites." }
    : { data: "بيانات المشروع والفريق", topic: "عنوان المشروع", subject: "المادة الدراسية", school: "المدرسة والإدارة التعليمية", members: "عدد أعضاء الفريق", teacher: "اسم المعلم/المشرف", start: "تاريخ بدء المشروع", deadline: "ميعاد تسليم المشروع", mainQ: "السؤال البحثي الرئيسي", why: "سبب اختيار المجموعة للسؤال", link: "صلة المشروع بالمقرر الدراسي ونواتج التعلم", dist: "توزيع الأسئلة الفرعية", student: "اسم الطالب", sub: "السؤال الفرعي المسند إليه", part: "الجزء المسؤول عنه من المشكلة البحثية", group: "اسم المجموعة البحثية", tools: "الأدوات التي أرغب في استخدامها في المشروع", whyTools: "مبررات اختيار الأدوات", sample: "العينة أو الفترة الزمنية", primary: "المصادر الأولية المقترحة", chall: "التحديات المحتملة", timeline: "الخريطة الزمنية للمشروع", phase: "المرحلة", tasks: "المهام والأنشطة", st: "موعد البدء", en: "موعد التسليم", status: "حالة التنفيذ / ملاحظات", stage1: "المرحلة الأولى: التهيئة واختيار المشروع وإعداد خطة العمل", refs: "المراجع", shared: "البحث المشترك", results: "النتائج", conclusion: "الخاتمة", recs: "التوصيات", intro: "المقدمة", toolsNote: "بحث مكتبي في كتاب الوزارة المدرسي ومواقع معروفة على الإنترنت." };

  const topicRefs = SUBJECT_REFS[r.subjectKey] || null;
  const refs = (Array.isArray(topicRefs) && topicRefs.length)
    ? topicRefs
    : (r.dir === "ltr"
      ? [`Ministry of Education and Technical Education — Research Projects Guide for Grade 12 (Baccalaureate system).`, `Ministry of Education — Project and Research Questions Catalogue for ${r.subjectName}.`, `The ${r.subjectName} textbook for Grade 12, first and second terms.`, `The official research project form (applied activity) for Grade 12.`]
      : [`وزارة التربية والتعليم والتعليم الفني — دليل المشروعات البحثية للصف الثاني الثانوي (نظام البكالوريا).`, `وزارة التربية والتعليم — كتالوج المشروعات والأسئلة البحثية لمادة ${r.subjectName}.`, `كتاب مادة ${r.subjectName} للصف الثاني الثانوي — الفصل الدراسي الأول والثاني.`, `استمارة المشروع البحثي (النشاط التطبيقي) المعتمدة من الوزارة للصف الثاني الثانوي.`]);

  const parts = [];

  /* غلاف */
  parts.push(`
  <section class="sheet cover">
    ${head}
    <div class="school">${esc(r.meta.school)}${r.meta.dept ? " — " + esc(r.meta.dept) : ""}</div>
    <div class="rule"></div>
    <div class="frame">
    <div class="subj">${esc(r.subjectName)} — ${r.dir === "ltr" ? "Research project" : "المشروع البحثي"}</div>
    <h1 class="topic">${esc(r.topic.title)}</h1>
    <div class="rule"></div>
    <div class="team">
      <div class="gname">${esc(groupName)}</div>
      <ol>${r.names.map((n, i) => `<li>${r.blanks && r.blanks[i] ? "……………………………" : esc(n)}</li>`).join("")}</ol>
    </div>
    </div>
    <div class="meta">${r.meta.teacher ? `${r.dir === "ltr" ? "Supervisor" : "إشراف"}: ${esc(r.meta.teacher)}` : ""}</div>
    <div class="badge">${r.dir === "ltr" ? "Grade 12 — Baccalaureate system" : "الصف الثاني الثانوي — نظام البكالوريا"}</div>
    </div>
  </section>`);

  /* بيانات المشروع (جماعي) */
  parts.push(`
  <section class="sheet compact">
    ${head}
    <div class="modebar">${r.dir === "ltr" ? "This part is entered as a group" : "يتم إدخال بيانات هذا الجزء بشكل جماعي"}</div>
    ${secTitle("data", T.data)}
    <table class="data">
      <tr><th>${T.topic}</th><td>${esc(r.topic.title)}</td><th style="width:22%">${T.subject}</th><td>${esc(r.subjectName)}</td></tr>
      <tr><th>${T.mainQ}</th><td colspan="3">${esc(r.topic.question)}</td></tr>
    </table>
    ${reasons ? `<div class="prose sub-block"><div class="lbl">${T.why}:</div>${md(reasons.body)}</div>` : ""}
    <table class="data">
      <tr><th>${T.members}</th><td>${r.names.length} ${r.dir === "ltr" ? "students" : "طلاب"}</td><th style="width:22%">${T.teacher}</th><td>${esc(r.meta.teacher || "—")}</td></tr>
      <tr><th>${T.school}</th><td colspan="3">${esc(r.meta.school)}${r.meta.dept ? " — " + esc(r.meta.dept) : ""}</td></tr>
      <tr><th>${T.start}</th><td>${fmt(today)}</td><th>${T.deadline}</th><td>${deadlineText}</td></tr>
    </table>
    ${curriculum ? `<div class="prose sub-block"><div class="lbl">${T.link}:</div>${md(curriculum.body)}</div>` : ""}
    <div style="margin-top:12px">${secTitle("goal", isQ ? T.dist : T.dist.replace("الأسئلة الفرعية", "أجزاء المشكلة البحثية"))}</div>
    <table class="data">
      <tr><th style="width:26%">${T.student}</th><th>${isQ ? T.sub : T.part}</th></tr>
      ${r.names.map((n, i) => `<tr><td>${i + 1}. ${r.blanks && r.blanks[i] ? "……………………" : esc(n)}</td><td>${esc(r.topic.angles[i] || "")}</td></tr>`).join("")}
    </table>
    <div class="groupbar">${T.group}: <b>${esc(groupName)}</b></div>
  </section>`);

  /* لكل طالب: الخطة + البحث */
  r.names.forEach((name, i) => {
    const p = r.plans[i] || {};
    const sec = r.sections[i];
    parts.push(`
    <section class="sheet compact">
      ${head}
      <div class="modebar indiv">${r.dir === "ltr" ? "This part is written individually" : "يتم كتابة هذا الجزء بشكل فردي"}</div>
      <table class="data plain">
        <tr><th>${T.student}</th><td>${r.blanks && r.blanks[i] ? "………………………………" : esc(name)}</td></tr>
        <tr><th>${T.group}</th><td>${esc(groupName)}</td></tr>
        <tr><th>${T.mainQ}</th><td>${esc(r.topic.question)}</td></tr>
      </table>
      <div class="stage">${T.stage1}</div>
      <table class="data">
        <tr><th style="width:30%">${isQ ? T.sub : T.part}</th><td>${esc(r.topic.angles[i] || "")}</td></tr>
        <tr><th>${T.tools}</th><td>${esc(p["الأدوات"] || p["Tools"] || "")}</td></tr>
        <tr><th>${T.whyTools}</th><td>${esc(p["مبررات اختيار الأدوات"] || p["Why these tools"] || "")}</td></tr>
        <tr><th>${T.sample}</th><td>${esc(p["العينة أو الفترة الزمنية"] || p["Sample or time period"] || "")}</td></tr>
        <tr><th>${T.primary}</th><td>${esc(p["المصادر الأولية المقترحة"] || p["Primary sources"] || "")}</td></tr>
        <tr><th>${T.chall}</th><td>${esc(p["التحديات المحتملة"] || p["Possible challenges"] || "")}</td></tr>
      </table>
      <div style="margin-top:10px">${secTitle("data", T.timeline)}</div>
      <table class="data tl">
        <tr><th style="width:24%">${T.phase}</th><th>${T.tasks}</th><th style="width:13%">${T.st}</th><th style="width:13%">${T.en}</th><th style="width:12%">${T.status}</th></tr>
        ${phases.map((ph) => `<tr><td>${ph.n}. ${esc(ph.name)}</td><td>${esc(ph.task)}</td><td>${fmt(ph.start)}</td><td>${ph.end ? fmt(ph.end) : deadlineText}</td><td>${ph.state ? "منفذة" : ""}</td></tr>`).join("")}
      </table>
    </section>`);

    if (sec) {
      parts.push(`
      <section class="sheet">
        ${head}
        <div class="part-head">
          <div class="who">${r.blanks && r.blanks[i] ? "………………………………" : name}</div>
          <div class="sq">${isQ ? T.sub : T.part}: ${esc(r.topic.angles[i] || "")}</div>
        </div>
        ${conceptMap(r.dir)}
        <div class="prose">${md(sec.text)}</div>
        <div class="srcs"><b>${r.dir === "ltr" ? "Research tools and sources" : "أدوات البحث والمصادر"}:</b> ${T.toolsNote}</div>
      </section>`);
    }
  });

  /* البحث المشترك */
  const shared = [];
  if (introBody) shared.push(`<h4 class="sh">${esc(introBody.title)}</h4><div class="prose">${md(introBody.body)}</div>`);
  if (results) shared.push(`<h4 class="sh">${esc(results.title)}</h4><div class="prose">${md(results.body)}</div>`);
  if (conclusion) shared.push(`<h4 class="sh">${esc(conclusion.title)}</h4><div class="prose">${md(conclusion.body)}</div>`);
  if (recs) shared.push(`<h4 class="sh">${esc(recs.title)}</h4><div class="prose">${md(recs.body)}</div>`);
  parts.push(`
  <section class="sheet">
    ${head}
    ${secTitle("book", T.shared)}
    ${shared.join("")}
  </section>`);

  parts.push(`
  <section class="sheet">
    ${head}
    ${secTitle("refs", T.refs)}
    <div class="prose"><ol>${refs.map((x) => `<li dir="auto">${esc(x)}</li>`).join("")}</ol></div>
  </section>`);

  const total = parts.length;
  state.docHTML = parts
    .map((p, i) => p.replace(/<\/section>\s*$/, `<div class="pagefoot"><span>${esc(r.topic.title)}</span><span>${r.dir === "ltr" ? "Page" : "صفحة"} ${i + 1} / ${total}</span></div></section>`))
    .join("");
  doc.innerHTML = "";
}

/* --------------------------- أدوات مساعدة --------------------------- */

function parseHeadings(text) {
  const out = [];
  let cur = null;
  String(text || "")
    .split("\n")
    .forEach((line) => {
      const m = line.match(/^#{1,3}\s+(.*)$/);
      if (m) {
        cur = { title: m[1].trim(), lines: [] };
        out.push(cur);
      } else if (cur) cur.lines.push(line);
    });
  return out.map((x) => ({ title: x.title, body: x.lines.join("\n").trim() }));
}

function md(text) {
  const lines = String(text || "").split("\n");
  let html = "";
  let mode = null;
  const close = () => {
    if (!mode) return;
    html += "</div>";
    mode = null;
  };
  const open = (m) => {
    if (mode === m) return;
    close();
    html += m === "ol" ? '<div class="nlist">' : '<div class="blist">';
    mode = m;
  };
  let n = 0;
  lines.forEach((raw) => {
    const line = raw.trim();
    if (!line) return close();
    const h = line.match(/^#{1,4}\s+(.*)$/);
    if (h) {
      close();
      html += `<h4>${esc(h[1])}</h4>`;
      return;
    }
    const num = line.match(/^(\d+)[.)]\s+(.*)$/);
    if (num) {
      open("ol");
      n = Number(num[1]) || n + 1;
      html += `<div class="ni"><span class="n">${n}.</span><span class="t">${esc(num[2])}</span></div>`;
      return;
    }
    const bul = line.match(/^[-•*]\s+(.*)$/);
    if (bul) {
      open("ul");
      html += `<div class="ni"><span class="n">•</span><span class="t">${esc(bul[1])}</span></div>`;
      return;
    }
    close();
    n = 0;
    html += `<p>${esc(line)}</p>`;
  });
  close();
  return html;
}

function esc(s) {
  return String(s == null ? "" : s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fileName(ext, res) {
  const ORD = ["الأول","الثاني","الثالث","الرابع","الخامس","السادس","السابع","الثامن","التاسع","العاشر"];
  const SUBJ = { ar: "العربي", history: "التاريخ", math: "الرياضيات", en: "الإنجليزي" };
  const r = res || state.result || {};
  const subj = SUBJ[r.subjectKey] || r.subjectName || "";
  const ord = ORD[r.topicIndex] || String((r.topicIndex ?? 0) + 1);
  return `بحث ${subj} الموضوع ${ord}.${ext}`;
}

/* مفتاح الجهاز: بيتولد في المتصفح وقت الطلب، وبيفتح الطلب بعد كده.
   الكود (SR-XXXXX) رقم مرجعي على الشاشة بس، والسيرفر مش بيقبل الكود لوحده. */
function deviceKeyFor(code) {
  try { return localStorage.getItem("sr-key-" + String(code || "").toUpperCase()) || ""; } catch { return ""; }
}
function saveDeviceKey(code, key) {
  try { if (code && key) localStorage.setItem("sr-key-" + String(code).toUpperCase(), String(key)); } catch {}
}
function newDeviceKey() {
  const b = new Uint8Array(24);
  crypto.getRandomValues(b);
  return Array.from(b).map((x) => x.toString(16).padStart(2, "0")).join("");
}

function saveBlob(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 4000);
}

function isoFromDMY(s) {
  const v = String(s || "").trim();
  const iso = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return v;
  const m = v.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (!m) return "";
  const p = (x) => String(x).padStart(2, "0");
  return `${m[3]}-${p(m[2])}-${p(m[1])}`;
}

/* نفس الحمولة للـPDF والـWord عشان الملفين يطلعوا بنفس الشكل */
/* «الإدارة التعليمية»: لو كتب اسم المدرسة بالشكل «مدرسة … – إدارة …» بنقسّمهم في الغلاف */
function splitSchoolDept(v) {
  const raw = String(v || "").trim();
  if (!raw) return { school: "", dept: "" };
  const parts = raw.split(/\s*(?:–|—|-)\s*/).filter(Boolean);
  if (parts.length > 1) {
    const tail = parts.slice(1).join(" – ").trim();
    if (/إدارة|ادارة/.test(tail)) return { school: parts[0].trim(), dept: tail };
  }
  const m = raw.match(/(إدارة|ادارة)\s+\S.*$/);
  if (m) {
    const dept = m[0].trim();
    const school = raw.slice(0, m.index).replace(/[\s–—-]+$/, "").trim();
    return { school: school || raw, dept };
  }
  return { school: raw, dept: "" };
}

// قاعدة عدد الأفراد (بتتطبق على الطلبات القديمة كمان): الأسماء الفاضية في الآخر
// مش بتتحسب. أي اسم فيه حروف بيفضل زي ما هو، والملف بيتولد من الأسماء الحقيقية بس.
function trimTailNames(names, blanks) {
  const n = Array.isArray(names) ? names.slice() : [];
  const bl = Array.isArray(blanks) ? blanks.slice() : [];
  let last = -1;
  n.forEach((v, i) => { if (String(v || "").trim()) last = i; });
  if (last < 0) return { names: n, blanks: bl };
  return { names: n.slice(0, last + 1), blanks: bl.slice(0, last + 1) };
}
function normResult(res) {
  const r = res;
  if (!r) return r;
  const t = trimTailNames(r.names, r.blanks);
  const keep = t.names.length;
  return {
    ...r,
    names: t.names,
    blanks: t.blanks,
    plans: Array.isArray(r.plans) ? r.plans.slice(0, keep) : r.plans,
    sections: Array.isArray(r.sections) ? r.sections.slice(0, keep) : r.sections
  };
}

// سطر مرجع واحد من ملف المحتوى: "العنوان — الجهة. الرابط"
function refLine(s) {
  if (!s) return "";
  if (typeof s === "string") return s.trim();
  const head = [s.title, s.publisher].filter(Boolean).join(" — ");
  const url = String(s.url || "").trim();
  return (head + (url ? ". " + url : "")).trim();
}

function filePayload(res) {
  const r = normResult(res || state.result);
  if (!r) return {};
  const shared = SUBJECT_REFS[r.subjectKey] || [];
  const perTopic = ((TOPIC_REFS[r.subjectKey] || [])[r.topicIndex] || []);
  // المراجع من ملف المحتوى أولاً (نفس اللي بيتصلح في content/**)، والقايمة الثابتة احتياطي فقط
  const contentRefs = Array.isArray(r.refs) ? r.refs.map(refLine).filter(Boolean) : [];
  const refs = contentRefs.length ? contentRefs : perTopic.concat(shared);
  return {
    code: currentOrder && currentOrder.code,
    lang: r.lang,
    dir: r.dir,
    subjectName: r.subjectName,
    topicTitle: (r.topic && r.topic.title) || "",
    topicQuestion: (r.topic && r.topic.question) || "",
    mode: r.mode,
    meta: (() => { const sd = splitSchoolDept(r.meta.school); return { school: sd.school, dept: r.meta.dept || sd.dept, group: r.meta.group || (r.dir === "ltr" ? "The Research Team" : "فريق البحث"), teacher: r.meta.teacher }; })(),
    startISO: isoFromDMY(state.startDate || r.meta.start),
    deadlineISO: state.dueDate || "",
    names: r.names,
    blanks: r.blanks,
    intro: r.intro,
    plans: r.plans,
    sections: r.sections,
    closing: r.closing,
    refs
  };
}

let pdfBuilderPromise = null;
let pdfGateDone = false;

// حزمة بناء الـPDF بتتحمّل أول مرة بس لما يدوس «تحميل PDF»،
// عشان الطالب مش ينزّل ميجا قبل ما يشوف السعر أصلًا.
function loadPdfBuilder() {
  if (!pdfBuilderPromise) {
    pdfBuilderPromise = import("/pdf-client.js?v=32").catch((e) => {
      pdfBuilderPromise = null;
      throw e;
    });
  }
  return pdfBuilderPromise;
}

function showPdfError() {
  const box = $("pdfErr");
  if (!box) return;
  box.hidden = false;
  const code = (currentOrder && currentOrder.code) || (state.result && state.result.code) || "";
  const c = $("pdfErrCode");
  if (c) c.textContent = code ? `كود طلبك: ${code} — ابعت الكود ده للإدارة وهم هيبعتوا لك الملف.` : "";
}

/* صفحة التحميل: كارت لكل مادة، وكل كارت بينزّل ملف المادة بس */
// الملف مايتسلّمهوش للطالب غير لما كل أجزاءه تكون موجودة
function partsComplete(r) {
  if (!r) return false;
  if (r.stored) return true; // ملف جاهز على السيرفر (PDF + صوت)
  const need = (currentOrder && currentOrder.count) || effCount();
  if (!r.intro || !r.closing) return false;
  for (let i = 0; i < need; i++) {
    if (!(r.plans || [])[i]) return false;
    if (!(r.sections || [])[i]) return false;
  }
  return true;
}

function renderResultList() {
  const box = $("dlList");
  if (!box) return;
  const keys = Object.keys(state.results || {}).filter((k) => state.results[k]);
  if (!keys.length) { box.innerHTML = ""; return; }
  const order = Object.keys(state.catalog || {});
  const sorted = keys.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  box.innerHTML = sorted.map((k) => {
    const r = state.results[k];
    const name = (state.catalog[k] && state.catalog[k].name) || r.subjectName || k;
    const tt = (r.topic && r.topic.title) || "";
    const ok = partsComplete(r);
    const ocode = (currentOrder && currentOrder.code) || "";
    const base = `/api/file?code=${encodeURIComponent(ocode)}&key=${encodeURIComponent(k)}&dk=${encodeURIComponent(deviceKeyFor(ocode))}`;
    const audio = r.stored
      ? `<div class="dl-audio">
      <span class="dl-audio-t">شرح صوتي للموضوع</span>
      <audio controls preload="metadata" src="${base}&t=mp3"></audio>
      <a class="dl-mp3" href="${base}&t=mp3" download>تحميل MP3</a>
    </div>`
      : "";
    return `<div class="dl-row${r.stored ? " dl-stored" : ""}" data-key="${esc(k)}">
      <div class="dl-row-main"><b>${esc(name)}</b><span>${esc(tt)}</span></div>
      <button class="btn-primary dl-go" type="button" data-key="${esc(k)}"${ok ? "" : " disabled"}>${ok ? "تحميل PDF" : "لسه بيتجهز…"}</button>
      ${audio}
    </div>`;
  }).join("");
  box.querySelectorAll(".dl-go").forEach((b) => {
    if (b.disabled) return;
    b.addEventListener("click", () => downloadPdf(b.dataset.key));
  });
  // الملف اللي في #doc هو ملف أول مادة (لزرار الطباعة من المتصفح)
  renderDoc(state.results[sorted[0]]);
}

async function downloadPdf(key) {
  const keys = Object.keys(state.results || {}).filter((k) => state.results[k]);
  const k = key || keys[0] || null;
  const r = (k && state.results[k]) || state.result;
  if (!r) return;
  const row = k ? document.querySelector('.dl-row[data-key="' + k + '"]') : null;
  const btn = row ? row.querySelector(".dl-go") : null;
  const old = btn ? btn.textContent : "";
  if (r && r.stored) {
    // الملف جاهز على السيرفر: بنجيبه من نفس بوابة الموافقة بدل ما نبنيه هنا
    const scode = (currentOrder && currentOrder.code) || "";
    const surl = `/api/file?code=${encodeURIComponent(scode)}&key=${encodeURIComponent(k || r.subjectKey || "")}&t=pdf&dk=${encodeURIComponent(deviceKeyFor(scode))}`;
    if (btn) { btn.disabled = true; btn.textContent = "بننزّل الملف…"; }
    try {
      const sres = await fetch(surl, { method: "GET" });
      if (sres.status === 403) { alert("لازم الموافقة على الطلب الأول قبل تحميل الملف."); return; }
      if (!sres.ok) throw new Error("file " + sres.status);
      const sblob = await sres.blob();
      const sname = (r.subjectName ? r.subjectName + " - " : "") + ((r.topic && r.topic.title) || "بحث") + ".pdf";
      saveBlob(new Blob([sblob], { type: "application/pdf" }), sname);
      const eb = $("pdfErr"); if (eb) eb.hidden = true;
    } catch (e) {
      console.error("file fetch failed", e);
      showPdfError();
    } finally {
      if (btn) { btn.textContent = old; btn.disabled = false; }
    }
    return;
  }
  const payload = filePayload(r);
  if (btn) { btn.disabled = true; btn.textContent = "بنجهّز الملف…"; }
  try {
    // السيرفر لسه هو اللي بيقول إذا كان الطلب مقبول ولا لأ
    const gate = await fetch("/api/pdf/gate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: payload.code, key: deviceKeyFor(payload.code) })
    });
    if (gate.status === 403) {
      alert("لازم الموافقة على الطلب الأول قبل تحميل الملف.");
      return;
    }
    if (!gate.ok) throw new Error("gate " + gate.status);
    // البناء نفسه في المتصفح بنفس كود السيرفر بالحرف
    const mod = await loadPdfBuilder();
    const bytes = await mod.build(payload, (stage) => {
      if (btn) btn.textContent = stage === "fonts" ? "بنحمّل الخط…" : "بنبني الملف…";
    });
    saveBlob(new Blob([bytes], { type: "application/pdf" }), fileName("pdf", r));
    const box = $("pdfErr");
    if (box) box.hidden = true;
    // تسجيل التحميل بقى بيحصل مرة واحدة على السيرفر في بوابة الملف
  } catch (e) {
    console.error("pdf build failed", e);
    showPdfError();
  } finally {
    if (btn) { btn.textContent = old; btn.disabled = false; }
  }
}

function printDoc() {
  const r = normResult(state.printResult || state.result);
  if (!r || !state.docHTML) return;
  const old = document.getElementById("print-frame");
  if (old) old.remove();
  const frame = document.createElement("iframe");
  frame.id = "print-frame";
  frame.setAttribute("aria-hidden", "true");
  frame.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;visibility:hidden";
  document.body.appendChild(frame);
  const d = frame.contentDocument;
  d.open();
  d.write(`<!DOCTYPE html><html dir="${r.dir}" lang="${r.lang}"><head><meta charset="utf-8">
    <title>${esc(fileName("pdf"))}</title>
    <link rel="stylesheet" href="/styles.css?v=42">
    <style>body{background:#fff;margin:0} #doc{display:block}</style>
    </head><body><div id="doc" class="${r.dir === "ltr" ? "ltr" : ""}">${state.docHTML}</div></body></html>`);
  d.close();
  const fr = frame.contentWindow;
  const fontsReady = fr.document.fonts && fr.document.fonts.ready ? fr.document.fonts.ready : Promise.resolve();
  Promise.race([fontsReady, new Promise((res) => setTimeout(res, 2500))]).then(() => {
    setTimeout(() => {
      try {
        fr.focus();
        fr.print();
      } catch (e) {
        console.error(e);
      }
      setTimeout(() => frame.remove(), 60000);
    }, 400);
  });
}


/* ---------- النسخة الظاهرة + تنبيه لو فيه نسخة أحدث ---------- */
try {
  const vb = document.getElementById("verBadge");
  if (vb) vb.textContent = "v" + APP_V;
  const bar = document.getElementById("updateBar");
  const btn = document.getElementById("updateBtn");
  if (btn) btn.addEventListener("click", () => { try { sessionStorage.clear(); } catch {} location.reload(); });
  const checkVersion = async (auto) => {
    try {
      const r = await fetch("/version.json?t=" + Date.now(), { cache: "no-store" });
      if (!r.ok) return;
      const j = await r.json();
      if (!j || !j.v || String(j.v) === String(APP_V)) return;
      if (bar) bar.hidden = false;
      if (auto && !sessionStorage.getItem("sr-autover")) {
        sessionStorage.setItem("sr-autover", "1");
        location.reload();
      }
    } catch {}
  };
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) checkVersion(true);
  });
  setTimeout(checkVersion, 4000);
  setInterval(checkVersion, 60000);
} catch (e) { console.warn("version badge", e); }
