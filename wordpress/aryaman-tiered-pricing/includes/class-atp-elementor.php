<?php
if (!defined('ABSPATH')) exit;

/**
 * ویجت المنتور + شورت‌کد [aryaman_tier_table].
 * اگر المنتور نصب نباشد، فقط شورت‌کد در دسترس است و هیچ خطایی رخ نمی‌دهد.
 */
class ATP_Elementor {

    public static function init() {
        add_shortcode('aryaman_tier_table', [__CLASS__, 'shortcode']);
        add_action('elementor/loaded', [__CLASS__, 'boot_elementor']);
        if (did_action('elementor/loaded')) self::boot_elementor();
    }

    public static function boot_elementor() {
        if (!class_exists('\Elementor\Widget_Base')) return;
        require_once ATP_DIR . 'includes/class-atp-elementor-widget.php';
        add_action('elementor/widgets/register', [__CLASS__, 'register_widget']);
        // سازگاری با نسخه‌های قدیمی‌تر المنتور
        if (version_compare(ELEMENTOR_VERSION, '3.5.0', '<')) {
            add_action('elementor/widgets/widgets_registered', [__CLASS__, 'register_widget_legacy']);
        }
    }

    public static function register_widget($widgets_manager) {
        if (class_exists('ATP_Elementor_Widget')) {
            $widgets_manager->register(new ATP_Elementor_Widget());
        }
    }

    public static function register_widget_legacy() {
        if (class_exists('ATP_Elementor_Widget') && class_exists('\Elementor\Widget_Manager')) {
            \Elementor\Plugin::instance()->widgets_manager->register_widget_type(new ATP_Elementor_Widget());
        }
    }

    public static function shortcode($atts) {
        $atts = shortcode_atts([
            'product'      => 0,
            'show_heading' => 'yes',
        ], $atts, 'aryaman_tier_table');
        $pid = (int) $atts['product'] > 0 ? (int) $atts['product'] : get_the_ID();
        $product = $pid ? wc_get_product($pid) : null;
        if (!$product) return '';
        wp_enqueue_style('atp-frontend');
        wp_enqueue_script('atp-frontend');
        return ATP_Pricing::render_table($product, ['show_heading' => ($atts['show_heading'] === 'yes') ? 'yes' : 'no']);
    }
}
