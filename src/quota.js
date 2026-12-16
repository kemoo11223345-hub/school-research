/* عدّادات الحصة والتوليد — في Cache API (مش KV) */
import { cGet, cPut, cCount } from "./cacheapi.js";

export const LIMITS = {
  perIpPerDay: 300,
  globalPerDay: 900
};

export function todayKey() {
  return new Date().toISOString().slice(0, 10);
}

/** جزء اتسلّم من ملف منشور: مرة واحدة لكل (طلب + مادة + موضوع + نوع + رقم الجزء) في اليوم */
export async function countStoredPart(code, subjectKey, topicIndex, kind, sectionIndex) {
  const day = todayKey();
  const id = `sp:${day}:${String(code || "-")}:${subjectKey}:${Number(topicIndex) || 0}:${kind}:${sectionIndex == null ? "-" : sectionIndex}`;
  const seen = await cGet(id);
  if (seen) return;
  await cPut(id, "1", 90000);
  await cCount(`storedparts:${day}`, 90000);
}

/** نداء موديل احتياطي (موضوع مالوش ملف منشور) */
export async function bumpFallback() {
  await cCount(`fallback:${todayKey()}`, 90000);
}

export async function quotaToday() {
  const day = todayKey();
  const [stored, fallback] = await Promise.all([
    cGet(`storedparts:${day}`),
    cGet(`fallback:${day}`)
  ]);
  return {
    day,
    storedParts: Number(stored || 0),
    fallbackCalls: Number(fallback || 0),
    fallbackLimit: LIMITS.globalPerDay,
    perIpLimit: LIMITS.perIpPerDay
  };
}
