<?php
// دود مسیر سبد کانکتور آریامن — همان سناریوی «افزودن سفارش به سبد خرید» سایت،
// با استاب WP/WC: نباید هیچ fatal ای رخ دهد؛ خطاها WP_Error تمیز باشند (1.8.8).
if (!defined('ABSPATH')) define('ABSPATH', '/tmp/');

function add_filter(...$a) {}
function add_action(...$a) {}
function add_shortcode(...$a) {}
function register_setting(...$a) {}
function wp_parse_args($args, $defaults) { return array_merge($defaults, (array) $args); }
function get_option($k, $d = false) { return $GLOBALS['options'][$k] ?? $d; }
function delete_transient($k) { unset($GLOBALS['transients'][$k]); }
function get_transient($k) { return $GLOBALS['transients'][$k] ?? false; }
function set_transient($k, $v, $e = 0) { $GLOBALS['transients'][$k] = $v; return true; }
function sanitize_text_field($s) { return trim((string) $s); }
function sanitize_key($s) { return preg_replace('/[^a-z0-9_\-]/', '', strtolower((string) $s)); }
function absint($n) { return abs((int) $n); }
function sanitize_email($s) { return (string) $s; }
function get_woocommerce_currency() { return $GLOBALS['currency'] ?? 'IRT'; }
function wc_get_product($id) { return $GLOBALS['products'][$id] ?? false; }
function wc_get_cart_url() { return 'https://example.test/cart/'; }
function rest_ensure_response($data) { return ['rest_response', $data]; }
function wc_add_notice($m, $t = 'notice') { $GLOBALS['notices'][] = $m; if ($t === 'error') $GLOBALS['wc_notices'][] = ['notice' => $m, 'type' => 'error']; }
function wc_get_notices($type = '') { return $GLOBALS['wc_notices'] ?? []; }
function wc_clear_notices() { $GLOBALS['wc_notices'] = []; }
function wp_doing_ajax() { return false; }
function is_admin() { return false; }
function wp_generate_uuid4() { return 'uuid-1'; }
function wc_load_cart() { if (!empty($GLOBALS['loadable_cart'])) { global $wc; $wc->cart = $GLOBALS['loadable_cart']; } }

class WP_Error {
  public $code; public $message; public $status;
  public function __construct($code = '', $message = '', $data = []) { $this->code = $code; $this->message = $message; $this->status = $data['status'] ?? 0; }
  public function get_error_code() { return $this->code; }
  public function get_error_message() { return $this->message; }
}
function is_wp_error($x) { return $x instanceof WP_Error; }

class WP_REST_Request {
  public $params = [];
  public function get_param($k) { return $this->params[$k] ?? null; }
}

class WC_Product {
  public $id; public $price;
  public function __construct($id = 1, $price = 0) { $this->id = $id; $this->price = $price; }
  public function get_id() { return $this->id; }
  public function set_price($p) { if (!empty($this->explode)) throw new RuntimeException('set_price exploded'); $this->price = $p; }
  public function get_price() { return $this->price; }
}

class WC_Cart {
  public $items = [];
  public function get_cart() { return $this->items; }
  public function add_to_cart($pid, $qty, $vid = 0, $var = [], $meta = []) {
    if (!empty($GLOBALS['add_to_cart_throws'])) throw new RuntimeException('فیلتر قالب سبد خراب است');
    if (!empty($GLOBALS['add_to_cart_fails'])) return false;
    if (in_array($pid, $GLOBALS['reject_products'] ?? [], true)) { wc_add_notice($GLOBALS['reject_notice'] ?? 'موجودی کافی نیست', 'error'); return false; }
    $key = 'k' . count($this->items);
    $this->items[$key] = array_merge(['product_id' => $pid, 'quantity' => $qty], $meta);
    return $key;
  }
  public function get_cart_item($k) { return $this->items[$k] ?? null; }
  public function set_quantity($k, $q) { if (isset($this->items[$k])) $this->items[$k]['quantity'] = $q; return true; }
}

class WooCommerce {}
$GLOBALS['wc'] = new WooCommerce();
$GLOBALS['wc']->cart = null;
function WC() { return $GLOBALS['wc']; }

require __DIR__ . '/../wordpress/aryaman-calculator-connector/aryaman-calculator-connector.php';

function fail($m) { fwrite(STDERR, "FAIL: $m\n"); exit(1); }
function connector() {
  static $c = null;
  if ($c === null) { $c = new Aryaman_Calculator_Connector(); }
  return $c;
}
function expect_error($res, $code, $label) {
  if (!$res instanceof WP_Error) fail("$label: expected WP_Error $code, got " . json_encode($res, JSON_UNESCAPED_UNICODE));
  if ($res->get_error_code() !== $code) fail("$label: expected code $code, got {$res->get_error_code()} ({$res->get_error_message()})");
}

// ---------- دادهٔ پایه ----------
$GLOBALS['products'] = [77 => new WC_Product(77, 0)];
$GLOBALS['transients'] = [
  'aryaman_quote_q1' => [
    'quote_id' => 'q1', 'quote_code' => 'CALC-1',
    'quantity' => 5,
    'result' => ['total_sale_rial' => 2500000],
  ],
];
$req = new WP_REST_Request();
$req->params['quote_id'] = 'q1';
$GLOBALS['options']['aryaman_calculator_connector'] = ['endpoint_url' => '', 'shared_secret' => 's', 'woocommerce_product_id' => 77];

// ---------- ۱) WC()->cart نال (همان حالت REST) → WP_Error تمیز، بدون fatal ----------
$GLOBALS['loadable_cart'] = null;
$res = connector()->cart_route($req);
expect_error($res, 'cart_unavailable', 'cart null');
echo "CART_NULL_GUARD_OK\n";

// ---------- ۲) سبد بارگذاری‌شده + خطای استثنا در add_to_cart → WP_Error با پیام ----------
$GLOBALS['loadable_cart'] = new WC_Cart();
$GLOBALS['add_to_cart_throws'] = true;
$res = connector()->cart_route($req);
expect_error($res, 'cart_exception', 'add_to_cart throw');
if (strpos($res->get_error_message(), 'فیلتر قالب سبد خراب است') === false) fail('exception message lost');
$GLOBALS['add_to_cart_throws'] = false;
echo "CART_EXCEPTION_OK\n";

// ---------- ۳) ناموفق بودن add_to_cart (false) → cart_failed ----------
$GLOBALS['add_to_cart_fails'] = true;
$res = connector()->cart_route($req);
expect_error($res, 'cart_failed', 'add_to_cart false');
$GLOBALS['add_to_cart_fails'] = false;

// ---------- ۴) مسیر موفق → ok + قیمت واحد صحیح (ریال ÷۱۰ برای تومان) ----------
$res = connector()->cart_route($req);
if (!is_array($res) || $res[0] !== 'rest_response') fail('success path: expected rest response');
if (empty($res[1]['ok']) || $res[1]['cart_url'] !== 'https://example.test/cart/') fail('success payload wrong: ' . json_encode($res[1]));
$items = $GLOBALS['loadable_cart']->items;
if (count($items) !== 1) fail('expected 1 cart item');
$item = reset($items);
if ($item['product_id'] !== 77 || $item['quantity'] !== 5) fail('item pid/qty wrong');
if ((float) $item['aryaman_effective_unit_price'] !== 50000.0) fail('unit price expected 50000 (2500000 rial /10 /5 IRT), got ' . $item['aryaman_effective_unit_price']);
if ((float) $item['aryaman_snapshot_total_rial'] !== 2500000.0) fail('snapshot total wrong');
if (empty($item['aryaman_quote_id']) || $item['aryaman_quote_id'] !== 'q1') fail('quote id meta missing');
echo "CART_SUCCESS_OK\n";

// ---------- ۵) قیمت‌گذاری سبد: آیتم ماشین‌حساب‌دار + آیتمی که set_price اش exception می‌دهد ----------
$quoteItem = ['aryaman_effective_unit_price' => 500000.0, 'data' => $GLOBALS['products'][77], 'quantity' => 5];
$exploder = new WC_Product(88, 0);
$exploder->explode = true;
$normalItem = ['data' => $exploder, 'quantity' => 3];
$GLOBALS['loadable_cart']->items = ['a' => $quoteItem, 'b' => $normalItem];
connector()->apply_cart_prices($GLOBALS['loadable_cart']); // نباید fatal بدهد
if ((float) $GLOBALS['products'][77]->get_price() !== 500000.0) fail('quote item price not applied');
echo "APPLY_PRICES_ISOLATED_OK\n";

// ---------- ۶) قفل تعداد سفارش محاسبه‌شده ----------
$ok = connector()->lock_quote_quantity(true, 'a', ['aryaman_quote_id' => 'q1', 'aryaman_quote_quantity' => 5], 7);
if ($ok !== false) fail('qty change must be blocked for quote item');
$ok = connector()->lock_quote_quantity(true, 'a', ['aryaman_quote_id' => 'q1', 'aryaman_quote_quantity' => 5], 5);
if ($ok !== true) fail('same qty must pass');
echo "LOCK_QTY_OK\n";

// ---------- ۷) 1.9.0: رد شدن محصول اصلی → استفاده از محصول پشتیبان ----------
$GLOBALS['options']['aryaman_calculator_connector'] = [
  'endpoint_url' => '', 'shared_secret' => 's',
  'woocommerce_product_id' => 77, 'woocommerce_product_ids' => [77, 88],
];
$GLOBALS['products'][88] = new WC_Product(88, 0);
$GLOBALS['loadable_cart'] = new WC_Cart();
// محصول ۷۷ موجودی صفر دارد → ووکامرس رد می‌کند و پیام خطا می‌گذارد
$GLOBALS['wc_notices'] = [['notice' => 'موجودی کافی نیست', 'type' => 'error']];
$GLOBALS['reject_products'] = [77];
$res = connector()->cart_route($req);
if (!is_array($res) || $res[0] !== 'rest_response') fail('fallback: expected success, got ' . json_encode($res, JSON_UNESCAPED_UNICODE));
$fallbackItem = $GLOBALS['loadable_cart']->items[$res[1]['cart_item_key']] ?? null;
if (!$fallbackItem || (int) $fallbackItem['product_id'] !== 88) fail('fallback must use the backup product 88, got ' . json_encode($fallbackItem));
echo "CART_FALLBACK_PRODUCT_OK\n";

// ---------- ۸) همهٔ محصولات رد می‌شوند → علت واقعی ووکامرس در پیام ----------
$GLOBALS['reject_products'] = [77, 88];
$GLOBALS['reject_notice'] = 'فروش این محصول تک‌به‌تک است';
$res = connector()->cart_route($req);
if (!$res instanceof WP_Error || $res->get_error_code() !== 'cart_failed') fail('all rejected: expected cart_failed');
if (strpos($res->get_error_message(), 'تک‌به‌تک') === false) fail('rejection reason must be surfaced: ' . $res->get_error_message());
echo "CART_REASON_SURFACED_OK\n";
$GLOBALS['reject_products'] = [];

echo "CONNECTOR_CART_SMOKE_OK\n";
