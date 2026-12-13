<?php
if (!defined('ABSPATH')) exit;

/**
 * صفحهٔ تنظیمات: چهار دستهٔ قابل ویرایش (کران پایین/بالا + درصد افزایش) و کلیدهای کلی.
 */
class ATP_Settings {

    public static function init() {
        add_action('admin_menu', [__CLASS__, 'menu'], 60);
        add_action('admin_init', [__CLASS__, 'register']);
        add_action('admin_enqueue_scripts', [__CLASS__, 'assets']);
    }

    public static function assets($hook) {
        if (strpos($hook, 'aryaman-tiered') === false) return;
        wp_enqueue_style('atp-settings', ATP_URL . 'assets/settings.css', [], ATP_VERSION);
    }

    public static function menu() {
        add_submenu_page(
            'woocommerce',
            __('قیمت پلکانی آریامن', 'aryaman-tiered-pricing'),
            __('قیمت پلکانی آریامن', 'aryaman-tiered-pricing'),
            'manage_woocommerce',
            'aryaman-tiered-pricing',
            [__CLASS__, 'render']
        );
    }

    public static function register() {
        register_setting('atp_settings_group', ATP_Plugin::OPTION_KEY, [
            'sanitize_callback' => [__CLASS__, 'sanitize'],
            'default' => ATP_Plugin::default_settings(),
        ]);
    }

    public static function sanitize($input) {
        $current = ATP_Plugin::settings();
        $out = $current;
        $out['enabled'] = (isset($input['enabled']) && $input['enabled'] === 'yes') ? 'yes' : 'no';
        $out['show_on_product_page'] = (isset($input['show_on_product_page']) && $input['show_on_product_page'] === 'yes') ? 'yes' : 'no';
        $out['apply_on_calculator_products'] = (isset($input['apply_on_calculator_products']) && $input['apply_on_calculator_products'] === 'yes') ? 'yes' : 'no';
        $tiers = [];
        for ($i = 0; $i < 4; $i++) {
            $min = max(1, (int) ($input['tiers'][$i]['min'] ?? 1));
            $maxRaw = isset($input['tiers'][$i]['max']) ? trim((string) $input['tiers'][$i]['max']) : '';
            $max = ($maxRaw === '' || ($i === 3)) ? null : max($min, (int) $maxRaw);
            $pct = (float) str_replace(['،', ','], '.', (string) ($input['tiers'][$i]['pct'] ?? 0));
            if ($pct < 0) $pct = 0;
            if ($pct > 100) $pct = 100;
            $tiers[] = ['min' => $min, 'max' => $max, 'pct' => $pct];
        }
        // اعتبارسنجی ترتیب: min هر ردیف باید از min ردیف قبلی بزرگ‌تر باشد
        for ($i = 1; $i < 4; $i++) {
            if ($tiers[$i]['min'] < $tiers[$i - 1]['min']) {
                add_settings_error(ATP_Plugin::OPTION_KEY, 'atp_order', sprintf(__('حداقل دستهٔ %d باید بزرگ‌تر یا مساوی حداقل دستهٔ %d باشد؛ ردیف‌های نامعتبر با مقدار قبلی جایگزین شدند.', 'aryaman-tiered-pricing'), $i + 1, $i), 'error');
                return $current;
            }
        }
        // دستهٔ آخر همیشه بدون سقف است (تا قیمت لینک‌شدهٔ انبار همیشه مبنای معناداری داشته باشد)
        $tiers[3]['max'] = null;
        $out['tiers'] = $tiers;
        add_settings_error(ATP_Plugin::OPTION_KEY, 'atp_saved', __('تنظیمات قیمت پلکانی ذخیره شد.', 'aryaman-tiered-pricing'), 'updated');
        return $out;
    }

    public static function render() {
        if (!current_user_can('manage_woocommerce')) return;
        $s = ATP_Plugin::settings();
        $rows = $s['tiers'];
        ?>
        <div class="wrap atp-settings-wrap">
            <h1><?php esc_html_e('قیمت پلکانی آریامن', 'aryaman-tiered-pricing'); ?></h1>
            <p class="description">
                <?php esc_html_e('قیمت پایهٔ هر محصول همان قیمت لینک‌شده از انبار است (= ردیف آخر با ۰٪ افزایش). قیمت هر دسته = پایه × (۱ + درصد افزایش). قیمت‌ها همیشه از قیمت فعلی محصول محاسبه می‌شوند و با همگام‌سازی انبار به‌روز می‌مانند.', 'aryaman-tiered-pricing'); ?>
            </p>
            <form method="post" action="options.php">
                <?php settings_fields('atp_settings_group'); ?>
                <table class="form-table atp-tiers-table">
                    <thead>
                        <tr>
                            <th><?php esc_html_e('دسته', 'aryaman-tiered-pricing'); ?></th>
                            <th><?php esc_html_e('حداقل تعداد', 'aryaman-tiered-pricing'); ?></th>
                            <th><?php esc_html_e('حداکثر تعداد', 'aryaman-tiered-pricing'); ?></th>
                            <th><?php esc_html_e('درصد افزایش از قیمت پایه', 'aryaman-tiered-pricing'); ?></th>
                        </tr>
                    </thead>
                    <tbody>
                    <?php foreach ($rows as $i => $row): ?>
                        <tr>
                            <th><label><?php echo esc_html(__('دستهٔ ', 'aryaman-tiered-pricing') . ATP_Pricing::fa_digits($i + 1)); ?></label></th>
                            <td><input type="number" min="1" step="1" name="<?php echo esc_attr(ATP_Plugin::OPTION_KEY); ?>[tiers][<?php echo esc_attr($i); ?>][min]" value="<?php echo esc_attr((int) $row['min']); ?>" /></td>
                            <td><input type="number" min="1" step="1" <?php echo ($i === 3) ? 'disabled title="' . esc_attr__('دستهٔ آخر همیشه «به بالا» است', 'aryaman-tiered-pricing') . '"' : ''; ?> name="<?php echo esc_attr(ATP_Plugin::OPTION_KEY); ?>[tiers][<?php echo esc_attr($i); ?>][max]" value="<?php echo esc_attr($row['max'] === null ? '' : (int) $row['max']); ?>" placeholder="<?php esc_attr_e('خالی = به بالا', 'aryaman-tiered-pricing'); ?>" /></td>
                            <td><input type="text" dir="ltr" name="<?php echo esc_attr(ATP_Plugin::OPTION_KEY); ?>[tiers][<?php echo esc_attr($i); ?>][pct]" value="<?php echo esc_attr($row['pct']); ?>" /> ٪</td>
                        </tr>
                    <?php endforeach; ?>
                    </tbody>
                </table>
                <table class="form-table">
                    <tr>
                        <th><?php esc_html_e('فعال بودن افزونه', 'aryaman-tiered-pricing'); ?></th>
                        <td><label><input type="checkbox" name="<?php echo esc_attr(ATP_Plugin::OPTION_KEY); ?>[enabled]" value="yes" <?php checked($s['enabled'], 'yes'); ?> /> <?php esc_html_e('قیمت‌گذاری پلکانی فعال باشد', 'aryaman-tiered-pricing'); ?></label></td>
                    </tr>
                    <tr>
                        <th><?php esc_html_e('نمایش در صفحهٔ محصول', 'aryaman-tiered-pricing'); ?></th>
                        <td><label><input type="checkbox" name="<?php echo esc_attr(ATP_Plugin::OPTION_KEY); ?>[show_on_product_page]" value="yes" <?php checked($s['show_on_product_page'], 'yes'); ?> /> <?php esc_html_e('جدول و انتخابگر روی صفحهٔ محصول نمایش داده شود (خارج از ویجت المنتور)', 'aryaman-tiered-pricing'); ?></label></td>
                    </tr>
                    <tr>
                        <th><?php esc_html_e('محصولات ماشین‌حساب‌دار', 'aryaman-tiered-pricing'); ?></th>
                        <td><label><input type="checkbox" name="<?php echo esc_attr(ATP_Plugin::OPTION_KEY); ?>[apply_on_calculator_products]" value="yes" <?php checked($s['apply_on_calculator_products'], 'yes'); ?> /> <?php esc_html_e('قیمت پلکانی روی محصولات دارای ماشین‌حساب هم اعمال شود (پیش‌نهاد: خاموش؛ قیمت اسنپ‌شات ماشین‌حساب حفظ می‌شود)', 'aryaman-tiered-pricing'); ?></label></td>
                    </tr>
                </table>
                <h2 style="margin-top:22px"><?php esc_html_e('دیتاشیت محصولات (PDF)', 'aryaman-tiered-pricing'); ?></h2>
                <p class="description"><?php esc_html_e('فایل‌های PDF هر محصول در ویرایش همان محصول (باکس «دیتاشیت محصول (PDF)» کنار صفحه) اضافه می‌شوند؛ هر محصول می‌تواند چند فایل داشته باشد. متن دکمه = «نام متغیر محصول» + «واژهٔ ثابت» — مثل: ee25.20 datasheet', 'aryaman-tiered-pricing'); ?></p>
                <table class="form-table">
                    <tr>
                        <th><label for="aryaman-datasheet-word"><?php esc_html_e('واژهٔ ثابت دکمه', 'aryaman-tiered-pricing'); ?></label></th>
                        <td>
                            <input type="text" id="aryaman-datasheet-word" dir="ltr" name="<?php echo esc_attr(ATP_Datasheet::OPTION_WORD); ?>" value="<?php echo esc_attr(ATP_Datasheet::fixed_word()); ?>" placeholder="datasheet" class="regular-text">
                            <p class="description"><?php esc_html_e('این واژه در همهٔ محصولات یکسان نمایش داده می‌شود و کنار نام هر محصول می‌آید.', 'aryaman-tiered-pricing'); ?></p>
                        </td>
                    </tr>
                    <tr>
                        <th><label for="aryaman-datasheet-source"><?php esc_html_e('نام متغیر از کجا خوانده شود؟', 'aryaman-tiered-pricing'); ?></label></th>
                        <td>
                            <select id="aryaman-datasheet-source" name="<?php echo esc_attr(ATP_Datasheet::OPTION_SOURCE); ?>">
                                <option value="sku" <?php selected((string) get_option(ATP_Datasheet::OPTION_SOURCE, 'sku'), 'sku'); ?>><?php esc_html_e('کد SKU محصول (پیشنهادی)', 'aryaman-tiered-pricing'); ?></option>
                                <option value="name" <?php selected((string) get_option(ATP_Datasheet::OPTION_SOURCE, 'sku'), 'name'); ?>><?php esc_html_e('نام کامل محصول', 'aryaman-tiered-pricing'); ?></option>
                            </select>
                            <p class="description"><?php esc_html_e('مثال: ee25.20 datasheet — بخش اول از محصول خوانده می‌شود، بخش دوم همین واژهٔ ثابت است.', 'aryaman-tiered-pricing'); ?></p>
                        </td>
                    </tr>
                    <tr>
                        <th><?php esc_html_e('لوگوی دکمهٔ دیتاشیت', 'aryaman-tiered-pricing'); ?></th>
                        <td>
                            <input type="hidden" id="aryaman-datasheet-logo-id" name="<?php echo esc_attr(ATP_Datasheet::OPTION_LOGO); ?>" value="<?php echo esc_attr((string) (int) get_option(ATP_Datasheet::OPTION_LOGO, 0)); ?>">
                            <?php $logo_id = (int) get_option(ATP_Datasheet::OPTION_LOGO, 0); ?>
                            <img id="aryaman-datasheet-logo-preview" src="<?php echo $logo_id ? esc_url((string) wp_get_attachment_image_url($logo_id, 'thumbnail')) : ''; ?>" alt="" style="max-width:120px;display:<?php echo $logo_id ? 'block' : 'none'; ?>;margin-bottom:8px;background:#fff;padding:4px;border:1px solid #e2e8f0;border-radius:6px">
                            <button type="button" class="button" id="aryaman-datasheet-logo-pick"><?php esc_html_e('انتخاب/تغییر لوگو', 'aryaman-tiered-pricing'); ?></button>
                            <p class="description"><?php esc_html_e('فقط یک لوگو کنار متن نمایش داده می‌شود. اگر خالی بماند، آیکون PDF جایگزین می‌شود.', 'aryaman-tiered-pricing'); ?></p>
                        </td>
                    </tr>
                </table>
                <?php submit_button(__('ذخیرهٔ تنظیمات', 'aryaman-tiered-pricing')); ?>
            </form>
            <hr />
            <p><?php echo wp_kses_post(__('برای نمایش جدول در هر جای سایت از شورت‌کد <code>[aryaman_tier_table]</code> یا ویجت «جدول قیمت پلکانی آریامن» در المنتور استفاده کنید. اورراید هر محصول از ویرایش همان محصول (جعبهٔ «قیمت پلکانی آریامن») انجام می‌شود.', 'aryaman-tiered-pricing')); ?></p>
        </div>
        <?php
    }
}
