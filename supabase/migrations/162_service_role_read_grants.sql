-- Migration 162: service_role read access for backend chains
-- ریشهٔ خطای 42501 در همگام‌سازی کامل افزونهٔ انبار (HTTP 403):
-- mig 076 و 122 جدول نرخ ارز و تاریخ‌های قیمت فقط به «authenticated» گران دادند؛
-- پل ووکامرس با کلید service_role کوئری می‌زند و ویوهای security_invoker با
-- امتیاز همان نقش اجرا می‌شوند → permission denied روی warehouse_exchange_rates.
-- service_role کلید backend سرور است (فقط سمت سرور مصرف می‌شود) و طبق پیش‌فرض
-- Supabase باید دسترسی کامل به اشیای public داشته باشد؛ این mig همان پیش‌فرض
-- را به‌صورت صریح برمی‌گرداند — برای کل زنجیره (کاتالوگ، قیمت ارزی، تاریخ‌ها،
-- رزروها و هر جدول/ویوی فعلی) + گران خودکار برای اشیای آینده.

grant select on all tables in schema public to service_role;

alter default privileges in schema public
  grant select on tables to service_role;
