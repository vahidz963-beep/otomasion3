<?php
if (!defined('ABSPATH')) exit;

/**
 * نمایش جدول روی صفحهٔ محصول + مجرای انتخاب دسته به سبد + اسکریپت‌ها.
 */
class ATP_Frontend {

    public static function init() {
        add_action('wp_enqueue_scripts', [__CLASS__, 'assets'], 30);
        // جایگاه: زیر «موجود در انبار» و یادداشت محدودیت خرید، دقیقاً بالای ردیف «افزودن به سبد خرید»
        add_action('woocommerce_before_add_to_cart_button', [__CLASS__, 'render_block'], 15);
    }

    public static function assets() {
        wp_register_style('atp-frontend', ATP_URL . 'assets/frontend.css', [], ATP_VERSION);
        wp_register_script('atp-frontend', ATP_URL . 'assets/frontend.js', ['jquery'], ATP_VERSION, true);
        wp_localize_script('atp-frontend', 'ATP_I18N', [
            'toman'   => __('تومان', 'aryaman-tiered-pricing'),
            'unit'    => __('قیمت واحد انتخابی:', 'aryaman-tiered-pricing'),
            'total'   => __('جمع تقریبی:', 'aryaman-tiered-pricing'),
        ]);
    }

    public static function render_block() {
        $settings = ATP_Plugin::settings();
        if ($settings['show_on_product_page'] !== 'yes') return;
        $product = wc_get_product(get_the_ID());
        if (!$product || !ATP_Pricing::enabled_for_product($product)) return;
        wp_enqueue_style('atp-frontend');
        wp_enqueue_script('atp-frontend');
        echo ATP_Pricing::render_table($product, ['show_heading' => 'yes']); // phpcs:ignore
        echo '<input type="hidden" name="' . esc_attr(ATP_Plugin::CART_TIER_KEY) . '" class="atp-tier-input" value="" />';
    }
}
