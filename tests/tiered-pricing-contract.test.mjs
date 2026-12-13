// پین قرارداد افزونهٔ قیمت پلکانی آریامن + دود PHP (در صورت وجود php-cli)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const pluginDir = path.resolve('wordpress/aryaman-tiered-pricing');
const read = (p) => fs.readFileSync(path.join(pluginDir, p), 'utf8');
const must = (cond, msg) => { if (!cond) { console.error('TIER_CONTRACT_FAIL:', msg); process.exit(1); } };

const main = read('aryaman-tiered-pricing.php');
const pricing = read('includes/class-atp-pricing.php');
const settings = read('includes/class-atp-settings.php');
const admin = read('includes/class-atp-admin.php');
const frontend = read('includes/class-atp-frontend.php');
const elementor = read('includes/class-atp-elementor.php');
const widget = read('includes/class-atp-elementor-widget.php');
const js = read('assets/frontend.js');
const css = read('assets/frontend.css');

must(main.includes("Version: 1.2.7"), 'plugin header version');
must(main.includes("class-atp-datasheet.php"), 'datasheet module required');
must(main.includes("ATP_Datasheet::init()"), 'datasheet module booted');
must(main.includes('declare_compatibility(\'custom_order_tables\''), 'HPOS declare');
must(main.includes("const OPTION_KEY   = 'aryaman_tiered_pricing_settings';"), 'option key');
must(main.includes("const CART_TIER_KEY = 'aryaman_tier_index';"), 'cart tier key');
must(pricing.includes('woocommerce_before_calculate_totals') && pricing.includes("'apply_cart_prices'], 10,"), 'cart pricing hook at priority 10 (before connector 20)');
must(pricing.includes("if (!empty($cart_item['aryaman_quote_id'])) continue;"), 'calculator cart items excluded');
must(pricing.includes("apply_on_calculator_products"), 'calculator product toggle respected');
must(pricing.includes("$match = $i;"), 'boundary rule: last (cheaper) tier wins');
must(pricing.includes('get_regular_price(\'edit\')'), 'base price = linked warehouse regular price');
must(pricing.includes('woocommerce_checkout_create_order_line_item'), 'order line meta');
must(pricing.includes('atp_base_price'), 'base price filter');
must(settings.includes('manage_woocommerce'), 'settings capability');
must(settings.includes('atp_settings_group'), 'settings group');
must(admin.includes('manage_edit-product_columns'), 'products list column');
must(admin.includes('atp_save_override'), 'override metabox nonce');
must(frontend.includes('woocommerce_before_add_to_cart_button'), 'table below stock, above add-to-cart button');
must(frontend.includes('atp-tier-input'), 'hidden tier input');
must(elementor.includes("add_shortcode('aryaman_tier_table'"), 'shortcode fallback');
must(elementor.includes('elementor/widgets/register'), 'elementor registration');
must(widget.includes('eicon-price-table'), 'elementor widget icon');
must(js.includes('atp_tier_radio') && js.includes('atp-preview-total'), 'frontend JS contract');
must(js.includes('if (qty >= min && qty <= max) found = $r;') && !js.includes('return false;'), 'boundary rule: last matching row wins (fix tier-4 click)');
must(!pricing.includes('esc_html_e(\'درصد\''), 'percent column removed from product table');
must(!pricing.includes('برای استفاده از قیمت یک ردیف'), 'note text removed');
must(pricing.includes('قیمت کل:') && pricing.includes('قیمت هر واحد:'), 'preview labels: total + unit');
must(!css.includes('.atp-note'), 'note styles removed');
must(css.includes('tr.atp-row.selected'), 'frontend CSS contract');

for (const f of ['aryaman-tiered-pricing.php', 'includes/class-atp-settings.php', 'includes/class-atp-pricing.php',
  'includes/class-atp-frontend.php', 'includes/class-atp-admin.php', 'includes/class-atp-elementor.php',
  'includes/class-atp-elementor-widget.php']) {
  must(fs.existsSync(path.join(pluginDir, f)), `file exists ${f}`);
}

// دود PHP منطق (اگر php در دسترس بود)
let phpOk = false;
try { execFileSync('php', ['-v'], { stdio: 'ignore' }); phpOk = true; } catch { phpOk = false; }
if (phpOk) {
  execFileSync('php', ['tests/tiered-pricing-php-smoke.php'], { stdio: 'inherit' });
  console.log('tiers php smoke: OK');
} else {
  console.log('tiers php smoke: SKIPPED (php-cli not installed)');
}
console.log('TIERED_PRICING_CONTRACT_OK');

// ---------- دیتاشیت محصول (PDF) — قرارداد 1.1.0 ----------
const datasheet = fs.readFileSync('wordpress/aryaman-tiered-pricing/includes/class-atp-datasheet.php', 'utf8');
must(datasheet.includes("const META_ITEMS   = '_aryaman_datasheets'"), 'multi-file datasheet meta key');
must(!datasheet.includes('woocommerce_short_description'), 'no hook on the product description text (1.2.3 wiped descriptions)');
must(!/add_filter\('(the_content|woocommerce_product_description)/.test(datasheet), 'never filter product text');
must(datasheet.includes("add_filter('woocommerce_get_stock_html', [__CLASS__, 'after_stock_html'], 10, 2)"), 'datasheet is prepended to the stock html (works on themes that skip the summary hook)');
must(datasheet.includes('return $block . $html;'), 'the stock html itself is returned untouched');
must(!datasheet.includes('aryaman-datasheet-place'), 'no runtime DOM mover needed: placement is server-side');
must(datasheet.includes('setNames'), 'admin rows keep field names after add/remove');
must(datasheet.includes('OPTION_WORD'), 'fixed word setting');
must(datasheet.includes('OPTION_SOURCE'), 'variable name source setting');
must(datasheet.includes("woocommerce_single_product_summary"), 'datasheet fallback hook');
must(datasheet.includes('target="_blank"'), 'datasheet opens in a new tab');
must(datasheet.includes('OPTION_LOGO'), 'global datasheet logo setting');
must(datasheet.includes('aryaman-datasheet__text'), 'single clickable label with logo inside');
must(datasheet.includes('LEGACY_URL'), 'backward compatible single-file metadata');
const settingsPhp = fs.readFileSync('wordpress/aryaman-tiered-pricing/includes/class-atp-settings.php', 'utf8');
must(settingsPhp.includes('aryaman-datasheet-logo-pick'), 'settings page logo picker');
must(settingsPhp.includes('aryaman-datasheet-word'), 'settings page fixed word field');
must(settingsPhp.includes('aryaman-datasheet-source'), 'settings page name source select');
console.log('DATASHEET_CONTRACT_OK');
