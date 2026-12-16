#!/bin/bash
# نشر نسخة تجريبية أو اللايف — بيحتاج CF_TOKEN في البيئة
set -euo pipefail
MODE="${1:?usage: ship.sh staging|live}"
: "${CF_TOKEN:?CF_TOKEN مطلوب}"
export CLOUDFLARE_API_TOKEN="$CF_TOKEN"
export CLOUDFLARE_ACCOUNT_ID=5162a8b93aa0a8be5fc4b1326036dd34
cd /downloads/hotfix-176

KV_ID=dbabcd86d1044eacbc7b7d04b2edddbc
# شريط «المنصة بتتحدث»: بيتولّع قبل النشر وبيطفي لوحده بعد ٣ دقايق
# (KV عند الحافة بيتأخر لحد دقيقة، فالتوقيت الثابت أنضف من كتابة إطفاء بعد النشر)
notice_on() {
  python3 - "$@" <<'PY' > /tmp/notice_on.json
import json, datetime
now = datetime.datetime.now(datetime.timezone.utc)
until = (now + datetime.timedelta(seconds=180)).replace(microsecond=0).isoformat().replace("+00:00", "Z")
print(json.dumps({"active": True, "until": until, "text": "المنصة بتتحدث دلوقتي — جرّب تحديث الصفحة بعد دقيقة"}, ensure_ascii=False))
PY
  npx wrangler kv key put --namespace-id "$KV_ID" --remote site_notice --path /tmp/notice_on.json >/dev/null 2>&1 || echo "notice: on failed"
}

if [ "$MODE" = "staging" ]; then
  if [ ! -f wrangler.staging.toml ]; then
    OUT=$(npx wrangler kv namespace create STAGING_KV 2>&1)
    echo "$OUT" | tail -5
    NS=$(echo "$OUT" | grep -oE '[0-9a-f]{32}' | head -1)
    [ -n "$NS" ] || { echo "failed to create staging KV"; exit 1; }
    cat > wrangler.staging.toml <<EOF
name = "school-research-staging"
main = "src/worker.js"
compatibility_date = "2026-12-01"

[assets]
directory = "./public"
binding = "ASSETS"

[[kv_namespaces]]
binding = "RATE_KV"
id = "$NS"
EOF
    echo "staging KV: $NS"
  fi
  npx wrangler deploy --config wrangler.staging.toml
else
  # مفيش بانر للزوار وقت النشر: كريم طلب إن البانر الأصفر ما يفتحش تاني.
  # لو احتجنا نعطّل الموقع مؤقتًا، ده بيبقى بمفتاح داخلي مش ببانر على الصفحة.
  # بصمة المحتوى: اسم الأصول بيتغير مع كل تعديل، فمفيش متصفح بيفضل على نسخة قديمة
  # كل نشر بياخد رقم نسخة جديد: من غيره الصفحة القديمة المتخزنة في المتصفح
  # مش بتعرف إن فيه نسخة أحدث (نفس الرقم) وبتفضل على JS قديم
  OLDV=$(grep -oE 'const APP_V = "[0-9]+"' public/app.js | grep -oE '[0-9]+' | head -1)
  NEWV=$((OLDV + 1))
  sed -i "s|const APP_V = \"[0-9]*\"|const APP_V = \"$NEWV\"|" public/app.js
  H=$(sha256sum public/app.js | cut -c1-10)
  S=$(sha256sum public/styles.css | cut -c1-10)
  V=$(grep -oE 'const APP_V = "[0-9]+"' public/app.js | grep -oE '[0-9]+' | head -1)
  python3 - "$V" "$H" "$S" <<'PYV'
import json, sys
v, h, s = sys.argv[1], sys.argv[2], sys.argv[3]
open("public/version.json", "w", encoding="utf-8").write(json.dumps({"v": v, "app": h, "css": s}, ensure_ascii=False))
print("version.json:", v, h, s)
PYV
  sed -i "s|/app.js?v=[^\"']*|/app.js?v=$H|; s|/styles.css?v=[^\"']*|/styles.css?v=$S|" public/index.html
  # __APPV لازم يفضل مطابق لـAPP_V، وإلا الصفحة بتعمل reload لنفسها بعد التحميل
  sed -i "s|window.__APPV *= *\"[0-9]*\"|window.__APPV=\"$V\"|" public/index.html
  echo "assets: app.js?v=$H styles.css?v=$S version=$V"
  npx wrangler deploy
  ZONE=$(curl -s -H "Authorization: Bearer $CF_TOKEN" "https://api.cloudflare.com/client/v4/zones?name=kareem-research.workers.dev" | python3 -c 'import json,sys;d=json.load(sys.stdin);print((d.get("result") or [{}])[0].get("id","none"))' 2>/dev/null || echo none)
  PURGE=$(curl -s -X POST -H "Authorization: Bearer $CF_TOKEN" -H "Content-Type: application/json" \
    --data '{"purge_everything":true}' \
    "https://api.cloudflare.com/client/v4/zones/$ZONE/purge_cache")
  echo "purge (zone=$ZONE): $(echo "$PURGE" | head -c 220)"
fi
