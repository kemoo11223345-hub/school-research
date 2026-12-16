// توليد ملف PDF للبحث على السيرفر: pdf-lib + خط Cairo + تشكيل عربي يدوي.
import { PDFDocument, rgb } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import { toVisual } from "./arabic.js";
import { defaultInstrument } from "./instrument.js";

const A4 = [595.28, 841.89];
// إحصاءات آخر ملف اتبني: بتستخدمها مراجعة الصفحات (فراغ آخر الصفحة، الجداول المقطوعة)
export const PDF_STATS = { current: null };
const M = { top: 92, bottom: 66, left: 46, right: 46 };
const C = {
  navy: rgb(0.06, 0.15, 0.27),
  teal: rgb(0.08, 0.72, 0.65),
  body: rgb(0.13, 0.18, 0.24),
  gray: rgb(0.42, 0.49, 0.57),
  light: rgb(0.85, 0.9, 0.94),
  band: rgb(0.94, 0.97, 0.99)
};


const HEAD_AR = ["أول دفعة لنظام البكالوريا المصرية – الصف الثاني", 'النشاط التعليمي "المشروع البحثي"', "وزارة التربية والتعليم والتعليم الفني"];
const HEAD_EN = ["First cohort of the Egyptian Baccalaureate – Grade 11", '"Research Project" learning activity', "Ministry of Education and Technical Education"];

async function loadFonts(env, url) {
  const paths = ["/fonts/cairo-400.ttf", "/fonts/cairo-700.ttf"];
  const bufs = await Promise.all(
    paths.map(async (p) => {
      const res = await env.ASSETS.fetch(new Request(new URL(p, url).toString()));
      if (!res.ok) throw new Error("font " + p);
      return new Uint8Array(await res.arrayBuffer());
    })
  );
  return bufs;
}

class Writer {
  constructor(pdf, fonts, rtl) {
    this.pdf = pdf;
    this.f = fonts;
    this.rtl = rtl;
    this.page = null;
    this.y = 0;
    this.pages = [];
    this.head = rtl ? HEAD_AR : HEAD_EN;
    this.width = A4[0] - M.left - M.right;
    // fix=true: رأس الجدول يتكرر + السطر ما يتكسرش + كتلة الطالب تفضل مع بعض
    this.fix = true;
    this.measuring = false;
    this._mbUsed = 0;
    this.stats = { tables: 0, tableBreaks: 0, headerRepeats: 0, breaksWithoutHeader: 0, blocks: 0, blockSplits: 0 };
  }
  paint(vis, x, y, size, font, color, rtlMode) {
    if (this.measuring) return;
    try {
      if (this.page && String(vis || "").trim()) {
        this.page.__hasBody = true;
        if (y > M.bottom) this.page.__minY = Math.min(this.page.__minY === undefined ? 1e9 : this.page.__minY, y);
      }
    } catch {}
    const rtlOn = rtlMode === undefined ? this.rtl : !!rtlMode;
    if (!rtlOn) {
      this.page.drawText(vis, { x, y, size, font, color });
      return;
    }
    const chars = Array.from(vis);
    if (chars.length < 2) {
      this.page.drawText(vis, { x, y, size, font, color });
      return;
    }
    const xs = [];
    let cx = x;
    for (const ch of chars) {
      let w = size * 0.5;
      try { w = font.widthOfTextAtSize(ch, size); } catch {}
      xs.push(cx);
      cx += w;
    }
    for (let i = chars.length - 1; i >= 0; i--) {
      this.page.drawText(chars[i], { x: xs[i], y, size, font, color });
    }
  }
  pick(size, bold) {
    return bold ? this.f.bold : this.f.regular;
  }
  // عرض النص بنفس الطريقة اللي بنرسم بيها (بعد التشكيل البصري)
  widthOf(text, size, bold) {
    const font = this.pick(size, bold);
    const vis = toVisual(String(text || ""), this.rtl);
    try { return font.widthOfTextAtSize(vis, size); } catch { return vis.length * size * 0.5; }
  }
  measure(text, size, bold) {
    const font = this.pick(size, bold);
    try { return font.widthOfTextAtSize(toVisual(text, this.rtl), size); }
    catch { return toVisual(text, this.rtl).length * size * 0.5; }
  }
  wrap(text, maxW, size, bold) {
    const rawWords = String(text || "").replace(/\s+/g, " ").trim().split(" ").filter(Boolean);
    const lines = [];
    const fits = (t) => this.measure(t, size, bold) <= maxW;
    // مجموعة جوه قوسين ما تتكسرش على سطرين لو طولها يسمح (المعادلات الطويلة)
    const words = [];
    for (let i = 0; i < rawWords.length; i++) {
      const w = rawWords[i];
      const op = (w.match(/\(/g) || []).length;
      const cl = (w.match(/\)/g) || []).length;
      if (op > cl) {
        let depth = op - cl, j = i + 1, group = w;
        while (j < rawWords.length && depth > 0) {
          const nx = rawWords[j];
          group += " " + nx;
          depth += (nx.match(/\(/g) || []).length - (nx.match(/\)/g) || []).length;
          j++;
        }
        if (depth === 0 && fits(group)) { words.push(group); i = j - 1; continue; }
      }
      words.push(w);
    }
    let cur = "";
    for (let w of words) {
      // كلمة أطول من الخانة: نقسمها بالحرف عشان ما تطلعش برا حد الجدول
      if (!fits(w)) {
        if (cur) { lines.push(cur); cur = ""; }
        while (w && !fits(w)) {
          let k = 1;
          while (k < w.length && fits(w.slice(0, k + 1))) k++;
          lines.push(w.slice(0, k));
          w = w.slice(k);
        }
        cur = w;
        continue;
      }
      const t = cur ? cur + " " + w : w;
      if (!cur || fits(t)) cur = t;
      else { lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [""];
  }
  // تقسيم نص لاتيني طويل (روابط) على سطور بالحرف، عشان ما يطلعش بره الهامش
  wrapRaw(text, maxW, size, bold) {
    const t = String(text || "").trim();
    if (!t) return [""];
    const out = [];
    let rest = t;
    while (rest) {
      if (this.measure(rest, size, bold) <= maxW) { out.push(rest); break; }
      let k = 1;
      while (k < rest.length && this.measure(rest.slice(0, k + 1), size, bold) <= maxW) k++;
      out.push(rest.slice(0, k));
      rest = rest.slice(k);
    }
    return out.length ? out : [""];
  }
  newPage() {
    // في وضع القياس مفيش صفحات بتتضاف: بنسجّل إن فيه قطع هنا ونكمل الحساب من أول الصفحة
    if (this.measuring) {
      this._mbBreaks = (this._mbBreaks || 0) + 1;
      this.y = A4[1] - M.top;
      return;
    }
    this.page = this.pdf.addPage(A4);
    this.pages.push(this.page);
    this.drawHead();
    this.y = A4[1] - M.top;
  }
  rect(o) { if (!this.measuring) this.page.drawRectangle(o); }
  line(o) { if (!this.measuring) this.page.drawLine(o); }
  // قياس ارتفاع كتلة كاملة من غير رسم: بيرجّع كام نقطة هتاخد (بما فيها أي قطع صفحات جواها)
  measureBlock(fn) {
    const saveY = this.y, savePage = this.page;
    const top = A4[1] - M.top;
    const usable = top - M.bottom;
    // بنقيس الكتلة كأنها بادئة من أول صفحة فاضية: ده ارتفاعها الحقيقي
    this.y = top;
    this.measuring = true;
    this._mbBreaks = 0;
    try { fn(); } finally { this.measuring = false; }
    const h = this._mbBreaks * usable + (top - this.y);
    this.y = saveY;
    this.page = savePage;
    return h;
  }
  drawHead() {
    const p = this.page;
    const size = 8.5;
    this.head.forEach((line, i) => {
      const w = this.measure(line, size, i === 2);
      this.paint(toVisual(line, this.rtl), (A4[0] - w) / 2, A4[1] - 34 - i * 13, size, this.pick(size, i === 2), i === 2 ? C.navy : C.gray);
    });
    p.drawLine({ start: { x: M.left, y: A4[1] - 76 }, end: { x: A4[0] - M.right, y: A4[1] - 76 }, thickness: 0.8, color: C.light });
  }
  finishFooters(label, bookStart) {
    const keep = this.page;
    const bs = Number.isInteger(bookStart) ? bookStart : 0;
    this.pages.forEach((p, i) => {
      this.page = p;
      // ترقيم واحد متصل على الملف كله: صفحة ٨ من ٢٤، مش بيبدأ من جديد مع كل جزء
      const n = i + 1;
      const tot = this.pages.length;
      const txt = this.rtl
        ? `صفحة ${n} من ${tot}`
        : `Page ${n} of ${tot}`;
      const size = 8.5;
      const w = this.measure(txt, size, false);
      this.paint(toVisual(txt, this.rtl), (A4[0] - w) / 2, 30, size, this.pick(size, false), C.gray);
      if (label) {
        const lw = this.measure(label, size, false);
        this.paint(toVisual(label, this.rtl), M.left + (this.width - lw) / 2, 44, size, this.pick(size, false), C.gray);
      }
      p.drawLine({ start: { x: M.left, y: 52 }, end: { x: A4[0] - M.right, y: 52 }, thickness: 0.6, color: C.light });
    });
    this.page = keep;
  }
  need(h) {
    if (this.y - h < M.bottom) this.newPage();
  }
  draw(text, opts = {}) {
    const { size = 11, bold = false, color = C.body, align = this.rtl ? "right" : "left", x, y } = opts;
    const font = this.pick(size, bold);
    const vis = toVisual(text, this.rtl);
    let w = 0;
    try { w = font.widthOfTextAtSize(vis, size); } catch { w = vis.length * size * 0.5; }
    let px = x;
    if (px === undefined) {
      if (align === "center") px = M.left + (this.width - w) / 2;
      else if (align === "right") px = A4[0] - M.right - w;
      else px = M.left;
    }
    this.paint(vis, px, y === undefined ? this.y : y, size, font, color);
    return w;
  }
  para(text, opts = {}) {
    const { size = 11, bold = false, color = C.body, lh = 1.55, indent = 0, gap = 5, align, raw = false, rtl: rtlOpt, hang = null, hangSide = "left" } = opts;
    // hang: رقم/علامة بتترسم لوحدها LTR في بداية السطر (شمال للسطر اللاتيني، يمين للسطر العربي)،
    // والنص بيبدأ بعدها في مساحة مستقلة عشان ما يتلخبطش معاها في ترتيب واحد
    const hangW = hang ? this.measure(hang + " ", size, bold) : 0;
    const padLeft = hang && hangSide === "left" ? hangW : 0;
    const padRight = hang && hangSide === "right" ? hangW : 0;
    const maxW = this.width - (indent + padLeft) - (indent + padRight);
    const isRtl = rtlOpt === undefined ? this.rtl : !!rtlOpt;
    const lines = raw ? this.wrapRaw(text, maxW, size, bold) : this.wrap(text, maxW, size, bold);
    const step = size * lh;
    const a = raw ? "left" : (align || (isRtl ? "right" : "left"));
    const vis = (line) => (raw ? line : toVisual(line, isRtl));
    let hangDrawn = false;
    const drawLine = (line) => {
      if (hang && !hangDrawn) {
        const hx = hangSide === "right"
          ? A4[0] - M.right - indent - this.measure(hang, size, bold)
          : M.left + indent;
        this.paint(hang, hx, this.y - size, size, this.pick(size, bold), color, false);
        hangDrawn = true;
      }
      if (a === "center") {
        const cw = this.measure(line, size, bold);
        this.paint(vis(line), M.left + (this.width - cw) / 2, this.y - size, size, this.pick(size, bold), color, isRtl);
      } else if (a === "justify" || a === "right") {
        const w = this.measure(line, size, bold);
        this.paint(vis(line), A4[0] - M.right - indent - padRight - w, this.y - size, size, this.pick(size, bold), color, isRtl);
      } else {
        this.paint(vis(line), M.left + indent + padLeft, this.y - size, size, this.pick(size, bold), color, isRtl);
      }
      this.y -= step;
    };
    // تقسيم الفقرة على الصفحات: نمنع سطر وحيد في آخر الصفحة أو أول الصفحة اللي بعدها
    let i = 0;
    while (i < lines.length) {
      const fits = Math.max(0, Math.floor((this.y - M.bottom) / step));
      if (fits <= 0) { this.newPage(); continue; }
      let take = Math.min(fits, lines.length - i);
      const rest = lines.length - i - take;
      if (rest === 1 && take > 1) take -= 1;
      if (i === 0 && lines.length > 1 && take === 1) { this.newPage(); continue; }
      for (let k = 0; k < take; k++) drawLine(lines[i + k]);
      i += take;
      if (i < lines.length) this.newPage();
    }
    this.y -= gap;
  }
  marker(mark, text, size = 11) {
    this.need(size * 1.8);
    const mw = this.measure(mark, size, false);
    this.draw(mark, { size, x: A4[0] - M.right - mw, y: this.y - size });
    this.para(text, { size, lh: 1.72, gap: 4, indent: 14 });
  }
  // سطر فيه اسم + نقط للتكتب بالقلم، على نفس السطر وفي سطر واحد
  fieldLine(label, opts = {}) {
    const { size = 11.5, gap = 6, color = C.body, indent = 0 } = opts;
    this.need(size * 1.9);
    const yBase = this.y - size;
    const lw = this.widthOf(label, size, false);
    // النص على اليمين (نهاية سطر المحتوى) والنقط بتبدأ من حد المحتوى الشمال
    const labelX = A4[0] - M.right - indent - lw;
    this.draw(label, { size, color, y: yBase, x: labelX });
    const xStart = M.left + indent;
    const xEnd = labelX - 5;
    if (xEnd > xStart + 10) {
      this.line({
        start: { x: xStart, y: yBase - 0.5 },
        end: { x: xEnd, y: yBase - 0.5 },
        thickness: 1,
        color: C.gray,
        dashArray: [1, 2.6]
      });
    }
    this.y -= size * 1.5 + gap;
  }
  // needAfter: مساحة إضافية مطلوبة تحت العنوان، عشان العنوان ميقعدش لوحده
  // في آخر صفحة والجدول/النص بتاعه ينزل الصفحة اللي بعدها
  heading(text, size = 13.5, needAfter = 0) {
    this.need(size * 2.6 + needAfter);
    this.y -= 6;
    const w = this.draw(text, { size, bold: true, color: C.navy });
    this.y -= 8;
    this.line({
      start: { x: A4[0] - M.right - w, y: this.y },
      end: { x: A4[0] - M.right, y: this.y },
      thickness: 1.4,
      color: C.teal
    });
    this.y -= 12;
  }
  table(cols, rows, opts = {}) {
    const { size = 9.5, headSize = 9.5, pad = 5 } = opts;
    const totalW = this.width;
    const sum = cols.reduce((a, c) => a + c.w, 0);
    const widths = cols.map((c) => (c.w / sum) * totalW);
    const lineH = size * 1.5;
    this.stats.tables++;
    // ارتفاع سطر بالظبط زي ما بيترسم (نفس التقسيم ونفس الحشو)
    const measure = (cells, isHead) => {
      const wrapped = cells.map((c, i) => (c === null || c === undefined ? [""] : this.wrap(String(c), widths[i] - pad * 2, isHead ? headSize : size, isHead)));
      return Math.max(...wrapped.map((l) => l.length)) * lineH + pad * 2;
    };
    const headH = opts.header ? measure(opts.header, true) : 0;
    const drawRow = (cells, isHead) => {
      const wrapped = cells.map((c, i) => (c === null || c === undefined ? [""] : this.wrap(String(c), widths[i] - pad * 2, isHead ? headSize : size, isHead)));
      const h = Math.max(...wrapped.map((l) => l.length)) * lineH + pad * 2;
      // السطر ما يتكسرش: لو مش داخل، بينزل كله الصفحة اللي بعدها
      if (this.y - h - 2 < M.bottom) {
        this.newPage();
        if (!isHead) {
          this.stats.tableBreaks++;
          if (opts.header && this.fix) {
            // رأس الجدول بيتكرر أول كل صفحة بيكمل فيها الجدول
            drawHeader();
            this.stats.headerRepeats++;
          } else if (opts.header) {
            this.stats.breaksWithoutHeader++;
          }
        }
      }
      const top = this.y;
      const xs = [];
      if (this.rtl) { let x0 = A4[0] - M.right; for (let i = 0; i < widths.length; i++) { x0 -= widths[i]; xs[i] = x0; } }
      else { let x0 = M.left; for (let i = 0; i < widths.length; i++) { xs[i] = x0; x0 += widths[i]; } }
      if (isHead) this.rect({ x: M.left, y: top - h, width: totalW, height: h, color: C.band });
      wrapped.forEach((lines, i) => {
        const w = widths[i];
        const x = xs[i];
        this.rect({ x, y: top - h, width: w, height: h, borderColor: C.light, borderWidth: 0.7 });
        if (!isHead && (cells[i] === null || cells[i] === undefined)) {
          const yy = top - h / 2;
          this.line({
            start: { x: x + 2, y: yy },
            end: { x: x + w - 2, y: yy },
            thickness: 0.9,
            color: C.gray,
            dashArray: [1.2, 3]
          });
          return;
        }
        let ty = top - pad - (isHead ? headSize : size) * 1.05;
        for (const ln of lines) {
          const font = this.pick(isHead ? headSize : size, isHead);
          const vis = toVisual(ln, this.rtl);
          let lw = 0;
          try { lw = font.widthOfTextAtSize(vis, size); } catch { lw = 0; }
          const align = cols[i].align || (this.rtl ? "right" : "left");
          let tx = align === "center" ? x + (w - lw) / 2 : align === "right" ? x + w - pad - lw : x + pad;
          // حارس: لو النص أوسع من الخانة يبدأ من أول الـpadding بدل ما يطلع برا الحد
          if (lw > w - pad * 2) tx = x + pad;
          else tx = Math.min(Math.max(tx, x + pad), x + w - pad - lw);
          this.paint(vis, tx, ty, isHead ? headSize : size, font, isHead ? C.navy : C.body);
          ty -= lineH;
        }
      });
      this.y = top - h;
    };
    const drawHeader = () => { if (opts.header) drawRow(opts.header, true); };
    const rowsH = rows.reduce((a, r) => a + measure(r, false), 0);
    const total = headH + rowsH + 10;
    const avail = this.y - M.bottom;
    if (opts.keep && rows.length) {
      if (this.fix) {
        // الجدول لو داخل كله: يرسم هنا. لو مش داخل بس أول سطر مع الرأس داخل: يمشي ويتكمل
        // في الصفحة اللي بعدها مع تكرار الرأس (مفيش فراغ كبير آخر الصفحة).
        const firstRow = measure(rows[0], false);
        if (total > avail && headH + firstRow + 10 > avail) this.newPage();
      } else if (total > avail) {
        this.newPage();
      }
    }
    drawHeader();
    rows.forEach((r) => drawRow(r, false));
    this.y -= 10;
  }
}

function parseHeadings(text) {
  const out = [];
  let cur = null;
  String(text || "").split("\n").forEach((line) => {
    const m = line.match(/^#{1,3}\s+(.*)$/);
    if (m) { cur = { title: m[1].trim(), lines: [] }; out.push(cur); }
    else if (cur) cur.lines.push(line);
  });
  return out.map((x) => ({ title: x.title, body: x.lines.join("\n").trim() }));
}

const PLAN_KEYS = ["الأدوات", "مبررات اختيار الأدوات", "العينة أو الفترة الزمنية", "المصادر الأولية المقترحة", "التحديات المحتملة"];
const PLAN_KEYS_EN = ["Tools", "Why these tools", "Sample or time period", "Primary sources", "Possible challenges"];

function parsePlan(text) {
  const out = {};
  String(text || "").split("\n").map((l) => l.trim()).filter(Boolean).forEach((line) => {
    const ar = PLAN_KEYS.find((k) => line.startsWith(k));
    const en = PLAN_KEYS_EN.find((k) => line.toLowerCase().startsWith(k.toLowerCase()));
    if (ar) out[ar] = line.slice(ar.length).replace(/^\s*[:：]\s*/, "").trim();
    else if (en) out[en] = line.slice(en.length).replace(/^\s*[:：]\s*/, "").trim();
  });
  return out;
}

function addDays(iso, n) {
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  d.setDate(d.getDate() + n);
  const p = (x) => String(x).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso + "T00:00:00");
  if (isNaN(d)) return iso;
  const p = (x) => String(x).padStart(2, "0");
  return `${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()}`;
}

function body(w, text, size = 12) {
  String(text || "").split("\n").forEach((raw) => {
    const line = raw.trim();
    if (!line) return;
    const num = line.match(/^(\d{1,2})[.)\-]\s+(.*)$/);
    const bullet = line.match(/^[-•*]\s+(.*)$/);
    if (num) {
      w.para(num[1] + ". " + num[2], { size, lh: 1.8, gap: 5, indent: 8 });
    } else if (bullet) {
      w.para("• " + bullet[1], { size, indent: 10, lh: 1.7, gap: 2 });
    } else {
      w.para(line, { size, lh: 1.8, gap: 6 });
    }
  });
}

export async function buildPdf(env, data, url) {
  const [regular, bold] = await loadFonts(env, url);
  return buildPdfWithFonts(data, regular, bold);
}

// نفس البناء بالحرف، بس بالخطوط جاهزة: بينادى من السيرفر ومن المتصفح
// (الخط في المتصفح بيتحمّل مرة واحدة من /fonts، فمفيش أي فرق في الملف الناتج).
export async function buildPdfWithFonts(data, regular, bold) {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const rtl = data.dir !== "ltr";
  const fonts = {
    regular: await pdf.embedFont(regular, { subset: true }),
    bold: await pdf.embedFont(bold, { subset: true })
  };
  const w = new Writer(pdf, fonts, rtl);
  w.fix = data.__fix !== false; // التصليح شغال دايمًا إلا لو طلبنا نسخة قديمة للمقارنة
  const L = (ar, en) => (rtl ? ar : en);
  const num = (v) => String(v); // أرقام غربية في كل الملفات (العربي-هندي كان بيتلبس عليه)
  const meta = data.meta || {};
  const names = data.names || [];
  const count = names.length || 1;
  // الاسم الفاضي أو المعلّم عليه إنه يتكتب بالقلم = سطر منقط
  const isBlankName = (i) => !names[i] || (data.blanks && data.blanks[i]);
  const nameOrNull = (i) => (isBlankName(i) ? null : names[i]);
  const start = data.startISO || meta.startISO || "";
  const deadline = data.deadlineISO || "";

  // ---------- الغلاف ----------
  w.newPage();
  w.y -= 30;
  w.para(L("وزارة التربية والتعليم والتعليم الفني", "Ministry of Education and Technical Education"), { size: 12.5, bold: true, color: C.gray, align: "center", gap: 2 });
  w.para(L("مشروع البحث", "Research Project"), { size: 30, bold: true, color: C.navy, align: "center", gap: 8 });
  w.para(data.topicTitle || data.topic?.title || "", { size: 19.5, bold: true, color: C.teal, align: "center", gap: 10 });
  w.para(L(`مادة: ${data.subjectName || ""}`, `Subject: ${data.subjectName || ""}`), { size: 13.5, color: C.body, align: "center", gap: 16 });

  const rows = [
    [L("المدرسة", "School"), meta.school || null],
    [L("الإدارة التعليمية", "Education department"), meta.dept || null],
    [L("المادة", "Subject"), data.subjectName || "—"],
    [L("الموضوع", "Topic"), data.topicTitle || "—"],
    [L("اسم المجموعة", "Group name"), meta.group || null],
    [L("عدد الطلاب", "Students"), num(count)],
    [L("المشرف", "Supervisor"), meta.teacher || null],
    [L("تاريخ بدء المشروع", "Start date"), num(fmtDate(start))],
    [L("ميعاد تسليم المشروع", "Project submission date"), deadline ? fmtDate(deadline) : null]
  ];
  w.table([{ w: 1.1 }, { w: 1.9 }], rows, {
    header: [L("البيان", "Item"), L("التفاصيل", "Details")],
    size: 12,
    headSize: 12,
    keep: true
  });

  // ---------- بيانات الطلاب ----------
  w.heading(L("بيانات أعضاء المجموعة", "Group members"), 13.5, 40 + (names.length + 1) * 26);
  w.table(
    [{ w: 0.6, align: "center" }, { w: 2 }, { w: 1.6 }],
    names.map((n, i) => [String(i + 1), nameOrNull(i), ""]),
    { header: [L("م", "#"), L("الاسم", "Name"), L("التوقيع", "Signature")], size: 12, keep: true }
  );

  // ---------- صفحات الطلاب ----------
  const phaseNames = rtl
    ? ["التهيئة وإعداد الخطة", "جمع المادة العلمية", "التغذية الراجعة والتطبيق الميداني", "التحليل والنتائج والتوصيات", "المنتج النهائي للبحث", "العرض التقديمي"]
    : ["Preparation and planning", "Collecting the material", "Feedback and field application", "Analysis, results and recommendations", "Final research product", "Presentation"];
  const phaseTasks = rtl
    ? ["تحديد العنوان والسؤال والأهداف والمنهجية والموارد", "جمع المصادر وتصنيف المعلومات وتوثيقها وإعداد المسودة", "مراجعة المسودة، تعديلها، وتجريب الأدوات وتطبيقها عند الحاجة", "تنظيم البيانات وتحليلها ومناقشة النتائج واستخراج التوصيات", "إعداد التقرير النهائي ومراجعته وتوثيق مصادره", "إعداد الشرائح وتوزيع الأدوار والتدرب على العرض"]
    : ["Define the title, question, objectives, method and resources", "Collect sources, classify and document information, draft", "Review and revise the draft, pilot and apply tools", "Organise and analyse data, discuss results, draw recommendations", "Prepare the final report, revise and document sources", "Prepare slides, assign roles and rehearse"];
  const bounds = [0, 14, 34, 64, 76, 98, 111];

  for (let i = 0; i < count; i++) {
    // كتلة الطالب كاملة (خطة العمل + الخطة الزمنية) في صفحة واحدة
    const planBlock = () => {
    w.heading(L(`خطة عمل الطالب ${i + 1}`, `Student ${i + 1} work plan`));
    if (isBlankName(i)) w.fieldLine(L("اسم الطالب:", "Student name:"), { size: 11.5, gap: 4 });
    else w.para(L(`الاسم: ${names[i]}`, `Name: ${names[i]}`), { size: 11.5, bold: true, gap: 4 });
    if (meta.group) w.para(L(`المجموعة: ${meta.group}`, `Group: ${meta.group}`), { size: 11, gap: 10 });
    else w.fieldLine(L("اسم المجموعة:", "Group name:"), { size: 11, gap: 10 });
    const plan = data.plans && data.plans[i] ? data.plans[i] : {};
    const planRows = [
      [L("الأدوات", "Tools"), plan["الأدوات"] || plan["Tools"] || "—"],
      [L("مبررات اختيار الأدوات", "Why these tools"), plan["مبررات اختيار الأدوات"] || plan["Why these tools"] || "—"],
      [L("العينة أو الفترة الزمنية", "Sample or time period"), plan["العينة أو الفترة الزمنية"] || plan["Sample or time period"] || "—"],
      [L("المصادر الأولية المقترحة", "Primary sources"), plan["المصادر الأولية المقترحة"] || plan["Primary sources"] || "—"],
      [L("التحديات المحتملة", "Possible challenges"), plan["التحديات المحتملة"] || plan["Possible challenges"] || "—"]
    ];
    w.table([{ w: 0.9 }, { w: 2.2 }], planRows, { header: [L("البند", "Item"), L("التفاصيل", "Details")], size: 10, keep: true });

    w.need(200);
    w.heading(L("خطة التنفيذ الزمنية", "Timeline"), 12, 110);
    const phRows = phaseNames.map((name, k) => [
      String(k + 1),
      name,
      phaseTasks[k],
      num(fmtDate(start ? addDays(start, bounds[k]) : "")),
      k === phaseNames.length - 1 ? (deadline ? fmtDate(deadline) : null) : num(fmtDate(start ? addDays(start, bounds[k + 1]) : "")),
      k === 0 ? L("منفذة", "Done") : L("مخططة", "Planned")
    ]);
    w.table(
      [{ w: 0.4, align: "center" }, { w: 1.1 }, { w: 2.1 }, { w: 0.8, align: "center" }, { w: 0.8, align: "center" }, { w: 0.6, align: "center" }],
      phRows,
      { header: [L("م", "#"), L("المرحلة", "Phase"), L("المهمة", "Task"), L("من", "From"), L("إلى", "To"), L("الحالة", "Status")], size: 9, keep: true }
    );
    };
    w.stats.blocks++;
    if (w.fix) {
      const h = w.measureBlock(planBlock);
      w.stats.blockHeights = w.stats.blockHeights || [];
      w.stats.blockHeights.push(Math.round(h));
      if (w.y - h < M.bottom) w.newPage();
    } else if (w.y < 400) {
      w.newPage();
    }
    const blockPage = w.page;
    planBlock();
    if (w.page !== blockPage) w.stats.blockSplits++;
  }

  // ---------- الغلاف التاني + الفهرس ----------
  const bookStart = w.pages.length; // صفحات الاستمارة والخطط خلصت
  const year = start ? String(start).slice(0, 4) : "";
  w.newPage();
  w.y -= 40;
  w.para(L("جمهورية مصر العربية", "Arab Republic of Egypt"), { size: 13, color: C.gray, align: "center", gap: 2 });
  w.para(L("وزارة التربية والتعليم والتعليم الفني", "Ministry of Education and Technical Education"), { size: 12, color: C.gray, align: "center", gap: 2 });
  w.para(L("أول دفعة لنظام البكالوريا المصرية — الصف الثاني الثانوي", "First cohort of the Egyptian Baccalaureate — Grade 11"), { size: 11.5, color: C.gray, align: "center", gap: 40 });
  w.para(L(`مشروع بحثي في مادة ${data.subjectName || ""}`, `Research project in ${data.subjectName || ""}`), { size: 13.5, bold: true, color: C.navy, align: "center", gap: 18 });
  w.para(data.topicTitle || "", { size: 24, bold: true, color: C.teal, align: "center", gap: 24 });
  if (data.topicQuestion) w.para(data.topicQuestion, { size: 12, color: C.body, align: "center", gap: 30, lh: 1.9 });
  w.y -= 40;
  w.fieldLine(L("إشراف:", "Supervisor:"), { size: 12, gap: 10 });
  w.fieldLine(L("المدرسة:", "School:"), { size: 12, gap: 10 });
  w.y -= 24;
  w.para(year ? L(`العام الدراسي ${num(year)} / ${num(Number(year) + 1)}`, `Academic year ${year} / ${Number(year) + 1}`) : "", { size: 12, color: C.gray, align: "center", gap: 0 });

  w.newPage();
  const tocPage = w.page; // الصفحة دي هتترسم في الآخر بأرقام الصفحات الحقيقية
  w.newPage(); // المحتوى يبدأ في صفحة جديدة بعد الفهرس
  const toc = [];
  // بنسجّل الصفحة نفسها (مش رقمها) عشان الرقم يتحسب من مكان الصفحة الحقيقي في الملف
  const mark = (label) => { if (!w.measuring) toc.push({ label, page: w.page }); };

  // ---------- المقدمة ----------
  const intro = parseHeadings(data.intro || "");
  if (intro.length) {
    if (w.y < 180) w.newPage();
    mark(L("المقدمة", "Introduction"));
    intro.forEach((sec) => {
      w.heading(sec.title, 13.5, 55);
      body(w, sec.body);
    });
  } else if (data.intro) {
    if (w.y < 180) w.newPage();
    body(w, data.intro);
  }

  // ---------- بحث كل طالب ----------
  (data.sections || []).forEach((sec, i) => {
    if (!sec || !sec.text) return;
    // نبدأ البحث لو فيه مكان لعنوانه واسمه وأول كام سطر، مش بنحجز نص صفحة فاضية
    if (w.y - 190 < M.bottom) w.newPage();
    // قاعدة واحدة في كل الملف: الطالب بيتعرّف برقمه في العنوان، والاسم (أو سطر يتكتب بالقلم) تحته.
    // نفس شكل صفحات «خطة عمل الطالب» بالحرف، عشان الفهرس والصفحات يتقروا بنفس الطريقة.
    const studHead = L(`البحث الفردي للطالب ${i + 1}`, `Individual research ${i + 1}`);
    mark(studHead);
    w.heading(studHead, 14);
    if (isBlankName(i)) w.fieldLine(L("اسم الطالب:", "Student name:"), { size: 11, gap: 6 });
    else w.para(L(`الاسم: ${names[i]}`, `Name: ${names[i]}`), { size: 11, bold: true, gap: 6 });
    const parts = parseHeadings(sec.text);
    if (parts.length) parts.forEach((p) => {
      if (!p.title && !p.body) return;
      if (p.title) w.heading(p.title, 12);
      if (p.body) body(w, p.body);
    });
    else body(w, sec.text);
  });

  // ---------- الخاتمة ----------
  const closing = parseHeadings(data.closing || "");
  if (closing.length || data.closing) {
    if (w.y < 220) w.newPage();
    mark(L("الخلاصة المشتركة: النتائج والتوصيات", "Shared summary: results and recommendations"));
    w.heading(L("الخلاصة المشتركة: النتائج والتوصيات", "Shared summary: results and recommendations"), 15);
    if (closing.length) closing.forEach((sec) => { w.heading(sec.title, 12); body(w, sec.body); });
    else body(w, data.closing);
  }

  // ---------- المراجع ----------
  const refs = data.refs || [];
  if (refs.length) {
    // المراجع كلها كتلة واحدة: بنقيسها بالظبط الأول، ومفيش مرجع يتقسم ولا صفحة تفضل أبيض
    const refsBlock = () => {
    mark(L("المراجع والمصادر", "References"));
    w.heading(L("المراجع والمصادر", "References"), 14);
    refs.forEach((r, i) => {
      // المرجع ورابطه لازم ينزلوا مع بعض: مفيش رابط يتقطع لوحده في أول صفحة
      w.need(34);
      const full = String(r || "");
      const m = full.match(/https?:\/\/\S+/);
      const cite = m
        ? full.replace(m[0], "").replace(/[\s:؛،.;—–-]+$/, "").replace(/\.\s*\./g, ".").trim()
        : full;
      const url = m ? m[0].replace(/[.,،؛]+$/, "") : "";
      // المرجع العربي في ملف إنجليزي: نرسمه حرف حرف باتجاه عربي عشان الأرقام والأقواس ما تتقلبش
      const arCite = /[\u0600-\u06FF]/.test(cite);
      const citeOpts = { size: 10.5, lh: 1.7, gap: url ? 1 : 4 };
      const refNum = `${num(i + 1)}.`;
      // لو اتجاه بداية المرجع مختلف عن اتجاه الملف (مرجع لاتيني في ملف عربي أو العكس)
      // الرقم بيتحط في بداية السطر لوحده، والنص في مساحة مستقلة عنه
      const firstStrong = (cite.match(/[A-Za-z\u0600-\u06FF]/) || [""])[0];
      const startArabic = /[\u0600-\u06FF]/.test(firstStrong);
      if (arCite && startArabic !== rtl) {
        citeOpts.rtl = true;
        citeOpts.align = startArabic ? "right" : "left";
        citeOpts.hang = refNum;
        citeOpts.hangSide = startArabic ? "right" : "left";
        w.para(cite, citeOpts);
      } else {
        w.para(`${refNum} ${cite}`, citeOpts);
      }
      // الروابط العربية بتطلع مشفّرة (%D8%A7...) ومش مقروءة للطالب: بنطبع النسخة المفكوكة
      // الرابط بيتطبع زي ما هو (ASCII): فك التشفير العربي جوه سطر رابط لاتيني بيكسر وصل الحروف وترتيبها
      if (url) w.para(url, { raw: true, size: 9, lh: 1.35, gap: 6, color: C.gray });
    });
    };
    // المراجع بتكمّل من مكانها لو فيه مكان لعنوانها ومرجعين، ومش بنحجز صفحة كاملة فاضية
    if (w.y - 120 < M.bottom) w.newPage();
    refsBlock();
  }

  // ---------- ملحق: استبيان الدراسة الميدانية ----------
  const inst = data.instrument || defaultInstrument(rtl, data.topicTitle || "");
  // الملحق: بنقيس الكتلة كلها الأول، وبعدها نقرر — مش بنحجز رقم كبير ونسيب فراغ
  const qRows = inst.items.map((t, i) => [num(i + 1), t, "", "", ""]);
  inst.open.forEach((t, k) => qRows.push([num(inst.items.length + k + 1), t, "", "", ""]));
  const appendix = () => {
    mark(L("ملحق: استبيان الدراسة الميدانية", "Appendix: field study questionnaire"));
    w.heading(L("ملحق: استبيان الدراسة الميدانية", "Appendix: field study questionnaire"), 15);
    w.para(inst.intro, { size: 11, color: C.gray, gap: 10 });
    w.table(
      [{ w: 0.35, align: "center" }, { w: 3.6 }, { w: 0.45, align: "center" }, { w: 0.5, align: "center" }, { w: 0.4, align: "center" }],
      qRows,
      { header: [L("م", "#"), L("العبارة", "Statement"), L("نعم", "Yes"), L("أحيانًا", "Sometimes"), L("لا", "No")], size: 10, keep: true }
    );
    w.para(inst.note, { size: 10.5, color: C.gray, gap: 6 });
  };
  if (w.fix) {
    const h = w.measureBlock(appendix);
    if (w.y - h < M.bottom) w.newPage();
  } else {
    w.need(600);
  }
  appendix();

  // ---------- رسم الفهرس بعد ما عرفنا أرقام الصفحات ----------
  w.page = tocPage;
  w.y = A4[1] - M.top;
  w.heading(L("فهرس المحتويات", "Contents"), 16);
  const totalBook = w.pages.length;   // الفوتر بقى متصل على الملف كله، والفهرس لازم يطابقه
  let prevPrinted = 0;
  toc.forEach((e) => {
    const size = 11.5;
    w.need(size * 2.6);
    const yBase = w.y - size;
    const idx = w.pages.indexOf(e.page);
    const printed = idx + 1;
    // حارس: أي مدخل في الفهرس لازم يشاور على صفحة موجودة فعلًا وبنفس ترتيب الصفحات
    if (idx < 0 || printed < 1 || printed > totalBook || printed < prevPrinted) {
      throw new Error(`toc_mismatch: ${e.label} -> ${printed} (total ${totalBook})`);
    }
    prevPrinted = printed;
    const numTxt = num(printed);
    w.draw(numTxt, { size, x: M.left, y: yBase });
    const nw = w.widthOf(numTxt, size, false);
    const lw = w.widthOf(e.label, size, false);
    const labelX = A4[0] - M.right - lw;
    w.draw(e.label, { size, x: labelX, y: yBase });
    const xStart = M.left + nw + 6;
    const xEnd = labelX - 6;
    if (xEnd > xStart + 12) {
      w.line({ start: { x: xStart, y: yBase - 1 }, end: { x: xEnd, y: yBase - 1 }, thickness: 0.8, color: C.gray, dashArray: [1, 2.6] });
    }
    w.y -= size * 2.2;
  });

  // بنعلّم الصفحات اللي فيها محتوى قبل ما التذييل يتكتب (التذييل مش محتوى)
  w.pages.forEach((pg) => { if (pg) pg.__bodyBeforeFooters = !!pg.__hasBody; });
  w.finishFooters(data.footer || L("مشروع بحثي — BA7H", "Research project — BA7H"), bookStart);
  try {
    for (let i = w.pages.length - 1; i > 0; i--) {
      if (w.pages[i] && w.pages[i].__bodyBeforeFooters) continue;
      if (w.pages.slice(i).some((pg) => pg && pg.__bodyBeforeFooters)) break;
      pdf.removePage(i);
      w.pages.splice(i, 1);
    }
  } catch {}
  // إحصاءات للمراجعة: ارتفاع الفراغ آخر كل صفحة + الجداول المقطوعة
  const usable = A4[1] - M.top - M.bottom;
  const blank = w.pages.map((pg, idx) => {
    const minY = pg && pg.__minY !== undefined ? pg.__minY : M.bottom;
    const gap = Math.max(0, minY - M.bottom);
    return { page: idx + 1, blankPt: Math.round(gap), ratio: Math.round((gap / usable) * 1000) / 1000 };
  });
  PDF_STATS.current = { pages: w.pages.length, ...w.stats, blank, toc: toc.map((e) => ({ label: e.label, page: w.pages.indexOf(e.page) + 1 })) };
  const bytes = await pdf.save();
  return bytes;
}
