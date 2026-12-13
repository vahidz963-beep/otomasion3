# -*- coding: utf-8 -*-
"""مدل نسخهٔ ۲ — با ضریب ارزش طراحی، تحویل کامل دیتا و ویژگی‌های جدید."""
RATE_HOUR = 350_000
VALUE_FACTOR = 6.0          # ضریب ارزش طراحی (قابل تنظیم)
FULL_DATA_MULT = 1.5        # تحویل کامل دیتا و دایاگرام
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
    'pfc':       ('اصلاح ضریب توان (PFC)', 16, 25),
    'sync':      ('یکسوسازی سنکرون', 10, 12),
    'digital':   ('کنترل دیجیتال / میکرو', 24, 18),
    'comm':      ('ارتباطی RS485/CAN/Modbus/BLE', 18, 14),
    'protect':   ('حفاظت OVP/OCP/OTP/SCP', 8, 10),
    'input_ovp': ('حفاظت ولتاژ ورودی', 6, 8),
    'emi':       ('فیلتر EMI', 12, 12),
    'thermal':   ('طراحی حرارتی', 10, 8),
    'cc_ctrl':   ('کنترل جریان خروجی (CC)', 10, 8),
    'lownoise':  ('دقت بالا در نویز و ریپل خروجی', 14, 14),
    'adj_vout':  ('ولتاژ خروجی قابل تنظیم', 8, 8),
    'multi_out': ('چند خروجی (۲ و بیشتر)', 10, 12),
    'battery':   ('شارژر باتری CC-CV', 14, 16),
    'display':   ('نمایشگر / رابط کاربری', 8, 10),
}
QTY_TIERS = [(1, 1.00), (10, 0.96), (50, 0.90), (200, 0.84), (1000, 0.78)]

def topo(P, iso):
    if not iso: return 0.80, 'غیرایزوله (Buck/Boost)'
    if P <= 150: return 1.00, 'ایزوله — Flyback/Forward'
    if P <= 400: return 1.20, 'ایزوله — Forward/نیم‌پل'
    return 1.35, 'ایزوله — LLC/پل کامل'

def eta(P, iso):
    if not iso: return 0.92
    return 0.85 if P <= 100 else (0.88 if P <= 300 else 0.90)

def area_est(P, iso, ac, pfc, n):
    a = (10 + 4.2 * P ** 0.62) if iso else (7 + 3.2 * P ** 0.62)
    if not ac: a *= 0.92
    if pfc: a *= 1.15
    return a * (1 + 0.08 * (n - 1))

def tier(q):
    f = 1.0
    for t, v in QTY_TIERS:
        if q >= t: f = v
    return f

def model(P, ac, vin, wide, outputs, W, H, Hmax, shape, layers, feats, qty, full_data=False, vf=VALUE_FACTOR):
    n = len(outputs); iso_n = sum(1 for o in outputs if o['iso'])
    iso = (iso_n == n and n > 0)
    if n >= 2 and 'multi_out' not in feats: feats = list(feats) + ['multi_out']
    tf, tlabel = topo(P, iso)
    if W and H: area, src = W * H / 100.0, 'ورودی مشتری'
    else:
        area, src = area_est(P, iso, ac, 'pfc' in feats, n), 'تخمین موتور'
        r = 1.6; H = (area * 100 / r) ** 0.5; W = H * r
    e = eta(P, iso); iin = P / e / vin if vin else 0
    lf = LAYER_F.get(int(layers), 1.6)
    h_power = min(6 + 0.05 * P, 90) * tf
    h_in = (14 if ac else 2) + (4 if wide else 0)
    h_out = 6 * (n - 1) + 6 * iso_n + 4 * sum(1 for o in outputs if o['i'] > 10)
    h_lay = (area / 50.0) * 4 * lf
    h_feat = sum(FEATURES[f][1] for f in feats)
    core = H_BASE + h_power + h_in + h_out + h_lay + h_feat
    hours = core * 1.30 * 1.15
    nre = hours * RATE_HOUR
    fixture = FIXTURE_BASE + FIXTURE_PER_OUT * n
    bom = (BOM_FIXED + BOM_PER_W * P) * (1.0 if iso else 0.85) * (1 + 0.12 * (n - 1))
    comps = 30 + 0.18 * P + 12 * (n - 1) + 4 * len(feats) + (25 if 'pfc' in feats else 0)
    asm = ASM_FIXED + ASM_PER_COMP * comps
    samples_cost = SAMPLES * (bom * SAMPLE_BOM_MULT + asm)
    raw_cost = nre + fixture + samples_cost
    design_cost = raw_cost * vf                       # بهای طراحی با ضریب ارزش
    design_price = round(design_cost * (1 + MARGIN_DESIGN / 100) / 1_000_000) * 1_000_000
    if full_data:
        design_price = round(design_price * FULL_DATA_MULT / 1_000_000) * 1_000_000
    unit_cost = (bom + asm) * tier(qty)
    unit_price = round(unit_cost * (1 + MARGIN_PROD / 100) / 50_000) * 50_000
    return dict(P=P, iso=iso, topo=tlabel, area=area, src=src, W=W, H=H, Hmax=Hmax, shape=shape,
                eta=e, iin=iin, hours=hours, core=core, h_power=h_power, h_in=h_in, h_out=h_out,
                h_lay=h_lay, h_feat=h_feat, nre=nre, fixture=fixture, samples_cost=samples_cost,
                raw_cost=raw_cost, design_cost=design_cost, design_price=design_price,
                bom=bom, comps=comps, asm=asm, unit_cost=unit_cost, unit_price=unit_price,
                qty=qty, prod_total=qty * unit_price,
                total=design_price + qty * unit_price, full_data=full_data, vf=vf)

if __name__ == '__main__':
    A = model(50, False, 24, False, [{'v':5,'i':10,'iso':False}], None, None, 25, 'rect', 2, ['protect'], 10)
    B = model(100, True, 220, False, [{'v':12,'i':8,'iso':True}], 80, 60, 30, 'rect', 2, ['protect','input_ovp','emi'], 10)
    C = model(300, True, 220, True, [{'v':12,'i':10,'iso':True},{'v':5,'i':2,'iso':True}], 120, 80, 40, 'rect', 4,
              ['pfc','protect','input_ovp','emi','thermal','cc_ctrl','lownoise'], 5)
    D = model(1000, True, 220, True, [{'v':48,'i':21,'iso':True}], None, None, 60, 'rect', 6,
              ['pfc','sync','digital','protect','input_ovp','emi','thermal','lownoise','adj_vout'], 20)
    for name, r, fd in [('A', A, True), ('B', B, False), ('C', C, False), ('D', D, False)]:
        r2 = model(50, False, 24, False, [{'v':5,'i':10,'iso':False}], None, None, 25, 'rect', 2, ['protect'], 10, full_data=True) if fd else None
        print(f"{name}: {r['P']}W {r['topo']} | {r['hours']:.0f}h | بهای طراحی خام {r['raw_cost']/1e6:.1f}M → ×{r['vf']} = {r['design_cost']/1e6:.0f}M → قیمت طراحی {r['design_price']/1e6:.0f}M | هر عدد {r['unit_price']/1e6:.2f}M | جمع {r['total']/1e6:.0f}M")
        if r2: print(f"   A با تحویل کامل دیتا: قیمت طراحی {r2['design_price']/1e6:.0f}M | جمع {r2['total']/1e6:.0f}M")
