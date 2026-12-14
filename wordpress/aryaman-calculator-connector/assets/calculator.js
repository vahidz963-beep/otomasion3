(() => {
  'use strict';
  const config = Object.assign({
    catalogUrl: '/wp-json/aryaman-calculator/v1/catalog',
    quoteUrl: '/wp-json/aryaman-calculator/v1/quote',
    confirmUrl: '/wp-json/aryaman-calculator/v1/confirm',
    cartUrl: '/wp-json/aryaman-calculator/v1/cart',
    cartAddBase: '/',
    cartAddNonce: '',
    boardQuoteUrl: '/wp-json/aryaman-calculator/v1/board-quote',
    boardConfirmUrl: '/wp-json/aryaman-calculator/v1/board-confirm',
    nonce: '',
    woocommerce: false,
  }, window.AryamanCalculatorConfig || {});
  const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
  const numberFa = (value, digits = 0) => Number(value || 0).toLocaleString('fa-IR', { maximumFractionDigits: digits });
  const toman = (rial) => `${numberFa(Math.round(Number(rial || 0) / 10))} تومان`;
  const toFaDigits = (value) => String(value ?? '').replace(/[0-9]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[Number(d)]);

  /* 1.9.13: متن خام cURL هرگز به بازدیدکننده نشان داده نمی‌شود؛ پیام قابل‌فهم
     جایش را می‌گیرد و متن اصلی در error.raw برای «جزئیات فنی» می‌ماند. */
  const looksLikeCurl = (text) => /cURL error|timed out|Connection refused|Could not resolve host|SSL/i.test(String(text || ''));
  const NET_TIMEOUT_MESSAGE = 'سرور سایت به سرویس محاسبه دسترسی ندارد (اتصال برقرار نشد). این مشکل از فرم یا تنظیمات محاسبه نیست؛ باید پشتیبانی هاست خروجی پورت ۴۴۳ به سرویس محاسبه را مجاز کند.';
  function friendlyMessage(raw) {
    const text = String(raw || '');
    if (/cURL error 28|timed out/i.test(text)) return NET_TIMEOUT_MESSAGE;
    if (/cURL error 6|Could not resolve host/i.test(text)) return 'نشانی سرویس محاسبه اشتباه است یا IP آن پیدا نمی‌شود.';
    if (/cURL error 7|Connection refused/i.test(text)) return 'سرویس محاسبه به درخواست پاسخ نداد. چند لحظه بعد دوباره تلاش کنید.';
    if (looksLikeCurl(text)) return 'ارتباط با سرویس محاسبه برقرار نشد. لطفاً چند لحظه بعد دوباره تلاش کنید.';
    return text || 'ارتباط با مرکز محاسبه ناموفق بود.';
  }

  async function request(url, options = {}) {
    let response;
    try {
      response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json', ...(options.headers || {}) } });
    } catch (networkError) {
      const err = new Error('ارتباط با سایت برقرار نشد. اتصال اینترنت خود را بررسی کنید و دوباره تلاش کنید.');
      err.raw = networkError && networkError.message;
      throw err;
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      const raw = body.message || body.error || '';
      const err = new Error(friendlyMessage(raw));
      err.status = response.status; err.body = body; err.raw = raw;
      throw err;
    }
    return body;
  }

  /*
   * 1.9.5 (گزینهٔ A): افزودن به سبد از مسیر استاندارد ووکامرس.
   * یک ریدایرکت کامل صفحه انجام می‌شود تا ووکامرس نشست/کوکی را بسازد و ردیف
   * جدید در سبد باقی بماند. هیچ صف یا درخواست REST برای سبد استفاده نمی‌شود.
   */
  const addToCartUrl = (quoteId) => {
    const base = config.cartAddBase || '/';
    const nonce = config.cartAddNonce || '';
    return `${base}${base.includes('?') ? '&' : '?'}aryaman_quote=${encodeURIComponent(quoteId)}&_wpnonce=${encodeURIComponent(nonce)}`;
  };

  let lastQuoteData = null;

  function openReportInPage(html, label) {
    const existing = document.getElementById('ary-report-overlay');
    if (existing) existing.remove();
    const overlay = document.createElement('div');
    overlay.id = 'ary-report-overlay';
    overlay.style.cssText = 'position:fixed;inset:0;z-index:99999;background:rgba(13,31,53,.55);display:flex;align-items:stretch;justify-content:center;padding:14px';
    const frameWrap = document.createElement('div');
    frameWrap.style.cssText = 'position:relative;width:min(100%,900px);background:#fff;border-radius:14px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.4);display:flex;flex-direction:column';
    const bar = document.createElement('div');
    bar.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:10px;background:#10243d;color:#fff;padding:10px 14px;font:700 14px/1 sans-serif;direction:rtl';
    bar.innerHTML = `<span>${label}</span><span style="display:flex;gap:8px"><button type="button" data-ary-print style="background:#f2b705;color:#233246;border:0;border-radius:8px;padding:8px 14px;font:900 13px sans-serif;cursor:pointer">دانلود PDF (ذخیره فایل)</button><button type="button" data-ary-close style="background:rgba(255,255,255,.14);color:#fff;border:0;border-radius:8px;padding:8px 12px;font:800 13px sans-serif;cursor:pointer">بستن</button></span>`;
    const frame = document.createElement('iframe');
    frame.style.cssText = 'flex:1;border:0;width:100%;background:#fff';
    frameWrap.appendChild(bar); frameWrap.appendChild(frame);
    overlay.appendChild(frameWrap);
    document.body.appendChild(overlay);
    frame.srcdoc = html;
    const printFrame = () => frame.contentWindow.focus();
    bar.querySelector('[data-ary-print]').addEventListener('click', () => { printFrame(); frame.contentWindow.print(); });
    bar.querySelector('[data-ary-close]').addEventListener('click', () => overlay.remove());
    overlay.addEventListener('click', (event) => { if (event.target === overlay) overlay.remove(); });
  }

  function printCustomerReport(quoteData, code, payload, modelCode) {
    const engineering = quoteData.engineering || {};
    const components = quoteData.components || {};
    const bobbin = components.bobbin || {};
    const options = { lang: 'en' };
    const fillSvg = window.AryDiagramFill(bobbin, engineering, options);
    const pinSvg = window.AryDiagramPin(bobbin, engineering, options);
    window.AryReportLogo = `${(window.AryamanCalculatorConfig || {}).pluginUrl || ''}assets/aryaman-report-logo.png`;
    const html = window.AryReportBuildTransformer({
      code,
      model: modelCode || '',
      createdAt: quoteData.createdAt || new Date().toISOString(),
      customerName: payload.customer_name,
      customerPhone: payload.customer_phone,
      projectTitle: payload.project_title,
      orderType: payload.order_type,
      quantity: payload.quantity,
      hasGap: payload.has_gap,
      gapValueUm: payload.gap_value_um || null,
      core: components.core || {},
      bobbin,
      engineering,
      publicResult: quoteData.result || {},
      inventory: quoteData.inventory || [],
      fillSvg,
      pinSvg,
    });
    openReportInPage(html, `گزارش مشتری — ${code}`);
  }


  function windingRow(index, wires, maxPin) {
    const pinOptions = (selected) => Array.from({ length: maxPin }, (_, pin) => `<option value="${pin + 1}" ${pin + 1 === selected ? 'selected' : ''}>${numberFa(pin + 1)}</option>`).join('');
    const wireOptions = wires.map((wire) => `<option value="${esc(wire.id)}">${numberFa(wire.diameter_mm, 2)}mm${wire.awg ? ` (AWG ${esc(wire.awg)})` : ''}</option>`).join('');
    const startPin = Math.min(maxPin, index * 2 + 1);
    const endPin = Math.min(maxPin, index * 2 + 2);
    const name = index === 0 ? 'اولیه' : index === 1 ? 'ثانویه' : `نمونه ${numberFa(index + 1)}`;
    return `<tr data-winding><td class="ary-row-no">N${index + 1}</td><td><input data-key="name" value="${esc(name)}"></td><td><select data-key="start_pin">${pinOptions(startPin)}</select></td><td><select data-key="end_pin">${pinOptions(endPin)}</select></td><td><input data-key="turns" type="number" min="1" value="${index === 0 ? 100 : 20}"></td><td><select data-key="wire_id">${wireOptions}</select></td><td><input data-key="strands" type="number" min="1" max="20" value="1"></td><td><select data-key="arrangement"><option value="side" title="رشته‌ها کنار هم، هر دور تخت">کنارهم</option><option value="bundle" title="رشته‌ها تابیده (مثل کابل)">تابیده</option></select></td><td title="دور چسب مایلار بعد از پایان همین سیم‌پیچ"><input data-key="insulation_wraps" type="number" min="0" max="20" value="3"></td><td><select data-key="direction"><option value="cw">ساعتگرد</option><option value="ccw">پادساعتگرد</option></select></td><td><button type="button" class="ary-row-del" data-remove-winding aria-label="حذف سیم‌پیچ">×</button></td></tr>`;
  }
  function windingTableShell(wires, maxPin) {
    return `<div class="ary-table-wrap ary-wind-table-wrap"><table class="ary-technical-table ary-wind-table"><thead><tr><th>ردیف</th><th>نام</th><th>شروع</th><th>پایان</th><th>دور</th><th>سیم</th><th>رشته</th><th>آرایش</th><th>چسب بعد سیم‌پیچ (دور)</th><th>جهت</th><th></th></tr></thead><tbody data-windings></tbody></table></div>`;
  }

  function renderApp(root, catalog) {
    const cores = catalog.cores || [];
    const bobbins = catalog.bobbins || [];
    const wires = catalog.wires || [];
    root.innerHTML = `<div class="ary-head"><span>مرکز محاسبه آریامن</span><h2>محاسبه ترانس سفارشی</h2></div><div class="ary-body">
<div class="ary-stale-notice" data-stale-notice hidden></div>
<section class="ary-fieldset"><div class="ary-legend"><i>۱</i><div><h3>اطلاعات مشتری و سفارش</h3><small>نوع سفارش، تعداد و مشخصات تماس</small></div></div><div class="ary-grid"><label>نوع سفارش<select data-order-type><option value="sample">سفارش نمونه ترانس · ۱–۹۹ عدد</option><option value="production">سفارش تعداد · +۱۰۰ عدد</option></select></label><label>تعداد سفارش<input data-quantity type="number" min="1" max="99" value="1"></label></div><div class="ary-grid" style="margin-top:10px"><label>عنوان پروژه<input data-project></label><label>نام مشتری<input data-customer-name autocomplete="name"></label><label>شماره تماس<input data-customer-phone inputmode="tel" autocomplete="tel"></label></div></section>
<section class="ary-fieldset"><div class="ary-legend"><i>۲</i><div><h3>انتخاب هسته و بوبین</h3><small>مدل فریت، بوبین متناظر و وضعیت گپ</small></div></div><div class="ary-grid"><label>مدل هسته<select data-core><option value="">انتخاب هسته</option>${cores.map((core) => `<option value="${esc(core.id)}" ${core.calculable ? '' : 'disabled'}>${esc(core.model_code)}${core.calculable ? '' : ' · نیازمند تکمیل'}</option>`).join('')}</select><small data-core-stock class="ary-stock-hint">پس از انتخاب، وضعیت موجودی نمایش داده می‌شود.</small></label><label>مدل بوبین<select data-bobbin disabled><option value="">ابتدا هسته را انتخاب کنید</option></select><small data-bobbin-stock class="ary-stock-hint">پس از انتخاب، وضعیت موجودی نمایش داده می‌شود.</small></label><label class="ary-check ary-span-2"><input data-gap type="checkbox"><span>هسته دارای گپ است</span></label><label class="ary-check ary-gap-value" data-gap-value-wrap><input data-gap-value type="number" min="1" step="1" placeholder="مثلاً 300"><span>مقدار گپ (µm)</span></label></div></section>
<section class="ary-fieldset"><div class="ary-legend"><i>۳</i><div><h3>اطلاعات سیم‌پیچ‌ها</h3><small>دور، سیم، رشته، آرایش، چسب پایانی هر سیم‌پیچ و جهت</small></div></div><div data-windings-shell></div><div class="ary-winding-footer"><button type="button" data-add-winding>+ افزودن سیم‌پیچ</button></div><div class="ary-live-fill" data-live-fill><div><span>درصد پرشدگی پنجره</span><b>—</b></div><div class="ary-live-fill__track"><i></i></div><small>پس از انتخاب هسته، بوبین و سیم به‌صورت خودکار نمایش داده می‌شود.</small></div></section>
<details class="ary-optional"><summary><div class="ary-legend"><i>۴</i><div><h3>اطلاعات اختیاری</h3><small>اندوکتانس‌ها و توضیحات — در صورت نیاز باز کنید؛ خالی بماند لحاظ نمی‌شود.</small></div></div></summary><div class="ary-grid" style="margin-top:10px"><label>اندوکتانس اولیه (mH)<input data-ind-primary inputmode="decimal" placeholder="مثلاً 12.5"></label><label>اندوکتانس ثانویه (mH)<input data-ind-secondary inputmode="decimal" placeholder="مثلاً 3.2"></label><label>اندوکتانس نشتی (µH)<input data-ind-leakage inputmode="decimal" placeholder="مثلاً 45"></label></div><label style="margin-top:10px">شرح و توضیحات تکمیلی<textarea data-notes rows="3" placeholder="هر نکتهٔ اضافه دربارهٔ طراحی، ساخت یا تست"></textarea></label></details>
<div data-message></div><button type="button" class="ary-submit" data-submit>محاسبه و نمایش نتیجه</button><div data-result></div></div>`;
    const coreSelect = root.querySelector('[data-core]');
    const bobbinSelect = root.querySelector('[data-bobbin]');
    const message = root.querySelector('[data-message]');
    const resultHost = root.querySelector('[data-result]');
    const liveHost = root.querySelector('[data-live-fill]');
    const quantity = root.querySelector('[data-quantity]');
    const orderType = root.querySelector('[data-order-type]');
    const windingsShell = root.querySelector('[data-windings-shell]');
    let windingCount = 0;
    let maxPin = 10;
    let pendingPayload = null;
    let liveTimer = null;
    let liveSequence = 0;
    windingsShell.innerHTML = windingTableShell(wires, maxPin);
    const windingsHost = root.querySelector('[data-windings]');

    function buildPayload() {
      const rows = [...windingsHost.querySelectorAll('[data-winding]')].map((row) => Object.fromEntries([...row.querySelectorAll('[data-key]')].map((input) => [input.dataset.key, ['start_pin', 'end_pin', 'turns', 'strands', 'insulation_wraps'].includes(input.dataset.key) ? Number(input.value) : input.value])));
      return {
        core_id: coreSelect.value,
        bobbin_id: bobbinSelect.value,
        order_type: orderType.value,
        quantity: Number(quantity.value),
        customer_name: root.querySelector('[data-customer-name]').value,
        customer_phone: root.querySelector('[data-customer-phone]').value,
        project_title: root.querySelector('[data-project]').value,
        has_gap: root.querySelector('[data-gap]').checked,
        gap_value_um: root.querySelector('[data-gap]').checked ? (Number(root.querySelector('[data-gap-value]').value) || null) : null,
        test_data: {
          ind_primary: (root.querySelector('[data-ind-primary]')?.value || '').trim(),
          ind_secondary: (root.querySelector('[data-ind-secondary]')?.value || '').trim(),
          ind_leakage: (root.querySelector('[data-ind-leakage]')?.value || '').trim(),
          notes: (root.querySelector('[data-notes]')?.value || '').trim(),
        },
        windings: rows.map((row) => ({ ...row, arrangement: row.arrangement === 'bundle' ? 'bundle' : 'side', layer_mode: 'auto', requested_layers: 1 })),
      };
    }

    function invalidateResult() {
      pendingPayload = null;
      resultHost.innerHTML = '';
      message.innerHTML = '';
    }

    async function updateLiveFill() {
      const sequence = ++liveSequence;
      const payload = buildPayload();
      if (!payload.core_id || !payload.bobbin_id || !payload.windings.length || payload.windings.some((row) => !row.wire_id || !row.turns)) {
        liveHost.className = 'ary-live-fill';
        liveHost.querySelector('b').textContent = '—';
        liveHost.querySelector('i').style.width = '0%';
        return;
      }
      liveHost.classList.add('loading');
      liveHost.querySelector('b').textContent = 'در حال به‌روزرسانی…';
      try {
        const response = await fetch(config.quoteUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ payload }) });
        const data = await response.json().catch(() => ({}));
        if (sequence !== liveSequence) return;
        const percent = Number(data.engineering?.occupancy_percent || 0);
        if (!response.ok && !percent) {
          liveHost.className = 'ary-live-fill';
          liveHost.querySelector('b').textContent = '—';
          liveHost.querySelector('i').style.width = '0%';
          liveHost.querySelector('small').textContent = data.error || 'محاسبه زنده ناموفق بود.';
          return;
        }
        const over = percent > 100;
        liveHost.className = `ary-live-fill ${over ? 'danger' : percent >= 90 ? 'warning' : 'ok'}`;
        liveHost.querySelector('b').textContent = `${numberFa(percent, 1)}٪${over ? ' — بیش از ظرفیت' : ''}`;
        liveHost.querySelector('i').style.width = over ? '100%' : `${Math.min(100, Math.max(0, percent))}%`;
        liveHost.querySelector('small').textContent = over
          ? `پرشدگی بیش از حد مجاز است — پنجره ${numberFa(percent, 1)}٪ پر شده (${numberFa(percent - 100, 1)}٪ بیش از ظرفیت مجاز)؛ قابل سیم‌پیچی و سفارش نیست.`
          : percent >= 90 ? `پنجره ${numberFa(percent, 1)}٪ پر است — نیازمند بازبینی کارگاهی.` : 'پرشدگی مجاز؛ با تغییر مشخصات به‌صورت خودکار به‌روزرسانی می‌شود.';
      } catch (error) {
        if (sequence !== liveSequence) return;
        liveHost.className = 'ary-live-fill';
        liveHost.querySelector('small').textContent = friendlyMessage(error && error.message);
      }
    }

    function scheduleLiveFill() {
      window.clearTimeout(liveTimer);
      liveTimer = window.setTimeout(updateLiveFill, 1100);
    }

    function addWinding() {
      if (windingCount >= 12) return;
      windingsHost.insertAdjacentHTML('beforeend', windingRow(windingCount, wires, maxPin));
      windingCount += 1;
      invalidateResult();
      scheduleLiveFill();
    }
    addWinding(); addWinding();

    coreSelect.addEventListener('change', () => {
      const selectedCore = cores.find((item) => item.id === coreSelect.value);
      const coreStock = root.querySelector('[data-core-stock]');
      coreStock.className = `ary-stock-hint ${selectedCore ? (selectedCore.available ? 'ok' : 'bad') : ''}`;
      coreStock.textContent = selectedCore ? (selectedCore.available ? `موجودی قابل سفارش: ${numberFa(selectedCore.available_qty ?? 0)} عدد` : 'ناموجود') : 'پس از انتخاب، وضعیت موجودی نمایش داده می‌شود.';
      const list = bobbins.filter((item) => item.core_id === coreSelect.value);
      bobbinSelect.disabled = !list.length;
      bobbinSelect.innerHTML = list.length ? `<option value="">انتخاب بوبین</option>${list.map((item) => `<option value="${esc(item.id)}">${esc(item.pins)} پین · ${esc(item.mount_orientation)}</option>`).join('')}` : '<option value="">بوبین کامل ثبت نشده است</option>';
      const bobbinStock = root.querySelector('[data-bobbin-stock]');
      bobbinStock.className = 'ary-stock-hint';
      bobbinStock.textContent = 'پس از انتخاب، وضعیت موجودی نمایش داده می‌شود.';
    });
    bobbinSelect.addEventListener('change', () => {
      const selected = bobbins.find((item) => item.id === bobbinSelect.value);
      const bobbinStock = root.querySelector('[data-bobbin-stock]');
      bobbinStock.className = `ary-stock-hint ${selected ? (selected.available ? 'ok' : 'bad') : ''}`;
      bobbinStock.textContent = selected ? (selected.available ? `موجودی قابل سفارش: ${numberFa(selected.available_qty ?? 0)} عدد` : 'ناموجود') : 'پس از انتخاب، وضعیت موجودی نمایش داده می‌شود.';
      if (!selected) return;
      maxPin = String(selected.pins).split('+').reduce((sum, part) => sum + Number(part || 0), 0) || 10;
      windingsHost.querySelectorAll('[data-winding]').forEach((row, index) => {
        ['start_pin', 'end_pin'].forEach((key, keyIndex) => {
          const select = row.querySelector(`[data-key="${key}"]`);
          const preferred = Math.min(maxPin, Number(select.value) || index * 2 + keyIndex + 1);
          select.innerHTML = Array.from({ length: maxPin }, (_, pin) => `<option value="${pin + 1}" ${pin + 1 === preferred ? 'selected' : ''}>${numberFa(pin + 1)}</option>`).join('');
        });
      });
    });
    const gapCheck = root.querySelector('[data-gap]');
    const gapWrap = root.querySelector('[data-gap-value-wrap]');
    gapCheck.addEventListener('change', () => { gapWrap.classList.toggle('ary-show', gapCheck.checked); });
    orderType.addEventListener('change', () => {
      if (orderType.value === 'production') { quantity.min = '100'; quantity.removeAttribute('max'); if (Number(quantity.value) < 100) quantity.value = '100'; }
      else { quantity.min = '1'; quantity.max = '99'; if (Number(quantity.value) > 99) quantity.value = '1'; }
    });
    root.addEventListener('input', (event) => {
      if (!event.target.closest('[data-result]')) invalidateResult();
      if (event.target.matches('[data-quantity],[data-gap],[data-gap-value],[data-key]')) scheduleLiveFill();
    });
    root.addEventListener('change', (event) => {
      if (!event.target.closest('[data-result]')) invalidateResult();
      if (event.target.matches('[data-core],[data-bobbin],[data-order-type],[data-quantity],[data-gap],[data-gap-value],[data-key]')) scheduleLiveFill();
    });
    root.querySelector('[data-add-winding]').addEventListener('click', addWinding);
    windingsHost.addEventListener('click', (event) => {
      if (!event.target.matches('[data-remove-winding]') || windingCount <= 1) return;
      event.target.closest('[data-winding]').remove(); windingCount -= 1;
      windingsHost.querySelectorAll('[data-winding]').forEach((row, index) => { row.querySelector('.ary-row-no').textContent = numberFa(index + 1); });
      invalidateResult(); scheduleLiveFill();
    });

    function renderOverCapacity(eng, payload) {
      const percent = Number(eng.occupancy_percent || 0);
      const over = Math.max(0, percent - 100);
      const bobbin = bobbins.find((item) => item.id === payload.bobbin_id) || {};
      const technicalRows = (eng.rows || []).map((row) => `<tr><td>${numberFa(row.line_no)}</td><td><b>${esc(row.name)}</b></td><td>${numberFa(row.start_pin)} ← ${numberFa(row.end_pin)}</td><td>${numberFa(row.turns)}</td><td>${numberFa(row.wire_diameter_mm, 3)} mm</td><td>${numberFa(row.strands)}</td><td>${numberFa(row.calculated_layers)}</td><td>${row.direction === 'ccw' ? 'پادساعتگرد' : 'ساعتگرد'}</td></tr>`).join('');
      resultHost.innerHTML = `<div class="ary-over-panel"><div class="ary-over-head"><h3>پرشدگی پنجره بیش از ظرفیت مجاز</h3><div class="ary-live-fill danger"><div><span>پرشدگی پنجره</span><b>${numberFa(percent, 1)}٪ — بیش از ظرفیت</b></div><div class="ary-live-fill__track"><i style="width:100%"></i></div><small>۱۰۰٪ ظرفیت بوبین پر شده و ${numberFa(over, 1)}٪ اضافه‌تر است؛ این ترکیب قابل سیم‌پیچی و سفارش نیست.</small></div></div><p class="ary-over-note">پنجره بوبین انتخابی گنجایش این سیم‌پیچی را ندارد. برای ادامه یکی از این موارد را اصلاح کنید: <b>تعداد دور</b> را کم کنید، <b>قطر سیم یا تعداد رشته</b> را کاهش دهید، یا <b>هسته و بوبین بزرگ‌تر</b> انتخاب کنید.</p><div class="ary-table-wrap"><table class="ary-technical-table"><thead><tr><th>ردیف</th><th>نام</th><th>پین</th><th>دور</th><th>سیم</th><th>رشته</th><th>لایه</th><th>جهت</th></tr></thead><tbody>${technicalRows}</tbody></table></div><div class="ary-diagram-grid"><figure class="ary-diagram-card"><figcaption>نقشه ۱ — پرشدگی سیم‌پیچ‌ها</figcaption><div class="ary-diagram-svg">${window.AryDiagramFill(bobbin, eng, { lang: 'fa' })}</div></figure><figure class="ary-diagram-card"><figcaption>نقشه ۲ — نمای بالای پایه و سیم‌پیچی</figcaption><div class="ary-diagram-svg">${window.AryDiagramPin(bobbin, eng, { lang: 'fa', pinLabelGap: 20 })}</div></figure></div></div>`;
    }

    root.querySelector('[data-submit]').addEventListener('click', async () => {
      message.innerHTML = '';
      const button = root.querySelector('[data-submit]');
      const payload = buildPayload();
      button.disabled = true; button.textContent = 'در حال محاسبه امن…';
      try {
        const data = await request(config.quoteUrl, { method: 'POST', body: JSON.stringify({ payload }) });
        pendingPayload = payload;
        lastQuoteData = { ...data, createdAt: new Date().toISOString() };
        const engineering = data.engineering || {};
        const bobbin = (data.components || {}).bobbin && data.components.bobbin.pins_left ? data.components.bobbin : (bobbins.find((item) => item.id === payload.bobbin_id) || (data.components || {}).bobbin || {});
        const technicalRows = (engineering.rows || []).map((row) => `<tr><td>${numberFa(row.line_no)}</td><td><b>${esc(row.name)}</b></td><td>${numberFa(row.start_pin)} ← ${numberFa(row.end_pin)}</td><td>${numberFa(row.turns)}</td><td>${numberFa(row.wire_diameter_mm, 3)} mm${row.awg ? ` (AWG ${esc(row.awg)})` : ''}</td><td>${numberFa(row.strands)}</td><td>${numberFa(row.calculated_layers)}</td><td>${row.direction === 'ccw' ? 'پادساعتگرد' : 'ساعتگرد'}</td></tr>`).join('');
        const inventory = data.inventory || [];
        const stockState = (role) => { const rows = inventory.filter((row) => row.component_role === role); return rows.length > 0 && rows.every((row) => row.status === 'available'); };
        resultHost.innerHTML = `<div class="ary-result-groups"><section class="ary-result-category"><div class="ary-category-title"><i>۱</i><div><h3>خلاصه امکان ساخت، موجودی و قیمت نهایی</h3><small>نتیجه سریع و قابل ارائه پیش از تأیید</small></div></div><div class="ary-summary-grid"><div><small>پرشدگی پنجره</small><b>${numberFa(engineering.occupancy_percent, 1)}٪</b></div><div><small>وضعیت ساخت</small><b class="ok">مجاز</b></div><div><small>موجودی هسته</small><b class="${stockState('core') ? 'ok' : 'bad'}">${stockState('core') ? 'موجود' : 'ناموجود'}</b></div><div><small>موجودی بوبین</small><b class="${stockState('bobbin') ? 'ok' : 'bad'}">${stockState('bobbin') ? 'موجود' : 'ناموجود'}</b></div><div><small>قیمت هر عدد</small><b>${toman(data.result.unit_sale_rial)}</b></div><div><small>تعداد</small><b>${numberFa(payload.quantity)} عدد</b></div><div><small>ستاپ</small><b>${toman(data.result.setup_fee_rial)}</b></div><div class="total"><small>مبلغ نهایی</small><strong>${toman(data.result.total_sale_rial)}</strong></div></div></section><section class="ary-result-category"><div class="ary-category-title"><i>۲</i><div><h3>پرونده فنی و جدول سیم‌پیچی</h3><small>اطلاعات مهندسی پیش از تأیید نهایی</small></div></div><div class="ary-tech-metrics"><div><small>کنترل سطح</small><b>${numberFa(engineering.area_percent, 1)}٪</b></div><div><small>کنترل شعاعی</small><b>${numberFa(engineering.radial_percent, 1)}٪</b></div>${payload.has_gap ? '<div><small>مقدار گپ</small><b>' + (payload.gap_value_um ? numberFa(payload.gap_value_um, 0) + ' µm' : 'ثبت نشده') + '</b></div>' : ''}<div><small>طول سیم هر عدد</small><b>${numberFa(engineering.total_length_m, 2)} متر</b></div><div><small>وزن مس هر عدد</small><b>${numberFa(engineering.copper_weight_per_unit_g, 2)} گرم</b></div></div><div class="ary-table-wrap"><table class="ary-technical-table"><thead><tr><th>ردیف</th><th>نام</th><th>پین</th><th>دور</th><th>سیم</th><th>رشته</th><th>لایه</th><th>جهت</th></tr></thead><tbody>${technicalRows}</tbody></table></div><div class="ary-diagram-grid"><figure class="ary-diagram-card"><figcaption>نقشه ۱ — پرشدگی سیم‌پیچ‌ها</figcaption><div class="ary-diagram-svg">${window.AryDiagramFill(bobbin, engineering, { lang: 'fa' })}</div><div class="ary-diagram-legend">${(engineering.rows || []).map((row) => `<span><i style="background:${esc(row.color)}"></i>N${numberFa(row.line_no)} · ${esc(row.name)}</span>`).join('')}</div></figure><figure class="ary-diagram-card"><figcaption>نقشه ۲ — نمای بالای پایه و سیم‌پیچی</figcaption><div class="ary-diagram-svg">${window.AryDiagramPin(bobbin, engineering, { lang: 'fa', pinLabelGap: 20 })}</div></figure></div></section><div class="ary-final-zone"><div class="ary-confirm-zone"><p>پس از تأیید، قیمت و موجودی دوباره در سرور بررسی و درخواست در سامانه آریامن ثبت می‌شود.</p><div class="ary-confirm-totals"><div><small>تعداد سفارش</small><b>${numberFa(payload.quantity)} عدد</b></div><div><small>قیمت هر واحد</small><b>${toman(data.result.unit_sale_rial)}</b></div><div><small>قیمت کل</small><strong>${toman(data.result.total_sale_rial)}</strong></div></div><p class="ary-error" data-confirm-error hidden></p><button type="button" class="ary-confirm" data-confirm>تأیید نهایی و ثبت درخواست</button></div></div></div>`;
        resultHost.querySelector('[data-confirm]').addEventListener('click', async (event) => {
          const confirmButton = event.currentTarget;
          const confirmError = resultHost.querySelector('[data-confirm-error]');
          const showConfirmError = (text) => { if (confirmError) { confirmError.textContent = text; confirmError.hidden = false; } message.innerHTML = `<p class="ary-error">${esc(text)}</p>`; };
          if (!pendingPayload?.customer_name || !pendingPayload?.customer_phone || !pendingPayload?.project_title) {
            showConfirmError('نام مشتری، شماره تماس و عنوان پروژه را کامل کنید.');
            return;
          }
          confirmButton.disabled = true; confirmButton.textContent = 'در حال ثبت نهایی…';
          try {
            const confirmed = await request(config.confirmUrl, { method: 'POST', body: JSON.stringify({ payload: pendingPayload }) });
            const zone = resultHost.querySelector('.ary-confirm-zone');
            zone.innerHTML = `<div class="ary-confirmed"><b>درخواست با موفقیت ثبت شد</b><span>کد پیگیری: ${esc(confirmed.quote_code)}</span></div><button type="button" class="ary-pdf" data-print-report>دریافت خروجی PDF مشتری</button><button type="button" class="ary-cart-btn" data-add-cart>افزودن سفارش به سبد خرید</button><p class="ary-pending" data-pending-note hidden></p>`;
            zone.querySelector('[data-print-report]').addEventListener('click', () => printCustomerReport(lastQuoteData || {}, confirmed.quote_code, pendingPayload, confirmed.ams_code));
            const cartButton = zone.querySelector('[data-add-cart]');
            if (cartButton) cartButton.addEventListener('click', async () => {
              if (!config.woocommerce) { message.innerHTML = '<p class="ary-error">برای پرداخت آنلاین، افزونه WooCommerce باید روی سایت فعال باشد. پس از فعال‌سازی، در تنظیمات افزونه «شناسه محصول» را وارد و ارز فروشگاه را ریال یا تومان بگذارید.</p>'; return; }
              cartButton.disabled = true;
              try {
                message.innerHTML = '<p class="ary-ok">در حال افزودن سفارش محاسبه به سبد خرید…</p>';
                window.location.href = addToCartUrl(confirmed.quote_id);
              } catch (error) { message.innerHTML = `<p class="ary-error">${esc(error.message)}</p>`; cartButton.disabled = false; }
            });
          } catch (error) { showConfirmError(error.message); confirmButton.disabled = false; confirmButton.textContent = 'تأیید نهایی و ثبت درخواست'; }
        });
      } catch (error) {
        const overEng = error.body && error.body.engineering;
        const overPercent = Number(overEng && overEng.occupancy_percent || 0);
        if (error.status === 422 && overPercent > 100) {
          pendingPayload = null;
          message.innerHTML = '';
          renderOverCapacity(overEng, payload);
        } else {
          const raw = error.raw || '';
          message.innerHTML = `<p class="ary-error">${esc(error.message)}</p>`
            + (raw ? `<details class="ary-tech"><summary>جزئیات فنی (برای پشتیبانی)</summary><code>${esc(raw)}</code></details>` : '');
          resultHost.innerHTML = ''; pendingPayload = null;
        }
      }
      finally { button.disabled = false; button.textContent = 'محاسبه و نمایش نتیجه'; }
    });
  }

  /* ---------- board designer v2 (محاسبهٔ هزینهٔ طراحی برد) ---------- */
  const BOARD_FEATURES = [
    ['pfc', 'اصلاح ضریب توان (PFC)'], ['sync', 'یکسوسازی سنکرون'], ['digital', 'کنترل دیجیتال / میکرو'],
    ['comm', 'ارتباطی (RS485/CAN/Modbus)'], ['protect', 'حفاظت‌ها (OVP/OCP/OTP/SCP)'], ['input_ovp', 'حفاظت ولتاژ ورودی'],
    ['emi', 'فیلتر EMI'], ['thermal', 'طراحی حرارتی'], ['cc_ctrl', 'کنترل جریان خروجی (CC)'],
    ['lownoise', 'دقت بالا در نویز و ریپل'], ['adj_vout', 'ولتاژ خروجی قابل تنظیم'], ['multi_out', 'چند خروجی (۲ و بیشتر)'], ['battery', 'شارژر باتری'],
    ['display', 'نمایشگر / رابط کاربری'],
  ];

  function boardOutputRowHtml(index, row) {
    return `<div class="ary-board-out" data-board-out-row>
      <span class="ary-board-out-index">${numberFa(index + 1, 0)}</span>
      <label>ولتاژ خروجی (V)<input type="number" min="0" step="0.1" data-board-out-v value="${row.voltage_v ?? 12}"></label>
      <label>جریان خروجی (A)<input type="number" min="0" step="0.1" data-board-out-i value="${row.current_a ?? 5}"></label>
      <label class="ary-check"><input type="checkbox" data-board-out-iso ${row.isolated ? 'checked' : ''}><span>ایزول کامل</span></label>
      <button type="button" class="ary-board-out-remove" data-board-out-remove title="حذف خروجی">×</button>
    </div>`;
  }

  /* نقشهٔ ابعادی برد — همان خروجی موتور (geometry) */
  function boardSvg(geometry) {
    if (!geometry) return '';
    const w = Number(geometry.width_mm) || 100;
    const h = Number(geometry.height_mm) || 60;
    const pad = 22;
    const scale = Math.min(360 / (w + pad), 240 / (h + pad));
    const bw = w * scale, bh = h * scale;
    const hole = 2.2 * scale;
    const label = geometry.estimated ? 'برآوردی' : 'طبق سفارش';
    return `<svg class="ary-board-svg" viewBox="0 0 ${bw + pad * 2} ${bh + pad * 2}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="نقشه ابعادی برد">
      <defs><pattern id="arybg-${Math.round(w)}" width="6" height="6" patternUnits="userSpaceOnUse"><path d="M6 0H0V6" fill="none" stroke="#eef2f7" stroke-width="0.6"/></pattern></defs>
      <rect x="${pad}" y="${pad}" width="${bw}" height="${bh}" rx="3" fill="#fbfdff" stroke="#1B344F" stroke-width="1.6"/>
      <rect x="${pad}" y="${pad}" width="${bw}" height="${bh}" rx="3" fill="url(#arybg-${Math.round(w)})"/>
      <rect x="${pad + bw * 0.06}" y="${pad + bh * 0.08}" width="${bw * 0.3}" height="${bh * 0.34}" fill="#fff" stroke="#94a3b8" stroke-dasharray="3 2"/>
      <text x="${pad + bw * 0.21}" y="${pad + bh * 0.28}" font-size="9" text-anchor="middle" fill="#475569">ورودی</text>
      ${geometry.isolated ? `<rect x="${pad + bw * 0.46}" y="${pad + bh * 0.1}" width="${bw * 0.2}" height="${bh * 0.28}" fill="#fff8e1" stroke="#F2B705"/><text x="${pad + bw * 0.56}" y="${pad + bh * 0.7}" font-size="8" text-anchor="middle" fill="#8a6d00">ایزولاسیون</text>` : ''}
      <rect x="${pad + bw * 0.72}" y="${pad + bh * 0.12}" width="${bw * 0.22}" height="${bh * 0.3}" fill="#fff" stroke="#94a3b8"/>
      <text x="${pad + bw * 0.83}" y="${pad + bh * 0.85}" font-size="8" text-anchor="middle" fill="#475569">خروجی ×${numberFa(geometry.outputs || 1, 0)}</text>
      <circle cx="${pad + 4}" cy="${pad + 4}" r="${hole}" fill="none" stroke="#1B344F" stroke-width="0.9"/>
      <circle cx="${pad + bw - 4}" cy="${pad + 4}" r="${hole}" fill="none" stroke="#1B344F" stroke-width="0.9"/>
      <circle cx="${pad + 4}" cy="${pad + bh - 4}" r="${hole}" fill="none" stroke="#1B344F" stroke-width="0.9"/>
      <circle cx="${pad + bw - 4}" cy="${pad + bh - 4}" r="${hole}" fill="none" stroke="#1B344F" stroke-width="0.9"/>
      <path d="M${pad} ${pad + bh + 8} H${pad + bw}" stroke="#1B344F" stroke-width="0.7"/>
      <text x="${pad + bw / 2}" y="${pad + bh + 18}" font-size="10" text-anchor="middle" fill="#1B344F">${numberFa(w, 1)} mm</text>
      <path d="M${pad + bw + 8} ${pad} V${pad + bh}" stroke="#1B344F" stroke-width="0.7"/>
      <text x="${pad + bw + 14}" y="${pad + bh / 2}" font-size="10" fill="#1B344F" transform="rotate(90 ${pad + bw + 14} ${pad + bh / 2})" text-anchor="middle">${numberFa(h, 1)} mm</text>
      <text x="${pad}" y="${pad - 6}" font-size="10" fill="#8a6d00">${label}${geometry.max_component_height_mm ? ` · حداکثر ارتفاع ${numberFa(geometry.max_component_height_mm, 0)} mm` : ''}</text>
    </svg>`;
  }

  function renderBoardApp(root) {
    root.innerHTML = `<div class="ary-head"><span>مرکز محاسبه آریامن</span><h2>محاسبه هزینه طراحی برد</h2></div><div class="ary-body">
      <div class="ary-board-section"><div class="ary-legend"><i>۱</i><div><h3>اطلاعات سفارش</h3><small>عنوان پروژه، تعداد و مشخصات تماس</small></div></div><div class="ary-grid">
        <label class="ary-span-2">عنوان نمونه / پروژه<input data-board-project placeholder="مثلاً پاور ۱۲ ولت ۱۰ آمپر"></label>
        <label>تعداد سفارش (عدد)<input data-board-quantity type="number" min="1" max="9999" value="10"></label>
        <label>نام مشتری<input data-board-customer autocomplete="name"></label>
        <label>شماره تماس<input data-board-phone inputmode="tel" autocomplete="tel"></label>
        <label>ایمیل (اختیاری)<input data-board-email type="email" autocomplete="email"></label>
      </div></div>

      <div class="ary-board-section"><div class="ary-legend"><i>۲</i><div><h3>ورودی و خروجی‌ها</h3><small>توان مبدل، نوع ورودی (AC یا DC) و خروجی‌های مورد نیاز</small></div></div><div class="ary-grid">
        <label>توان مبدل (وات)<input data-board-power type="number" min="0" step="1" value="100"></label>
        <label>ایزولاسیون<input data-board-isolated type="checkbox" checked></label>
        <div class="ary-span-2 ary-board-swtabs" data-board-inputtype><span>نوع ورودی:</span>
          <button type="button" class="active" data-inputtype="ac">AC ⚡</button><button type="button" data-inputtype="dc">DC 🔋</button>
        </div>
        <label>ولتاژ ورودی (V)<input data-board-vin type="number" min="0" step="0.1" value="220"></label>
        <label>جریان ورودی (A) — اختیاری<input data-board-iin type="number" min="0" step="0.01" placeholder="محاسبهٔ خودکار"></label>
        <label class="ary-check"><input type="checkbox" data-board-wide><span>ورودی پهن (۸۵–۲۶۵V)</span></label>
        <label>تعداد لایه<select data-board-layers><option value="2">۲ لایه</option><option value="4">۴ لایه</option><option value="6">۶ لایه</option><option value="8">۸ لایه</option></select></label>
      </div>
      <div class="ary-board-outputs" data-board-outputs>
        <div class="ary-board-outputs-head"><b>خروجی‌ها</b><button type="button" class="ary-board-add-out" data-board-add-out>+ افزودن خروجی</button></div>
        <div data-board-out-list>${boardOutputRowHtml(0, { voltage_v: 12, current_a: 5, isolated: true })}</div>
      </div></div>

      <div class="ary-board-section"><div class="ary-legend"><i>۳</i><div><h3>ابعاد و شکل کار</h3><small>عرض و ارتفاع خالی = برآورد خودکار از توان و راندمان</small></div></div><div class="ary-grid">
        <label>عرض (mm) — اختیاری<input data-board-width type="number" min="0" step="0.1" placeholder="برآورد خودکار"></label>
        <label>ارتفاع (mm) — اختیاری<input data-board-height type="number" min="0" step="0.1" placeholder="برآورد خودکار"></label>
        <label>حداکثر ارتفاع قطعات (mm)<input data-board-maxh type="number" min="0" step="0.1" value="30"></label>
        <label>شکل برد<select data-board-shape><option value="rect">مستطیل</option><option value="square">مربع</option></select></label>
      </div></div>

      <div class="ary-board-section"><div class="ary-legend"><i>۴</i><div><h3>نوع تحویل</h3><small>تحویل کامل دیتا و دایاگرام هزینهٔ طراحی را ۱٫۵ برابر می‌کند</small></div></div><div class="ary-grid">
        <label class="ary-span-2">تحویل کامل دیتا و دایاگرام
          <label class="ary-check"><input type="checkbox" data-board-fulldata><span>بله — تمام دیتا و مدارها برای ساخت به شما تحویل داده می‌شود (هزینهٔ طراحی ۱٫۵ برابر)</span></label>
        </label>
      </div></div>

      <div class="ary-board-section"><div class="ary-legend"><i>۵</i><div><h3>ویژگی‌های پاور</h3><small>هر ویژگی ساعت مهندسی و تعداد قطعات را بالا می‌برد</small></div></div>
        <div class="ary-board-features">${BOARD_FEATURES.map(([key, label]) => `<label class="ary-check"><input type="checkbox" data-board-feature value="${key}"><span>${label}</span></label>`).join('')}</div>
      </div>

      <div data-board-message></div><button type="button" class="ary-submit" data-board-quote>محاسبه برآورد</button><div data-board-result></div></div>`;

    const message = root.querySelector('[data-board-message]');
    const resultHost = root.querySelector('[data-board-result]');
    const submit = root.querySelector('[data-board-quote]');
    const outList = root.querySelector('[data-board-out-list]');
    const typeBox = root.querySelector('[data-board-inputtype]');
    let inputType = 'ac';
    let pendingBoard = null;
    let lastBoard = null;

    typeBox.addEventListener('click', (event) => {
      const button = event.target.closest('[data-inputtype]');
      if (!button) return;
      inputType = button.dataset.inputtype;
      [...typeBox.querySelectorAll('[data-inputtype]')].forEach((item) => item.classList.toggle('active', item === button));
      root.querySelector('[data-board-vin]').value = inputType === 'ac' ? 220 : 24;
    });
    root.querySelector('[data-board-add-out]').addEventListener('click', () => {
      const rows = outList.querySelectorAll('[data-board-out-row]');
      outList.insertAdjacentHTML('beforeend', boardOutputRowHtml(rows.length, { voltage_v: 5, current_a: 2, isolated: true }));
      renumberOutputs();
    });
    function renumberOutputs() {
      outList.querySelectorAll('[data-board-out-row]').forEach((row, index) => {
        row.querySelector('.ary-board-out-index').textContent = numberFa(index + 1, 0);
      });
    }
    outList.addEventListener('click', (event) => {
      const remove = event.target.closest('[data-board-out-remove]');
      if (!remove) return;
      if (outList.querySelectorAll('[data-board-out-row]').length <= 1) return;
      remove.closest('[data-board-out-row]').remove();
      renumberOutputs();
    });

    function buildBoardPayload() {
      const outputs = [...outList.querySelectorAll('[data-board-out-row]')].map((row) => ({
        voltage_v: Number(row.querySelector('[data-board-out-v]').value || 0),
        current_a: Number(row.querySelector('[data-board-out-i]').value || 0),
        isolated: row.querySelector('[data-board-out-iso]').checked,
      })).filter((row) => row.voltage_v > 0 && row.current_a > 0);
      return {
        project_title: root.querySelector('[data-board-project]').value,
        quantity: Number(root.querySelector('[data-board-quantity]').value || 1),
        customer_name: root.querySelector('[data-board-customer]').value,
        customer_phone: root.querySelector('[data-board-phone]').value,
        customer_email: root.querySelector('[data-board-email]').value,
        power_w: Number(root.querySelector('[data-board-power]').value || 0),
        input_type: inputType,
        input_voltage_v: Number(root.querySelector('[data-board-vin]').value || 0),
        input_current_a: Number(root.querySelector('[data-board-iin]').value || 0),
        input_isolated: root.querySelector('[data-board-isolated]').checked,
        wide_input: root.querySelector('[data-board-wide]').checked,
        outputs,
        layers: Number(root.querySelector('[data-board-layers]').value),
        features: [...root.querySelectorAll('[data-board-feature]:checked')].map((item) => item.value),
        width_mm: Number(root.querySelector('[data-board-width]').value || 0),
        height_mm: Number(root.querySelector('[data-board-height]').value || 0),
        max_component_height_mm: Number(root.querySelector('[data-board-maxh]').value || 0),
        board_shape: root.querySelector('[data-board-shape]').value,
        delivery: root.querySelector('[data-board-fulldata]').checked ? 'full_data' : 'standard',
      };
    }

    function boardLinesHtml(result) {
      return `<div class="ary-table-wrap"><table class="ary-technical-table"><thead><tr><th>شرح</th><th>مبلغ برآورد</th></tr></thead><tbody>
        ${(result.lines || []).map((line) => `<tr><td>${esc(line.label)}</td><td>${toman(line.amount_rial)}</td></tr>`).join('')}
        <tr><td><b>جمع کل پروژه</b></td><td><b>${toman(result.sale?.total_sale_rial ?? result.total_rial)}</b></td></tr>
      </tbody></table></div>`;
    }

    function boardSpecsHtml(result) {
      const p = result.power || {};
      const g = result.geometry || {};
      const outs = (p.outputs || []).map((o) => `${numberFa(o.voltage_v, 1)}V/${numberFa(o.current_a, 1)}A${o.isolated ? ' (ایزول)' : ''}`).join(' · ');
      return `<div class="ary-board-specs">
        <div><small>خروجی‌ها</small><b>${esc(outs || '—')}</b></div>
        <div><small>توان خروجی / ورودی</small><b>${numberFa(p.output_power_w, 1)} W · ${numberFa(p.input_voltage_v, 0)}V ${(p.input_type || '').toUpperCase()}</b></div>
        <div><small>جریان ورودی</small><b>${numberFa(p.input_current_a, 2)} A (${p.input_current_source === 'customer' ? 'ورودی شما' : 'محاسبه‌شده'})</b></div>
        <div><small>مساحت / ابعاد</small><b>${numberFa(g.area_cm2, 1)} cm² · ${numberFa(g.width_mm, 0)}×${numberFa(g.height_mm, 0)} mm${g.estimated ? ' (برآوردی)' : ''}</b></div>
        <div><small>حداکثر ارتفاع قطعات</small><b>${numberFa(g.max_component_height_mm, 0)} mm</b></div>
      </div>${boardSvg(g)}`;
    }

    submit.addEventListener('click', async () => {
      message.innerHTML = '';
      const payload = buildBoardPayload();
      if (!payload.customer_name || !payload.customer_phone || !payload.project_title) {
        message.innerHTML = '<p class="ary-error">نام مشتری، شماره تماس و عنوان پروژه را کامل کنید.</p>';
        return;
      }
      if (!payload.outputs.length) {
        message.innerHTML = '<p class="ary-error">حداقل یک خروجی با ولتاژ و جریان معتبر وارد کنید.</p>';
        return;
      }
      submit.disabled = true; submit.textContent = 'در حال محاسبه امن…';
      const startedAt = Date.now();
      const ticker = setInterval(() => {
        const seconds = Math.round((Date.now() - startedAt) / 1000);
        submit.textContent = seconds >= 3 ? `در حال محاسبه امن… (${numberFa(seconds)} ثانیه)` : 'در حال محاسبه امن…';
      }, 1000);
      try {
        const data = await request(config.boardQuoteUrl, { method: 'POST', body: JSON.stringify({ payload }) });
        pendingBoard = payload;
        lastBoard = { ...data, createdAt: new Date().toISOString() };
        const result = data.result || {};
        const sale = result.sale || {};
        const design = result.design || {};
        resultHost.innerHTML = `<div class="ary-result-groups">
          <section class="ary-result-category">
            <div class="ary-category-title"><i>۱</i><div><h3>برآورد هزینه طراحی برد</h3><small>${esc(payload.project_title)}</small></div></div>
            ${boardSpecsHtml(result)}
            <div class="ary-summary-grid">
              <div><small>مساحت / ابعاد</small><b>${numberFa(result.geometry?.area_cm2, 1)} cm² — ${numberFa(result.geometry?.width_mm, 0)}×${numberFa(result.geometry?.height_mm, 0)} mm${result.geometry?.estimated ? ' (برآوردی)' : ''}</b></div>
              <div><small>ساعت مهندسی</small><b>${numberFa(result.hours?.total, 1)} ساعت</b></div>
              <div><small>قیمت طراحی${payload.delivery === 'full_data' ? ' (تحویل کامل دیتا)' : ''}</small><b>${toman(design.price_rial)}</b></div>
              <div><small>قیمت هر عدد × ${numberFa(sale.quantity, 0)}</small><b>${toman(sale.unit_sale_rial)}</b></div>
              <div><small>تعداد سفارش</small><b>${numberFa(sale.quantity, 0)} عدد</b></div>
              <div class="total"><small>جمع کل پروژه</small><strong>${toman(sale.total_sale_rial)}</strong></div>
            </div>
            ${(result.warnings || []).map((w) => `<p class="ary-board-warn">⚠ ${esc(w)}</p>`).join('')}
            ${boardLinesHtml(result)}
            <div class="ary-board-actions"><button type="button" class="ary-pdf" data-board-preview-pdf>دانلود PDF برآورد</button></div>
            <p class="ary-board-note">این قیمت یک برآورد تقریبی برای طراحی شماست؛ سفارش شما پس از ثبت و بررسی به قیمت دقیق و زمان دقیق اطلاع داده می‌شود.</p>
          </section>
          <div class="ary-final-zone"><div class="ary-confirm-zone"><p>پس از تأیید، قیمت دوباره در سرور بررسی و درخواست در سامانه آریامن ثبت می‌شود.</p>
            <div class="ary-confirm-totals"><div><small>تعداد سفارش</small><b>${numberFa(sale.quantity, 0)} عدد</b></div><div><small>قیمت طراحی</small><b>${toman(design.price_rial)}</b></div><div><small>قیمت کل</small><strong>${toman(sale.total_sale_rial)}</strong></div></div>
            <p class="ary-error" data-board-confirm-error hidden></p>
            <button type="button" class="ary-confirm" data-board-confirm>تأیید نهایی و ثبت درخواست</button>
          </div></div></div>`;
        const previewPdf = resultHost.querySelector('[data-board-preview-pdf]');
        if (previewPdf) previewPdf.addEventListener('click', () => {
          window.AryReportLogo = `${(window.AryamanCalculatorConfig || {}).pluginUrl || ''}assets/aryaman-report-logo.png`;
          const html = window.AryReportBuildBoard({ code: 'PREVIEW', projectTitle: payload.project_title, customerName: payload.customer_name, customerPhone: payload.customer_phone, model: payload, result });
          openReportInPage(html, 'پیش‌فاکتور برآورد برد');
        });
        resultHost.querySelector('[data-board-confirm]').addEventListener('click', async (event) => {
          const confirmButton = event.currentTarget;
          const confirmError = resultHost.querySelector('[data-board-confirm-error]');
          const showError = (text) => { if (confirmError) { confirmError.textContent = text; confirmError.hidden = false; } message.innerHTML = `<p class="ary-error">${esc(text)}</p>`; };
          confirmButton.disabled = true; confirmButton.textContent = 'در حال ثبت نهایی…';
          try {
            const confirmed = await request(config.boardConfirmUrl, { method: 'POST', body: JSON.stringify({ payload: pendingBoard }) });
            const zone = resultHost.querySelector('.ary-confirm-zone');
            zone.innerHTML = `<div class="ary-confirmed"><b>درخواست با موفقیت ثبت شد</b><span>کد پیگیری: ${esc(confirmed.quote_code)}</span></div><button type="button" class="ary-pdf" data-board-print>دریافت خروجی PDF برآورد برد</button><button type="button" class="ary-cart-btn" data-board-add-cart>افزودن به سبد و پرداخت</button>`;
            const boardCartButton = zone.querySelector('[data-board-add-cart]');
            if (boardCartButton) boardCartButton.addEventListener('click', async () => {
              if (!config.woocommerce) { showError('برای پرداخت آنلاین، افزونه WooCommerce باید روی سایت فعال باشد. پس از فعال‌سازی، در تنظیمات افزونه «شناسه محصول» را وارد و ارز فروشگاه را ریال یا تومان بگذارید.'); return; }
              boardCartButton.disabled = true;
              try { window.location.href = addToCartUrl(confirmed.quote_id); }
              catch (error) { showError(error.message); boardCartButton.disabled = false; }
            });
            zone.querySelector('[data-board-print]').addEventListener('click', () => {
              window.AryReportLogo = `${(window.AryamanCalculatorConfig || {}).pluginUrl || ''}assets/aryaman-report-logo.png`;
              const html = window.AryReportBuildBoard({ code: confirmed.quote_code, projectTitle: pendingBoard.project_title, customerName: pendingBoard.customer_name, customerPhone: pendingBoard.customer_phone, model: pendingBoard, result: (lastBoard || {}).result || {} });
              openReportInPage(html, `برآورد برد — ${confirmed.quote_code}`);
            });
          } catch (error) { showError(error.message); confirmButton.disabled = false; confirmButton.textContent = 'تأیید نهایی و ثبت درخواست'; }
        });
      } catch (error) {
        /* 1.9.13: پیام قابل‌فهم + جزئیات فنی جدا (متن خام فقط داخل details). */
        const raw = error.raw || '';
        message.innerHTML = `<p class="ary-error">${esc(error.message)}</p>`
          + (raw ? `<details class="ary-tech"><summary>جزئیات فنی (برای پشتیبانی)</summary><code>${esc(raw)}</code></details>` : '');
        resultHost.innerHTML = ''; pendingBoard = null;
      }
      finally { clearInterval(ticker); submit.disabled = false; submit.textContent = 'محاسبه برآورد'; }
    });
  }

  /* Skeleton painted instantly (same feel as the static board form) while the
     catalog loads; the server-side catalog cache usually makes the wait ~ms. */
  function renderSkeleton(root) {
    root.innerHTML = `<div class="ary-skeleton" role="status" aria-busy="true">
      <div class="ary-sk-title"><i></i><div class="ary-sk ary-sk-line" style="width:30%"></div></div>
      <div class="ary-sk-box"><div class="ary-sk ary-sk-line" style="width:26%"></div><div class="ary-sk-row"><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div></div><div class="ary-sk-row"><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div></div></div>
      <div class="ary-sk-box"><div class="ary-sk ary-sk-line" style="width:22%"></div><div class="ary-sk-row"><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div></div></div>
      <div class="ary-sk-box"><div class="ary-sk ary-sk-line" style="width:18%"></div><div class="ary-sk-row"><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div><div class="ary-sk ary-sk-field"></div></div></div>
      <div class="ary-sk ary-sk-btn"></div>
      <small class="ary-sk-note">در حال دریافت مدل‌های قابل محاسبه از مرکز محاسبه…</small>
    </div>`;
  }

  /* 1.9.13: کارت خطای قابل‌فهم + دکمهٔ «تلاش دوباره» به‌جای متن خام cURL.
     فرم ترانس بدون کاتالوگ ساخته نمی‌شود، پس اگر شبکه لنگ بزند کاربر باید
     بتواند دوباره تلاش کند (قبلاً صفحه فقط یک متن خطای فنی نشان می‌داد). */
  function renderCatalogError(root, error) {
    const raw = error && (error.raw || error.message);
    root.innerHTML = `<div class="ary-disabled ary-load-error">
      <b>محاسبه‌گر موقتاً در دسترس نیست</b>
      <span>${esc(friendlyMessage(raw))}</span>
      <span class="ary-load-hint">فرم محاسبه برای نمایش نیاز به دریافت فهرست هسته‌ها و بوبین‌ها از مرکز محاسبه دارد. چند لحظه بعد دوباره تلاش کنید.</span>
      <button type="button" class="ary-retry" data-ary-retry>تلاش دوباره</button>
      <details class="ary-tech"><summary>جزئیات فنی (برای پشتیبانی)</summary><code>${esc(raw || '—')}</code></details>
    </div>`;
    const retry = root.querySelector('[data-ary-retry]');
    if (retry) retry.addEventListener('click', () => loadCatalog(root));
  }

  function renderStaleNotice(root, data) {
    const stamp = Number(data.catalog_stale_at || 0);
    const when = stamp ? new Date(stamp * 1000).toLocaleString('fa-IR') : '';
    const host = root.querySelector('[data-stale-notice]');
    if (!host) return;
    host.hidden = false;
    host.innerHTML = `<b>فهرست قطعات از حافظهٔ قبلی نمایش داده می‌شود</b>
      <span>ارتباط با مرکز محاسبه در این لحظه برقرار نشد؛ اعداد قابل انتخاب هستند ولی قیمت نهایی هنگام محاسبه دوباره از سرور گرفته می‌شود.${when ? ` (آخرین به‌روزرسانی موفق: ${esc(when)})` : ''}</span>`;
  }

  async function loadCatalog(root) {
    renderSkeleton(root);
    try {
      const data = await request(config.catalogUrl);
      renderApp(root, data.catalog || {});
      if (data.catalog_stale) renderStaleNotice(root, data);
    } catch (error) {
      renderCatalogError(root, error);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-aryaman-calculator]').forEach((root) => loadCatalog(root));
    document.querySelectorAll('[data-aryaman-board]').forEach((root) => renderBoardApp(root));
  });
})();
