# school-research — منصة أبحاث البكالوريا (BA7H)

موقع بيطلع أبحاث مدرسية جاهزة للطباعة للصف الثاني الثانوي (نظام البكالوريا المصرية)، مبني على Cloudflare Workers.

- الموقع: https://school-research.kareem-research.workers.dev
- `/` اختيار المادة والموضوع وبيانات الفريق.
- `/order?code=SR-XXXXX` صفحة الطلب: الملفات بتتفتح بعد موافقة الإدارة بس.

## الملفات اللي على المنصة
- ٦٠ ملف PDF (٦ مواد × ١٠ مواضيع) + ٦٠ ملف MP3 (شرح صوتي لكل موضوع).
- الملفات مش جوه الكود: متخزنة في Cloudflare KV بمفاتيح `media:<المادة>:<رقم الموضوع>:<pdf|mp3>`.
- التسليم من `/api/file` بعد التحقق من موافقة الطلب (كود الطلب + مفتاح الجهاز).

## إزاي بيتنشر
```bash
export CF_TOKEN=<Cloudflare API token>
bash ship.sh live
```
السكربت بيعمل bump لرقم النسخة في `public/app.js`، يعيد كتابة `public/version.json` و`/app.js?v=` في `index.html`، وبعدين `wrangler deploy`.

## إعدادات Cloudflare
- Worker: `school-research` — Account ID `5162a8b93aa0a8be5fc4b1326036dd34`.
- KV: `RATE_KV` = `dbabcd86d1044eacbc7b7d04b2edddbc` — فيه الطلبات (`order:*`) والملفات (`media:*`).
- Assets: مجلد `public/`.
- مفتاح Gemini (اختياري للتوليد الاحتياطي) من secret اسمه `GEMINI_API_KEY`، مش في الكود.

## الصلاحيات المطلوبة
- Cloudflare: توكن بصلاحية Workers Scripts (نشر) + Workers KV Storage (قراءة/كتابة) على نفس الحساب.
- لوحة الأدمن على الموقع: PIN منفصل، مش في الكود.

## ملاحظة
مفيش أي مفاتيح أو كلمات سر في الريبو. الأسرار بتتحط في الخزنة أو متغيرات بيئة وقت النشر.
