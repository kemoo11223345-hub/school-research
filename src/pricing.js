/* أسعار المنصة — كل الأرقام هنا وبس. غيّر الرقم هنا وبينزل على الموقع كله. */

// سعر البحث الواحد
export const DEFAULT_PRICE = 50;

// باقة الأربع مواد (نفس رقم الدفع)
export const BUNDLE = { enabled: true, amount: 160, count: 4, gens: 12 };

// سعر الطلب حسب عدد المواد المختارة (1 لـ4) — الرقم الوحيد لكل عدد
// مؤكد من كريم: مادة 50، اتنين 100، تلاتة 150، أربعة 160
export const PRICE_BY_COUNT = { 1: 50, 2: 100, 3: 150, 4: 160 };

// السعر النهائي لأي عدد مواد
export function priceForCount(n) {
  const c = Number(n) || 0;
  if (c === BUNDLE.count && BUNDLE.enabled) return BUNDLE.amount;
  return PRICE_BY_COUNT[c] != null ? PRICE_BY_COUNT[c] : c * DEFAULT_PRICE;
}
