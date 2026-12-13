<?php
if (!defined('ABSPATH') || !class_exists('\Elementor\Widget_Base')) exit;

/**
 * ویجت المنتور «جدول قیمت پلکانی آریامن» — در قالب صفحهٔ محصول یا هر صفحه،
 * با شناسهٔ محصول جاری یا شناسهٔ انتخابی.
 */
class ATP_Elementor_Widget extends \Elementor\Widget_Base {

    public function get_name() { return 'aryaman_tier_table'; }
    public function get_title() { return __('جدول قیمت پلکانی آریامن', 'aryaman-tiered-pricing'); }
    public function get_icon() { return 'eicon-price-table'; }
    public function get_categories() { return ['general', 'woocommerce']; }
    public function get_keywords() { return ['aryaman', 'tier', 'price', 'قیمت', 'پلکانی', 'آریامن']; }

    protected function register_controls() {
        $this->start_controls_section('content_section', [
            'label' => __('تنظیمات', 'aryaman-tiered-pricing'),
            'tab'   => \Elementor\Controls_Manager::TAB_CONTENT,
        ]);
        $this->add_control('product_id', [
            'label'       => __('شناسهٔ محصول (خالی = محصول جاری)', 'aryaman-tiered-pricing'),
            'type'        => \Elementor\Controls_Manager::NUMBER,
            'min'         => 0,
            'default'     => 0,
            'description' => __('در قالب تک‌محصول ووکامرس خالی بگذارید تا محصول همان صفحه استفاده شود.', 'aryaman-tiered-pricing'),
        ]);
        $this->add_control('show_heading', [
            'label'   => __('نمایش عنوان بالای جدول', 'aryaman-tiered-pricing'),
            'type'    => \Elementor\Controls_Manager::SWITCHER,
            'default' => 'yes',
        ]);
        $this->end_controls_section();
    }

    protected function render() {
        $settings = $this->get_settings_for_display();
        $pid = !empty($settings['product_id']) ? (int) $settings['product_id'] : (int) get_the_ID();
        $product = $pid ? wc_get_product($pid) : null;
        if (!$product || !ATP_Pricing::enabled_for_product($product)) {
            if (\Elementor\Plugin::instance()->editor->is_edit_mode()) {
                echo '<div class="atp-editor-note">' . esc_html__('این محصول مشمول قیمت پلکانی نیست یا قیمت پایه ندارد.', 'aryaman-tiered-pricing') . '</div>';
            }
            return;
        }
        wp_enqueue_style('atp-frontend');
        wp_enqueue_script('atp-frontend');
        echo ATP_Pricing::render_table($product, ['show_heading' => ($settings['show_heading'] === 'yes') ? 'yes' : 'no']); // phpcs:ignore
    }
}
