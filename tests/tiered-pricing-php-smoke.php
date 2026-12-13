<?php
// دود منطق قیمت پلکانی آریامن — با استاب‌های وردپرس/ووکامرس اجرا می‌شود.
if (!defined('ABSPATH')) define('ABSPATH', '/tmp/');
function add_filter(...$a) {} function add_action(...$a) {}
$GLOBALS['meta'] = [];
function get_post_meta($id, $k, $single = false) { return $GLOBALS['meta'][$k] ?? ''; }
function update_post_meta($id, $k, $v) { $GLOBALS['meta'][$k] = $v; return true; }
function apply_filters($t, $v, ...$r) { return $v; }
function __($s, $d = null) { return $s; }
function esc_html($s) { return htmlspecialchars((string) $s, ENT_QUOTES); }
function esc_html_e($s, $d = null) { echo esc_html($s); }
function esc_attr($s) { return htmlspecialchars((string) $s, ENT_QUOTES); }
function esc_attr_e($s, $d = null) { echo esc_attr($s); }
function esc_attr__($s, $d = null) { return esc_attr($s); }
function is_admin() { return false; }
function did_action($t) { return 0; }
function wp_enqueue_style(...$a) {} function wp_enqueue_script(...$a) {}

class WC_Product {
  public $id; public $regular; public $type;
  public function __construct($id = 1, $regular = 1000000, $type = 'simple') { $this->id = $id; $this->regular = $regular; $this->type = $type; }
  public function get_id() { return $this->id; }
  public function get_regular_price($ctx = null) { return $this->regular; }
  public function is_type($t) { return $t === $this->type; }
}
class WC_Product_Simple extends WC_Product {}

class ATP_Plugin {
  const OPTION_KEY = 'aryaman_tiered_pricing_settings';
  const META_OVERRIDE = '_aryaman_tier_override';
  const CART_TIER_KEY = 'aryaman_tier_index';
  public static function settings() {
    return [
      'enabled' => 'yes', 'show_on_product_page' => 'yes', 'apply_on_calculator_products' => 'no',
      'tiers' => [
        ['min' => 1, 'max' => 20, 'pct' => 30],
        ['min' => 20, 'max' => 200, 'pct' => 20],
        ['min' => 200, 'max' => 2000, 'pct' => 10],
        ['min' => 2000, 'max' => null, 'pct' => 0],
      ],
    ];
  }
}
require __DIR__ . '/../wordpress/aryaman-tiered-pricing/includes/class-atp-pricing.php';

function fail($msg) { fwrite(STDERR, "FAIL: $msg\n"); exit(1); }

$p = new WC_Product(10, 1000000, 'simple');
$tiers = ATP_Pricing::config_for_product($p)['tiers'];

// ۱) ریاضی قیمت
if (ATP_Pricing::unit_price_for_tier($p, 0, $tiers) !== 1300000.0) fail('tier1 pct30 expected 1300000');
if (ATP_Pricing::unit_price_for_tier($p, 3, $tiers) !== 1000000.0) fail('tier4 pct0 expected 1000000');
$p2 = new WC_Product(11, 1234567, 'simple');
if (ATP_Pricing::unit_price_for_tier($p2, 0, ATP_Pricing::config_for_product($p2)['tiers']) !== round(1234567 * 1.3, 0)) fail('rounding mismatch');

// ۲) انتخاب ردیف بر اساس تعداد + برنده‌شدن دستهٔ ارزان‌تر در مرز
foreach ([[5,0],[20,1],[21,1],[199,1],[200,2],[1999,2],[2000,3],[15000,3]] as $case) {
  $got = ATP_Pricing::tier_index_for_qty($case[0], $tiers);
  if ($got !== $case[1]) fail("qty {$case[0]} expected tier {$case[1]}, got " . var_export($got, true));
}

// ۳) اورراید اختصاصی محصول
$GLOBALS['meta'][ATP_Plugin::META_OVERRIDE] = [
  'enabled' => 'yes', 'custom' => 'yes',
  'tiers' => [
    ['min' => 1, 'max' => 10, 'pct' => 50], ['min' => 10, 'max' => 100, 'pct' => 25],
    ['min' => 100, 'max' => 500, 'pct' => 5], ['min' => 500, 'max' => null, 'pct' => 0],
  ],
];
$cfg = ATP_Pricing::config_for_product($p);
if ($cfg['source'] !== 'custom') fail('override source expected custom');
if (ATP_Pricing::unit_price_for_tier($p, 0, $cfg['tiers']) !== 1500000.0) fail('override tier1 expected 1500000');
if (ATP_Pricing::tier_index_for_qty(10, $cfg['tiers']) !== 1) fail('override boundary 10 expected tier2');

// ۴) مستثناها
$GLOBALS['meta'] = [];
if (ATP_Pricing::enabled_for_product(new WC_Product(12, 100, 'variable'))) fail('variable must be excluded');
$GLOBALS['meta']['_aryaman_quote_id'] = 'Q-1';
if (ATP_Pricing::enabled_for_product($p)) fail('calculator product must be excluded by default');
$GLOBALS['meta'] = [];
if (!ATP_Pricing::enabled_for_product($p)) fail('simple product must be enabled');

// ۵) برچسب فارسی — فقط «تعداد تا تعداد» بدون واژهٔ دسته (1.0.3)
$label = ATP_Pricing::tier_label($tiers[2], 2);
if ($label !== '۲۰۰ تا ۲,۰۰۰') fail("label expected '۲۰۰ تا ۲,۰۰۰', got: $label");
$labelLast = ATP_Pricing::tier_label($tiers[3], 3);
if ($labelLast !== '۲,۰۰۰ به بالا') fail("last label expected '۲,۰۰۰ به بالا', got: $labelLast");
if (strpos($label, 'دسته') !== false) fail('label must not contain دسته');
$html = ATP_Pricing::render_table($p, ['show_heading' => 'yes']);
foreach (['atp-block', 'atp-row', 'data-price="1300000"', 'data-price="1000000"', 'atp-tier-input'] as $needle) {
  // atp-tier-input فرم است، در جدول نیست؛ فقط موارد جدول را چک می‌کنیم
}
foreach (['atp-block', 'atp-row', 'data-price="1300000"', 'data-price="1000000"', 'data-min="2000"'] as $needle) {
  if (strpos($html, $needle) === false) fail("render_table missing $needle");
}
if (strpos($html, 'درصد') !== false) fail('percent column must be hidden on product page');
if (strpos($html, 'برای استفاده از قیمت یک ردیف') !== false) fail('note must be removed');
if (strpos($html, 'قیمت کل:') === false || strpos($html, 'قیمت هر واحد:') === false) fail('preview labels missing');
if (strpos($html, 'جمع تقریبی') !== false) fail('old approximate-total label must be gone');
$compact = ATP_Pricing::render_compact($p);
if (substr_count($compact, ':') < 4) fail('compact column must contain 4 ranges');
// غیرفعال‌سازی محصول → خروجی خالی
$GLOBALS['meta'][ATP_Plugin::META_OVERRIDE] = ['enabled' => 'no', 'custom' => 'no', 'tiers' => []];
if (ATP_Pricing::render_table($p) !== '') fail('disabled product must render empty');

// ۶) ثبت انتخاب ردیف فرم (فیکس 1.0.2: کلید فرم aryaman_tier_index)
$_POST[ATP_Plugin::CART_TIER_KEY] = '2';
$cart_data = ATP_Pricing::capture_tier_selection([], 10, 0);
if (($cart_data[ATP_Plugin::CART_TIER_KEY] ?? null) !== 2) fail('tier selection (aryaman_tier_index=2) must be captured as 2');
unset($_POST[ATP_Plugin::CART_TIER_KEY]);
$cart_data = ATP_Pricing::capture_tier_selection([], 10, 0);
if (isset($cart_data[ATP_Plugin::CART_TIER_KEY])) fail('no POST → no tier selection');

// ۷) حداقل تعداد ردیف انتخابی (با استاب WC()->cart)
class WC_Cart {
  public $items = [];
  public function get_cart_item($k) { return $this->items[$k] ?? null; }
  public function set_quantity($k, $q) { if (isset($this->items[$k])) $this->items[$k]['quantity'] = $q; return true; }
}
class WC_Stub_Holder { public $cart; }
$GLOBALS['atp_wc'] = new WC_Stub_Holder();
$GLOBALS['atp_wc']->cart = new WC_Cart();
$GLOBALS['atp_wc']->cart->items = ['x' => ['quantity' => 1]];
function WC() { return $GLOBALS['atp_wc']; }
function wc_get_product($id) { global $p; return $id === 10 ? $p : null; }
$GLOBALS['meta'] = []; // محصول ساده بدون مستثنا → شامل قیمت پلکانی
ATP_Pricing::enforce_tier_minimum('x', 10, 1, 0, [], [ATP_Plugin::CART_TIER_KEY => 2]);
if ((int) $GLOBALS['atp_wc']->cart->items['x']['quantity'] !== 200) fail('tier3 minimum must raise qty to 200, got ' . $GLOBALS['atp_wc']->cart->items['x']['quantity']);

// ۸) اعمال قیمت سبد ایزوله: آیتمی که set_price اش خطا می‌دهد نباید fatal بدهد
class WC_Product_Exploding extends WC_Product {
  public function set_price($v) { throw new RuntimeException('exploded'); }
}
class WC_Cart_Holder { public $items; }
class WC_Stub_Cart2 { public function get_cart() { return $GLOBALS['atp_cart2_items']; } }
$holder = new WC_Stub_Cart2();
$GLOBALS['atp_cart2_items'] = [
  'q' => ['aryaman_quote_id' => 'Q1', 'data' => new WC_Product(50, 0), 'quantity' => 2], // ماشین‌حساب‌دار → skip
  'b' => ['data' => new WC_Product_Exploding(51, 0), 'quantity' => 30],                  // خطا → ایزوله
];
ATP_Pricing::apply_cart_prices($holder); // نباید fatal بدهد
echo "ATP_PHP_SMOKE_OK\n";
