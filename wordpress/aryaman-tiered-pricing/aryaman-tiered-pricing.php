<?php
/**
 * Plugin Name: Aryaman Tiered Pricing
 * Description: قیمت‌گذاری پلکانی بر اساس تعداد سفارش — چهار دستهٔ قابل تنظیم با درصد افزایش، جدول قیمت روی صفحهٔ محصول و فهرست محصولات پیشخوان، انتخاب دسته یا تعداد آزاد، اعمال قیمت نهایی در سبد خرید و سفارش، ویجت المنتور و شورت‌کد. مبنای قیمت: قیمت لینک‌شده از انبار (همان قیمت پایهٔ دستهٔ آخر).
 * Version: 1.2.7
 * Author: Aryaman Automation
 * Text Domain: aryaman-tiered-pricing
 * Requires PHP: 7.4
 * Requires at least: 5.8
 * WC requires at least: 6.0
 */

if (!defined('ABSPATH')) exit;

define('ATP_VERSION', '1.2.7');
define('ATP_FILE', __FILE__);
define('ATP_DIR', plugin_dir_path(__FILE__));
define('ATP_URL', plugin_dir_url(__FILE__));

// سازگاری با HPOS (جدول‌های سفارش جدید ووکامرس)
add_action('before_woocommerce_init', function () {
    if (class_exists('\Automattic\WooCommerce\Utilities\FeaturesUtil')) {
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('custom_order_tables', __FILE__, true);
        \Automattic\WooCommerce\Utilities\FeaturesUtil::declare_compatibility('product_block_editor', __FILE__, true);
    }
});

final class ATP_Plugin {

    const OPTION_KEY   = 'aryaman_tiered_pricing_settings';
    const META_OVERRIDE = '_aryaman_tier_override';
    const CART_TIER_KEY = 'aryaman_tier_index';

    /** @var ATP_Plugin */
    private static $instance = null;

    public static function instance() {
        if (self::$instance === null) self::$instance = new self();
        return self::$instance;
    }

    private function __construct() {
        add_action('plugins_loaded', [$this, 'boot'], 20);
    }

    public function boot() {
        if (!class_exists('WooCommerce')) {
            add_action('admin_notices', function () {
                echo '<div class="notice notice-warning"><p>افزونهٔ «قیمت پلکانی آریامن» برای کار کردن به ووکامرس نیاز دارد.</p></div>';
            });
            return;
        }
        require_once ATP_DIR . 'includes/class-atp-settings.php';
        require_once ATP_DIR . 'includes/class-atp-pricing.php';
        require_once ATP_DIR . 'includes/class-atp-frontend.php';
        require_once ATP_DIR . 'includes/class-atp-admin.php';
        require_once ATP_DIR . 'includes/class-atp-elementor.php';
        require_once ATP_DIR . 'includes/class-atp-datasheet.php';
        ATP_Settings::init();
        ATP_Pricing::init();
        ATP_Frontend::init();
        ATP_Datasheet::init();
        ATP_Admin::init();
        ATP_Elementor::init();
    }

    public static function default_settings() {
        return [
            'enabled'                   => 'yes',
            'show_on_product_page'      => 'yes',
            'apply_on_calculator_products' => 'no',
            'tiers'                     => [
                ['min' => 1,    'max' => 20,   'pct' => 30],
                ['min' => 20,   'max' => 200,  'pct' => 20],
                ['min' => 200,  'max' => 2000, 'pct' => 10],
                ['min' => 2000, 'max' => '',   'pct' => 0],
            ],
        ];
    }

    /**
     * تنظیمات نرمال‌شده (ادغام پیش‌فرض‌ها با ذخیره‌شده)
     */
    public static function settings() {
        $saved = get_option(self::OPTION_KEY, []);
        $defaults = self::default_settings();
        $out = is_array($saved) ? array_merge($defaults, $saved) : $defaults;
        $tiers = [];
        foreach ((array) ($out['tiers'] ?? []) as $row) {
            $tiers[] = [
                'min' => max(1, (int) ($row['min'] ?? 1)),
                'max' => ($row['max'] === '' || $row['max'] === null) ? null : max(1, (int) $row['max']),
                'pct' => (float) ($row['pct'] ?? 0),
            ];
        }
        if (count($tiers) !== 4) $tiers = $defaults['tiers'];
        $out['tiers'] = $tiers;
        foreach (['enabled', 'show_on_product_page', 'apply_on_calculator_products'] as $flag) {
            $out[$flag] = (($out[$flag] ?? 'no') === 'yes') ? 'yes' : 'no';
        }
        return $out;
    }
}

ATP_Plugin::instance();
