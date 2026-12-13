<?php
if (!defined('ABSPATH')) exit;

/**
 * موتور قیمت‌گذاری پلکانی + هوک‌های سبد خرید و سفارش.
 * مبنای قیمت هر محصول = قیمت عادی ثبت‌شدهٔ همان لحظه (که پل انبار از انبار می‌آورد؛
 * یعنی قیمت پایهٔ دستهٔ آخر). قیمت هر ردیف = پایه × (۱ + درصد افزایش).
 * قیمت‌ها هرگز ذخیره نمی‌شوند — همیشه زنده از قیمت فعلی محصول حساب می‌شوند
 * تا هر همگام‌سازی انبار، جدول‌ها و سبد خرید خودکار به‌روز بمانند.
 */
class ATP_Pricing {

    public static function init() {
        add_filter('woocommerce_add_cart_item_data', [__CLASS__, 'capture_tier_selection'], 10, 3);
        add_action('woocommerce_add_to_cart', [__CLASS__, 'enforce_tier_minimum'], 10, 6);
        add_action('woocommerce_before_calculate_totals', [__CLASS__, 'apply_cart_prices'], 10, 1);
        add_action('woocommerce_checkout_create_order_line_item', [__CLASS__, 'attach_order_meta'], 10, 4);
        add_filter('woocommerce_get_item_data', [__CLASS__, 'cart_display_meta'], 10, 2);
    }

    /* ------------------------------------------------ محاسبات */

    public static function fa_digits($text) {
        return strtr((string) $text, ['0' => '۰', '1' => '۱', '2' => '۲', '3' => '۳', '4' => '۴', '5' => '۵', '6' => '۶', '7' => '۷', '8' => '۸', '9' => '۹']);
    }

    public static function fa_number($num) {
        $s = number_format((float) $num, ((int) $num == (float) $num) ? 0 : 2, '/', ',');
        return self::fa_digits($s);
    }

    /**
     * تنظیمات اثرگذار روی یک محصول: سراسری، مگر محصول اورراید سفارشی داشته باشد.
     * خروجی: ['enabled' => bool, 'tiers' => [...۴ ردیف], 'source' => 'global'|'custom']
     */
    public static function config_for_product($product) {
        $settings = ATP_Plugin::settings();
        $tiers = $settings['tiers'];
        $enabled = ($settings['enabled'] === 'yes');
        $source = 'global';
        $override = get_post_meta($product->get_id(), ATP_Plugin::META_OVERRIDE, true);
        if (is_array($override)) {
            if (isset($override['enabled'])) $enabled = ($override['enabled'] === 'yes');
            if (!empty($override['custom']) && !empty($override['tiers']) && count($override['tiers']) === 4) {
                $tiers = [];
                foreach ($override['tiers'] as $row) {
                    $tiers[] = [
                        'min' => max(1, (int) ($row['min'] ?? 1)),
                        'max' => ($row['max'] === '' || $row['max'] === null) ? null : max(1, (int) $row['max']),
                        'pct' => (float) ($row['pct'] ?? 0),
                    ];
                }
                $source = 'custom';
            }
        }
        return ['enabled' => $enabled, 'tiers' => $tiers, 'source' => $source];
    }

    /**
     * آیا این محصول مشمول قیمت پلکانی است؟ فقط محصولات ساده؛ محصولات متغیر و
     * محصولات ماشین‌حساب‌دار کانکتور (بر اساس تنظیمات) مستثنا هستند.
     */
    public static function enabled_for_product($product) {
        if (!$product instanceof WC_Product) return false;
        if ($product->is_type('variable') || $product->is_type('grouped') || $product->is_type('external')) return false;
        $settings = ATP_Plugin::settings();
        if ($settings['apply_on_calculator_products'] !== 'yes') {
            $connector_flag = get_post_meta($product->get_id(), '_aryaman_quote_id', true);
            $calc_flag = get_post_meta($product->get_id(), 'aryaman_calculator_enabled', true);
            if ($connector_flag || $calc_flag === 'yes') return false;
        }
        return self::config_for_product($product)['enabled'];
    }

    public static function base_price($product) {
        $base = (float) $product->get_regular_price('edit');
        return apply_filters('atp_base_price', $base, $product);
    }

    public static function unit_price_for_tier($product, $tier_index, $tiers = null) {
        if ($tiers === null) $tiers = self::config_for_product($product)['tiers'];
        if (!isset($tiers[$tier_index])) return null;
        $base = self::base_price($product);
        if ($base <= 0) return null;
        $pct = (float) ($tiers[$tier_index]['pct'] ?? 0);
        return round($base * (1 + $pct / 100), 0);
    }

    /**
     * ردیف مناسب برای یک تعداد مشخص (اگر هیچ ردیفی نخورد، اولین ردیفی که min آن ≤ تعداد است)
     */
    public static function tier_index_for_qty($qty, $tiers) {
        $qty = max(1, (int) $qty);
        // در مرز مشترک دو دسته (مثلاً تعداد ۲۰)، دستهٔ بعدی (ارزان‌تر) برنده است
        $match = null;
        foreach ($tiers as $i => $row) {
            $min = max(1, (int) $row['min']);
            $max = ($row['max'] === null) ? PHP_INT_MAX : (int) $row['max'];
            if ($qty >= $min && $qty <= $max) $match = $i;
        }
        return $match;
    }

    public static function tier_label($row, $index) {
        // 1.0.3: فقط «تعداد تا تعداد» — بدون واژهٔ «دسته» و شمارهٔ دسته
        $min = self::fa_number(max(1, (int) $row['min']));
        if ($row['max'] === null) return $min . ' به بالا';
        return $min . ' تا ' . self::fa_number((int) $row['max']);
    }

    /* ------------------------------------------------ رندر جدول */

    /**
     * جدول تعاملی سمت مشتری (صفحهٔ محصول / ویجت المنتور / شورت‌کد)
     */
    public static function render_table($product, $args = []) {
        if (!$product instanceof WC_Product || !self::enabled_for_product($product)) return '';
        $cfg = self::config_for_product($product);
        $tiers = $cfg['tiers'];
        $base = self::base_price($product);
        if ($base <= 0) return '';
        $show_heading = ($args['show_heading'] ?? 'yes') === 'yes';
        ob_start();
        ?>
        <div class="atp-block" data-base="<?php echo esc_attr($base); ?>">
            <?php if ($show_heading): ?>
                <div class="atp-heading"><?php esc_html_e('جدول قیمت پلکانی — هرچه تعداد بیشتر، قیمت واحد کمتر', 'aryaman-tiered-pricing'); ?></div>
            <?php endif; ?>
            <table class="atp-table">
                <thead>
                    <tr>
                        <th><?php esc_html_e('انتخاب', 'aryaman-tiered-pricing'); ?></th>
                        <th><?php esc_html_e('بازهٔ تعداد', 'aryaman-tiered-pricing'); ?></th>
                        <th><?php esc_html_e('قیمت واحد', 'aryaman-tiered-pricing'); ?></th>
                    </tr>
                </thead>
                <tbody>
                <?php foreach ($tiers as $i => $row): $unit = self::unit_price_for_tier($product, $i, $tiers); ?>
                    <tr class="atp-row" data-index="<?php echo esc_attr($i); ?>" data-min="<?php echo esc_attr(max(1, (int) $row['min'])); ?>" data-max="<?php echo esc_attr($row['max'] === null ? '' : (int) $row['max']); ?>" data-price="<?php echo esc_attr($unit); ?>">
                        <td><input type="radio" name="atp_tier_radio" value="<?php echo esc_attr($i); ?>" /></td>
                        <td><?php echo esc_html(self::tier_label($row, $i)); ?></td>
                        <td class="atp-unit-price"><?php echo esc_html(self::fa_number($unit)); ?> <?php esc_html_e('تومان', 'aryaman-tiered-pricing'); ?></td>
                    </tr>
                <?php endforeach; ?>
                </tbody>
            </table>
            <div class="atp-preview">
                <div class="atp-preview-total-line"><span class="atp-preview-label"><?php esc_html_e('قیمت کل:', 'aryaman-tiered-pricing'); ?></span> <b class="atp-preview-total">—</b></div>
                <div class="atp-preview-unit-line"><span class="atp-preview-label"><?php esc_html_e('قیمت هر واحد:', 'aryaman-tiered-pricing'); ?></span> <b class="atp-preview-unit">—</b></div>
            </div>
        </div>
        <?php
        return (string) ob_get_clean();
    }

    /**
     * جدول فشردهٔ پیشخوان (فهرست محصولات)
     */
    public static function render_compact($product) {
        if (!$product instanceof WC_Product || !self::enabled_for_product($product)) return '';
        $tiers = self::config_for_product($product)['tiers'];
        $parts = [];
        foreach ($tiers as $i => $row) {
            $unit = self::unit_price_for_tier($product, $i, $tiers);
            if ($unit === null) continue;
            $range = $row['max'] === null
                ? self::fa_number($row['min']) . '+'
                : self::fa_number($row['min']) . '–' . self::fa_number($row['max']);
            $parts[] = $range . ': ' . self::fa_number($unit);
        }
        return '<span class="atp-column-values" dir="rtl">' . implode(' | ', $parts) . '</span>';
    }

    /* ------------------------------------------------ سبد خرید */

    public static function capture_tier_selection($cart_item_data, $product_id, $variation_id) {
        // 1.0.2: نام فیلد فرم همان CART_TIER_KEY است (aryaman_tier_index)؛ قبلاً کلید
        // اشتباه خوانده می‌شد و انتخاب ردیف مشتری هرگز ثبت نمی‌شد.
        $field = ATP_Plugin::CART_TIER_KEY;
        if (isset($_POST[$field]) && $_POST[$field] !== '') {
            $index = (int) $_POST[$field];
            if ($index >= 0 && $index <= 3) {
                $cart_item_data[ATP_Plugin::CART_TIER_KEY] = $index;
            }
        }
        return $cart_item_data;
    }

    /**
     * اگر مشتری ردیفی را انتخاب کرده باشد، حداقل تعداد همان ردیف در سبد ثبت می‌شود.
     */
    public static function enforce_tier_minimum($cart_item_key, $product_id, $quantity, $variation_id, $variation, $cart_item_data) {
        if (!isset($cart_item_data[ATP_Plugin::CART_TIER_KEY])) return;
        if (!function_exists('WC') || !WC() || !WC()->cart) return;
        $product = wc_get_product($product_id);
        if (!$product || !self::enabled_for_product($product)) return;
        $tiers = self::config_for_product($product)['tiers'];
        $index = $cart_item_data[ATP_Plugin::CART_TIER_KEY];
        $min = max(1, (int) ($tiers[$index]['min'] ?? 1));
        $item = WC()->cart->get_cart_item($cart_item_key);
        if ((int) ($item['quantity'] ?? 0) < $min) {
            WC()->cart->set_quantity($cart_item_key, $min);
        }
    }

    /**
     * اعمال قیمت واحد پلکانی روی آیتم سبد.
     * اولویت ۱۰ = قبل از کانکتور ماشین‌حساب (اولویت ۲۰)؛ آیتم‌های ماشین‌حساب‌دار
     * (دارای aryaman_quote_id) همیشه رد می‌شوند تا قیمت اسنپ‌شات حفظ شود.
     */
    public static function apply_cart_prices($cart) {
        if (!function_exists('wc_get_product') || is_admin() && !defined('DOING_AJAX')) return;
        if (!is_object($cart) || !method_exists($cart, 'get_cart')) return;
        $settings = ATP_Plugin::settings();
        if ($settings['enabled'] !== 'yes') return;
        foreach ($cart->get_cart() as $cart_item) {
            // 1.0.2: خطای یک آیتم نباید کل صفحه را fatal کند؛ رد می‌شویم.
            try {
                if (!empty($cart_item['aryaman_quote_id'])) continue; // محصول ماشین‌حساب‌دار
                if (isset($cart_item['data']) && $cart_item['data'] instanceof WC_Product_Simple === false) continue;
                $product = $cart_item['data'];
                if (!$product || !self::enabled_for_product($product)) continue;
                $tiers = self::config_for_product($product)['tiers'];
                $qty = (int) $cart_item['quantity'];
                $index = isset($cart_item[ATP_Plugin::CART_TIER_KEY]) ? (int) $cart_item[ATP_Plugin::CART_TIER_KEY] : null;
                if ($index === null || !isset($tiers[$index])) {
                    $index = self::tier_index_for_qty($qty, $tiers);
                    if ($index === null) continue;
                }
                $unit = self::unit_price_for_tier($product, $index, $tiers);
                if ($unit !== null && $unit > 0) {
                    $product->set_price((float) $unit);
                }
            } catch (Throwable $e) { continue; }
        }
    }

    /** نمایش ردیف انتخابی زیر آیتم در سبد خرید */
    public static function cart_display_meta($item_data, $cart_item) {
        if (empty($cart_item[ATP_Plugin::CART_TIER_KEY])) return $item_data;
        $product = $cart_item['data'] ?? null;
        if (!$product instanceof WC_Product) return $item_data;
        $tiers = self::config_for_product($product)['tiers'];
        $index = (int) $cart_item[ATP_Plugin::CART_TIER_KEY];
        if (!isset($tiers[$index])) return $item_data;
        $unit = self::unit_price_for_tier($product, $index, $tiers);
        $item_data[] = [
            'key'     => __('ردیف قیمت', 'aryaman-tiered-pricing'),
            'value'   => esc_html(self::tier_label($tiers[$index], $index)) . ($unit ? ' — ' . esc_html(self::fa_number($unit)) . ' تومان/عدد' : ''),
            'display' => '',
        ];
        return $item_data;
    }

    /** متای خط سفارش (قابل مشاهده در سفارش و ایمیل) */
    public static function attach_order_meta($item, $cart_item_key, $values, $order) {
        if (empty($values[ATP_Plugin::CART_TIER_KEY])) return;
        $index = (int) $values[ATP_Plugin::CART_TIER_KEY];
        $product = $item->get_product();
        if (!$product) return;
        $tiers = self::config_for_product($product)['tiers'];
        if (!isset($tiers[$index])) return;
        $unit = self::unit_price_for_tier($product, $index, $tiers);
        $item->add_meta_data(__('ردیف قیمت پلکانی', 'aryaman-tiered-pricing'), self::tier_label($tiers[$index], $index), true);
        if ($unit) {
            $item->add_meta_data(__('قیمت واحد پلکانی', 'aryaman-tiered-pricing'), self::fa_number($unit) . ' ' . __('تومان', 'aryaman-tiered-pricing'), true);
        }
    }
}
