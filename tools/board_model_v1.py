# -*- coding: utf-8 -*-
"""مدل پیشنهادی محاسبهٔ هزینهٔ طراحی برد (نسخهٔ ۱) — همهٔ اعداد به تومان."""

RATE_HOUR   = 350_000     # نرخ ساعت مهندسی (تومان)
H_BASE      = 12          # ساعت پایه پروژه
FIXTURE_BASE= 3_000_000   # فیکسچر تست (تومان)
FIXTURE_PER_OUT = 400_000
BOM_FIXED   = 300_000     # تومان
BOM_PER_W   = 12_000      # تومان بر وات
ASM_FIXED   = 400_000
ASM_PER_COMP= 4_000
SAMPLES     = 3
SAMPLE_BOM_MULT = 1.15    # خرید خرد نمونه
PROFIT      = 30          # درصد
ROUND_TO    = 100_000     # گرد کردن تومان

LAYER_F = {2: 1.0, 4: 1.6, 6: 2.1, 8: 2.6}

FEATURES = {  # کلید: (برچسب، ساعت مهندسی، تعداد قطعه تخمینی)
    'pfc':      ('اصلاح ضریب توان (PFC)', 16, 25),
    'sync':     ('یکسوسازی سنکرون', 10, 12),
    'digital':  ('کنترل دیجیتال / میکروکنترلر', 24, 18),
    'comm':     ('ارتباطی (RS485/CAN/Modbus/BLE)', 18, 14),
    'protect':  ('حفاظت‌ها (OVP/OCP/OTP/SCP)', 8, 10),
    'emi':      ('فیلتر EMI و پیش‌اسکن', 12, 12),
    'thermal':  ('طراحی حرارتی (هیت‌سینک/فن)', 10, 8),
    'battery':  ('شارژر باتری (CC-CV)', 14, 16),
    'display':  ('نمایشگر / رابط کاربری', 8, 10),
}

def topo_factor(P, isolated):
    if not isolated: return 0.80, 'غیرایزوله (Buck/Boost)'
    if P <= 150:     return 1.00, 'ایزوله (Flyback/Forward)'
    if P <= 400:     return 1.20, 'ایزوله (Forward/نیم‌پل)'
    return 1.35, 'ایزوله (LLC / پل کامل)'

def estimate_area(P, isolated, ac, pfc, n_out):
    base_a, k_a = (9, 3.2) if isolated else (6, 2.4)
    a = (base_a + k_a * P ** 0.6)
    if not ac: a *= 0.92
    if pfc: a *= 1.15
    a *= 1 + 0.08 * (n_out - 1)
    return a

def eta(P, isolated, pfc):
    if not isolated: e = 0.92
    elif P <= 100:   e = 0.85
    elif P <= 300:   e = 0.88
    else:            e = 0.90
    return e

def model(P, ac, vin, wide, outputs, width_mm, height_mm, layers, features,
          qty, samples=SAMPLES):
    n_out = len(outputs)
    iso_out = sum(1 for o in outputs if o['iso'])
    pout = sum(o['v'] * o['i'] for o in outputs)
    tf, tf_label = topo_factor(P, iso_out == n_out and n_out > 0)
    isolated = (iso_out == n_out and n_out > 0)

    if width_mm and height_mm:
        area = width_mm * height_mm / 100.0; area_src = 'ورودی مشتری'
    else:
        area = estimate_area(P, isolated, ac, 'pfc' in features, n_out); area_src = 'تخمین موتور'
        r = 1.6
        height_mm = (area * 100 / r) ** 0.5; width_mm = height_mm * r

    e = eta(P, isolated, 'pfc' in features)
    iin = P / e / vin if vin else 0

    lf = LAYER_F.get(int(layers), 1.6)
    h_power = min(6 + 0.05 * P, 90) * tf
    h_input = (14 if ac else 2) + (4 if wide else 0)
    h_out = 8 * (n_out - 1) + 6 * iso_out + 4 * sum(1 for o in outputs if o['i'] > 10)
    h_layout = (area / 50.0) * 4 * lf
    h_feat = sum(FEATURES[f][1] for f in features)
    core = H_BASE + h_power + h_input + h_out + h_layout + h_feat
    h_val = core * 1.30
    h_total = h_val * 1.15

    nre = h_total * RATE_HOUR
    fixture = FIXTURE_BASE + FIXTURE_PER_OUT * n_out
    bom = (BOM_FIXED + BOM_PER_W * P) * (1.0 if isolated else 0.85) * (1 + 0.12 * (n_out - 1))
    n_comp = 30 + 0.18 * P + 12 * (n_out - 1) + 4 * len(features) + (25 if 'pfc' in features else 0)
    asm = ASM_FIXED + ASM_PER_COMP * n_comp
    unit_prod = bom + asm
    samples_cost = samples * (bom * SAMPLE_BOM_MULT + asm)
    prod = qty * unit_prod
    cost = nre + fixture + samples_cost + prod
    sale = cost * (1 + PROFIT / 100)
    unit_sale = round(sale / qty / ROUND_TO) * ROUND_TO
    total_sale = unit_sale * qty
    return dict(P=P, ac=ac, vin=vin, wide=wide, n_out=n_out, pout=pout, eta=e, iin=iin,
                topo=tf_label, tf=tf, area=area, area_src=area_src, w=width_mm, h=height_mm,
                layers=layers, lf=lf, qty=qty, h_power=h_power, h_input=h_input, h_out=h_out,
                h_layout=h_layout, h_feat=h_feat, core=core, h_val=h_val, h_total=h_total,
                nre=nre, fixture=fixture, bom=bom, n_comp=n_comp, asm=asm, unit_prod=unit_prod,
                samples=samples, samples_cost=samples_cost, prod=prod, cost=cost,
                sale=sale, unit_sale=unit_sale, total_sale=total_sale,
                design_only=nre + fixture + samples_cost)

if __name__ == '__main__':
    ex = {
     'A': model(50, False, 24, False, [{'v': 5, 'i': 10, 'iso': False}], None, None, 2, ['protect'], 10),
     'B': model(100, True, 220, False, [{'v': 12, 'i': 8, 'iso': True}], 80, 60, 2, ['protect', 'emi'], 10),
     'C': model(300, True, 220, True, [{'v': 12, 'i': 10, 'iso': True}, {'v': 5, 'i': 2, 'iso': True}],
                120, 80, 4, ['pfc', 'protect', 'emi', 'thermal'], 5),
     'D': model(1000, True, 220, True, [{'v': 48, 'i': 21, 'iso': True}], None, None, 6,
                ['pfc', 'sync', 'digital', 'protect', 'emi', 'thermal'], 20),
    }
    for k, r in ex.items():
        print(f"--- {k}: {r['P']}W {r['topo']} | A={r['area']:.0f}cm² ({r['area_src']}) {r['w']:.0f}x{r['h']:.0f}mm")
        print(f"  eta={r['eta']:.2f} Iin={r['iin']:.2f}A  H_core={r['core']:.1f} -> H={r['h_total']:.1f}h")
        print(f"  NRE={r['nre']/1e6:.1f}M fixture={r['fixture']/1e6:.1f}M samples={r['samples_cost']/1e6:.1f}M "
              f"BOM={r['bom']/1e6:.2f}M asm={r['asm']/1e6:.2f}M comps={r['n_comp']:.0f}")
        print(f"  unit_prod={r['unit_prod']/1e6:.2f}M qty={r['qty']} prod={r['prod']/1e6:.1f}M "
              f"cost={r['cost']/1e6:.1f}M sale={r['sale']/1e6:.1f}M unit_sale={r['unit_sale']/1e6:.3f}M "
              f"total={r['total_sale']/1e6:.1f}M")
