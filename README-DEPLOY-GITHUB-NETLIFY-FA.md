# استقرار روی Netlify از طریق GitHub — همان روش همیشگی

این فایل کل پروژهٔ نهایی است؛ همان چیزی که قبلاً روی GitHub می‌گذاشتید و Netlify خودش بیلد و دیپلوی می‌کرد. هیچ کار خاصی لازم نیست: کافی است محتوای همین پوشه در ریشهٔ ریپازیتوری باشد (`package.json` و `netlify.toml` در ریشه).

---

## ۱) چه چیزی داخل بسته است

```
package.json            ← لیست پکیج‌ها (npm ci / npm install روی این کار می‌کند)
package-lock.json       ← نسخه‌های قفل‌شده (بیلد تکرارپذیر)
netlify.toml            ← تنظیمات Netlify: build + publish + functions + headers + redirects
.nvmrc                  ← Node 20 (همان نسخه‌ای که بیلد با آن تست شد)
vite.config.js
index.html
src/                    ← کل سورس داشبورد (React + Vite)
public/                 ← فایل‌های ثابت: لوگو، فونت، templates، _redirects، _headers
netlify/functions/      ← ۵ فانکشن Netlify (همگی با `npm ci` نصب می‌شوند)
netlify/backupService.js , netlify/exchangeRatesService.js
supabase/migrations/    ← ۱۴۷ فایل SQL (از ۰۰۱ تا ۱۶۷)
supabase/functions/     ← کد توابع لبهٔ Supabase (کد مرجع)
ARYAMAN-CALCULATOR-API-ALL-IN-ONE.ts  ← نسخهٔ تک‌فایلی برای چسباندن در داشبورد سوپابیس
wordpress/              ← سورس ۳ افزونهٔ وردپرس + فایل‌های ZIP آمادهٔ نصب (connector 1.9.9 / tiered 1.2.7 / warehouse-bridge 1.2.0)
docs/ و *.md            ← مستندات و تاریخچهٔ نسخه‌ها
```

> `node_modules/` و `dist/` عمداً داخل بسته نیستند — Netlify خودش با `npm run build` می‌سازدشان.

---

## ۲) آپلود روی GitHub (سه راه، هر کدام راحت‌تر بود)

**راه الف — وب‌سایت GitHub (بدون Git):**
1. ریپازیتوری بسازید (می‌تواند Public یا Private باشد). **تیک «Add a README file» را نزنید.**
2. دکمهٔ **uploading an existing file** → کل محتوای این پوشه را بکشید و رها کنید (نه خود پوشهٔ والد؛ محتوای داخلش).
3. Commit.

**راه ب — GitHub Desktop:** پوشه را به‌عنوان Local repository اضافه کنید → Commit → Publish.

**راه ج — با Git در CMD:**
```cmd
cd مسیر\aryaman-otomasion-full-project
git init
git add .
git commit -m "Aryaman full project"
git branch -M main
git remote add origin https://github.com/USERNAME/REPO.git
git push -u origin main
```

> اگر تا امروز روی همان ریپازیتوری قبلی پوش می‌کردید: فایل‌های همین بسته را جایگزین قبلی‌ها کنید و پوش کنید؛ `.gitignore` قدیمی هم دست نخورده باقی مانده است.

---

## ۳) اتصال Netlify

اگر سایت Netlify قبلاً به ریپازیتوری وصل است، **همین یک پوش کافی است** و Netlify خودش بیلد می‌کند. هیچ تنظیمی عوض نمی‌شود.

اگر سایت جدید می‌سازید: Netlify → **Add new site → Import an existing project → GitHub → ریپازیتوری**.
تنظیمات به‌طور خودکار از `netlify.toml` خوانده می‌شود:

| مورد | مقدار |
|---|---|
| Build command | `npm run build` |
| Publish directory | `dist` |
| Functions directory | `netlify/functions` |
| Node version | `20` |

---

## ۴) متغیرهای محیطی (تنها کار دستی)

Netlify → **Site configuration → Environment variables**. این‌ها را همان‌طور که قبلاً داشتید دقیقاً با همین نام‌ها بگذارید:

**لازم برای داشبورد (اگر نباشند، برنامه به سوپابیس وصل نمی‌شود):**
```
VITE_SUPABASE_URL      = https://wsmtxzkdmdkdqjlbkezx.supabase.co
VITE_SUPABASE_ANON_KEY = <anon key>
```

**لازم برای فانکشن‌ها (سمت سرور، بدون پیشوند VITE):**
```
SUPABASE_URL               = https://wsmtxzkdmdkdqjlbkezx.supabase.co   ← دقت: همان URL پروژه
SUPABASE_ANON_KEY          = <anon key>
SUPABASE_SERVICE_ROLE_KEY  = <service role key>
```

**مخصوص مرکز بکاپ (اگر از «مرکز پشتیبان‌گیری» استفاده می‌کنید):**
```
SUPABASE_DB_URL              = postgresql://postgres.<project-ref>:<password>@<host>:5432/postgres
BACKUP_ENCRYPTION_KEY        = <یک کلید بلند و ثابت>
BACKUP_LOCAL_MAX_VERSIONS    = 5
BACKUP_LOCAL_OVERDUE_HOURS   = 48
BACKUP_TRANSFER_TTL_MINUTES  = 60
APP_VERSION                  = 162
```

> نکته: اگر قبلاً روی Netlify دیپلوی می‌شد، این متغیرها همان‌جا ذخیره شده‌اند و لازم نیست دوباره وارد شوند.

---

## ۵) کارهای سمت سوپابیس (یک‌بار)

1. **SQL:** اگر مهاجرت‌ها قبلاً اجرا شده‌اند، فقط `supabase/migrations/167_board_calculator_v2.sql` را در SQL Editor اجرا کنید. اگر پروژه از صفر است، فایل‌ها را به ترتیب شماره ۰۰۱ → ۱۶۷ اجرا کنید.
2. **تابع لبه:** Supabase → Edge Functions → `calculator-api` → تب Code → کل `index.ts` را پاک کنید و محتوای `ARYAMAN-CALCULATOR-API-ALL-IN-ONE.ts` را بچسبانید → **Deploy updates**.

---

## ۶) وردپرس

سه افزونه را از پوشهٔ `wordpress/` نصب/جایگزین کنید — فایل‌های `*.zip` آمادهٔ آپلود از بخش «افزونه‌ها → افزودن → بارگذاری افزونه» هستند:

| افزونه | فایل ZIP | نسخهٔ درست |
|---|---|---|
| کانکتور محاسبه‌گر | `aryaman-calculator-connector-1.9.9.zip` | 1.9.9 |
| قیمت‌گذاری پلکانی | `otomasion-tiered-pricing-1.2.7.zip` | 1.2.7 |
| پل انبار | `aryaman-warehouse-bridge-1.2.0.zip` | 1.2.0 |

> پوشه‌های `aryaman-calculator-connector/`، `aryaman-tiered-pricing/` و `aryaman-warehouse-bridge/` سورس همان افزونه‌ها هستند (برای نگهداری/ویرایش). برای نصب فقط zip لازم است.

سپس برگهٔ برد را با شورت‌کد `[aryaman_board_calculator]` بسازید و در اتوماسیون → مرکز محاسبه → «نسخه فرمول و هزینه‌ها» → تب **فرمول طراحی برد** → **انتشار نسخه فرمول برد** را بزنید.

---

## ۷) اگر بیلد روی Netlify خطا داد

| خطا | علت / راه‌حل |
|---|---|
| `npm ci` fails – lock file out of sync | در ریشه `npm install` بزنید و `package-lock.json` جدید را پوش کنید |
| `Build script returned non-zero exit` با `php` | اسکریپت `check` شامل تست‌های PHP است؛ Netlify فقط `npm run build` را اجرا می‌کند، پس این خطا فقط وقتی رخ می‌دهد که Build command را دستی به `npm run check` تغییر داده باشید — آن را به `npm run build` برگردانید |
| صفحهٔ سفید بعد از دیپلوی | متغیرهای `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` ست نشده‌اند (در Console مرورگر هشدار می‌بینید) |
| خطای ۴۰۴ روی مسیرهای داخلی | `public/_redirects` یا بخش `[[redirects]]` در `netlify.toml` پاک شده باشد؛ باید `/*  /index.html  200` باشد |

---

## ۸) کنترل نهایی

- بیلد محلی همان چیزی است که Netlify می‌سازد:
```cmd
npm ci
npm run build
```
> این بسته با `npm ci` + `npm run build` از صفر تست شده و بدون خطا با موفقیت بیلد می‌شود (Node 20).

- بعد از دیپلوی: `Ctrl+F5` → ورود → تب «فرمول طراحی برد» → تست محاسبهٔ ۱۰۰ وات AC.
