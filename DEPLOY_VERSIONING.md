# نظام شماره‌گذاری نسخه‌های خروجی (تعیین‌شده توسط کاربر)

- شمارهٔ نسخه از **آخرین شمارهٔ migration اجراشده** پیروی می‌کند.
- نسخه‌ای که همراه یک migration جدید منتشر می‌شود، دقیقاً همان شمارهٔ migration را می‌گیرد
  (مثال: migration 156 → نسخهٔ «156»).
- تا migration بعدی، هر انتشار فقط یک رقم اعشار جلو می‌رود
  (مثال: دو نسخهٔ بعد از migration 155 → «155.1» و «155.2»).
- مکان‌هایی که باید هم‌راستا شوند: `package.json:version`، `VERSION.txt` داخل ZIP خروجی،
  assert نسخه در `tests/warehouse-shipments.test.mjs` و نام فایل
  `Otomasion2_DEPLOY_VERSION_<version>_FLAT.zip`.
- `supabase/VERSION_MIGRATIONS.txt` همچنان فقط آخرین شمارهٔ migration است.
- نسخه‌های افزونه‌های وردپرس (کانکتور/پل) مستقل‌اند و از این الگو پیروی نمی‌کنند.
