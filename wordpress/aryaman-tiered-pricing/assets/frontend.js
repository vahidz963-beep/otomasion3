/* قیمت پلکانی آریامن — انتخاب ردیف / تعداد آزاد / پیش‌نمایش زنده */
(function ($) {
  'use strict';
  if (!$) return;

  function faDigits(s) {
    return String(s).replace(/[0-9]/g, function (d) { return '۰۱۲۳۴۵۶۷۸۹'[d]; });
  }
  function faNum(n) {
    var rounded = Math.round(Number(n) || 0);
    return faDigits(String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ','));
  }

  function rowsOf($block) { return $block.find('tr.atp-row'); }

  function clearSelection($block) {
    rowsOf($block).removeClass('selected');
    $block.find('input[name="atp_tier_radio"]').prop('checked', false);
  }

  function highlightRow($block, $row) {
    rowsOf($block).removeClass('selected');
    if ($row) {
      $row.addClass('selected');
      $row.find('input[name="atp_tier_radio"]').prop('checked', true);
    }
  }

  function updatePreview($block, $row, qty) {
    var $unit = $block.find('.atp-preview-unit');
    var $total = $block.find('.atp-preview-total');
    if (!$row || !Number($row.data('price'))) {
      $unit.text('—'); $total.text('—'); return;
    }
    var unit = Number($row.data('price'));
    var q = Math.max(1, Number(qty) || 1);
    $unit.text(faNum(unit) + ' ' + (window.ATP_I18N ? ATP_I18N.toman : 'تومان'));
    $total.text(faNum(unit * q) + ' ' + (window.ATP_I18N ? ATP_I18N.toman : 'تومان'));
  }

  function qtyOf($block) {
    var $form = $block.closest('form.cart');
    var $qty = $form.find('input.qty').first();
    if (!$qty.length) $qty = $('.quantity input.qty').first();
    return $qty;
  }

  function rowForQty($block, qty) {
    // 1.0.3: در مرز مشترک دو ردیف (مثلاً ۲۰۰۰ که هم max دستهٔ ۳ است هم min دستهٔ ۴)
    // باید «آخرین» ردیف منطبق برنده باشد — همان قاعدهٔ PHP سمت سرور (دستهٔ ارزان‌تر).
    // رفتار قبلی (اولین match + break) باعث می‌شد کلیک روی ردیف آخر، ردیف بالایی را انتخاب کند.
    var found = null;
    rowsOf($block).each(function () {
      var $r = $(this);
      var min = Number($r.data('min')) || 1;
      var maxRaw = $r.data('max');
      var max = (maxRaw === '' || maxRaw === undefined) ? Infinity : Number(maxRaw);
      if (qty >= min && qty <= max) found = $r;
    });
    return found;
  }

  function syncHidden($block, $row) {
    var $hidden = $block.closest('form.cart').find('input.atp-tier-input');
    if (!$hidden.length) $hidden = $('form.cart input.atp-tier-input').first();
    $hidden.val($row && $row.length ? String($row.data('index')) : '');
  }

  $(document).on('click', '.atp-table tr.atp-row', function (e) {
    if ($(e.target).is('input[type=radio],a,button')) return;
    var $row = $(this);
    var $block = $row.closest('.atp-block');
    highlightRow($block, $row);
    var min = Number($row.data('min')) || 1;
    var $qty = qtyOf($block);
    if ($qty.length) $qty.val(min).trigger('change');
    syncHidden($block, $row);
    updatePreview($block, $row, min);
  });

  $(document).on('change', '.atp-block input[name="atp_tier_radio"]', function () {
    var $row = $(this).closest('tr.atp-row');
    var $block = $row.closest('.atp-block');
    highlightRow($block, $row);
    var min = Number($row.data('min')) || 1;
    var $qty = qtyOf($block);
    if ($qty.length) $qty.val(min).trigger('change');
    syncHidden($block, $row);
    updatePreview($block, $row, min);
  });

  $(document).on('input change', '.atp-block form.cart input.qty, form.cart input.qty', function (e) {
    var $qty = $(this);
    var $form = $qty.closest('form.cart');
    var $block = $form.find('.atp-block').first();
    if (!$block.length) {
      $block = $('.atp-block').first();
      if (!$block.length) return;
    }
    if (!$qty.is(e.target)) return;
    var qty = Number($qty.val()) || 1;
    var $row = rowForQty($block, qty);
    highlightRow($block, $row);
    syncHidden($block, $row);
    updatePreview($block, $row, qty);
  });

  $(document).ready(function () {
    $('.atp-block').each(function () {
      var $block = $(this);
      var $qty = qtyOf($block);
      var qty = $qty.length ? Number($qty.val()) || 1 : 1;
      var $row = rowForQty($block, qty);
      highlightRow($block, $row);
      syncHidden($block, $row);
      updatePreview($block, $row, qty);
    });
  });
})(window.jQuery);
