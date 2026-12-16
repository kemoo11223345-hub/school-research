// مدخل بناء الـPDF في المتصفح: نفس كود السيرفر بالحرف (src/pdf.js)،
// الفرق الوحيد إن الخطوط بتتحمّل من /fonts مرة واحدة وبتتخزن في الكاش.
import { buildPdfWithFonts } from "./pdf.js";

let fontsPromise = null;

function loadFonts(onStage) {
  if (fontsPromise) return fontsPromise;
  fontsPromise = (async () => {
    if (onStage) onStage("fonts");
    const paths = ["/fonts/cairo-400.ttf", "/fonts/cairo-700.ttf"];
    const bufs = await Promise.all(
      paths.map(async (p) => {
        const res = await fetch(p, { cache: "force-cache" });
        if (!res.ok) throw new Error("font " + p);
        return new Uint8Array(await res.arrayBuffer());
      })
    );
    return bufs;
  })().catch((err) => {
    fontsPromise = null;
    throw err;
  });
  return fontsPromise;
}

// بترجّع Uint8Array فيها ملف الـPDF كامل
export async function build(data, onStage) {
  const [regular, bold] = await loadFonts(onStage);
  if (onStage) onStage("build");
  return await buildPdfWithFonts(data, regular, bold);
}

export { buildPdfWithFonts };
