/* كاش وعدّادات على Cache API بدل KV
   KV في الخطة المجانية مسموح له ١٠٠٠ كتابة في اليوم بس، وكل بحث كان بيكتب
   ٦-٩ أجزاء في الكاش + عدّادات، فالكتابات بتخلص بسرعة والطلبات بتقف.
   Cache API مجاني ومش بيتحسب عليه كتابات، وده كفاية للكاش والعدّادات التقديرية. */

const BASE = "https://ba7h.internal/";

function ok() {
  try { return typeof caches !== "undefined" && !!caches.default; } catch { return false; }
}

function req(key) {
  return new Request(BASE + encodeURIComponent(key));
}

export async function cGet(key) {
  if (!ok()) return null;
  try {
    const r = await caches.default.match(req(key));
    return r ? await r.text() : null;
  } catch { return null; }
}

export async function cPut(key, text, ttlSec = 259200) {
  if (!ok()) return;
  try {
    await caches.default.put(
      req(key),
      new Response(text, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": `max-age=${ttlSec}` } })
    );
  } catch {}
}

/** عدّاد بسيط (تقريبي): بيقرأ، يزوّد واحد، يكتب */
export async function cCount(key, ttlSec = 90000) {
  const n = Number((await cGet(key)) || 0) + 1;
  await cPut(key, String(n), ttlSec);
  return n;
}
