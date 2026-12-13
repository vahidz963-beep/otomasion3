<?php
// دود دیتاشیت محصول (ATP 1.2.0): چند فایل، واژهٔ ثابت، نام متغیر، جایگاه و لینک کل دکمه.
if (!defined('ABSPATH')) define('ABSPATH', '/tmp/');
$GLOBALS['meta'] = []; $GLOBALS['options'] = [];
$GLOBALS['attachments'] = [7 => 'https://shop.test/files/ds-a.pdf', 8 => 'https://shop.test/files/ds-b.pdf', 9 => 'https://shop.test/logo.png'];

function add_action(...$a) {} $GLOBALS['filters'] = []; function add_filter($hook, $cb, $prio = 10, $args = 1) { $GLOBALS['filters'][$hook][] = $cb; return true; }
function __($s, $d = null) { return $s; } function esc_html($s) { return htmlspecialchars((string) $s, ENT_QUOTES, 'UTF-8'); }
function esc_attr($s) { return esc_html($s); } function esc_url($s) { return (string) $s; } function esc_url_raw($s) { return (string) $s; }
function sanitize_text_field($s) { return trim((string) $s); } function absint($n) { return abs((int) $n); }
function wp_unslash($v) { return $v; } function wp_verify_nonce($n, $a = -1) { return $n === 'ok'; }
function wp_nonce_field($a, $b) { echo '<input type="hidden" name="' . $b . '" value="ok">'; }
function get_post_meta($id, $k, $single = true) { return $GLOBALS['meta'][$id][$k] ?? ''; }
function update_post_meta($id, $k, $v) { $GLOBALS['meta'][$id][$k] = $v; return true; }
function delete_post_meta($id, $k) { unset($GLOBALS['meta'][$id][$k]); return true; }
function get_option($k, $d = false) { return $GLOBALS['options'][$k] ?? $d; }
function wp_get_attachment_url($id) { return $GLOBALS['attachments'][$id] ?? false; }
function wp_get_attachment_image_url($id, $s = '') { return $GLOBALS['attachments'][$id] ?? false; }
function current_user_can($c, $id = null) { return true; }
function register_setting(...$a) {} function wp_enqueue_media() {}
function wp_register_style(...$a) {} function wp_enqueue_style(...$a) {} function wp_add_inline_style(...$a) {}
function wp_register_script(...$a) {} function wp_enqueue_script(...$a) {} function wp_add_inline_script(...$a) {}
function is_product() { return true; } function get_the_ID() { return 501; }
function add_meta_box(...$a) {} function get_current_screen() { return null; }
function wp_json_encode($v) { return json_encode($v, JSON_UNESCAPED_UNICODE); }
if (!defined('ATP_VERSION')) define('ATP_VERSION', '1.2.0');

// محصول ساختگی با SKU
class Fake_Product {
    public function get_sku() { return 'ee25.20'; }
    public function get_name() { return 'چسب ترانس ee25.20'; }
}
function wc_get_product($id) { return new Fake_Product(); }
require __DIR__ . '/../wordpress/aryaman-tiered-pricing/includes/class-atp-datasheet.php';

function fail($m) { fwrite(STDERR, "FAIL: $m\n"); exit(1); }

function render_html($id = 501) {
    $ref = new ReflectionProperty('ATP_Datasheet', 'printed');
    $ref->setAccessible(true);
    $ref->setValue(null, false);
    ob_start(); ATP_Datasheet::render($id); return ob_get_clean();
}


// ۱) چند فایل ذخیره می‌شود
$_POST = ['aryaman_datasheet_nonce' => 'ok', '_aryaman_datasheets' => [
    ['id' => '7', 'url' => '', 'label' => ''],
    ['id' => '8', 'url' => '', 'label' => 'نقشهٔ اتصال'],
]];
ATP_Datasheet::save(501, null);
$items = ATP_Datasheet::items(501);
if (count($items) !== 2) fail('two datasheets must be stored, got ' . count($items));
if ($items[1]['label'] !== 'نقشهٔ اتصال') fail('per-file label lost');
echo "DATASHEET_MULTI_SAVE_OK\n";

// ۲) بدون nonce ذخیره نمی‌شود
$_POST = ['_aryaman_datasheets' => [['id' => '9', 'url' => '', 'label' => '']]];
ATP_Datasheet::save(501, null);
if (count(ATP_Datasheet::items(501)) !== 2) fail('save without nonce must be ignored');
echo "DATASHEET_NONCE_OK\n";

// ۳) متن دکمه = نام متغیر (SKU) + واژهٔ ثابت
$GLOBALS['options'][ATP_Datasheet::OPTION_WORD] = 'datasheet';
$GLOBALS['options'][ATP_Datasheet::OPTION_SOURCE] = 'sku';
$html = render_html();
if (strpos($html, 'ee25.20 datasheet') === false) fail('button label must be "SKU datasheet": ' . $html);
echo "DATASHEET_LABEL_OK\n";

// ۴) واژهٔ ثابت قابل تغییر است و در همهٔ محصولات ثابت می‌ماند
$GLOBALS['options'][ATP_Datasheet::OPTION_WORD] = 'دیتاشیت';
$html2 = render_html();
if (strpos($html2, 'ee25.20 دیتاشیت') === false) fail('fixed word must be configurable');
echo "DATASHEET_FIXED_WORD_OK\n";

// ۵) منبع نام: نام کامل محصول
$GLOBALS['options'][ATP_Datasheet::OPTION_SOURCE] = 'name';
$html3 = render_html();
if (strpos($html3, 'چسب ترانس ee25.20') === false) fail('name source must use product name');
$GLOBALS['options'][ATP_Datasheet::OPTION_SOURCE] = 'sku';
echo "DATASHEET_NAME_SOURCE_OK\n";

// ۶) کل دکمه یک لینک است (لوگو داخل همان لینک) + تب جدید
if (strpos($html, 'target="_blank"') === false) fail('must open in new tab');
// لوگو باید در تنظیمات ثبت شده باشد (بدون لوگو، آیکون SVG جایش می‌آید)
$GLOBALS['options'][ATP_Datasheet::OPTION_LOGO] = 9;
$html = render_html();
if (substr_count($html, 'class="aryaman-datasheet__link"') !== 2) fail('one link per file expected, got ' . substr_count($html, 'class="aryaman-datasheet__link"'));
$anchor = substr($html, strpos($html, 'class="aryaman-datasheet__link"'));
$anchor = substr($anchor, 0, strpos($anchor, '</a>'));
if (strpos($anchor, 'aryaman-datasheet__logo') === false) fail('logo must sit inside the clickable link');
echo "DATASHEET_SINGLE_LINK_OK\n";

// ۷) فقط یک لوگو در هر دکمه
if (substr_count($anchor, '<img') !== 1) fail('exactly one logo per button, got ' . substr_count($anchor, '<img'));
echo "DATASHEET_ONE_LOGO_OK\n";

// ۷.۵) هر دکمه شناسهٔ یکتا دارد (لینک فایل با ذخیره‌سازی از بین نمی‌رود)
if (preg_match_all('/id="aryaman-ds-[0-9]+-[a-f0-9]{6}"/', $html) < 2) fail('each datasheet link needs a stable unique id');
echo "DATASHEET_UNIQUE_ID_OK\n";

// ۸) محصول بدون دیتاشیت → خروجی خالی
if (ATP_Datasheet::html(999) !== '') fail('product without datasheet must render nothing');
echo "DATASHEET_EMPTY_OK\n";

// ۹) جایگاه: بعد از خلاصه (۲۱) — قبل از «در انبار» و جدول پلکانی
$src = file_get_contents(__DIR__ . '/../wordpress/aryaman-tiered-pricing/includes/class-atp-datasheet.php');
if (strpos($src, "add_filter('woocommerce_get_stock_html', [__CLASS__, 'after_stock_html'], 10, 2)") === false) fail('datasheet must hook the stock html (guaranteed on every theme)');
if (strpos($src, "add_action('woocommerce_single_product_summary', [__CLASS__, 'render'], 15)") === false) fail('summary fallback missing');
if (strpos($src, 'woocommerce_short_description') !== false) fail('the short-description hook must not be used at all');
if (strpos($src, "add_action('woocommerce_product_meta_start', [__CLASS__, 'render_fallback'], 1)") === false) fail('meta fallback missing for themes that drop the summary hook');
if (strpos($src, "after_stock_html") === false) fail('stock html callback missing');
if (strpos($src, 'aryaman-datasheet-place') !== false) fail('no runtime DOM mover should be needed anymore');
echo "DATASHEET_POSITION_OK\n";


// ۱۰) رگرسیون حیاتی: هیچ فیلتری روی متن محصول ثبت نشود (۱.۲.۳ متن توضیح را پاک کرد)
ATP_Datasheet::init();
$source = file_get_contents(__DIR__ . '/../wordpress/aryaman-tiered-pricing/includes/class-atp-datasheet.php');
foreach (['woocommerce_short_description', 'the_content', 'woocommerce_product_description', 'woocommerce_tab_manager'] as $dangerous) {
    if (strpos($source, "add_filter('" . $dangerous) !== false) fail('FORBIDDEN FILTER on product text: ' . $dangerous);
}
if (strpos($source, 'append_to_short_description') !== false) fail('the short-description filter callback must be gone entirely');
$registered = array_keys($GLOBALS['filters']);
foreach ($registered as $hook) {
    if (!in_array($hook, ['woocommerce_get_stock_html'], true)) fail('unexpected filter registered: ' . $hook);
}
echo "DATASHEET_NO_TEXT_FILTER_OK\n";

// ۱۱) خروجی دکمه هرگز نباید متن/توضیح را جابه‌جا یا پاک کند: فقط یک <div> افزودنی است
$out = render_html();
if (strpos($out, '<div class="aryaman-datasheet">') !== 0) fail('datasheet output must start with its own wrapper div');
if (substr_count($out, '</div>') < 1) fail('wrapper must be closed');
echo "DATASHEET_SELF_CONTAINED_OK\n";

// ۱۲) محصول بدون دیتاشیت → خروجی کاملاً خالی (هیچ چیز اضافه/کم نمی‌شود)
$GLOBALS['meta'] = [];
$empty = render_html(999);
if ($empty !== '') fail('no datasheet must render exactly nothing');
echo "DATASHEET_NO_OP_OK\n";

echo "DATASHEET_PHP_SMOKE_OK\n";
