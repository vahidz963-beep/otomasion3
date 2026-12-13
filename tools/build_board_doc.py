# -*- coding: utf-8 -*-
import sys, html
sys.path.insert(0, 'tools')
from board_model_v2 import model, FEATURES, LAYER_F, QTY_TIERS, RATE_HOUR

def f(x, d=0):
    s = f"{x:,.{d}f}"
    return s.translate(str.maketrans('0123456789,', '۰۱۲۳۴۵۶۷۸۹٬'))

def M(x, d=1):   # میلیون تومان
    return f(x / 1_000_000, d) + ' م'

ex = [
 ("A — ۵۰ وات DC-DC ساده", model(50, False, 24, False, [{'v':5,'i':10,'iso':False}], None, None, 2, ['protect'], 10),
  "ورودی ۲۴VDC، یک خروجی ۵V/۱۰A غیرایزوله، ۲ لایه، ۱۰ عدد"),
 ("B — ۱۰۰ وات AC/DC تک‌خروجی", model(100, True, 220, False, [{'v':12,'i':8,'iso':True}], 80, 60, 2, ['protect','emi'], 10),
  "ورودی ۲۲۰VAC، خروجی ۱۲V/۸A ایزوله، ۸۰×۶۰mm، ۲ لایه، ۱۰ عدد"),
 ("C — ۳۰۰ وات دوخروجی با PFC", model(300, True, 220, True, [{'v':12,'i':10,'iso':True},{'v':5,'i':2,'iso':True}], 120, 80, 4, ['pfc','protect','emi','thermal'], 5),
  "ورودی ۲۲۰VAC، دو خروجی ۱۲V/۱۰A + ۵V/۲A هر دو ایزوله، ۱۲۰×۸۰mm، ۴ لایه، ۵ عدد"),
 ("D — ۱۰۰۰ وات صنعتی", model(1000, True, 220, True, [{'v':48,'i':21,'iso':True}], None, None, 6, ['pfc','sync','digital','protect','emi','thermal'], 20),
  "ورودی ۲۲۰VAC، خروجی ۴۸V/۲۱A ایزوله، ابعاد نامشخص (تخمین موتور)، ۶ لایه، ۲۰ عدد"),
]

def ex_table(r):
    rows = [
        ("توان خروجی کل (جمع V×I)", f(r['P']) + " W"),
        ("توپولوژی تشخیص‌داده‌شده", r['topo']),
        ("راندمان فرض‌شده مبدل (η)", f(r['eta']*100, 0) + "٪"),
        ("جریان ورودی محاسبه/کنترل", f(r['iin'], 2) + " A"),
        ("مساحت برآوردی برد", f(r['area'], 0) + " cm² — " + r['src']),
        ("ابعاد نمایشی (نسبت ۱٫۶)", f(r['W'], 0) + " × " + f(r['H'], 0) + " mm"),
        ("ساعت پایه: توان", f(r['h_power'], 0)),
        ("ساعت: ورودی (AC/عرض ورودی)", f(r['h_in'], 0)),
        ("ساعت: خروجی‌ها و ایزولاسیون", f(r['h_out'], 0)),
        ("ساعت: چیدمان و روتینگ (مساحت×لایه)", f(r['h_lay'], 0)),
        ("ساعت: ویژگی‌های تیک‌خورده", f(r['h_feat'], 0)),
        ("ساعت پایه پروژه", f(12, 0)),
        ("جمع ساعت پایه (Core)", f(r['core'], 0) + " h"),
        ("+ اعتبارسنجی ۳۰٪ و ذخیرهٔ ریسک ۱۵٪", "<b>" + f(r['hours'], 0) + " ساعت مهندسی</b>"),
        ("هزینهٔ مهندسی (NRE)", M(r['nre'])),
        ("فیکسچر تست و پروگرام", M(r['fixture'])),
        ("۳ نمونهٔ اولیه (BOM ×۱٫۱۵ + مونتاژ)", M(r['samples_cost'])),
        ("بهای تمام‌شدهٔ طراحی", M(r['design_cost'])),
        ("<b>قیمت طراحی (NRE) با سود ۳۰٪</b>", "<b>" + f(r['design_price']) + " تومان</b>"),
        ("BOM هر عدد (≈" + f(r['comps'], 0) + " قطعه)", M(r['bom'], 2)),
        ("مونتاژ/SMT/تست هر عدد", M(r['asm'], 2)),
        ("قیمت هر عدد با پلهٔ تعداد", "<b>" + f(r['unit_price']) + " تومان</b>"),
        ("هزینهٔ تولید سفارش (" + f(r['qty'], 0) + " عدد)", M(r['prod_total'])),
        ("<b>جمع کل پروژه</b>", "<b>" + f(r['total']) + " تومان</b>"),
    ]
    tr = "".join(f"<tr><th>{k}</th><td>{v}</td></tr>" for k, v in rows)
    return f"<table class='kv'>{tr}</table>"

feat_rows = "".join(
    f"<tr><td>{i+1}</td><td>{v[0]}</td><td>{f(v[1],0)}</td><td>{f(v[2],0)}</td></tr>"
    for i, (k, v) in enumerate(FEATURES.items()))

tier_rows = "".join(f"<tr><td>{f(t,0)} عدد و بیشتر</td><td>×{str(v).replace('0.','۰٫').replace('.','٫')}</td></tr>" for t, v in QTY_TIERS)

ex_html = ""
for title, r, sub in ex:
    ex_html += f"<section class='ex'><h3>{title}</h3><p class='sub'>{sub}</p>{ex_table(r)}</section>"

svg_w, svg_h = 120, 80
svg = f"""<svg viewBox="-14 -14 168 124" width="340" height="250" xmlns="http://www.w3.org/2000/svg">
<defs><pattern id="gr" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M6 0H0V6" fill="none" stroke="#eef2f7" stroke-width="0.6"/></pattern></defs>
<rect x="0" y="0" width="{svg_w}" height="{svg_h}" rx="3" fill="#fbfdff" stroke="#1B344F" stroke-width="1.6"/>
<rect x="0" y="0" width="{svg_w}" height="{svg_h}" rx="3" fill="url(#gr)"/>
<circle cx="3.5" cy="3.5" r="2.2" fill="none" stroke="#1B344F" stroke-width="1"/>
<circle cx="{svg_w-3.5}" cy="3.5" r="2.2" fill="none" stroke="#1B344F" stroke-width="1"/>
<circle cx="3.5" cy="{svg_h-3.5}" r="2.2" fill="none" stroke="#1B344F" stroke-width="1"/>
<circle cx="{svg_w-3.5}" cy="{svg_h-3.5}" r="2.2" fill="none" stroke="#1B344F" stroke-width="1"/>
<rect x="8" y="10" width="34" height="26" rx="2" fill="#fff" stroke="#cbd5e1" stroke-dasharray="2 1.5"/>
<text x="25" y="26" font-size="6.5" text-anchor="middle" fill="#475569">ورودی</text>
<rect x="50" y="12" width="26" height="22" rx="2" fill="#fff" stroke="#cbd5e1"/>
<rect x="52" y="34" width="22" height="18" rx="2" fill="#fff" stroke="#cbd5e1"/>
<rect x="80" y="46" width="26" height="22" rx="2" fill="#fff" stroke="#cbd5e1"/>
<rect x="84" y="10" width="30" height="30" rx="2" fill="#fff" stroke="#cbd5e1" stroke-dasharray="2 1.5"/>
<text x="99" y="28" font-size="6.5" text-anchor="middle" fill="#475569">ترانس/ایزوله</text>
<path d="M8 {svg_h/2} H{svg_w}" stroke="#F2B705" stroke-width="0.7" stroke-dasharray="4 3"/>
<circle cx="100" cy="120" r="0" fill="none"/>
<path d="M0 {svg_h+6} H{svg_w}" stroke="#1B344F" stroke-width="0.8" marker-start="url(#a)" marker-end="url(#a)"/>
<path d="M{svg_w+6} 0 V{svg_h}" stroke="#1B344F" stroke-width="0.8"/>
<text x="{svg_w/2}" y="{svg_h+13}" font-size="7" text-anchor="middle" fill="#1B344F">۱۲۰ mm</text>
<text x="{svg_w+9}" y="{svg_h/2}" font-size="7" fill="#1B344F" transform="rotate(90 {svg_w+9} {svg_h/2})" text-anchor="middle">۸۰ mm</text>
</svg>"""

doc = f"""<!DOCTYPE html><html lang="fa" dir="rtl"><head><meta charset="utf-8">
<title>مدل پیشنهادی محاسبهٔ هزینهٔ طراحی برد — آریامن</title>
<style>
body{{font-family:"Vazirmatn",Tahoma,system-ui,sans-serif;background:#f4f6fa;color:#16263a;line-height:1.9;margin:0;padding:28px}}
.wrap{{max-width:1000px;margin:0 auto}}
h1{{font-size:23px;color:#1B344F;border-bottom:3px solid #F2B705;padding-bottom:10px;margin:0 0 6px}}
h2{{font-size:18px;color:#1B344F;margin:30px 0 10px;padding-right:10px;border-right:4px solid #F2B705}}
h3{{font-size:15px;color:#1B344F;margin:16px 0 6px}}
.lead{{color:#5a6b7d;font-size:13.5px;margin:0 0 18px}}
.card{{background:#fff;border:1px solid #e3e9f1;border-radius:12px;padding:16px 18px;margin:12px 0;box-shadow:0 1px 2px rgba(16,34,56,.04)}}
table{{width:100%;border-collapse:collapse;font-size:13px;margin:8px 0}}
th,td{{border:1px solid #e3e9f1;padding:7px 9px;text-align:right;vertical-align:top}}
thead th{{background:#1B344F;color:#fff;font-weight:600}}
tbody tr:nth-child(even){{background:#f9fbfd}}
table.kv th{{width:56%;background:#f4f7fb;font-weight:500;color:#33465c}}
table.kv td{{font-weight:600}}
.ex{{background:#fff;border:1px solid #e3e9f1;border-radius:12px;padding:14px 18px;margin:14px 0}}
.sub{{color:#6b7c8f;font-size:12.5px;margin:0 0 8px}}
.note{{background:#fff8e1;border-right:5px solid #F2B705;border-radius:8px;padding:12px 14px;font-size:13px;margin:12px 0}}
.warn{{background:#fdecec;border-right:5px solid #d9534f;border-radius:8px;padding:12px 14px;font-size:13px;margin:12px 0}}
.ok{{background:#eefaf1;border-right:5px solid #2e9e5b;border-radius:8px;padding:12px 14px;font-size:13px;margin:12px 0}}
code{{background:#eef2f7;padding:1px 5px;border-radius:4px;font-size:12px;direction:ltr;display:inline-block}}
ol,ul{{padding-right:20px;margin:8px 0}} li{{margin:4px 0;font-size:13.5px}}
.pill{{display:inline-block;background:#1B344F;color:#fff;border-radius:20px;font-size:11.5px;padding:2px 10px;margin-left:6px}}
.formula{{background:#1B344F;color:#e8eef7;border-radius:10px;padding:12px 14px;font-size:12.5px;direction:ltr;text-align:left;font-family:ui-monospace,Menlo,monospace;line-height:1.9}}
.grid{{display:grid;grid-template-columns:1fr 1fr;gap:12px}} @media(max-width:760px){{.grid{{grid-template-columns:1fr}}}}
</style></head><body><div class="wrap">
<h1>مدل پیشنهادی محاسبهٔ هزینهٔ طراحی برد — نسخهٔ ۱ (برای بررسی)</h1>
<p class="lead">این سند فقط پیشنهاد است؛ هیچ کدی تغییر نکرده. اعداد همه به <b>تومان</b> و با نرخ ساعت مهندسی {f(RATE_HOUR)} تومان محاسبه شده‌اند. تأیید شما = شروع پیاده‌سازی.</p>

<div class="ok"><b>وضعیت فعلی:</b> در اتوماسیون از نسخهٔ ۱۴۱ یک «محاسبه‌گر برد» ساده هست: ۳۰ میلیون تومان قیمت پایهٔ ثابت + پلهٔ مساحت + پلهٔ توان + لایه + پیچیدگی + ۷ ویژگی. ایرادش این است که با ورودی/خروجی واقعی مشتری کاری ندارد، ایزولاسیون و تعداد خروجی را نمی‌بیند و «قیمت طراحی» و «قیمت هر عدد» را از هم جدا نمی‌کند. مدل زیر همان زیرساخت را نگه می‌دارد ولی منطق را جایگزین می‌کند.</div>

<h2>۱) ساختار فرم سایت</h2>
<p class="lead">دقیقاً مطابق چیزی که گفتید: ۴ بخش + سربرگ اطلاعات مشتری، به همان سبک صفحهٔ ترانس‌پیچی.</p>
<div class="card">
<table><thead><tr><th style="width:22%">بخش</th><th style="width:34%">فیلدها</th><th>قاعده</th></tr></thead><tbody>
<tr><td><b>سربرگ</b><br><span class="pill">اجباری</span></td><td>عنوان نمونه/پروژه · تعداد سفارش (عدد) · نام مشتری · شمارهٔ تماس · (اختیاری) ایمیل و نام شرکت</td><td>تعداد سفارش همان چیزی است که پلهٔ قیمت هر عدد را تعیین می‌کند</td></tr>
<tr><td><b>بخش ۲ — ورودی</b></td><td>توان مبدل (W) · نوع ورودی: <code>AC</code> یا <code>DC</code> (رادیو) · ولتاژ ورودی (V) · جریان ورودی (A) — <b>اختیاری</b> · تیک <b>ایزوله / غیرایزوله</b> کنار توان</td><td>جریان ورودی اگر خالی بماند، موتور خودش از توان ÷ (ولتاژ × راندمان) حساب می‌کند؛ اگر مشتری پر کرد، فقط کنترل می‌شود (اختلاف بیش از ۲۰٪ = هشدار «با توان خوانده نمی‌شود»)</td></tr>
<tr><td><b>بخش ۳ — خروجی</b></td><td>ردیف ۱: ولتاژ خروجی · جریان خروجی · تیک <b>ایزول کامل</b> — و دکمهٔ <b>«+ افزودن خروجی»</b></td><td>هر خروجی جدا؛ جمع توان خروجی‌ها باید ≈ توان مبدل باشد (اختلاف بیش از ۱۵٪ = هشدار). هر خروجی ایزوله، هزینه و ساعت جدا می‌گیرد</td></tr>
<tr><td><b>بخش ۴ — ابعاد و شکل</b></td><td>عرض × ارتفاع (mm) · شکل مجاز: مستطیل/مربع · محدودیت ارتفاع قطعات (mm) · محیط نصب (اختیاری)</td><td>اگر خالی بماند، موتور مساحت را تخمین می‌زند و ابعاد با نسبت ۱٫۶ نمایش می‌دهد (قابل تغییر)</td></tr>
<tr><td><b>بخش ۵ — ویژگی‌ها</b></td><td>۹ چک‌باکس (جدول پایین)</td><td>هر تیک = ساعت مهندسی + قطعه در BOM</td></tr>
</tbody></table>
</div>

<h2>۲) مدل محاسبه — مرحله‌به‌مرحله با اعداد</h2>

<h3>مرحلهٔ ۱ — فهمیدن نیازهای واقعی</h3>
<div class="formula">
P_out = Σ (V_out_i × I_out_i)  &nbsp;|&nbsp; n_out = تعداد خروجی &nbsp;|&nbsp; isolated = (همهٔ خروجی‌ها تیک ایزول) <br>
η = غیرایزوله ۰٫۹۲ / ایزوله ≤۱۰۰W ۰٫۸۵ / ≤۳۰۰W ۰٫۸۸ / وگرنه ۰٫۹۰ <br>
I_in = P_out ÷ (η × V_in)   — اگر I_in مشتری داده شد، فقط کنترل و هشدار <br>
Area = اگر ابعاد داده شد → W×H/۱۰۰ ; وگرنه → (a + b·P^۰٫۶) با a=۱۰، b=۴٫۲ ایزوله / a=۷، b=۳٫۲ غیرایزوله
</div>
<p class="lead">ضریب توپولوژی که روی ساعت کار اثر می‌گذارد: غیرایزوله ۱٫۰۰ (پایه) · ایزوله ≤۱۵۰W ۱٫۰ · ≤۴۰۰W ۱٫۲ · بالاتر ۱٫۳۵ (LLC/پل کامل).</p>

<h3>مرحلهٔ ۲ — ساعت مهندسی</h3>
<table><thead><tr><th style="width:30%">سرفصل</th><th style="width:42%">فرمول</th><th>سقف</th></tr></thead><tbody>
<tr><td>پایهٔ پروژه</td><td>۱۲ ساعت ثابت (خواندن نیاز، نقشهٔ کلی، تقسیم کار)</td><td>—</td></tr>
<tr><td>توان</td><td>(۶ + ۰٫۰۵ × توان) × ضریب توپولوژی</td><td>حداکثر ۹۰ ساعت</td></tr>
<tr><td>ورودی</td><td>AC = ۱۴ ساعت (EMI، یکسوسازی، فیلتر) · DC = ۲ ساعت · ورودی پهن (۸۵–۲۶۵V) +۴</td><td>—</td></tr>
<tr><td>خروجی‌ها</td><td>۸ ساعت × (تعداد خروجی − ۱) + ۶ ساعت × هر خروجی ایزوله + ۴ ساعت × هر خروجی بالای ۱۰ آمپر</td><td>—</td></tr>
<tr><td>چیدمان و روتینگ</td><td>(مساحت ÷ ۵۰) × ۴ × ضریب لایه (۲:۱ / ۴:۱٫۶ / ۶:۲٫۱ / ۸:۲٫۶)</td><td>—</td></tr>
<tr><td>ویژگی‌ها</td><td>جمع ساعت ویژگی‌های تیک‌خورده (جدول پایین)</td><td>—</td></tr>
<tr><td>اعتبارسنجی و ذخیرهٔ ریسک</td><td>جمع × ۱٫۳۰ × ۱٫۱۵</td><td>—</td></tr>
</tbody></table>
<div class="note"><b>چرا ۳۰٪ + ۱۵٪؟</b> ۳۰٪ برای شبیه‌سازی، بازبینی طراحی و اصلاح بعد از تست؛ ۱۵٪ ذخیرهٔ ریسک برای تغییرات مشتری و قطعات ناموجود. اگر نمی‌خواهید، هر دو در تنظیمات اتوماسیون صفر یا کم می‌شوند.</div>

<h3>مرحلهٔ ۳ — ویژگی‌های قابل تیک</h3>
<div class="card"><table><thead><tr><th style="width:6%">#</th><th>ویژگی</th><th style="width:18%">ساعت</th><th style="width:20%">قطعهٔ اضافه در BOM</th></tr></thead><tbody>{feat_rows}</tbody></table>
<p class="lead">۷ ویژگی فعلی اتوماسیون (ایزولاسیون، PFC، دیجیتال، ارتباطی، حفاظت، EMI، حرارتی) نگه داشته و «شارژر باتری» و «نمایشگر» اضافه شده. «ایزولاسیون» دیگر تیک جدا نیست، چون حالا خودِ تیک ایزول روی هر خروجی آن را حساب می‌کند.</p></div>

<h3>مرحلهٔ ۴ — بهای طراحی (NRE) و قیمت هر عدد</h3>
<div class="grid">
<div class="card"><b>طراحی (یک‌بار پرداخت)</b>
<table class="kv">
<tr><th>هزینهٔ مهندسی</th><td>ساعت‌ها × نرخ ساعت</td></tr>
<tr><th>فیکسچر تست و پروگرام</th><td>۳٬۰۰۰٬۰۰۰ + ۴۰۰٬۰۰۰ × تعداد خروجی</td></tr>
<tr><th>٣ نمونهٔ اولیه</th><td>۳ × (BOM × ۱٫۱۵ + مونتاژ)</td></tr>
<tr><th>BOM هر عدد</th><td>(۳۰۰٬۰۰۰ + ۱۲٬۰۰۰ × W) × (غیرایزوله ۰٫۸۵) × (۱ + ۰٫۱۲ × (خروجی−۱))</td></tr>
<tr><th>مونتاژ/SMT/تست هر عدد</th><td>۴۰۰٬۰۰۰ + ۶٬۰۰۰ × تعداد قطعه تقریبی</td></tr>
<tr><th>تعداد قطعه تقریبی</th><td>۳۰ + ۰٫۱۸×W + ۱۲×(خروجی−۱) + ۴×تعداد ویژگی + ۲۵ اگر PFC</td></tr>
</table></div>
<div class="card"><b>قیمت نهایی</b>
<table class="kv">
<tr><th>قیمت طراحی</th><td>(NRE × ۱٫۳۰) با گرد کردن به ۱ میلیون</td></tr>
<tr><th>پلهٔ تعداد روی هر عدد</th><td>جدول پایین</td></tr>
<tr><th>قیمت هر عدد</th><td>(BOM + مونتاژ) × ضریب پله × ۱٫۳۰ ، گرد به ۵۰٬۰۰۰</td></tr>
<tr><th>جمع پروژه</th><td>قیمت طراحی + تعداد × قیمت هر عدد</td></tr>
</table></div>
</div>
<div class="card"><b>پلهٔ تخفیف تعداد</b><table><thead><tr><th>تعداد سفارش</th><th>ضریب</th></tr></thead><tbody>{tier_rows}</tbody></table></div>

<h2>۳) چهار مثال عددی کامل</h2>
<p class="lead">همان چیزی که مشتری بعد از ثبت می‌بیند (به‌علاوهٔ نقشهٔ ابعادی).</p>
{ex_html}

<h2>۴) نقشهٔ ابعادی بعد از ثبت</h2>
<div class="grid">
<div class="card">{svg}
<p class="lead">نمونهٔ برد ۱۲۰×۸۰mm با محدودهٔ قطعات، محل ورودی/خروجی و سوراخ‌های نصب — همان خروجی SVG که در PDF هم می‌آید.</p></div>
<div class="card"><b>در نقشه چه چیزهایی نشان داده می‌شود؟</b>
<ul>
<li>مستطیل ابعاد واقعی با اندازه‌گذاری (mm)</li>
<li>نسبت ابعاد اگر مشتری نداده باشد، با برچسب «برآوردی»</li>
<li>محل سوراخ پیچ گوشه‌ها (R=۲mm)</li>
<li>بلوک ورودی، ناحیهٔ ترانس/ایزوله (اگر ایزوله)، بلوک‌های خروجی</li>
<li>محدودهٔ تخمینی قطعات و مسیر جداسازی (خط طلایی)</li>
<li>شکل مجاز: مستطیل یا مربع — اگر مشتری غیرممکن خواست، پیام «ابعاد درخواستی برای این توان کم است»</li>
</ul></div></div>

<h2>۵) انتشار، سفارش و پیام‌ها</h2>
<div class="card"><ul>
<li><b>انتشار/عدم انتشار</b> دقیقاً مثل محاسبه‌گر ترانس: هر نسخهٔ فرمول و هر قیمت، در اتوماسیون وضعیت «پیش‌نویس / منتشرشده / بازنشسته» دارد؛ تا منتشر نشود، مشتری قیمت نمی‌بیند (فقط «ثبت درخواست»).</li>
<li><b>ثبت سفارش</b> → ردیف در «سفارش‌های سایت و تولید» با منبع <code>wordpress</code> و شمارهٔ پیگیری.</li>
<li><b>لیست مخصوص سفارش‌های برد</b> در اتوماسیون: کد پیگیری، مشتری، توان/ورودی/خروجی‌ها، ابعاد، ویژگی‌ها، ساعت تخمینی، قیمت طراحی، قیمت هر عدد، وضعیت (در انتظار بررسی / تأییدشده / در طراحی / تحویل‌شده).</li>
<li><b>PDF یک‌برگه</b> برای مشتری: مشخصات درخواستی + نقشهٔ ابعادی + ریز قیمت + یادداشت اعتبار ۷ روز.</li>
</ul></div>

<h2>۶) اعداد قابل تنظیم در اتوماسیون</h2>
<table><thead><tr><th>پارامتر</th><th>مقدار پیشنهادی</th><th>کلید موجود/جدید</th></tr></thead><tbody>
<tr><td>نرخ ساعت مهندسی</td><td>{f(RATE_HOUR)} تومان</td><td><code>board_rate_hour_rial</code> (جدید)</td></tr>
<tr><td>سود طراحی / سود تولید</td><td>۳۰٪ / ۳۰٪</td><td><code>board_profit_percent</code> (موجود)</td></tr>
<tr><td>ضریب تعداد</td><td>۱ / ۰٫۹۶ / ۰٫۹۰ / ۰٫۸۴ / ۰٫۷۸</td><td>جدید</td></tr>
<tr><td>ضریب لایه</td><td>۲:۱ / ۴:۱٫۶ / ۶:۲٫۱ / ۸:۲٫۶</td><td>جایگزین <code>board_extra_layer_rial</code></td></tr>
<tr><td>ساعت ویژگی‌ها</td><td>جدول ۹ ردیفی</td><td>جایگزین <code>board_feature_*</code></td></tr>
<tr><td>مساحت/توان/پیچیدگی پله‌ای قدیمی</td><td><b>حذف</b> (با فرمول جدید پوشش داده می‌شود)</td><td><code>board_area_cost_*</code>, <code>board_power_cost_*</code>, <code>board_base_design_rial</code></td></tr>
<tr><td>گرد کردن</td><td>طراحی به ۱٬۰۰۰٬۰۰۰ · هر عدد به ۵۰٬۰۰۰</td><td><code>board_price_rounding_rial</code></td></tr>
</tbody></table>

<h2>۷) نکاتی که باید شما تأیید کنید</h2>
<div class="warn"><ol>
<li><b>نرخ ساعت مهندسی:</b> با ۳۵۰٬۰۰۰ تومان، طراحی ۱۰۰ وات = <b>۵۹ میلیون تومان</b>. اگر نرخ واقعی شما ۴۵۰٬۰۰۰ است، همین مثال ۷۶ میلیون می‌شود. عدد درست شما کدام است؟</li>
<li><b>ساختار قیمت:</b> «هزینهٔ طراحی (NRE) + قیمت هر عدد» را جدا نشان بدهیم (پیشنهاد من) یا یک مبلغ واحد؟</li>
<li><b>قدرت فرمول توان:</b> ۰٫۶ فقط برای تخمین مساحت است؛ اگر می‌دانید بردهای شما نسبت به توان بزرگ‌تر می‌شوند، این عدد را بالا می‌بریم.</li>
<li><b>نمونه:</b> ۳ نمونه در هزینهٔ طراحی بماند یا ۲ نمونه تا قیمت پایین‌تر بیاید؟</li>
<li><b>ویژگی‌ها:</b> ۹ مورد پیشنهادی کافی است یا موردی مثل «ضدآب/کانفورمال کوت» یا «مدار حفاظت ورودی برق‌گیر» را هم اضافه کنیم؟</li>
</ol></div>
<p class="lead">پس از تأیید این اعداد، پیاده‌سازی در سه گام انجام می‌شود: (۱) فرم جدید سایت با چند خروجی و ایزولاسیون و ابعاد و نقشه؛ (۲) موتور و Migration تنظیمات در اتوماسیون؛ (۳) لیست سفارش‌های برد + PDF + انتشار. هیچ بخشی از ترانس‌پیچی و دیتاشیت دست نمی‌خورد.</p>
</div></body></html>"""
open('/home/user/BOARD_CALCULATOR_MODEL_V1_FA.html', 'w', encoding='utf-8').write(doc)
print('doc written', len(doc))
