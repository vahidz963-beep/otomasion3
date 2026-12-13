# -*- coding: utf-8 -*-
"""مدل نهایی پیشنهادی — تفکیک «هزینهٔ طراحی (NRE)» از «قیمت هر عدد»."""
RATE_HOUR = 350_000
H_BASE = 12
FIXTURE_BASE = 3_000_000
FIXTURE_PER_OUT = 400_000
SAMPLES = 3
SAMPLE_BOM_MULT = 1.15
BOM_FIXED = 300_000
BOM_PER_W = 12_000
ASM_FIXED = 400_000
ASM_PER_COMP = 6_000
MARGIN_DESIGN = 30
MARGIN_PROD = 30
LAYER_F = {2: 1.0, 4: 1.6, 6: 2.1, 8: 2.6}
FEATURES = {
    'pfc': ('اصلاح ضریب توان (PFC)', 16, 25),
    'sync': ('یکسوسازی سنکرون', 10, 12),
    'digital': ('کنترل دیجیتال / میکرو', 24, 18),
    'comm': ('ارتباطی RS485/CAN/Modbus/BLE', 18, 14),
    'protect': ('حفاظت OVP/OCP/OTP/SCP', 8, 10),
    'emi': ('فیلتر EMI', 12, 12),
    'thermal': ('طراحی حرارتی', 10, 8),
    'battery': ('شارژر باتری CC-CV', 14, 16),
    'display': ('نمایشگر / رابط کاربری', 8, 10),
}
QTY_TIERS = [(1, 1.00), (10, 0.96), (50, 0.90), (200, 0.84), (1000, 0.78)]

def topo(P, iso):
    if not iso: return 0.80, 'غیرایزوله (Buck/Boost)'
    if P <= 150: return 1.00, 'ایزوله — Flyback/Forward'
    if P <= 400: return 1.20, 'ایزوله — Forward/نیم‌پل'
    return 1.35, 'ایزوله — LLC/پل کامل'

def area_est(P, iso, ac, pfc, n):
    a = (10 + 4.2 * P ** 0.62) if iso else (7 + 3.2 * P ** 0.62)
    if not ac: a *= 0.92
    if pfc: a *= 1.15
    return a * (1 + 0.08 * (n - 1))

def eta(P, iso, pfc):
    if not iso: return 0.92
    return 0.85 if P <= 100 else (0.88 if P <= 300 else 0.90)

def tier(q):
    f = 1.0
    for t, v in QTY_TIERS:
        if q >= t: f = v
    return f

def model(P, ac, vin, wide, outputs, W, H, layers, feats, qty):
    n = len(outputs); iso_n = sum(1 for o in outputs if o['iso'])
    iso = (iso_n == n and n > 0)
    tf, tlabel = topo(P, iso)
    if W and H: area, src = W * H / 100.0, 'ورودی مشتری'
    else:
        area, src = area_est(P, iso, ac, 'pfc' in feats, n), 'تخمین موتور'
        r = 1.6; H = (area * 100 / r) ** 0.5; W = H * r
    e = eta(P, iso, 'pfc' in feats)
    iin = P / e / vin if vin else 0
    lf = LAYER_F.get(int(layers), 1.6)
    h_power = min(6 + 0.05 * P, 90) * tf
    h_in = (14 if ac else 2) + (4 if wide else 0)
    h_out = 8 * (n - 1) + 6 * iso_n + 4 * sum(1 for o in outputs if o['i'] > 10)
    h_lay = (area / 50.0) * 4 * lf
    h_feat = sum(FEATURES[f][1] for f in feats)
    core = H_BASE + h_power + h_in + h_out + h_lay + h_feat
    h_val = core * 1.30
    hours = h_val * 1.15
    nre = hours * RATE_HOUR
    fixture = FIXTURE_BASE + FIXTURE_PER_OUT * n
    bom = (BOM_FIXED + BOM_PER_W * P) * (1.0 if iso else 0.85) * (1 + 0.12 * (n - 1))
    comps = 30 + 0.18 * P + 12 * (n - 1) + 4 * len(feats) + (25 if 'pfc' in feats else 0)
    asm = ASM_FIXED + ASM_PER_COMP * comps
    samples_cost = SAMPLES * (bom * SAMPLE_BOM_MULT + asm)
    design_cost = nre + fixture + samples_cost
    design_price = round(design_cost * (1 + MARGIN_DESIGN / 100) / 1_000_000) * 1_000_000
    unit_cost = (bom + asm) * tier(qty)
    unit_price = round(unit_cost * (1 + MARGIN_PROD / 100) / 50_000) * 50_000
    total = design_price + qty * unit_price
    return dict(P=P, iso=iso, topo=tlabel, tf=tf, area=area, src=src, W=W, H=H, eta=e, iin=iin,
                hours=hours, core=core, h_power=h_power, h_in=h_in, h_out=h_out, h_lay=h_lay, h_feat=h_feat,
                nre=nre, fixture=fixture, samples_cost=samples_cost, design_cost=design_cost,
                design_price=design_price, bom=bom, comps=comps, asm=asm, unit_cost=unit_cost,
                unit_price=unit_price, qty=qty, prod_total=qty * unit_price, total=total, tf_=tf)

if __name__ == '__main__':
    ex = {
     'A 50W DC-DC': model(50, False, 24, False, [{'v': 5, 'i': 10, 'iso': False}], None, None, 2, ['protect'], 10),
     'B 100W AC/DC': model(100, True, 220, False, [{'v': 12, 'i': 8, 'iso': True}], 80, 60, 2, ['protect', 'emi'], 10),
     'C 300W 2out': model(300, True, 220, True, [{'v': 12, 'i': 10, 'iso': True}, {'v': 5, 'i': 2, 'iso': True}], 120, 80, 4, ['pfc', 'protect', 'emi', 'thermal'], 5),
     'D 1000W': model(1000, True, 220, True, [{'v': 48, 'i': 21, 'iso': True}], None, None, 6, ['pfc', 'sync', 'digital', 'protect', 'emi', 'thermal'], 20),
    }
    for k, r in ex.items():
        print(f"--- {k}: {r['P']}W {r['topo']} | {r['area']:.0f}cm² ({r['src']}) ~{r['W']:.0f}x{r['H']:.0f}mm | η={r['eta']:.2f} Iin={r['iin']:.2f}A")
        print(f"    ساعت: توان {r['h_power']:.0f} + ورودی {r['h_in']:.0f} + خروجی {r['h_out']:.0f} + چیدمان {r['h_lay']:.0f} + ویژگی {r['h_feat']:.0f} + پایه 12 = {r['core']:.0f} → نهایی {r['hours']:.0f} h")
        print(f"    NRE {r['nre']/1e6:.1f}M + فیکسچر {r['fixture']/1e6:.1f}M + نمونه {r['samples_cost']/1e6:.1f}M = بهای طراحی {r['design_cost']/1e6:.1f}M → قیمت طراحی {r['design_price']/1e6:.0f}M تومان")
        print(f"    BOM {r['bom']/1e6:.2f}M ({r['comps']:.0f} قطعه) + مونتاژ {r['asm']/1e6:.2f}M → هر عدد {r['unit_price']/1e6:.2f}M تومان × {r['qty']} = {r['prod_total']/1e6:.1f}M")
        print(f"    جمع پروژه: {r['total']/1e6:.0f}M تومان")
