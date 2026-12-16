import { CATALOG } from "./catalog.js";
import { cGet, cPut, cCount } from "./cacheapi.js";
import { BRIEFS } from "./briefs.js";
import * as ORD from "./orders.js";
import { DEFAULT_PRICE, BUNDLE, PRICE_BY_COUNT } from "./pricing.js";
import { ADMIN_HTML, LOGIN_HTML, SETUP_HTML, SETPASS_HTML } from "./admin-html.js";
import { colloquialHits } from "./lang.js";
import { LIMITS, countStoredPart, bumpFallback, quotaToday } from "./quota.js";

/**
 * BA7H — أبحاث البكالوريا (Cloudflare Worker)
 * - يخدم الواجهة من ./public
 * - /api/catalog : كتالوج المواضيع
 * - /api/part    : يبني جزء واحد من البحث (مقدمة / جزء طالب / نتائج وتوصيات)
 *
 * مفتاح Gemini بيتقرأ من الـsecret GEMINI_API_KEY (مش موجود في المتصفح ولا في الكود).
 */

const MODELS = ["gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-3.8-flash"];
const API_BASE = "https://generativelanguage.googleapis.com/v1beta/models";

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);

    // المحتوى المدفوع (ملفات الأبحاث الجاهزة في /content/) مش بيتسلّم كملف ثابت
    // يتفتح باللينك. بيوصل بس من /api/part بعد الموافقة على الطلب، والقراءة
    // الداخلية من env.ASSETS مش بتمر من هنا فبتفضل شغالة.
    if (url.pathname.startsWith("/content/")) {
      return new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
    }

    // الكتالوج على جزئين: فهرس خفيف للصفحة الأولى، ومواضيع المادة لما تتختار
    if (url.pathname === "/api/catalog") {
      const one = url.searchParams.get("s");
      if (one) {
        const sub = CATALOG[one];
        if (!sub) return json({ error: "not_found" }, 404);
        return jsonCached({ key: one, name: sub.name, topics: sub.topics || [], gen: sub.gen || null, mode: sub.mode || null, lang: sub.lang || null, files: true }, "public, max-age=3600");
      }
      const subjects = Object.keys(CATALOG).map((k) => ({
        key: k,
        name: CATALOG[k].name,
        count: (CATALOG[k].topics || []).length,
        mode: CATALOG[k].mode || null,
        lang: CATALOG[k].lang || null
      }));
      return jsonCached({ subjects }, "public, max-age=300");
    }

    // وضع الدفع (مفتاح واحد في KV): الصفحة بتقراه عشان تعرف تعرض خطوة الدفع ولا لأ
    if (url.pathname === "/api/paymode") {
      return await ORD.payModeGet(request, env);
    }

    if (url.pathname === "/api/pricing") {
      return json({ default: DEFAULT_PRICE, bundle: BUNDLE, prices: PRICE_BY_COUNT });
    }

    if (url.pathname === "/api/notice") {
      return json(await readNotice(env));
    }

    if (url.pathname === "/api/price") {
      return await ORD.priceQuote(request, env);
    }

    if (url.pathname === "/api/part") {
      if (request.method !== "POST") return json({ error: "method" }, 405);
      const body = await request.json().catch(() => null);
      if (!body || typeof body !== "object") return json({ error: "bad_body" }, 400);
      const gate = await ORD.orderGate(env, body.code, body.key, await ORD.isAdminSession(request, env));
      if (!gate.ok) {
        return json({ error: "payment_required", message: "لازم الموافقة على الطلب الأول قبل توليد البحث." }, 403);
      }
      try {
        return await handlePart(body, env, request);
      } catch (err) {
        return json({ error: "server_error", message: "حصل خطأ مؤقت، جرّب تاني." }, 500);
      }
    }

    // الملف بقى بيتبني في المتصفح (السيرفر المجاني مسموح له 10ms معالجة بس،
    // وبناء 15 صفحة كان بيطلع خطأ 1102). السيرفر هنا بس بيتأكد إن الطلب مقبول.
    // الملفات النهائية للمواضيع (PDF + الصوت): بتتسلّم من هنا بس بعد الموافقة على الطلب
    if (url.pathname === "/api/file") {
      if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "method" }, 405);
      const fcode = url.searchParams.get("code") || "";
      const fkey = url.searchParams.get("key") || "";
      const ft = url.searchParams.get("t") === "mp3" ? "mp3" : "pdf";
      const fdk = url.searchParams.get("dk") || "";
      let fgate;
      try { fgate = await ORD.orderGate(env, fcode, fdk, await ORD.isAdminSession(request, env)); } catch { fgate = { ok: false }; }
      if (!fgate.ok) return new Response("لازم الموافقة على الطلب الأول.", { status: 403, headers: { "content-type": "text/plain; charset=utf-8" } });
      const fsubs = Array.isArray(fgate.order.subjects) ? fgate.order.subjects : [];
      const fsub = fsubs.find((x) => x && x.subjectKey === fkey);
      if (!fsub) return new Response("Not found", { status: 404 });
      const fnn = String(Number(fsub.topicIndex) + 1).padStart(2, "0");
      const ftype = ft === "mp3" ? "audio/mpeg" : "application/pdf";
      if (request.method === "HEAD") return new Response(null, { status: 200, headers: { "content-type": ftype, "accept-ranges": "bytes" } });
      const mkey = `media:${fkey}:${fnn}:${ft}`;
      let buf = null;
      try { buf = await env.RATE_KV.get(mkey, "arrayBuffer"); } catch { buf = null; }
      if (!buf) return new Response("Not found", { status: 404 });
      const total = buf.byteLength;
      const out = new Headers();
      out.set("content-type", ftype);
      out.set("accept-ranges", "bytes");
      out.set("cache-control", "private, no-store");
      out.set("content-disposition", `inline; filename="${fkey}-${fnn}.${ft}"`);
      const frange = request.headers.get("range");
      const rm = frange && /bytes=(\d*)-(\d*)/.exec(frange);
      if (rm && (rm[1] || rm[2])) {
        let a = rm[1] ? parseInt(rm[1], 10) : 0;
        let b = rm[2] ? parseInt(rm[2], 10) : total - 1;
        if (isNaN(a) || a < 0) a = 0;
        if (isNaN(b) || b >= total) b = total - 1;
        if (a > b) { out.set("content-range", `bytes */${total}`); return new Response(null, { status: 416, headers: out }); }
        out.set("content-range", `bytes ${a}-${b}/${total}`);
        out.set("content-length", String(b - a + 1));
        return new Response(buf.slice(a, b + 1), { status: 206, headers: out });
      }
      out.set("content-length", String(total));
      return new Response(buf, { status: 200, headers: out });
    }

    if (url.pathname === "/api/pdf/gate" || url.pathname === "/api/pdf") {
      if (request.method !== "POST") return json({ error: "method" }, 405);
      // جسم مش JSON أو فاضي: ٤٠٠ ومفيش أي تفاصيل داخلية في الرد
      let data;
      try { data = await request.json(); } catch { return json({ error: "bad_body" }, 400); }
      if (!data || typeof data !== "object") return json({ error: "bad_body" }, 400);
      try {
        const gate = await ORD.orderConsume(env, data.code, "pdf", data.key, await ORD.isAdminSession(request, env));
        if (!gate.ok) {
          return json({ error: "payment_required", message: "لازم الموافقة على الطلب الأول." }, 403);
        }
        if (url.pathname === "/api/pdf") {
          // نداء قديم من نسخة صفحة متخزنة في المتصفح
          return json({ error: "client_build", message: "الملف بيتبني على جهازك دلوقتي. اعمل تحديث للصفحة وجرب تاني." }, 409);
        }
        return json({ ok: true });
      } catch (err) {
        return json({ error: "server_error", message: "حصل خطأ مؤقت، جرّب تاني." }, 500);
      }
    }

    // ---- الدفع اليدوي ولوحة الأدمن ----
    if (url.pathname.startsWith("/api/order") || url.pathname.startsWith("/api/admin")) {
      try {
        if (url.pathname === "/api/order" && request.method === "POST") return await ORD.orderCreate(request, env);
        if (url.pathname === "/api/order/update" && request.method === "POST") return await ORD.orderUpdate(request, env);
        if (url.pathname === "/api/order/start" && request.method === "POST") return await ORD.orderStart(request, env);
        if (url.pathname === "/api/order/find" && request.method === "GET") return await ORD.orderFind(request, env);
        if (url.pathname === "/api/order/recover" && request.method === "POST") return await ORD.orderRecover(request, env);
        if (url.pathname === "/api/order" && request.method === "GET") return await ORD.orderGet(request, env);
        if (url.pathname === "/api/admin/state") {
          // مش 404: الصفحة بتسأل عشان تعرف تعرض وضع الإدارة ولا لأ،
          // والـ404 كان بيعمل خطأ أحمر في الكونسول مع كل زيارة
          if (!(await ORD.isAdminSession(request, env))) return json({ admin: false });
          return json({ admin: true, ...(await ORD.adminState(env)) });
        }
        if (url.pathname === "/api/admin/setup" && request.method === "POST") return await ORD.adminSetup(request, env);
        if (url.pathname === "/api/admin/reset" && request.method === "POST") return await ORD.adminReset(request, env);
        if (url.pathname === "/api/admin/login" && request.method === "POST") return await ORD.adminLogin(request, env);
        if (url.pathname === "/api/admin/logout" && request.method === "POST") return await ORD.adminLogout(request, env);
        if (url.pathname === "/api/admin/orders") return await ORD.adminOrders(request, env);
        if (url.pathname === "/api/admin/quota") {
          if (!(await ORD.isAdminSession(request, env))) return json({ error: "not_found" }, 404);
          return json(await quotaToday());
        }
        if (url.pathname === "/api/admin/pin" && request.method === "POST") return await ORD.adminResetPin(request, env);
        if (url.pathname === "/api/admin/catalog") return await ORD.adminCatalog(request, env);
        if (url.pathname === "/api/admin/free" && request.method === "POST") return await ORD.adminFreeOrder(request, env);
        if (url.pathname === "/api/admin/decide" && request.method === "POST") return await ORD.adminDecide(request, env);
        if (url.pathname === "/api/admin/generate" && request.method === "POST") return await ORD.adminGenerate(request, env);
        if (url.pathname === "/api/admin/notice") {
          if (!(await ORD.isAdminSession(request, env))) return json({ error: "not_found" }, 404);
          if (request.method === "POST") {
            const b = (await request.json().catch(() => null)) || {};
            const text = String(b.text || "").slice(0, 200);
            const active = !!b.active;
            await env.RATE_KV.put("site_notice", JSON.stringify({ active, text }));
            return json({ ok: true, active, text });
          }
          return json(await readNotice(env));
        }
        if (url.pathname === "/api/admin/paymode" && request.method === "POST") return await ORD.adminPayModeSet(request, env);
        if (url.pathname === "/api/admin/set" && request.method === "POST") return await ORD.adminSetPassword(request, env);
        return json({ error: "not_found" }, 404);
      } catch (err) {
        return json({ error: "server_error", message: "حصل خطأ مؤقت، جرّب تاني." }, 500);
      }
    }

    if (url.pathname === "/api/health") {
      return json({ ok: true });
    }

    // مسار اللوحة سري: بيتقرأ من env.ADMIN_PATH، وأي حاجة تحته من غير جلسة بترجع 404
    const adminBase = "/" + (env.ADMIN_PATH || "");
    if (env.ADMIN_PATH && (url.pathname === adminBase || url.pathname.startsWith(adminBase + "/"))) {
      const html = (body) =>
        new Response(body, {
          headers: {
            "content-type": "text/html; charset=utf-8",
            "cache-control": "no-store",
            "x-robots-tag": "noindex, nofollow, noarchive",
            "referrer-policy": "no-referrer"
          }
        });
      if (url.pathname === adminBase + "/in") return html(LOGIN_HTML);
      if (url.pathname === adminBase + "/set") {
        const k = url.searchParams.get("k") || "";
        if (!env.ADMIN_SET_TOKEN || k !== env.ADMIN_SET_TOKEN) return notFound();
        return html(SETPASS_HTML);
      }
      if (url.pathname === adminBase + "/setup") {
        const hasAdmin = await ORD.hasAdmin(env);
        if (hasAdmin) return notFound();
        return html(SETUP_HTML);
      }
      const ok = await ORD.isAdminSession(request, env);
      if (!ok) return notFound();
      return html(ADMIN_HTML);
    }

    // أي مسار قديم للأدمن: 404
    if (/^\/admin(-setup)?(\.html)?(\/|$)/.test(url.pathname)) return notFound();

    // صفحة الطلب: نفس التطبيق بس في وضع الطلب لوحده (مفيش فورم ولا مقدمة)
    if (url.pathname === "/order" || url.pathname === "/order/") {
      const u = new URL(request.url);
      u.pathname = "/";  // الجذر بيرجّع index.html من غير ريدايركت
      return env.ASSETS.fetch(new Request(u.toString(), request));
    }

    // الصفحة الرئيسية بتتبني من السيرفر بحالة الدفع: لو الدفع شغال، البلوك
    // (المبلغ + رقم المحفظة + الخانة) بيطلع ظاهر في نفس الرد، من غير ما نعتمد
    // على طلب /api/paymode اللي ممكن يتخزن في الكاش أو يفشل.
    if (url.pathname === "/" || url.pathname === "/index.html") {
      const pm = await ORD.readPayMode(env);
      const pageRes = await env.ASSETS.fetch(request);
      if (pageRes.ok) {
        let html = await pageRes.text();
        if (pm.active) {
          html = html.replace('<div id="payBlock" hidden>', '<div id="payBlock" data-pay="1">');
          html = html.replace('<span id="walletNumber" class="wallet-num">—</span>', `<span id="walletNumber" class="wallet-num">${pm.wallet}</span>`);
          html = html.replace('<span id="orderWalletNumber" class="wallet-num">—</span>', `<span id="orderWalletNumber" class="wallet-num">${pm.wallet}</span>`);
        }
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }
        });
      }
      return pageRes;
    }

    const assetRes = await env.ASSETS.fetch(request);
    return withAssetCache(url, assetRes);
  }
};

// كاش طويل للملفات الثابتة اللي معاها رقم نسخة في اللينك (?v=) أو خطوط وأيقونات
function withAssetCache(url, res) {
  try {
    if (!res || !res.ok) return res;
    const p = url.pathname;
    const versioned = url.searchParams.has("v") || /^\/(fonts|vendor|icons)\//.test(p);
    if (!versioned) return res;
    const h = new Headers(res.headers);
    h.set("cache-control", "public, max-age=31536000, immutable");
    return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
  } catch (e) {
    return res;
  }
}

function notFound() {
  return new Response(
    '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>مش موجود</title><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="font-family:system-ui;text-align:center;padding:80px 20px"><h1 style="color:#0f2544">الصفحة مش موجودة</h1></body></html>',
    { status: 404, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } }
  );
}

/* ------------------------- المحتوى الجاهز المُراجع ------------------------- */

export function pickStored(c, kind, index) {
  const body = (x) => (x && typeof x === "object" ? x.body || x.text || "" : x || "");
  if (!c) return "";
  if (kind === "intro") return body(c.intro);
  if (kind === "closing") {
    // بنفصل النتائج والخاتمة والتوصيات بعناوين، عشان الـPDF يعرضهم كأقسام
    const ar = String(c.lang || "ar") !== "en";
    // عناوين ثابتة باللغة الصح — مش عناوين الملف (عشان ما تطلعش عربي في ملف إنجليزي)
    const rows = [
      [ar ? "النتائج" : "Results", body(c.results)],
      [ar ? "الخاتمة" : "Conclusion", body(c.conclusion) || body(c.closing) || ""],
      [ar ? "التوصيات" : "Recommendations", body(c.recommendations)]
    ].filter((x) => String(x[1] || "").trim().length > 0);
    return rows.map(([t, b2]) => `## ${t}\n${String(b2).trim()}`).join("\n\n");
  }
  if (kind === "section") {
    const s = (c.sections || [])[index];
    return body(s);
  }
  if (kind === "plan") {
    const p = (c.plans || [])[index];
    if (!p) return "";
    if (typeof p === "string") return p;
    return Object.keys(p).map((k) => `${k}: ${p[k]}`).join("\n");
  }
  return "";
}

async function storedPart(env, request, subjectKey, topicIndex, kind, sectionIndex) {
  try {
    if (!env.ASSETS || !Number.isInteger(Number(topicIndex))) return "";
    const nn = String(Number(topicIndex) + 1).padStart(2, "0");
    const u = new URL(`/content/${subjectKey}/${nn}.json`, request.url);
    const r = await env.ASSETS.fetch(new Request(u.toString()));
    if (!r.ok) return "";
    const c = await r.json();
    return pickStored(c, kind, sectionIndex) || "";
  } catch {
    return "";
  }
}

async function storedSources(env, request, subjectKey, topicIndex) {
  try {
    if (!env.ASSETS || !Number.isInteger(Number(topicIndex))) return [];
    const nn = String(Number(topicIndex) + 1).padStart(2, "0");
    const u = new URL(`/content/${subjectKey}/${nn}.json`, request.url);
    const r = await env.ASSETS.fetch(new Request(u.toString()));
    if (!r.ok) return [];
    const c = await r.json();
    return Array.isArray(c.sources) ? c.sources : [];
  } catch { return []; }
}

async function handlePart(body, env, request) {
  const kind = body.kind; // intro | section | closing
  const subjectKey = body.subjectKey;
  const lang = body.lang === "en" ? "en" : "ar";

  const subject = CATALOG[subjectKey];
  if (!subject) return json({ error: "unknown subject" }, 400);
  const topic = subject.topics[body.topicIndex];
  if (!topic) return json({ error: "unknown topic" }, 400);

  // محتوى جاهز ومُراجع لكل موضوع: لو الملف موجود في /content/<المادة>/<رقم>.json
  // بنرجّعه على طول بدل ما نولّد من الموديل (أسرع، ومجاني، وثابت الجودة).
  const stored = await storedPart(env, request, subjectKey, body.topicIndex, kind, body.sectionIndex);
  if (stored) {
    // عدّاد «أجزاء من الملفات المنشورة»: بيتحسب مرة واحدة لكل جزء لكل طلب،
    // عشان فتح نفس الطلب تاني ما يزوّدش الرقم.
    try { await countStoredPart(body.code, subjectKey, body.topicIndex, kind, body.sectionIndex); } catch {}
    // المراجع بتيجي من نفس ملف المحتوى بتاع الموضوع (مش من قوايم ثابتة في الواجهة)
    let sourcesOut = [];
    if (kind === "intro") { try { sourcesOut = await storedSources(env, request, subjectKey, body.topicIndex); } catch {} }
    return json({ text: stored, stored: true, sources: sourcesOut, remaining: null });
  }

  const ip = request.headers.get("cf-connecting-ip") || "unknown";
  const gate = await checkLimit(env, ip);
  if (!gate.ok) return json({ error: "limit", message: gate.message }, 429);
  // ده مسار الموديل الاحتياطي: معناه إن فيه موضوع مالوش ملف منشور
  try { await bumpFallback(); } catch {}

  let system, user, sources = [];

  // التوزيع على المدى الوزاري: ٣٠٠٠-٥٠٠٠ كلمة للتقرير كله (مقدمة + ٥ أجزاء + خاتمة)
  const teamSize = Math.min(Math.max(Number(body.count) || 5, 3), 5);
  // ميزانية الكلمات: ٣٠٠٠-٥٠٠٠ كلمة للبحث كله (مقدمة + خاتمة + أجزاء الطلاب)
  const totalBudget = lang === "en" ? 2900 : 3300;
  const fixedPart = 900; // المقدمة + الخاتمة المشتركة
  const perPart = Math.round((totalBudget - fixedPart) / teamSize);
  const words = [perPart - 70, perPart + 20];
  const hardCap = perPart + 25;

  if (kind === "section") {
    const angle = topic.angles[body.sectionIndex];
    if (!angle) return json({ error: "unknown angle" }, 400);
    sources = [];
    system = systemPrompt(lang, subject.name);
    user = sectionPrompt({ lang, subject, topic, angle, sources, note: topic.angleNote, words, mode: subject.mode });
  } else if (kind === "intro") {
    sources = [];
    system = systemPrompt(lang, subject.name);
    user = introPrompt({ lang, subject, topic, sources, mode: subject.mode });
  } else if (kind === "plan") {
    const angle = topic.angles[body.sectionIndex];
    if (!angle) return json({ error: "unknown angle" }, 400);
    system = systemPrompt(lang, subject.name);
    user = planPrompt({ lang, subject, topic, angle, mode: subject.mode });
  } else if (kind === "closing") {
    system = systemPrompt(lang, subject.name);
    user = closingPrompt({ lang, subject, topic, mode: subject.mode });
  } else {
    return json({ error: "unknown kind" }, 400);
  }

  const brief = (BRIEFS[subjectKey] || [])[body.topicIndex] || "";
  if (brief) {
    system +=
      lang === "en"
        ? `\n\nThis topic's content plan (follow it strictly, and do not add facts it does not allow):\n${brief}`
        : `\n\nخطة محتوى هذا الموضوع (التزم بها حرفيًا، ولا تضف معلومات خارجها):\n${brief}`;
  }

  if (subjectKey === "math" && lang !== "en") {
    system += "\n\nفي أجزاء الرياضيات: اكتب القانون أو المعادلة بالرموز في سطر مستقل، ثم سطرًا يشرح معنى كل رمز بكلام بسيط، ثم طبّق على مثال محلول بخطوات مرقّمة. والرموز تكون بسيطة ومكتوبة كما هي في الكتاب (مثل y = a(1 - r)^t).";
  }

  const cacheKey = `c13:${subjectKey}:${body.topicIndex}:${kind}:${body.sectionIndex ?? "-"}:${lang}:${teamSize}`;
  {
    const hit = await cGet(cacheKey);
    // الكاش ممكن يكون فيه نص قديم عامي، فبنتأكد من اللغة قبل ما نرجّعه
    if (hit && (lang !== "ar" || !colloquialHits(hit).length)) {
      return json({ text: hit, cached: true, sources: [], remaining: gate.remaining });
    }
  }

  const out = await callGemini(env, system, user);
  if (!out.ok) return json({ error: "model", message: out.error }, 502);

  let text = cleanText(out.text);

  // بوابة اللغة: النص لازم يطلع بالفصحى، ولو فيه كلام عامي بنعيد التوليد
  let langInfo = { hits: [], passes: 0 };
  // خطة الطالب نص قصير منظّم، فمش محتاجة نداء تصحيح فصحى منفصل
  if (lang === "ar" && kind !== "plan") {
    const r = await enforceFusha(env, system, user, text);
    text = r.text;
    langInfo = { hits: r.hits, passes: r.passes };
  }

  // لو الجزء طلع أقصر من المطلوب، بنكمل بنداءات إضافية بدل ما البحث كله يطلع قصير
  if (kind === "section" && wordCount(text) < words[0] * 0.9) {
    for (let pass = 0; pass < 1 && wordCount(text) < words[0] * 0.9; pass++) {
      const have = wordCount(text);
      const need = Math.max(250, words[0] - have + 60);
      const heads = (text.match(/^##\s+.+$/gm) || []).map((h) => h.replace(/^##\s+/, "")).join(" / ");
      const more = await callGemini(
        env,
        system,
        lang === "en"
          ? `Continue the same part. You wrote ${have} words and need about ${need} more.
Rules for this continuation: add 2-3 NEW subheadings starting with "## " that are completely different from these existing ones (${heads}). Do not repeat any idea already written, do not summarise, do not write a conclusion, and do not start with "In conclusion" or "Finally". Only new detail, new examples and new analysis.
The text ends with:\n${text.slice(-1000)}`
          : `أكمل الجزء نفسه. لقد كتبت ${have} كلمة وتحتاج نحو ${need} كلمة أخرى.
قواعد الإكمال: أضف ٢-٣ عناوين فرعية جديدة تبدأ بـ "## " ومختلفة تمامًا عن العناوين الموجودة (${heads}). ممنوع تكرار أي فكرة مكتوبة، وممنوع كتابة خلاصة أو خاتمة، وممنوع البدء بـ "خلاصة القول" أو "في النهاية". معلومات جديدة وأمثلة وتحليل فقط، وبالفصحى.
آخر ما كتبته:\n${text.slice(-1000)}`
      );
      if (!more.ok || !more.text) break;
      const add = cleanText(more.text);
      if (wordCount(add) < 80) break;
      // الإضافة لازم تكون بالفصحى كمان، وإلا منضيفهاش
      if (lang === "ar" && colloquialHits(add).length) continue;
      text = dedupeSections(text + "\n\n" + add);
    }
  }

  const fit = (t) => {
    if (kind === "section") return dropTrailingHeading(trimWords(dedupeSections(t), hardCap));
    if (kind === "intro") return trimWords(t, 620);
    if (kind === "closing") return trimWords(t, 470);
    return t;
  };
  text = fit(text);

  if (text && text.length > 200) await cPut(cacheKey, text, 259200);

  return json({
    text,
    sources: sources.map((s, i) => ({ n: i + 1, title: s.title, url: s.url })),
    model: out.model,
    lang: langInfo,
    remaining: gate.remaining
  });
}

/* --------------------------- language gate --------------------------- */

// بيعيد توليد الجزء لو طلع فيه كلام عامي، وبيسجّل النتيجة عشان نعرف معدل الفشل
async function enforceFusha(env, system, user, text) {
  let cur = text;
  let hits = colloquialHits(cur);
  if (!hits.length) {
    await langStat(env, "ok");
    return { text: cur, hits: [], passes: 0 };
  }
  let passes = 0;
  for (let i = 0; i < 1 && hits.length; i++) {
    const strict =
      `\n\nتنبيه إلزامي: النص السابق خرج فيه كلام عامي (${hits.slice(0, 10).join("، ")}). ` +
      `أعد كتابة الجزء كاملًا بالفصحى المدرسية فقط، بنفس العناوين وبنفس الطول تقريبًا، ` +
      `دون أي كلمة عامية، ودون أي كلام عن التعديل أو عن نفسك.`;
    const retry = await callGemini(env, system + strict, user);
    passes++;
    if (!retry.ok || !retry.text) break;
    const cand = cleanText(retry.text);
    if (wordCount(cand) < 120) break;
    cur = cand;
    hits = colloquialHits(cur);
  }
  await langStat(env, hits.length ? "fail" : "retry_ok");
  return { text: cur, hits, passes };
}

async function langStat(env, key) {
  const day = new Date().toISOString().slice(0, 10);
  try { console.log(JSON.stringify({ ev: "lang", day, key })); } catch {}
  await cCount(`lng:${key}:${day}`, 1209600);
}

// فحص أخير قبل بناء الملف: لو النص اللي وصل للملف فيه عامية، بنسجّلها
function collectLangHits(data) {
  const bits = [];
  const push = (t) => { if (typeof t === "string" && t) bits.push(...colloquialHits(t)); };
  push(data.intro);
  push(data.closing);
  (data.sections || []).forEach((sec) => push(typeof sec === "string" ? sec : sec && sec.text));
  return [...new Set(bits)];
}

/* --------------------------- word budget --------------------------- */

// بيشيل أي قسم عنوانه متكرر (بيحصل لما الموديل يكرر عنوان في الإكمال)
function dedupeSections(text) {
  const parts = String(text || "").split(/\n(?=##\s)/);
  const seen = new Set();
  const out = [];
  for (const p of parts) {
    const m = p.match(/^##\s+(.+)$/m);
    if (m) {
      const key = m[1].replace(/[\s\u064b-\u0652؟?.,،]/g, "");
      if (seen.has(key)) {
        // عنوان مكرر: منرميش المحتوى، بنشيل سطر العنوان بس
        const body = p.replace(/^##\s+.+$/m, "").trim();
        if (body) out.push(body);
        continue;
      }
      seen.add(key);
    }
    out.push(p.trim());
  }
  return out.join("\n\n");
}

// تنظيف: بيشيل أي حروف غريبة (صيني، روسي...) أو رموز غلط دخلت وسط النص العربي
function cleanText(t) {
  let s = String(t || "");
  s = s.replace(/[\u3000-\u9fff\uac00-\ud7af\u0400-\u04ff\u0e00-\u0e7f]/g, "");
  s = s.replace(/[\u200b-\u200f\u202a-\u202e\ufeff]/g, "");
  s = s.replace(/[ \t]{2,}/g, " ");
  s = s.replace(/\n{3,}/g, "\n\n");
  return s.trim();
}

// لو آخر سطر في الجزء عنوان من غير أي محتوى تحته (بيحصل لما نقص الطول)، بنشيله
function dropTrailingHeading(t) {
  let s = String(t || "").trim();
  for (let i = 0; i < 3; i++) {
    const lines = s.split("\n");
    const last = (lines[lines.length - 1] || "").trim();
    if (/^#{1,3}\s+\S/.test(last)) {
      lines.pop();
      s = lines.join("\n").trim();
    } else break;
  }
  return s;
}

function wordCount(t) {
  return String(t || "").split(/\s+/).filter(Boolean).length;
}

// لو الموديل عدّى السقف، نقص عند آخر فقرة كاملة قبل السقف (بنحافظ على البنية)
function trimWords(text, cap) {
  const t = String(text || "").trim();
  if (wordCount(t) <= cap) return t;
  const paras = t.split(/\n{2,}/);
  let out = [];
  let n = 0;
  for (const para of paras) {
    const w = wordCount(para);
    if (n + w > cap) break;
    out.push(para);
    n += w;
  }
  if (!out.length) {
    const words = t.split(/\s+/);
    return words.slice(0, cap).join(" ").replace(/[،,؛;:]?\s*$/, ".") ;
  }
  return out.join("\n\n");
}

/* ----------------------------- rate limit ----------------------------- */

async function checkLimit(env, ip) {
  const day = new Date().toISOString().slice(0, 10);
  const ipKey = `ip:${ip}:${day}`;
  const gKey = `g:${day}`;
  // العدادات على Cache API مش KV: KV المجاني ١٠٠٠ كتابة في اليوم بس،
  // وكل جزء كان بيكتب مفتاحين، فالرصيد كان بيخلص والطلبات كلها بتقف بخطأ ٥٠٠.
  try {
    const [ipVal, gVal] = await Promise.all([cGet(ipKey), cGet(gKey)]);
    const ipCount = Number(ipVal || 0);
    const gCount = Number(gVal || 0);
    if (ipCount >= LIMITS.perIpPerDay) {
      return { ok: false, message: "وصلت للحد اليومي من التوليد على نفس الجهاز. جرّب تاني بكرة." };
    }
    if (gCount >= LIMITS.globalPerDay) {
      return { ok: false, message: "الموقع وصل للحد اليومي الكلي. جرّب تاني بكرة." };
    }
    await Promise.all([
      cPut(ipKey, String(ipCount + 1), 90000),
      cPut(gKey, String(gCount + 1), 90000)
    ]);
    return { ok: true, remaining: LIMITS.perIpPerDay - ipCount - 1 };
  } catch {
    return { ok: true, remaining: null };
  }
}

/* --------------------------- wikipedia sources --------------------------- */

async function wikiSources(query, lang) {
  const host = lang === "en" ? "en.wikipedia.org" : "ar.wikipedia.org";
  const raw = String(query || "").replace(/[?؟.:،,()\[\]"']/g, " ").trim();
  const stop = new Set([
    "في","من","على","عن","إلى","الى","التي","الذي","هو","هي","مع","بين","خلال","هذا","هذه","ثم","أو","او","و","ما","لم","لا","قد","كل","بعد","قبل","عند","حول","تحت","فوق","the","of","and","a","an","to","in","on","for","how","what","why","which"
  ]);
  const keywords = raw
    .split(/\s+/)
    .filter((w) => w.length > 2 && !stop.has(w))
    .slice(0, 5)
    .join(" ");
  const candidates = [...new Set([raw.slice(0, 90), keywords, raw.split(/[:：]/)[0].slice(0, 60)].filter(Boolean))];

  const hosts = [host, lang === "en" ? "ar.wikipedia.org" : "en.wikipedia.org"];
  const out = [];

  for (const h of hosts) {
    for (const q of candidates) {
      if (out.length >= 3) break;
      try {
        const sUrl =
          `https://${h}/w/api.php?action=query&format=json&list=search&srlimit=3` +
          `&srsearch=${encodeURIComponent(q)}`;
        const sRes = await fetch(sUrl, { headers: { "user-agent": "school-research-generator/1.0" } });
        const sJson = await sRes.json();
        const hits = (sJson.query && sJson.query.search) || [];
        const titles = hits.map((x) => x.title).filter((t) => !out.some((o) => o.title === t)).slice(0, 3);
        if (!titles.length) continue;
        const eUrl =
          `https://${h}/w/api.php?action=query&format=json&prop=extracts&explaintext=1&exchars=1400` +
          `&titles=${encodeURIComponent(titles.join("|"))}`;
        const eRes = await fetch(eUrl, { headers: { "user-agent": "school-research-generator/1.0" } });
        const eJson = await eRes.json();
        const pages = Object.values((eJson.query && eJson.query.pages) || {});
        const kw = (keywords || raw).split(/\s+/).filter((w) => w.length > 3);
        pages
          .filter((p) => p.extract && p.extract.length > 200)
          .filter((p) => {
            const hay = (p.title + " " + p.extract).toLowerCase();
            const hits = kw.filter((w) => hay.includes(w.toLowerCase())).length;
            return hits >= Math.min(2, kw.length);
          })
          .forEach((p) => {
            if (out.length >= 3) return;
            if (out.some((o) => o.url.endsWith(encodeURIComponent(p.title.replace(/ /g, "_"))))) return;
            out.push({
              title: p.title,
              url: `https://${h}/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
              extract: p.extract.slice(0, 1400)
            });
          });
      } catch {}
    }
    if (out.length >= 2) break;
  }
  return out.slice(0, 3);
}

/* ------------------------------- prompts ------------------------------- */

function systemPrompt(lang, subjectName) {
  if (lang === "en") {
    return `You are a Year 12 student in Egypt's new Baccalaureate system, writing one part of a group research project for the subject "${subjectName}".
Write the way a real student writes their own project, not like a textbook:
- Short sentences, 8 to 18 words. Any sentence over 25 words counts as a mistake.
- Simple everyday words. Use "we" or "students" where it fits.
- Explain an idea with an example from daily life or from the lesson, not with a memorised definition.
- Never use these openers or fillers: "In conclusion", "It is worth noting", "It is important to note", "Undoubtedly", "plays a vital role", "poses a significant challenge", "in today's rapidly changing world", "furthermore", "moreover".
- Never start two parts with the same opening sentence, and never say the same idea twice in different words.
- Length is part of the task: reach the word count in the instructions. If your ideas run out, add detail, examples and analysis, not repetition.
- Write in English only, with no stray characters or words from other languages.
- Never mention AI, never describe yourself as a model, never write meta commentary about the task.
- Never cite a source, link, statistic, date or name that is not in the curriculum. If you are unsure about a fact, keep it general without a number.
Bad style: "The Arabic language is one of the most important elements of identity, and it undoubtedly faces major challenges in today's rapidly changing world."
Good style: "When we sit with our friends, a lot of our words are English. That does not mean we left Arabic behind. It means the language is changing with us."`;
  }
  return `أنت طالب في الصف الثاني الثانوي (نظام البكالوريا) في مصر، وتكتب جزءًا من مشروع بحثي جماعي في مادة ${subjectName}.
اكتب بأسلوب طالب مجتهد يكتب بحثه بنفسه، لا بأسلوب كتاب مدرسي:
- جمل قصيرة، من ٨ إلى ١٨ كلمة. وأي جملة تتجاوز ٢٥ كلمة تُعدّ خطأ.
- اكتب بالفصحى المدرسية السليمة فقط. اللهجة العامية ممنوعة في كل جملة، وممنوع استخدام هذه الكلمات أو أي صيغة منها: ده، دي، دول، إحنا، اللي، مش، كده، بكده، كويس، عشان، بتاع، حاجة، برضه، خلاص، زي، يعني، كتير، شوية، دلوقتي، إزاي، ليه، أوي، خالص، بقى، لسه، مفيش.
- استخدم «نحن» أو «الطالب» أو «الفريق» بحسب موضعك في البحث، ولا تستخدم صيغة المتكلم العامية.
- اشرح الفكرة بمثال من الحياة اليومية أو من الدرس، لا بتعريف محفوظ.
- ممنوع العبارات الآتية نهائيًا: "في ختام هذا البحث"، "من الجدير بالذكر"، "تجدر الإشارة"، "لا شك أن"، "مما لا يخفى"، "يُعدّ من أهم"، "في ظل التطور التكنولوجي المتسارع"، "لا سيما"، "وعليه فإن"، "ومن هذا المنطلق"، "يلعب دورًا محوريًا"، "يشكّل تحديًا كبيرًا"، "بشكل ملحوظ".
- لا تبدأ أكثر من جزء بالجملة الافتتاحية نفسها، ولا تعِد الفكرة نفسها بصيغتين.
- الطول جزء من المطلوب: يجب الوصول إلى عدد الكلمات المذكور في التعليمات. وإذا نفدت الأفكار، أضف تفاصيل وأمثلة وتحليلًا، لا كلامًا مكررًا.
- اكتب بالعربية فقط. ممنوع أي حرف أو كلمة من لغة أخرى داخل الكلام العربي، وممنوع أي رموز غريبة.
- ممنوع ذكر الذكاء الاصطناعي، أو الكلام عن نفسك كموديل، أو التعليق على المهمة.
- ممنوع أي مرجع أو رابط أو اسم مصدر أو رقم أو إحصاء أو تاريخ غير موجود في المقرر. وإذا لم تكن متأكدًا من معلومة، فاكتبها بصيغة عامة دون رقم.
مثال لأسلوب مرفوض: "تُعدّ اللغة العربية من أهم مقومات الهوية، ولا شك أنها تواجه تحديات كبيرة في ظل التطور التكنولوجي المتسارع."
مثال للأسلوب المطلوب: "يجلس الطالب مع أصدقائه فيجد في حديثهم كلمات إنجليزية كثيرة. هذا لا يعني أنهم تركوا العربية، بل يعني أن اللغة تتغير معهم."`;
}

function sourcesBlock(sources, lang) {
  if (!sources.length) return lang === "en" ? "(no external sources found)" : "(لا توجد مصادر خارجية متاحة)";
  return sources
    .map((s, i) => `[${i + 1}] ${s.title} — ${s.url}\n${s.extract}`)
    .join("\n\n");
}

function sectionPrompt({ lang, subject, topic, angle, sources, note, words, mode }) {
  const isQ = mode !== "parts";
  const [min, max] = words || [800, 1000];
  if (lang === "en") {
    return `Topic of the project: "${topic.title}"
Main research question: "${topic.question}"
${isQ ? `Your sub-question (the part you are writing alone): "${angle}"` : `The part of the research problem you are writing about: "${angle}"`}
${note ? `Angle structure requested by the teacher: ${note}` : ""}

Write your part now: ${min}-${max} words and never more than ${max}, divided by 3-4 short subheadings starting with "## ".
Open with a paragraph that states the sub-question in your own words, then develop the analysis, then close with a short paragraph of what you concluded.
Do not repeat the project title or your name; start straight with the content.

`;
  }
  return `موضوع المشروع: "${topic.title}"
السؤال البحثي الرئيسي: "${topic.question}"
${isQ ? `سؤالك الفرعي (الجزء الذي تكتبه وحدك): "${angle}"` : `الجزء الذي أنت مسؤول عنه من المشكلة البحثية: "${angle}"`}
${note ? `المطلوب في زاوية البحث حسب تعليمات المعلم: ${note}` : ""}

${isQ ? "" : "اكتب عن هذا الجانب من المشكلة كبحث فردي، من غير أن تحوّله إلى سؤال. "}اكتب جزءك الآن كبحث فردي: من ${min} إلى ${max} كلمة، ولا تتجاوز ${max} كلمة نهائيًا (هذا العدد مهم جدًا لأن مجموع البحث كله يجب أن يبقى تحت ٥٠٠٠ كلمة)، مقسمًا على ٣ أو ٤ عناوين فرعية قصيرة تبدأ بـ "## ".
ابدأ بفقرة تعيد صياغة سؤالك الفرعي بكلماتك، ثم اعرض المعلومات والتحليل، واختم بفقرة قصيرة فيها خلاصة ما وصلت إليه.
لا تكرر عنوان المشروع ولا اسمك، وابدأ بالمحتوى مباشرة، وبالفصحى فقط.`;
}

function introPrompt({ lang, subject, topic, sources, mode }) {
  const isQ = mode !== "parts";
  if (lang === "en") {
    return `Project topic: "${topic.title}"
Main research question: "${topic.question}"

Write two parts, each starting with a "## " heading:
## Group name
One line only: a short Arabic-style team name inspired by the topic (for example "فريق هويتنا الرقمية"), nothing else.
## Reasons for choosing the topic
Five numbered reasons, each 1-2 sentences, written from the team's point of view ("we chose...").
## Curriculum link and learning outcomes
Five numbered points describing what the team will practise from the subject curriculum.
## Introduction
300-380 words introducing the topic, why it matters now, and how the team divided the work between ${isQ ? "the five sub-questions" : "five parts of the research problem"}.

`;
  }
  return `موضوع المشروع: "${topic.title}"
السؤال البحثي الرئيسي: "${topic.question}"

اكتب ثلاثة أجزاء، كل جزء يبدأ بعنوان "## ":
## اسم المجموعة
سطر واحد فقط: اسم فريق قصير مستوحى من الموضوع (مثل "فريق هويتنا الرقمية")، دون أي كلام آخر.
## أسباب اختيار الموضوع
خمسة أسباب مرقّمة، كل سبب جملة أو جملتان، مكتوبة بلسان الفريق ("اخترنا الموضوع لأنه...").
## صلة المشروع بالمقرر الدراسي ونواتج التعلم
خمس نقاط مرقّمة توضح المهارات والنواتج من مقرر المادة التي سيتدرب عليها الفريق.
## المقدمة
من ٣٠٠ إلى ٣٨٠ كلمة تعرّف بالموضوع، وتبيّن أهميته الآن، وكيف قسّم الفريق العمل على ${isQ ? "الأسئلة الفرعية" : "خمسة أجزاء من المشكلة البحثية"}.`;
}

function planPrompt({ lang, subject, topic, angle, mode }) {
  const isQ = mode !== "parts";
  if (lang === "en") {
    return `Project topic: "${topic.title}"
Main research question: "${topic.question}"
${isQ ? `The student's sub-question: "${angle}"` : `The part of the research problem the student covers: "${angle}"`}

Write exactly five lines, each starting with the label shown, in English, short and concrete (max 18 words each). No extra text:
Tools: <which research tool the student will use: questionnaire / interviews / document analysis / lab experiment / data analysis / observation>
Why these tools: <one sentence why this tool fits this part>
Sample or time period: <the sample or the time period>
Primary sources: <2-3 concrete sources the student will use>
Possible challenges: <one or two realistic challenges>`;
  }
  return `موضوع المشروع: "${topic.title}"
السؤال البحثي الرئيسي: "${topic.question}"
${isQ ? `السؤال الفرعي للطالب: "${angle}"` : `الجزء الذي يغطيه الطالب من المشكلة: "${angle}"`}

اكتب خمسة سطور فقط، كل سطر يبدأ بالعنوان المكتوب، بالعربية الفصحى وبصيغة محددة (كل سطر ١٨ كلمة كحد أقصى)، دون أي كلام إضافي:
الأدوات: <أداة البحث التي سيستخدمها الطالب: استبيان / مقابلات / تحليل وثائق ونصوص / تجربة معملية / تحليل بيانات / ملاحظة>
مبررات اختيار الأدوات: <جملة واحدة توضح لماذا تناسب الأداة هذا الجزء>
العينة أو الفترة الزمنية: <العينة أو الفترة الزمنية>
المصادر الأولية المقترحة: <٢-٣ مصادر محددة>
التحديات المحتملة: <تحدٍّ أو تحديان واقعيان>`;
}

function closingPrompt({ lang, subject, topic, mode }) {
  const isQ = mode !== "parts";
  const angles = topic.angles.map((a, i) => `${i + 1}. ${a}`).join("\n");
  if (lang === "en") {
    return `Project topic: "${topic.title}"
Main research question: "${topic.question}"
${isQ ? "The five sub-questions the team answered:" : "The five parts of the research problem the team covered:"}
${angles}

Write three parts, each starting with a "## " heading, 350-420 words in total:
## Results
Six sentences summarising what the team found across ${isQ ? "the sub-questions" : "the five parts"}. No new facts, only conclusions.
## Conclusion
One short paragraph that answers the main research question directly.
## Recommendations
Five numbered practical recommendations, each 1-2 sentences, addressed to the school, students or families.`;
  }
  return `موضوع المشروع: "${topic.title}"
السؤال البحثي الرئيسي: "${topic.question}"
${isQ ? "الأسئلة الفرعية التي أجاب عنها الفريق:" : "الأجزاء الخمسة من المشكلة البحثية التي غطاها الفريق:"}
${angles}

اكتب ثلاثة أجزاء، كل جزء يبدأ بعنوان "## "، والمجموع من ٣٥٠ إلى ٤٢٠ كلمة:
## النتائج
ست جمل تلخّص ما وصل إليه الفريق في ${isQ ? "الأسئلة الفرعية" : "الأجزاء الخمسة"}. دون معلومات جديدة، نتائج فقط.
## الخاتمة
فقرة قصيرة تجيب عن السؤال البحثي الرئيسي إجابة مباشرة.
## التوصيات
خمس توصيات عملية مرقّمة، كل واحدة جملة أو جملتان، موجهة إلى المدرسة أو الطلاب أو الأسرة.`;
}

/* ------------------------------- gemini ------------------------------- */

async function callGemini(env, system, user) {
  const key = env.GEMINI_API_KEY;
  if (!key) return { ok: false, error: "GEMINI_API_KEY غير مضبوط" };

  let lastError = "";
  for (const model of MODELS) {
    let attempts = 0;
    while (attempts < 2) {
      attempts++;
      try {
        const res = await fetch(`${API_BASE}/${model}:generateContent`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-goog-api-key": key },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents: [{ role: "user", parts: [{ text: user }] }],
            generationConfig: { temperature: 0.9, maxOutputTokens: 8192 }
          })
        });
        if (res.status === 429 || res.status === 503) {
          lastError = `${model}: HTTP ${res.status}`;
          await sleep(1200);
          continue;
        }
        if (!res.ok) {
          const t = await res.text();
          lastError = `${model}: ${res.status} ${t.slice(0, 200)}`;
          break;
        }
        const data = await res.json();
        const cand = (data.candidates || [])[0];
        const text = ((cand && cand.content && cand.content.parts) || [])
          .map((p) => p.text || "")
          .join("")
          .trim();
        if (!text) {
          lastError = `${model}: empty`;
          break;
        }
        return { ok: true, text, model };
      } catch (e) {
        lastError = `${model}: ${String(e).slice(0, 160)}`;
        break;
      }
    }
  }
  return { ok: false, error: lastError || "all models failed" };
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

const NOTICE_DEFAULT = "المنصة بتتحدث دلوقتي — جرّب تحديث الصفحة بعد دقيقة";

// شريط التنبيه اللي بيظهر لكل الزوار وقت النشر/التحديث
async function readNotice(env) {
  let o = null;
  try {
    const raw = await env.RATE_KV.get("site_notice");
    o = raw ? JSON.parse(raw) : null;
  } catch (e) {
    o = null;
  }
  const text = (o && typeof o.text === "string" && o.text.trim()) || NOTICE_DEFAULT;
  const until = o && o.until ? Date.parse(o.until) : 0;
  const active = !!(o && o.active) && (!until || until > Date.now());
  return { active, text };
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" }
  });
}

// رد بيتخزن في المتصفح — للكتالوج اللي مش بيتغير كتير
function jsonCached(obj, cc) {
  return new Response(JSON.stringify(obj), {
    status: 200,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": cc }
  });
}
