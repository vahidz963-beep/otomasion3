-- Migration 160: calculator engine 1.4.0 — insulation applied once per winding
-- تغییر مدل عایق به درخواست کارگاه (اصلاح کاربر): نوار مایلار بعد از پایان
-- هر سیم‌پیچ (پیش‌فرض ۳ دور) پیچیده می‌شود، نه بعد از هر لایهٔ مسی.
-- کلیدهای فرمول عوض نمی‌شوند؛ فقط نسخهٔ موتورِ نسخهٔ فعال باید 1.4.0 شود
-- تا Edge Function و فرمول هم‌خوان بمانند (بک‌فیل مثل mig 158 بخش ۴).

update calculator.formula_versions
set engine_version = 'calculator-engine-1.4.0'
where status = 'internal_active'
  and engine_version <> 'calculator-engine-1.4.0';
