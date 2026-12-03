-- Migration 161: calculator engine 1.4.1 — unit-aware tape pricing
-- قیمت قلم چسب اگر واحدش «متر» باشد همان قیمت هر متر است؛ در غیر این صورت
-- (عدد/رول/…) قیمت «یک رول» به طول mylar_tape_roll_length_m متر (پیش‌فرض ۶۶)
-- است و بهای هر متر = قیمت قلم ÷ طول رول. قبلاً قیمت قلم مستقیماً به‌عنوان
-- بهای هر متر ضرب می‌شد و تا ۶۶ برابر بیش‌حساب می‌شد. فقط نسخهٔ موتورِ
-- نسخهٔ فعال به‌روز می‌شود (همان الگوی بک‌فیل mig 158/160).

update calculator.formula_versions
set engine_version = 'calculator-engine-1.4.1'
where status = 'internal_active'
  and engine_version <> 'calculator-engine-1.4.1';
