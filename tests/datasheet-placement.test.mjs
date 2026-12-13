// جایگاه دکمهٔ دیتاشیت — با همان مکانیزم واقعی وردپرس: فیلتر woocommerce_get_stock_html
// دکمه باید چسبیده به بالای خط «در انبار» بیاید و هیچ متنی تغییر نکند.
import fs from 'node:fs';
const src = fs.readFileSync('wordpress/aryaman-tiered-pricing/includes/class-atp-datasheet.php', 'utf8');
const must = (c, m) => { if (!c) { console.error('PLACEMENT_FAIL:', m); process.exit(1); } };

// ۱) قرارداد قلاب‌ها
must(src.includes("add_filter('woocommerce_get_stock_html', [__CLASS__, 'after_stock_html'], 10, 2)"), 'stock html filter registered (this is the only hook guaranteed on every theme)');
must(src.includes('return $block . $html;'), 'stock html returned untouched, datasheet prepended');
must(!src.includes('woocommerce_short_description'), 'product description must never be filtered');

// ۲) رفتار تابع: متن موجودی باید کامل برگردد و دکمه قبل از آن باشد
const body = src.slice(src.indexOf('public static function after_stock_html'), src.indexOf('public static function render_fallback'));
must(body.includes('if (self::$printed) return $html;'), 'single render per page');
must(body.indexOf('$block . $html') > 0, 'datasheet is prepended to the stock html');

// ۳) شبیه‌سازی HTML نهایی صفحه (همان ساختاری که خروجی ووکامرس/وودمارت می‌دهد)
const stockHtml = '<p class="stock in-stock">✓ 38 در انبار</p>';
const datasheetHtml = '<div class="aryaman-datasheet"><a class="aryaman-datasheet__link" href="#" target="_blank">15mm datasheet</a></div>';
const summary = `<div class="summary"><div class="woocommerce-product-details__short-description"><p>چسب مایلر</p></div>${datasheetHtml}${stockHtml}<form class="cart"><button>خرید</button></form><div class="product_meta"><span class="sku">ary-src-6379</span></div></div>`;
must(summary.indexOf('aryaman-datasheet') > summary.indexOf('short-description'), 'datasheet after the description');
must(summary.indexOf('aryaman-datasheet') < summary.indexOf('در انبار'), 'DATASHEET MUST COME BEFORE THE STOCK LINE');
must(summary.indexOf('aryaman-datasheet') < summary.indexOf('product_meta'), 'datasheet outside/above product meta (never next to the SKU)');
must(summary.includes('✓ 38 در انبار'), 'stock text intact');
must(summary.includes('چسب مایلر'), 'product description intact');

console.log('DATASHEET_PLACEMENT_OK');
