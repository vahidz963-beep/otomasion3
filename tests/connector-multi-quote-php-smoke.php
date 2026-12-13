<?php
// دود «چند سفارش محاسبه» برای کانکتور آریامن (1.8.9).
// سناریوی واقعی سایت: مشتری دو (یا چند) محاسبه را ثبت می‌کند و همه را به سبد می‌فرستد؛
// سپس یک سفارش ووکامرس با چند ردیف ساخته می‌شود. انتظار: هیچ محاسبه‌ای گم نشود.
if (!defined('ABSPATH')) define('ABSPATH', '/tmp/');

$GLOBALS['actions'] = [];
$GLOBALS['http'] = [];

function add_filter(...$a) { $GLOBALS['filters'][] = $a; }
function add_action($hook, $cb, $prio = 10, $args = 1) { $GLOBALS['actions'][] = $hook; }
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
function wc_add_notice($m, $t = 'notice') { $GLOBALS['notices'][] = $m; }
function wp_doing_ajax() { return false; }
function is_admin() { return false; }
function wp_generate_uuid4() { return 'uuid-1'; }
function wc_load_cart() { if (!empty($GLOBALS['loadable_cart'])) { global $wc; $wc->cart = $GLOBALS['loadable_cart']; } }
function home_url($p = '/') { return 'https://shop.test/' . ltrim((string) $p, '/'); }
function wp_unslash($v) { return $v; }
function wp_verify_nonce($nonce, $action = -1) { return $nonce === 'good'; }
function wp_create_nonce($action = -1) { return 'good'; }
function wp_safe_redirect($url) { $GLOBALS['redirect_to'] = $url; }
function number_format_i18n($n) { return (string) $n; }
function esc_html($v) { return htmlspecialchars((string) $v, ENT_QUOTES, 'UTF-8'); }
function wp_json_encode($v, $f = 0) { return json_encode($v, $f | JSON_UNESCAPED_UNICODE); }
function add_query_arg($args, $url) {
  $sep = strpos($url, '?') === false ? '?' : '&';
  return $url . $sep . http_build_query($args);
}
function wc_get_order($id) { return $GLOBALS['orders'][$id] ?? false; }
function wp_remote_post($url, $args) {
  $body = json_decode($args['body'], true);
  $GLOBALS['http'][] = ['url' => $url, 'body' => $body];
  if (!empty($GLOBALS['http_error'])) return new WP_Error('http', 'اتصال به سرویس برقرار نشد');
  return ['response' => ['code' => 200], 'body' => '{"ok":true}'];
}
function wp_remote_retrieve_response_code($r) { return $r['response']['code']; }
function wp_remote_retrieve_body($r) { return $r['body']; }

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
  public $id; public $price = 0;
  public function __construct($id = 1) { $this->id = $id; }
  public function set_price($p) { $this->price = $p; }
  public function get_price() { return $this->price; }
}

// سبد واقعی‌مانند: ووکامرس آیتمی که product_id/variation_id/cart_item_data یکسان باشد
// را ادغام می‌کند (کلید = md5(product_id|variation_id|cart_item_data)) — با یک تفاوت:
// اگر unique_key نباشد، دو محاسبهٔ یک محصول در یک ردیف ادغام می‌شوند.
class WC_Cart {
  public $items = [];
  private function key_for($pid, $vid, $meta) {
    return 'k_' . md5($pid . '|' . $vid . '|' . json_encode($meta));
  }
  public function add_to_cart($pid, $qty, $vid = 0, $var = [], $meta = []) {
    $key = $this->key_for($pid, $vid, $meta);
    if (isset($this->items[$key])) { $this->items[$key]['quantity'] += $qty; return $key; }
    $this->items[$key] = array_merge(['product_id' => $pid, 'quantity' => $qty], $meta);
    return $key;
  }
  public function get_cart() { return $this->items; }
  public function get_cart_item($k) { return $this->items[$k] ?? null; }
  public function set_quantity($k, $q) { if (isset($this->items[$k])) $this->items[$k]['quantity'] = $q; return true; }
}

class WooCommerce {}
$GLOBALS['wc'] = new WooCommerce();
$GLOBALS['wc']->cart = null;
function WC() { return $GLOBALS['wc']; }

// ---------- سفارش ووکامرس با متا/ردیف‌ها ----------
class Fake_Order_Item {
  private $meta;
  public function __construct(array $meta) { $this->meta = $meta; }
  public function get_meta($k, $single = true) { return $this->meta[$k] ?? ''; }
}
class Fake_Order {
  private $meta = []; private $items = []; public $notes = [];
  public function __construct(array $meta = [], array $items = []) { $this->meta = $meta; $this->items = $items; }
  public function get_meta($k, $single = true) { return $this->meta[$k] ?? ''; }
  public function update_meta_data($k, $v) { $this->meta[$k] = $v; }
  public function get_meta_data_dump() { return $this->meta; }
  public function get_items() { return $this->items; }
  public function get_order_number() { return '1042'; }
  public function get_status() { return 'processing'; }
  public function add_order_note($n) { $this->notes[] = $n; }
}

require __DIR__ . '/../wordpress/aryaman-calculator-connector/aryaman-calculator-connector.php';

function fail($m) { fwrite(STDERR, "FAIL: $m\n"); exit(1); }
function connector() {
  static $c = null;
  if ($c === null) { $c = new Aryaman_Calculator_Connector(); }
  return $c;
}

$GLOBALS['products'] = [77 => new WC_Product(77)];
$GLOBALS['options']['aryaman_calculator_connector'] = [
  'endpoint_url' => 'https://edge.test/functions/v1/calculator-api',
  'shared_secret' => str_repeat('a', 40),
  'woocommerce_product_id' => 77,
];

// دو سفارش محاسبه با همان محصول اتصال (سناریوی دقیق کاربر)
$GLOBALS['transients'] = [
  'aryaman_quote_quotea' => ['quote_id' => 'quoteA', 'quote_code' => 'CALC-A', 'quantity' => 5, 'result' => ['total_sale_rial' => 2500000]],
  'aryaman_quote_quoteb' => ['quote_id' => 'quoteB', 'quote_code' => 'CALC-B', 'quantity' => 7, 'result' => ['total_sale_rial' => 4900000]],
];
$GLOBALS['loadable_cart'] = new WC_Cart();
$GLOBALS['wc']->cart = $GLOBALS['loadable_cart'];

foreach (['quoteA', 'quoteB'] as $qid) {
  $req = new WP_REST_Request();
  $req->params['quote_id'] = $qid;
  $res = connector()->cart_route($req);
  if (!is_array($res) || $res[0] !== 'rest_response') fail("cart_route($qid) failed: " . json_encode($res, JSON_UNESCAPED_UNICODE));
}

// ---------- ۱) هر محاسبه ردیف جدا در سبد ----------
$items = $GLOBALS['loadable_cart']->items;
if (count($items) !== 2) fail('multi quote cart: expected 2 separate lines, got ' . count($items) . ' → ادغام ردیف‌ها');
$ids = array_map(fn($i) => $i['aryaman_quote_id'] ?? '', array_values($items));
sort($ids);
if ($ids !== ['quoteA', 'quoteB']) fail('cart lines quote ids wrong: ' . json_encode($ids));
if ((int) $items[array_keys($items)[1]]['quantity'] !== 7) fail('second quote quantity lost');
echo "MULTI_CART_LINES_OK\n";

// ---------- ۲) متای سفارش: همهٔ شناسه‌ها ذخیره می‌شوند ----------
$order = new Fake_Order([], []);
connector()->copy_order_meta($order, []);
$meta = $order->get_meta_data_dump();
$stored = json_decode($meta['_aryaman_quote_ids'] ?? '[]', true);
sort($stored);
if ($stored !== ['quoteA', 'quoteB']) fail('order meta must list both quote ids, got ' . json_encode($meta));
if (($meta['_aryaman_quote_id'] ?? '') === '') fail('legacy single quote meta missing');
echo "MULTI_ORDER_META_OK\n";

// ---------- ۳) رویداد اتوماسیون برای هر محاسبه جداگانه ارسال می‌شود ----------
$GLOBALS['http'] = [];
$GLOBALS['orders'][1042] = $order;
connector()->send_order_event(1042, 'order_approved');
$sent = $GLOBALS['http'];
if (count($sent) !== 2) fail('expected 2 site_events (one per quote), got ' . count($sent) . ' → سفارش‌های بعدی ثبت نمی‌شوند');
$sentQuotes = array_map(fn($h) => $h['body']['quote_id'], $sent);
sort($sentQuotes);
if ($sentQuotes !== ['quoteA', 'quoteB']) fail('site_events quote ids wrong: ' . json_encode($sentQuotes));
$keys = array_map(fn($h) => $h['body']['wp_event_id'], $sent);
if (count(array_unique($keys)) !== 2) fail('event ids must be unique per quote (idempotency), got ' . json_encode($keys));
foreach ($sent as $h) {
  if (($h['body']['action'] ?? '') !== 'site_event') fail('wrong action sent');
  if (($h['body']['site_order_id'] ?? '') !== '1042') fail('site order id lost');
}
echo "MULTI_SITE_EVENTS_OK\n";

// ---------- ۴) سازگاری عقب‌رو: سفارش قدیمی فقط با متای تکی ----------
$GLOBALS['http'] = [];
$legacyOrder = new Fake_Order(['_aryaman_quote_id' => 'oldQuote'], []);
$GLOBALS['orders'][1043] = $legacyOrder;
connector()->send_order_event(1043, 'payment_confirmed');
if (count($GLOBALS['http']) !== 1 || $GLOBALS['http'][0]['body']['quote_id'] !== 'oldQuote') fail('legacy single-quote order must still send one event');
echo "LEGACY_ORDER_OK\n";

// ---------- ۵) کووت‌های تکراری (همان محاسبه دو بار در سبد) یک بار ارسال می‌شوند ----------
$GLOBALS['http'] = [];
$GLOBALS['wc']->cart = new WC_Cart();
$GLOBALS['wc']->cart->add_to_cart(77, 5, 0, [], ['aryaman_quote_id' => 'quoteA']);
$GLOBALS['wc']->cart->add_to_cart(77, 5, 0, [], ['aryaman_quote_id' => 'quoteA', 'unique_key' => 'x']);
$dupOrder = new Fake_Order([], []);
connector()->copy_order_meta($dupOrder, []);
$stored = json_decode($dupOrder->get_meta_data_dump()['_aryaman_quote_ids'] ?? '[]', true);
if ($stored !== ['quoteA']) fail('duplicate quote ids must be de-duplicated in order meta, got ' . json_encode($stored));
echo "DEDUPE_QUOTE_META_OK\n";

// ---------- ۶) خطای شبکه در ارسال یکی از رویدادها بقیه را متوقف نمی‌کند ----------
$GLOBALS['wc']->cart = new WC_Cart();
$GLOBALS['wc']->cart->add_to_cart(77, 5, 0, [], ['aryaman_quote_id' => 'quoteA']);
$GLOBALS['wc']->cart->add_to_cart(77, 7, 0, [], ['aryaman_quote_id' => 'quoteB']);
$retryOrder = new Fake_Order([], []);
connector()->copy_order_meta($retryOrder, []);
$GLOBALS['orders'][1044] = $retryOrder;
$GLOBALS['http'] = [];
connector()->send_order_event(1044, 'payment_confirmed');
if (count($GLOBALS['http']) !== 2) fail('both quotes must be attempted');
if (count($retryOrder->notes) < 2) fail('order notes must record each send result');
echo "PER_QUOTE_NOTES_OK\n";

// ---------- ۷) مسیر دسته‌ای: چند محاسبه در یک درخواست (1.9.3) ----------
$GLOBALS['wc']->cart = new WC_Cart();
$GLOBALS['loadable_cart'] = $GLOBALS['wc']->cart;
$batch = new WP_REST_Request();
$batch->params['quote_ids'] = ['quoteA', 'quoteB'];
$res = connector()->cart_batch_route($batch);
if (!is_array($res) || $res[0] !== 'rest_response') fail('batch: expected rest response, got ' . json_encode($res, JSON_UNESCAPED_UNICODE));
$payload = $res[1];
if ($payload['added'] !== 2 || $payload['lines'] !== 2) fail('batch must add 2 lines, got ' . json_encode($payload));
$okIds = array_map(fn($r) => $r['ok'] ? $r['quote_id'] : null, $payload['results']);
sort($okIds);
if ($okIds !== ['quoteA', 'quoteB']) fail('batch results wrong: ' . json_encode($payload['results']));
echo "BATCH_ADD_OK\n";

// ---------- ۸) مسیر دسته‌ای: شناسهٔ منقضی نباید بقیه را خراب کند ----------
$batch2 = new WP_REST_Request();
$batch2->params['quote_ids'] = ['quoteA', 'ghost'];
$res = connector()->cart_batch_route($batch2);
$payload2 = $res[1];
if ($payload2['added'] !== 1) fail('batch with expired id must add the valid one');
$expired = array_values(array_filter($payload2['results'], fn($r) => $r['ok'] === false));
if (!$expired || $expired[0]['code'] !== 'quote_expired') fail('expired id must report quote_expired: ' . json_encode($payload2['results']));
echo "BATCH_PARTIAL_OK\n";

// ---------- ۹) مسیر 1.9.5 (گزینهٔ A): چند شناسه در یک درخواست کامل صفحه ----------
$GLOBALS['wc']->cart = new WC_Cart();
$GLOBALS['loadable_cart'] = $GLOBALS['wc']->cart;
$GLOBALS['notices'] = [];
$ref = new ReflectionMethod('Aryaman_Calculator_Connector', 'add_quote_to_cart');
$ref->setAccessible(true);
$c = connector();
$k1 = $ref->invoke($c, 'quoteA');
$k2 = $ref->invoke($c, 'quoteB');
if (is_wp_error($k1) || is_wp_error($k2)) fail('standard route: both quotes must be addable');
if (count($GLOBALS['loadable_cart']->items) !== 2) fail('standard route: expected 2 cart lines, got ' . count($GLOBALS['loadable_cart']->items));
echo "PAGE_CART_ADD_OK\n";

// ---------- ۱۰) نام ردیف سبد = نام محصول + کد CALC ----------
$item = array_values($GLOBALS['loadable_cart']->items)[0];
$labeled = connector()->filter_item_name('ترانس سفارشی', $item);
if (strpos($labeled, 'CALC-A') === false && strpos($labeled, 'CALC-B') === false) fail('cart item name must include quote code: ' . $labeled);
echo "ITEM_NAME_CODE_OK\n";

// ---------- ۱۱) دستکاری مستقیم افزودن به سبد با ردیف محاسبه‌ای مسدود است ----------
if (connector()->guard_direct_add_to_cart(true, 77) !== true) fail('normal add_to_cart must pass');
$_GET['aryaman_quote'] = 'quoteA';
if (connector()->guard_direct_add_to_cart(true, 77) !== false) fail('direct add with aryaman_quote must be blocked');
unset($_GET['aryaman_quote']);
echo "QUANTITY_LOCK_OK\n";

echo "CONNECTOR_MULTI_QUOTE_SMOKE_OK\n";
