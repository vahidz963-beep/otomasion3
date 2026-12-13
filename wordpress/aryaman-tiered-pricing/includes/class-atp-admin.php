<?php
if (!defined('ABSPATH')) exit;

/**
 * پیشخوان: ستون قیمت پلکانی در فهرست محصولات + جعبهٔ اورراید در ویرایش محصول.
 */
class ATP_Admin {

    public static function init() {
        add_filter('manage_edit-product_columns', [__CLASS__, 'column'], 20);
        add_action('manage_product_posts_custom_column', [__CLASS__, 'column_content'], 20, 2);
        add_action('add_meta_boxes', [__CLASS__, 'metabox']);
        add_action('save_post_product', [__CLASS__, 'save_metabox'], 10, 1);
    }

    public static function column($columns) {
        $columns['atp_tiers'] = __('قیمت پلکانی', 'aryaman-tiered-pricing');
        return $columns;
    }

    public static function column_content($column, $post_id) {
        if ($column !== 'atp_tiers') return;
        $product = wc_get_product($post_id);
        echo ATP_Pricing::render_compact($product); // phpcs:ignore
    }

    public static function metabox() {
        add_meta_box('atp_override_box', __('قیمت پلکانی آریامن', 'aryaman-tiered-pricing'), [__CLASS__, 'metabox_html'], 'product', 'normal', 'default');
    }

    public static function metabox_html($post) {
        $product = wc_get_product($post->ID);
        if (!$product || $product->is_type('variable')) {
            echo '<p>' . esc_html_e('قیمت پلکانی فقط برای محصولات ساده فعال است.', 'aryaman-tiered-pricing') . '</p>';
            return;
        }
        $cfg = ATP_Pricing::config_for_product($product);
        $override = get_post_meta($post->ID, ATP_Plugin::META_OVERRIDE, true);
        $override = is_array($override) ? $override : [];
        $custom = !empty($override['custom']);
        wp_nonce_field('atp_save_override', 'atp_nonce');
        $tiers = ($custom && !empty($override['tiers']) && count($override['tiers']) === 4) ? $override['tiers'] : $cfg['tiers'];
        ?>
        <p>
            <label><input type="checkbox" name="atp_enabled" value="yes" <?php checked($cfg['enabled'], true); ?> /> <?php esc_html_e('قیمت پلکانی برای این محصول فعال باشد', 'aryaman-tiered-pricing'); ?></label>
        </p>
        <p>
            <label><input type="checkbox" name="atp_custom" value="yes" id="atp-custom-toggle" <?php checked($custom, true); ?> /> <?php esc_html_e('دسته‌بندی و درصدهای اختصاصی همین محصول (نادیده‌گرفتن تنظیمات سراسری)', 'aryaman-tiered-pricing'); ?></label>
        </p>
        <table class="widefat striped atp-metabox-tiers">
            <thead><tr><th><?php esc_html_e('دسته', 'aryaman-tiered-pricing'); ?></th><th><?php esc_html_e('حداقل', 'aryaman-tiered-pricing'); ?></th><th><?php esc_html_e('حداکثر', 'aryaman-tiered-pricing'); ?></th><th><?php esc_html_e('درصد افزایش', 'aryaman-tiered-pricing'); ?></th><th><?php esc_html_e('قیمت واحد فعلی', 'aryaman-tiered-pricing'); ?></th></tr></thead>
            <tbody>
            <?php foreach ($tiers as $i => $row): $unit = ATP_Pricing::unit_price_for_tier($product, $i, $cfg['tiers']); ?>
                <tr>
                    <td><?php echo esc_html(__('دستهٔ ', 'aryaman-tiered-pricing') . ATP_Pricing::fa_digits($i + 1)); ?></td>
                    <td><input type="number" min="1" step="1" name="atp_tiers[<?php echo esc_attr($i); ?>][min]" value="<?php echo esc_attr((int) ($row['min'] ?? 1)); ?>" /></td>
                    <td><input type="number" min="1" step="1" name="atp_tiers[<?php echo esc_attr($i); ?>][max]" value="<?php echo esc_attr(($row['max'] === null || $row['max'] === '') ? '' : (int) $row['max']); ?>" placeholder="<?php esc_attr_e('خالی = به بالا', 'aryaman-tiered-pricing'); ?>" /></td>
                    <td><input type="text" dir="ltr" name="atp_tiers[<?php echo esc_attr($i); ?>][pct]" value="<?php echo esc_attr($row['pct'] ?? 0); ?>" /> ٪</td>
                    <td><?php echo $unit ? esc_html(ATP_Pricing::fa_number($unit)) . ' ' . esc_html__('تومان', 'aryaman-tiered-pricing') : '—'; ?></td>
                </tr>
            <?php endforeach; ?>
            </tbody>
        </table>
        <p class="description"><?php esc_html_e('قیمت واحد فعلی بر اساس تنظیمات سراسری نمایش داده شده؛ اگر «اختصاصی» را بزنید و ذخیره کنید، از همین جدول محاسبه می‌شود. دستهٔ آخر همیشه بدون سقف است.', 'aryaman-tiered-pricing'); ?></p>
        <?php
    }

    public static function save_metabox($post_id) {
        if (!isset($_POST['atp_nonce']) || !wp_verify_nonce($_POST['atp_nonce'], 'atp_save_override')) return;
        if (defined('DOING_AUTOSAVE') && DOING_AUTOSAVE) return;
        if (!current_user_can('edit_post', $post_id)) return;
        $override = [
            'enabled' => (isset($_POST['atp_enabled']) && $_POST['atp_enabled'] === 'yes') ? 'yes' : 'no',
            'custom'  => (isset($_POST['atp_custom']) && $_POST['atp_custom'] === 'yes') ? 'yes' : 'no',
            'tiers'   => [],
        ];
        $input = isset($_POST['atp_tiers']) && is_array($_POST['atp_tiers']) ? $_POST['atp_tiers'] : [];
        for ($i = 0; $i < 4; $i++) {
            $min = max(1, (int) ($input[$i]['min'] ?? 1));
            $maxRaw = isset($input[$i]['max']) ? trim((string) $input[$i]['max']) : '';
            $pctRaw = isset($input[$i]['pct']) ? (string) $input[$i]['pct'] : '0';
            $pct = (float) str_replace(['،', ','], '.', $pctRaw);
            $override['tiers'][] = [
                'min' => $min,
                'max' => ($maxRaw === '' || $i === 3) ? null : max($min, (int) $maxRaw),
                'pct' => max(0, min(100, $pct)),
            ];
        }
        update_post_meta($post_id, ATP_Plugin::META_OVERRIDE, $override);
    }
}
