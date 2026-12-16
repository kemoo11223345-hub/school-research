// تشكيل الحروف العربية + ترتيب الاتجاه (bidi) من غير أي مكتبة خارجية.
import bidiFactory from "bidi-js";

const bidi = bidiFactory();

// [isolated, final, initial, medial] — 0 معناها الشكل مش موجود
const FORMS = {
  "\u0621": [0xfe80, 0, 0, 0],
  "\u0622": [0xfe81, 0xfe82, 0, 0],
  "\u0623": [0xfe83, 0xfe84, 0, 0],
  "\u0624": [0xfe85, 0xfe86, 0, 0],
  "\u0625": [0xfe87, 0xfe88, 0, 0],
  "\u0626": [0xfe89, 0xfe8a, 0xfe8b, 0xfe8c],
  "\u0627": [0xfe8d, 0xfe8e, 0, 0],
  "\u0628": [0xfe8f, 0xfe90, 0xfe91, 0xfe92],
  "\u0629": [0xfe93, 0xfe94, 0, 0],
  "\u062a": [0xfe95, 0xfe96, 0xfe97, 0xfe98],
  "\u062b": [0xfe99, 0xfe9a, 0xfe9b, 0xfe9c],
  "\u062c": [0xfe9d, 0xfe9e, 0xfe9f, 0xfea0],
  "\u062d": [0xfea1, 0xfea2, 0xfea3, 0xfea4],
  "\u062e": [0xfea5, 0xfea6, 0xfea7, 0xfea8],
  "\u062f": [0xfea9, 0xfeaa, 0, 0],
  "\u0630": [0xfeab, 0xfeac, 0, 0],
  "\u0631": [0xfead, 0xfeae, 0, 0],
  "\u0632": [0xfeaf, 0xfeb0, 0, 0],
  "\u0633": [0xfeb1, 0xfeb2, 0xfeb3, 0xfeb4],
  "\u0634": [0xfeb5, 0xfeb6, 0xfeb7, 0xfeb8],
  "\u0635": [0xfeb9, 0xfeba, 0xfebb, 0xfebc],
  "\u0636": [0xfebd, 0xfebe, 0xfebf, 0xfec0],
  "\u0637": [0xfec1, 0xfec2, 0xfec3, 0xfec4],
  "\u0638": [0xfec5, 0xfec6, 0xfec7, 0xfec8],
  "\u0639": [0xfec9, 0xfeca, 0xfecb, 0xfecc],
  "\u063a": [0xfecd, 0xfece, 0xfecf, 0xfed0],
  "\u0641": [0xfed1, 0xfed2, 0xfed3, 0xfed4],
  "\u0642": [0xfed5, 0xfed6, 0xfed7, 0xfed8],
  "\u0643": [0xfed9, 0xfeda, 0xfedb, 0xfedc],
  "\u0644": [0xfedd, 0xfede, 0xfedf, 0xfee0],
  "\u0645": [0xfee1, 0xfee2, 0xfee3, 0xfee4],
  "\u0646": [0xfee5, 0xfee6, 0xfee7, 0xfee8],
  "\u0647": [0xfee9, 0xfeea, 0xfeeb, 0xfeec],
  "\u0648": [0xfeed, 0xfeee, 0, 0],
  "\u0649": [0xfeef, 0xfef0, 0, 0],
  "\u064a": [0xfef1, 0xfef2, 0xfef3, 0xfef4]
};

const LIGATURES = {
  "\u0622": [0xfef5, 0xfef6],
  "\u0623": [0xfef7, 0xfef8],
  "\u0625": [0xfef9, 0xfefa],
  "\u0627": [0xfefb, 0xfefc]
};

const MIRROR = { "(": ")", ")": "(", "[": "]", "]": "[", "{": "}", "}": "{", "<": ">", ">": "<" };

function isArabicLetter(ch) {
  const c = ch.codePointAt(0);
  return (c >= 0x0621 && c <= 0x064a) || (c >= 0x066e && c <= 0x06d3) || (c >= 0x06fa && c <= 0x06ff);
}

function isMark(c) {
  return (c >= 0x064b && c <= 0x065f) || c === 0x0670 || (c >= 0x06d6 && c <= 0x06ed);
}

function joinsForward(ch) {
  const c = ch.codePointAt(0);
  if (c === 0x0640) return true; // تطويل
  const f = FORMS[ch];
  return !!(f && f[2]);
}

function nearestLetter(arr, i, step) {
  for (let j = i; j >= 0 && j < arr.length; j += step) {
    const ch = arr[j];
    if (isArabicLetter(ch)) return ch;
    if (!isMark(ch.codePointAt(0)) && ch !== "\u0640") return null;
  }
  return null;
}

export function shapeArabic(text) {
  const chars = [];
  for (const ch of String(text)) {
    if (isMark(ch.codePointAt(0))) continue;
    chars.push(ch);
  }
  const out = [];
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    const cp = ch.codePointAt(0);
    if (cp === 0x0640) { out.push(ch); continue; }
    if (!isArabicLetter(ch)) { out.push(ch); continue; }

    if (cp === 0x0644 && i + 1 < chars.length) {
      const lig = LIGATURES[chars[i + 1]];
      if (lig) {
        const prev = nearestLetter(chars, i - 1, -1);
        const joins = prev && joinsForward(prev);
        out.push(String.fromCodePoint(joins ? lig[1] : lig[0]));
        i++;
        continue;
      }
    }

    const f = FORMS[ch];
    if (!f) { out.push(ch); continue; }
    const prev = nearestLetter(chars, i - 1, -1);
    const next = nearestLetter(chars, i + 1, 1);
    const canPrev = !!prev && joinsForward(prev);
    const dual = !!f[2];
    let form;
    if (canPrev && dual && next) form = f[3] || f[2];
    else if (canPrev && f[1]) form = f[1];
    else if (dual && next) form = f[2] || f[0];
    else form = 0; // الشكل المنفصل = الحرف نفسه (الخط مفيهوش أشكال منفصلة)
    out.push(form ? String.fromCodePoint(form) : ch);
  }
  return out.join("");
}

/** نص جاهز للرسم: تشكيل + ترتيب بصري (من غير ما نلمس الأرقام والكلمات اللاتينية) */
const LTR_CH = /[0-9A-Za-z\u0660-\u0669\u06F0-\u06F9]/;
const LTR_JOIN = /[0-9A-Za-z\u0660-\u0669\u06F0-\u06F9.\/:%,+\-\u2013]/;

export function toVisual(text, rtl = true) {
  const s = String(text || "").replace(/([0-9])\u066B(?=[0-9])/g, "$1.");
  if (!rtl) return s;
  const shaped = Array.from(shapeArabic(s));
  // نقسم لمقاطع: مقطع لاتيني/أرقام كامل (بيفضل بترتيبه) أو حرف واحد
  const tokens = [];
  let i = 0;
  while (i < shaped.length) {
    const ch = shaped[i];
    if (!LTR_CH.test(ch)) { tokens.push(ch); i++; continue; }
    let j = i;
    while (j + 1 < shaped.length) {
      const nx = shaped[j + 1];
      if (LTR_JOIN.test(nx) && (LTR_CH.test(nx) || LTR_CH.test(shaped[j]))) { j++; continue; }
      if (nx === " " && j + 2 < shaped.length && LTR_CH.test(shaped[j + 2])) { j += 2; continue; }
      break;
    }
    while (j > i && !LTR_CH.test(shaped[j])) j--;
    tokens.push(shaped.slice(i, j + 1).join(""));
    i = j + 1;
  }
  // نعكس ترتيب المقاطع، والمقاطع اللاتينية تفضل زي ما هي
  const rev = tokens.reverse();
  const isArChar = (ch) => {
    const c = ch.codePointAt(0);
    return (c >= 0x0621 && c <= 0x064a) || (c >= 0x06fa && c <= 0x06ff) || (c >= 0xfe70 && c <= 0xfefc);
  };
  let out = "";
  for (let k = 0; k < rev.length; k++) {
    const t = rev[k];
    // حرف عربي ملزوق برقم أو كلمة لاتينية: نفصله بمسافة، عشان «و185» مايتقريش «185g»
    if (k > 0) {
      const a = LTR_CH.test(rev[k - 1][0]);
      const b = LTR_CH.test(t[0]);
      if (a !== b && ((a && isArChar(t)) || (b && isArChar(rev[k - 1])))) out += " ";
    }
    out += t.length > 1 || LTR_CH.test(t) ? t : (MIRROR[t] || t);
  }
  return out;
}
