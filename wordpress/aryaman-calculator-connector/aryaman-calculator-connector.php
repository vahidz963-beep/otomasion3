<?php
/**
 * Plugin Name: Aryaman Calculator Connector
 * Description: اتصال امن مرکز محاسبه آریامن به WordPress/WooCommerce؛ قیمت‌گذاری فقط از Supabase Edge Function و با امضای HMAC انجام می‌شود.
 * Version: 1.9.16
 * Author: Aryaman
 * Requires at least: 5.8
 * Requires PHP: 7.4
 * Text Domain: aryaman-calculator
 */

defined('ABSPATH') || exit;

final class Aryaman_Calculator_Connector {
    const VERSION = '1.9.16';
    const OPTION = 'aryaman_calculator_connector';
    const REST_NS = 'aryaman-calculator/v1';
    const QUOTE_META = '_aryaman_quote_id';

    public static function boot(): void {
        $self = new self();
        add_action('admin_menu', [$self, 'admin_menu']);
        add_action('admin_init', [$self, 'register_settings']);
        add_action('rest_api_init', [$self, 'register_routes']);
        add_shortcode('aryaman_calculator', [$self, 'shortcode']);
        add_shortcode('aryaman_board_calculator', [$self, 'board_shortcode']);
        add_action('wp_enqueue_scripts', [$self, 'register_assets']);
        // 1.9.5 (گزینهٔ A): افزودن به سبد از «مسیر استاندارد ووکامرس» تا نشست و
        // کوکی واقعی مشتری ساخته شود و ردیف جدید در سبد باقی بماند.
        add_action('wp', [$self, 'handle_standard_add_to_cart'], 1);
        add_action('wp_head', [$self, 'print_stock_icon_css'], 99);
        // 1.9.11: اجبار IPv4 برای درخواست‌های خروجی به Supabase — روی هاست‌های ایرانی
        // مسیر IPv6 به supabase.co بسته است و cURL با «Connection timed out» ۳۰ ثانیه
        // منتظر می‌ماند. با IPRESOLVE_V4 اتصال از IPv4 برقرار می‌شود.
        add_action('http_api_curl', [$self, 'force_ipv4_for_supabase'], 10, 3);
        add_filter('woocommerce_add_to_cart_validation', [$self, 'guard_direct_add_to_cart'], 10, 2);
        add_action('woocommerce_before_calculate_totals', [$self, 'apply_cart_prices'], 20);
        add_filter('woocommerce_update_cart_validation', [$self, 'lock_quote_quantity'], 10, 4);
        add_action('woocommerce_checkout_create_order_line_item', [$self, 'copy_line_meta'], 10, 4);
        // 1.8.9 (بازگردانی در 1.9.3): هر سفارش محاسبه ردیف جدا در سبد داشته باشد.
        add_filter('woocommerce_generate_cart_item_key', [$self, 'unique_cart_item_key'], 10, 4);
        // 1.9.5: نمایش «نام محصول + کد CALC» در سبد/تسویه/سفارش تا دو سفارش محاسبه
        // از هم قابل تفکیک باشند (نام محصول در ووکامرس تغییر نمی‌کند).
        add_filter('woocommerce_product_is_in_stock', [$self, 'force_connection_product_instock'], 10, 2);
        add_filter('woocommerce_is_purchasable', [$self, 'force_connection_product_purchasable'], 10, 2);
        add_filter('woocommerce_product_get_stock_status', [$self, 'force_connection_product_instock'], 10, 2);
        add_filter('woocommerce_get_availability', [$self, 'force_availability_text'], 10, 2);
        // 1.9.7: قالب‌هایی که وضعیت را از متای محصول می‌خوانند (نه از فیلتر),
        // با یک‌بار هم‌سان‌سازی متا هم درست نمایش داده می‌شوند.
        add_action('admin_init', [$self, 'sync_connection_product_stock']);
        add_filter('woocommerce_cart_item_name', [$self, 'filter_item_name'], 10, 2);
        add_filter('woocommerce_order_item_name', [$self, 'filter_order_item_name'], 10, 2);
        add_action('woocommerce_checkout_create_order', [$self, 'copy_order_meta'], 10, 2);
        add_action('woocommerce_payment_complete', fn($order_id) => $self->send_order_event($order_id, 'payment_confirmed'));
        add_action('woocommerce_order_status_processing', fn($order_id) => $self->send_order_event($order_id, 'order_approved'));
        foreach (['cancelled', 'refunded', 'failed'] as $status) {
            add_action("woocommerce_order_status_{$status}", fn($order_id) => $self->send_order_event($order_id, 'order_cancelled'));
        }
    }

    private function options(): array {
        return wp_parse_args((array) get_option(self::OPTION, []), [
            'endpoint_url' => '',
            'shared_secret' => '',
            'woocommerce_product_id' => 0,
            'woocommerce_product_ids' => [],
            'hide_stock_icon' => 0,
        ]);
    }

    /**
     * 1.9.0: فهرست محصولات اتصال به‌ترتیب. اگر یک محصول تنظیم شده باشد،
     * رفتار کاملاً مثل قبل است (یک ردیف سبد برای هر محاسبه با unique_key).
     */
    private function product_candidates(): array {
        $options = $this->options();
        $ids = [];
        foreach ((array) ($options['woocommerce_product_ids'] ?? []) as $id) {
            $id = absint($id);
            if ($id) $ids[] = $id;
        }
        $primary = absint($options['woocommerce_product_id'] ?? 0);
        if ($primary) array_unshift($ids, $primary);
        return array_values(array_unique(array_filter($ids)));
    }

    /** پیام خطای واقعی ووکامرس هنگام رد شدن add_to_cart (موجودی، فروش تک‌به‌تک، ناموجودی). */
    private function drain_cart_errors(): string {
        if (!function_exists('wc_get_notices')) return '';
        $notices = wc_get_notices('error');
        if (!is_array($notices) || !$notices) return '';
        $messages = [];
        foreach ($notices as $notice) {
            if (is_array($notice) && !empty($notice['notice'])) $messages[] = (string) $notice['notice'];
            elseif (is_string($notice) && $notice !== '') $messages[] = $notice;
        }
        if (function_exists('wc_clear_notices')) wc_clear_notices();
        $messages = array_values(array_unique($messages));
        return implode(' | ', array_slice($messages, 0, 3));
    }

    public function register_settings(): void {
        register_setting('aryaman_calculator_group', self::OPTION, [
            'type' => 'array',
            'sanitize_callback' => [$this, 'sanitize_settings'],
            'default' => [],
        ]);
    }

    public function sanitize_settings($input): array {
        $old = $this->options();
        $secret = isset($input['shared_secret']) ? trim((string) $input['shared_secret']) : '';
        if ($secret === '') $secret = (string) $old['shared_secret'];
        delete_transient('aryaman_catalog_v' . self::VERSION);
        // 1.9.0: چند محصول اتصال. مقادیر با کاما/فاصله/خط جدید جدا می‌شوند و
        // عدد اول همان محصول اصلی (سازگار با تنظیمات قبلی) است.
        $primary = absint($input['woocommerce_product_id'] ?? 0);
        $product_ids = [];
        foreach (preg_split('/[^0-9]+/', (string) ($input['woocommerce_product_ids'] ?? '')) ?: [] as $chunk) {
            $candidate = absint($chunk);
            if ($candidate) $product_ids[] = $candidate;
        }
        if (!$primary && $product_ids) $primary = $product_ids[0];
        if ($primary) array_unshift($product_ids, $primary);
        $product_ids = array_values(array_unique(array_filter($product_ids)));
        return [
            'endpoint_url' => esc_url_raw(rtrim((string) ($input['endpoint_url'] ?? ''), '/')),
            'shared_secret' => sanitize_text_field($secret),
            'woocommerce_product_id' => $primary,
            'woocommerce_product_ids' => $product_ids,
            'hide_stock_icon' => !empty($input['hide_stock_icon']) ? 1 : 0,
        ];
    }

    public function admin_menu(): void {
        add_options_page('اتصال مرکز محاسبه آریامن', 'مرکز محاسبه آریامن', 'manage_options', 'aryaman-calculator', [$this, 'settings_page']);
    }

    public function settings_page(): void {
        if (!current_user_can('manage_options')) return;
        $options = $this->options();
        ?>
        <div class="wrap" dir="rtl">
            <h1>اتصال مرکز محاسبه آریامن</h1>
            <p>کلید Service Role هرگز در WordPress ثبت نمی‌شود. این افزونه فقط با راز مشترک HMAC به Edge Function متصل است.</p>
            <form method="post" action="options.php">
                <?php settings_fields('aryaman_calculator_group'); ?>
                <table class="form-table" role="presentation">
                    <tr><th><label for="ary-endpoint">نشانی Edge Function</label></th><td><input id="ary-endpoint" class="regular-text ltr" type="url" required name="<?php echo esc_attr(self::OPTION); ?>[endpoint_url]" value="<?php echo esc_attr($options['endpoint_url']); ?>"><p class="description">نمونه: https://PROJECT.supabase.co/functions/v1/calculator-api</p></td></tr>
                    <tr><th><label for="ary-secret">راز مشترک HMAC</label></th><td><input id="ary-secret" class="regular-text ltr" type="password" autocomplete="new-password" name="<?php echo esc_attr(self::OPTION); ?>[shared_secret]" value="" placeholder="برای حفظ مقدار فعلی خالی بگذارید"><p class="description">حداقل ۳۲ نویسه؛ همان مقدار باید در Secret با نام WORDPRESS_SHARED_SECRET ثبت شود.</p></td></tr>
                    <tr><th><label for="ary-product">شناسه محصول WooCommerce</label></th><td><input id="ary-product" type="number" min="0" name="<?php echo esc_attr(self::OPTION); ?>[woocommerce_product_id]" value="<?php echo esc_attr($options['woocommerce_product_id']); ?>"><p class="description">یک محصول ساده/مجازی برای افزودن محاسبه به سبد. قیمت توسط Snapshot امن جایگزین می‌شود.</p></td></tr>
                    <tr><th><label for="ary-hide-stock">پنهان کردن آیکون موجودی</label></th><td><label><input id="ary-hide-stock" type="checkbox" value="1" name="<?php echo esc_attr(self::OPTION); ?>[hide_stock_icon]" <?php checked((int) ($options['hide_stock_icon'] ?? 0), 1); ?>> آیکون وضعیت موجودی (✔/🚫) کنار ردیف سفارش محاسبه در سبد نمایش داده نشود.</label><p class="description">اگر قالب سایت (مثل Woodmart) کنار ردیف محاسبه علامت «ممنوع» می‌گذارد، این گزینه را فعال کنید.</p></td></tr>
                    <tr><th><label for="ary-products">محصولات اتصال (پشتیبان)</label></th><td><input id="ary-products" class="regular-text ltr" type="text" name="<?php echo esc_attr(self::OPTION); ?>[woocommerce_product_ids]" value="<?php echo esc_attr(implode(', ', array_map('absint', (array) ($options['woocommerce_product_ids'] ?? [])))); ?>" placeholder="مثال: 78, 79, 80"><p class="description">اختیاری — شناسه‌های دیگر با کاما جدا شوند. اگر افزودن محصول اصلی به سبد رد شود (موجودی صفر، فروش تک‌به‌تک، ناموجودی)، به‌ترتیب محصول بعدی استفاده می‌شود. هر ردیف سبد همچنان یک سفارش محاسبه است.</p>
<?php if (!class_exists('WooCommerce')): ?>
<p class="description" style="color:#a5453f;font-weight:700">⚠ WooCommerce فعال نیست — دکمه «افزودن به سبد و پرداخت» نمایش داده نمی‌شود. اول WooCommerce را نصب/فعال کنید.</p>
<?php else:
    $ary_currency = strtoupper((string) get_woocommerce_currency());
    $ary_ok = in_array($ary_currency, ['IRR', 'IRT', 'TMN', 'TOMAN'], true);
    $ary_pid = absint($options['woocommerce_product_id']);
    $ary_prod_ok = $ary_pid && wc_get_product($ary_pid);
?>
<p class="description" style="color:<?php echo $ary_ok ? '#17633f' : '#a5453f'; ?>;font-weight:700">ارز فروشگاه: <?php echo esc_html($ary_currency); ?> — <?php echo $ary_ok ? 'مناسب ✓' : 'غیرمجاز ✗ (فقط ریال یا تومان)'; ?></p>
<p class="description" style="color:<?php echo $ary_prod_ok ? '#17633f' : '#a5453f'; ?>;font-weight:700"><?php echo $ary_prod_ok ? 'محصول اتصال: معتبر ✓' : 'شناسه محصول را وارد کنید (و محصول باید موجود باشد).'; ?></p>
<p class="description" style="margin-top:10px"><strong>لینک تشخیص سبد خرید (فقط برای مدیر):</strong><br>
<a class="button" href="<?php echo esc_url(add_query_arg(['_wpnonce' => wp_create_nonce('wp_rest')], rest_url(self::REST_NS . '/cart-debug'))); ?>" target="_blank" rel="noopener">گزارش وضعیت سبد</a>
<a class="button" style="margin-inline-start:6px" href="<?php echo esc_url(add_query_arg(['_wpnonce' => wp_create_nonce('wp_rest'), 'add' => '1'], rest_url(self::REST_NS . '/cart-debug'))); ?>" target="_blank" rel="noopener">آزمایش افزودن یک ردیف</a>
</p>
<?php endif; ?></td></tr>
                </table>
                <?php submit_button('ذخیره اتصال'); ?>
            </form>
<?php
            /* ---- 1.9.11: تست شبکهٔ خروجی هاست به Supabase (فقط مدیر) ---- */
            $ary_last_error = get_transient('aryaman_last_network_error');
            if (is_array($ary_last_error) && !empty($ary_last_error['message'])) {
                echo '<div class="notice notice-error inline" style="margin:12px 0"><p><strong>آخرین خطای شبکه در تماس با سرویس محاسبه:</strong><br><code>' . esc_html((string) $ary_last_error['message']) . '</code><br><small>زمان: ' . esc_html(wp_date('Y-m-d H:i:s', (int) ($ary_last_error['at'] ?? time()))) . '</small></p></div>';
            }
            if (!empty($_GET['aryaman_net_test'])) {
                $endpoint_test = untrailingslashit((string) $options['endpoint_url']);
                $probe_host = (string) wp_parse_url($endpoint_test, PHP_URL_HOST);
                $probe_port = (int) (wp_parse_url($endpoint_test, PHP_URL_PORT) ?: 443);
                $rows = [];

                /* ۱) DNS: آیا هاست به IPv4 و IPv6 تبدیل می‌شود؟ */
                $v4 = $probe_host ? @gethostbynamel($probe_host) : false;
                $v6 = $probe_host && function_exists('dns_get_record') ? @dns_get_record($probe_host, DNS_AAAA) : false;
                $rows[] = ['تبدیل نام (DNS) به IPv4', is_array($v4) && $v4 ? 'بله — ' . implode(', ', array_slice($v4, 0, 3)) : 'ناموفق'];
                $rows[] = ['تبدیل نام (DNS) به IPv6', is_array($v6) && $v6 ? 'بله — ' . count($v6) . ' رکورد' : 'ندارد'];

                /* ۲) اتصال خام TCP/IPv4 روی پورت سرویس — مستقل از وردپرس و cURL */
                $sock_started = microtime(true);
                $sock = @fsockopen($probe_host, $probe_port, $sock_errno, $sock_errstr, 8);
                $sock_ms = (int) round((microtime(true) - $sock_started) * 1000);
                if ($sock) { fclose($sock); }
                $rows[] = [
                    'اتصال مستقیم IPv4 به ' . $probe_host . ':' . $probe_port,
                    $sock ? 'برقرار شد ✓ (' . $sock_ms . ' میلی‌ثانیه)' : 'ناموفق ✗ ' . trim($sock_errstr ?: 'بی‌پاسخ') . ' — بعد از ' . $sock_ms . ' میلی‌ثانیه'
                ];

                /* ۲-ب) تست کنترل: آیا خروجی سرور به‌طور کلی باز است یا فقط این مقصد بسته است؟ */
                $control_started = microtime(true);
                $control = wp_remote_get('https://api.wordpress.org/', ['timeout' => 12, 'redirection' => 0]);
                $control_ms = (int) round((microtime(true) - $control_started) * 1000);
                $rows[] = [
                    'تست کنترل: api.wordpress.org (سایت سالم)',
                    is_wp_error($control)
                        ? 'ناموفق ✗ — ' . $control->get_error_message()
                        : 'موفق ✓ — کد HTTP ' . (int) wp_remote_retrieve_response_code($control) . ' در ' . $control_ms . ' میلی‌ثانیه'
                ];

                /* ۳) همان تست از مسیر وردپرس (cURL) */
                $probe = wp_remote_get($endpoint_test, ['timeout' => 15, 'redirection' => 0]);
                $wp_ok = !is_wp_error($probe);
                $rows[] = [
                    'درخواست وردپرس (cURL) به نشانی سرویس',
                    $wp_ok
                        ? 'موفق ✓ — کد HTTP ' . (int) wp_remote_retrieve_response_code($probe) . ' (۴۰۵ طبیعی است)'
                        : 'ناموفق ✗ — ' . $probe->get_error_message()
                ];

                $all_ok = $wp_ok;
                echo '<div class="notice ' . ($all_ok ? 'notice-success' : 'notice-error') . ' inline" style="margin:12px 0">';
                echo '<p><strong>نتیجهٔ تست شبکه:</strong> ' . ($all_ok ? 'موفق ✓' : 'ناموفق ✗') . '</p>';
                echo '<table class="widefat striped" style="max-width:760px;margin:8px 0"><tbody>';
                foreach ($rows as $row) {
                    echo '<tr><td style="width:290px"><strong>' . esc_html($row[0]) . '</strong></td><td><code>' . esc_html($row[1]) . '</code></td></tr>';
                }
                echo '</tbody></table>';
                echo '<p><strong>نشانی آزمایش‌شده:</strong> <code>' . esc_html($endpoint_test ?: '— تعریف نشده —') . '</code></p>';
                if (!$all_ok) {
                    if (is_wp_error($control)) {
                        echo '<p><strong>تشخیص:</strong> حتی اتصال به یک سایت سالم دیگر هم ناموفق است ⇒ <strong>خروجی شبکهٔ سرور به‌طور کامل مسدود است</strong>. این را به پشتیبانی هاست بدهید.</p>';
                    } elseif (!$sock && is_array($v4) && $v4) {
                        echo '<p><strong>تشخیص:</strong> نام دامنه به IP تبدیل می‌شود ولی اتصال روی پورت ' . esc_html((string) $probe_port) . ' برقرار نمی‌شود ⇒ <strong>خروجی این پورت از سرور سایت مسدود است</strong>. این را به پشتیبانی هاست بدهید.</p>';
                    } elseif (!is_array($v4) || !$v4) {
                        echo '<p><strong>تشخیص:</strong> نام دامنه روی سرور قابل تبدیل نیست ⇒ مشکل DNS سرور است. سرورهای نام (resolver) را به ۱.۱.۱.۱ و ۸.۸.۸.۸ تغییر دهید.</p>';
                    } else {
                        echo '<p><strong>تشخیص:</strong> اتصال برقرار می‌شود ولی درخواست وردپرس شکست می‌خورد ⇒ مشکل در لایهٔ TLS/cURL است (معمولاً گواهی یا فایروال لایهٔ ۷).</p>';
                    }
                }
                echo '<p><strong>متن آمادهٔ تیکت به هاست:</strong></p>';
                echo '<textarea readonly rows="4" style="width:100%;max-width:760px;font-family:monospace;direction:ltr">' . esc_textarea(
                    'سلام. سرور ' . home_url() . ' نمی‌تواند به ' . $probe_host . ' روی پورت ' . $probe_port . ' وصل شود. '
                    . 'لطفاً بررسی کنید که خروجی (outbound) TCP پورت ' . $probe_port . ' به مقصد ' . $probe_host . ' و ' . ($probe_host ? preg_replace('/^[^.]+/', '*.', $probe_host) : '*.supabase.co') . ' برای این سرور باز باشد. '
                    . 'نتیجهٔ آزمایش از خود سرور: ' . ($sock ? 'اتصال TCP برقرار شد' : 'اتصال TCP برقرار نشد') . ($wp_ok ? '' : ' — خطای cURL: ' . $probe->get_error_message()) . '. سپاس.'
                ) . '</textarea>';
                echo '</div>';
            }
            $net_test_url = add_query_arg(['aryaman_net_test' => '1'], admin_url('options-general.php?page=aryaman-calculator'));
            ?>
            <p><a class="button button-secondary" href="<?php echo esc_url($net_test_url); ?>">تست اتصال سرور سایت به سرویس محاسبه</a>
            <span class="description" style="margin-inline-start:8px">اگر این تست ناموفق باشد، هیچ محاسبه‌ای در سایت کار نمی‌کند و مشکل از شبکهٔ هاست است.</span></p>
            <hr><p><strong>وضعیت انتشار:</strong> حتی پس از تنظیم افزونه، API عمومی در نسخهٔ ۱۳۱ به‌صورت پیش‌فرض خاموش است و فقط مدیر اتوماسیون پس از تأیید کالیبراسیون می‌تواند آن را فعال کند.</p>
            <p><strong>Shortcode:</strong> <code>[aryaman_calculator]</code></p>
        </div>
        <?php
    }

    public function register_assets(): void {
        $base = plugin_dir_url(__FILE__);
        wp_register_style('aryaman-calculator', $base . 'assets/calculator.css', [], self::VERSION);
        wp_register_script('aryaman-report', $base . 'assets/aryaman-report.js', [], self::VERSION, true);
        wp_register_script('aryaman-calculator', $base . 'assets/calculator.js', ['aryaman-report'], self::VERSION, true);
    }

    /**
     * 1.9.5 — گزینهٔ A: افزودن سفارش محاسبه از مسیر استاندارد ووکامرس.
     *
     * چرا: افزودن از REST نشست/کوکی مشتری را نمی‌سازد و ردیف با ریدایرکت از بین
     * می‌رفت (سبد قدیمی دیده می‌شد). مسیر استاندارد ووکامرس (?add-to-cart=<محصول>)
     * در یک درخواست کامل صفحه اجرا می‌شود و خودِ ووکامرس نشست و کوکی را می‌سازد.
     * شناسهٔ محاسبه از پارامتر aryaman_quote می‌آید، قیمت/تعداد/کد از Snapshot امن
     * سمت سرور خوانده می‌شود و ردیف با «نام محصول + کد CALC» و تعداد قفل ثبت می‌گردد.
     */
    public function handle_standard_add_to_cart(): void {
        if (is_admin() || !class_exists('WooCommerce') || !function_exists('WC')) return;
        if (empty($_GET['aryaman_quote']) && empty($_GET['aryaman_cart_add'])) return;
        $raw = (string) ($_GET['aryaman_quote'] ?? $_GET['aryaman_cart_add']);
        $quote_ids = array_values(array_unique(array_filter(array_map(
            fn($value) => sanitize_text_field(rawurldecode(trim($value))),
            explode(',', (string) wp_unslash($raw))
        ))));
        if (!$quote_ids) return;

        $nonce = sanitize_text_field((string) wp_unslash($_GET['_wpnonce'] ?? ''));
        $cart_url = function_exists('wc_get_cart_url') ? wc_get_cart_url() : home_url('/');
        if (!wp_verify_nonce($nonce, 'aryaman_cart_add')) {
            if (function_exists('wc_add_notice')) wc_add_notice('لینک افزودن به سبد منقضی شده است؛ صفحه را رفرش کنید و دوباره تلاش کنید.', 'error');
            wp_safe_redirect($cart_url);
            exit;
        }
        if (function_exists('wc_load_cart')) wc_load_cart();
        if (!WC()->cart) {
            if (function_exists('wc_add_notice')) wc_add_notice('سبد خرید ووکامرس بارگذاری نشد؛ صفحه را رفرش کنید.', 'error');
            wp_safe_redirect($cart_url);
            exit;
        }
        $added = 0;
        $errors = [];
        foreach ($quote_ids as $quote_id) {
            $result = $this->add_quote_to_cart($quote_id);
            if (is_wp_error($result)) {
                $errors[] = $result->get_error_message();
            } else {
                $added++;
            }
        }
        if (function_exists('wc_add_notice')) {
            if ($added > 0) wc_add_notice(sprintf('%s سفارش محاسبه به سبد خرید اضافه شد.', number_format_i18n($added)), 'success');
            foreach (array_unique($errors) as $error_message) wc_add_notice($error_message, 'error');
        }
        wp_safe_redirect($cart_url);
        exit;
    }

    /**
     * 1.9.5: اگر کسی مستقیماً «افزودن به سبد» ووکامرس را با یک ردیف محاسبه‌ای
     * دستکاری کند (تغییر تعداد/POST)، جلوی آن گرفته می‌شود تا تعداد سفارش
     * محاسبه‌شده قابل تغییر نباشد.
     */
    public function guard_direct_add_to_cart($passed, $product_id): bool {
        if (!empty($_POST['aryaman_quote_id']) || !empty($_GET['aryaman_quote'])) {
            return false;
        }
        return (bool) $passed;
    }

    /**
     * 1.9.7: اگر مدیر بخواهد، آیکون وضعیت موجودی کنار ردیف‌های سفارش محاسبه در
     * سبد/تسویه پنهان می‌شود (قالب‌هایی مثل Woodmart آن را از متای خودشان می‌سازند).
     */
    public function print_stock_icon_css(): void {
        if ((int) ($this->options()['hide_stock_icon'] ?? 0) !== 1) return;
        // 1.9.8: بدون شرط is_cart()/is_checkout() چاپ می‌شود (صفحهٔ سبد بلوکی و قالب
        // وودمارت این شرط را رد می‌کردند و CSS هرگز روی صفحه نمی‌نشست).
        $css = 'form.woocommerce-cart-form .product-name [class*="stock"],'
            . 'form.woocommerce-cart-form .product-name [class*="avail"],'
            . 'form.woocommerce-cart-form .product-name > svg,'
            . 'form.woocommerce-cart-form .product-name > i,'
            . 'form.woocommerce-cart-form .product-name > em,'
            . 'form.woocommerce-cart-form .product-name > .wd-icon,'
            . '.woocommerce-checkout .product-name [class*="stock"],'
            . '.woocommerce-checkout .product-name [class*="avail"],'
            . '.woocommerce-checkout .product-name > svg,'
            . '.woocommerce-checkout .product-name > i,'
            . '.woocommerce-checkout .product-name > em,'
            . '.wc-block-cart-items [class*="stock"],'
            . '.wc-block-cart-items [class*="avail"],'
            . '.wc-block-checkout [class*="stock"],'
            . '.wc-block-checkout [class*="avail"],'
            . '.woocommerce-cart .product-stock,'
            . '.woocommerce-cart .product-stock-status,'
            . '.woocommerce-cart .stock-status,'
            . '.woocommerce-cart .wd-stock,'
            . '.woocommerce-cart .wd-stock-status,'
            . '.woocommerce-cart .wd-product-stock,'
            . '.woocommerce-checkout .product-stock,'
            . '.woocommerce-checkout .product-stock-status,'
            . '.woocommerce-checkout .stock-status,'
            . '.woocommerce-checkout .wd-stock,'
            . '.woocommerce-checkout .wd-product-stock'
            . '{display:none!important;visibility:hidden!important;width:0!important;height:0!important;overflow:hidden!important}';
        echo '<style id="aryaman-stock-icon">' . $css . '</style>';
        // پاک‌سازی جاوااسکریپتی برای آیکون‌هایی که کلاس استاندارد ندارند (inline SVG قالب)
        $js = "(function(){var scopes=['.woocommerce-cart','.woocommerce-checkout','.wc-block-cart','.wc-block-checkout'];"
            . "function inScope(el){return scopes.some(function(s){return el.closest(s);});}"
            . "function run(){if(!document.body)return;"
            . "document.querySelectorAll('[class*=stock],[class*=avail]').forEach(function(el){if(inScope(el)){el.style.display='none';}});"
            . "document.querySelectorAll('td.product-name,.wc-block-cart-item__product').forEach(function(cell){"
            . "var link=cell.querySelector('a');"
            . "[].slice.call(cell.children).forEach(function(ch){"
            . "if(ch.tagName==='A'||ch.contains(link))return;"
            . "var txt=(ch.textContent||'').trim();"
            . "if(ch.querySelector('svg')||ch.tagName==='SVG'||ch.tagName==='I'||ch.tagName==='EM'){ch.style.display='none';return;}"
            . "if(/^\s*(موجود|ناموجود|اتمام موجودی)/.test(txt)){ch.style.display='none';}"
            . "});});}"
            . "if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',run);}else{run();}"
            . "window.addEventListener('load',run);})();";
        echo '<script id="aryaman-stock-icon-js">' . $js . '</script>';
    }

    private function enqueue_config(): void {
        wp_localize_script('aryaman-calculator', 'AryamanCalculatorConfig', [
            'catalogUrl' => esc_url_raw(rest_url(self::REST_NS . '/catalog')),
            'quoteUrl' => esc_url_raw(rest_url(self::REST_NS . '/quote')),
            'confirmUrl' => esc_url_raw(rest_url(self::REST_NS . '/confirm')),
            'cartUrl' => esc_url_raw(rest_url(self::REST_NS . '/cart')),
            'cartBatchUrl' => esc_url_raw(rest_url(self::REST_NS . '/cart-batch')),
            'cartAddBase' => esc_url_raw(home_url('/')),
            'cartPage' => (class_exists('WooCommerce') && function_exists('wc_get_cart_url')) ? wc_get_cart_url() : '',
            'cartAddNonce' => wp_create_nonce('aryaman_cart_add'),
            'boardQuoteUrl' => esc_url_raw(rest_url(self::REST_NS . '/board-quote')),
            'boardConfirmUrl' => esc_url_raw(rest_url(self::REST_NS . '/board-confirm')),
            'nonce' => wp_create_nonce('wp_rest'),
            'woocommerce' => class_exists('WooCommerce'),
            'cartPageUrl' => (class_exists('WooCommerce') && function_exists('wc_get_cart_url')) ? wc_get_cart_url() : '',
            'cartCount' => (class_exists('WooCommerce') && function_exists('WC') && WC()->cart) ? (int) WC()->cart->get_cart_contents_count() : 0,
            'pluginUrl' => plugin_dir_url(__FILE__),
        ]);
    }

    public function shortcode(): string {
        wp_enqueue_style('aryaman-calculator');
        wp_enqueue_script('aryaman-calculator');
        $this->enqueue_config();
        return '<div class="aryaman-calculator" data-aryaman-calculator><div class="aryaman-calculator__loading">در حال دریافت مدل‌های قابل محاسبه…</div></div>';
    }

    public function board_shortcode(): string {
        wp_enqueue_style('aryaman-calculator');
        wp_enqueue_script('aryaman-calculator');
        $this->enqueue_config();
        return '<div class="aryaman-calculator aryaman-board" data-aryaman-board><div class="aryaman-calculator__loading">در حال آماده‌سازی محاسبه‌گر برد…</div></div>';
    }

    public function register_routes(): void {
        register_rest_route(self::REST_NS, '/catalog', [
            'methods' => WP_REST_Server::READABLE,
            'permission_callback' => '__return_true',
            'callback' => [$this, 'catalog_route'],
        ]);
        register_rest_route(self::REST_NS, '/quote', [
            'methods' => WP_REST_Server::CREATABLE,
            'permission_callback' => '__return_true',
            'args' => ['payload' => ['required' => true, 'type' => 'object']],
            'callback' => [$this, 'quote_route'],
        ]);
        register_rest_route(self::REST_NS, '/confirm', [
            'methods' => WP_REST_Server::CREATABLE,
            'permission_callback' => '__return_true',
            'args' => ['payload' => ['required' => true, 'type' => 'object']],
            'callback' => [$this, 'confirm_route'],
        ]);
        register_rest_route(self::REST_NS, '/board-quote', [
            'methods' => WP_REST_Server::CREATABLE,
            'permission_callback' => '__return_true',
            'args' => ['payload' => ['required' => true, 'type' => 'object']],
            'callback' => [$this, 'board_quote_route'],
        ]);
        register_rest_route(self::REST_NS, '/board-confirm', [
            'methods' => WP_REST_Server::CREATABLE,
            'permission_callback' => '__return_true',
            'args' => ['payload' => ['required' => true, 'type' => 'object']],
            'callback' => [$this, 'board_confirm_route'],
        ]);
        register_rest_route(self::REST_NS, '/cart-debug', [
            'methods' => WP_REST_Server::READABLE,
            // 1.9.2: باز کردن آدرس در مرورگر بدون nonce، وردپرس را «مهمان» می‌کند و
            // current_user_can همیشه false می‌شد (۴۰۱). حالا nonce از لینک تنظیمات
            // (?_wpnonce=...) یا هدر X-WP-Nonce هم پذیرفته می‌شود.
            'permission_callback' => function (WP_REST_Request $request): bool {
                $nonce = (string) ($request->get_param('_wpnonce') ?: $request->get_header('x_wp_nonce'));
                if ($nonce !== '' && wp_verify_nonce($nonce, 'wp_rest') !== false) return true;
                return current_user_can('manage_options');
            },
            'callback' => [$this, 'cart_debug_route'],
        ]);
        register_rest_route(self::REST_NS, '/cart-batch', [
            'methods' => WP_REST_Server::CREATABLE,
            'permission_callback' => function (WP_REST_Request $request): bool {
                return wp_verify_nonce((string) $request->get_header('x_wp_nonce'), 'wp_rest') !== false;
            },
            'callback' => [$this, 'cart_batch_route'],
        ]);
        register_rest_route(self::REST_NS, '/cart', [
            'methods' => WP_REST_Server::CREATABLE,
            'permission_callback' => function (WP_REST_Request $request): bool {
                return wp_verify_nonce((string) $request->get_header('x_wp_nonce'), 'wp_rest') !== false;
            },
            'callback' => [$this, 'cart_route'],
        ]);
    }

    public function board_quote_route(WP_REST_Request $request) {
        $payload = $this->sanitize_board_payload((array) $request->get_param('payload'));
        return $this->proxy(['action' => 'public_board_preview', 'payload' => $payload], 'board-preview-' . wp_generate_uuid4());
    }

    public function board_confirm_route(WP_REST_Request $request) {
        $payload = $this->sanitize_board_payload((array) $request->get_param('payload'));
        $response = $this->proxy(['action' => 'public_board_confirm', 'payload' => $payload], 'board-confirm-' . wp_generate_uuid4());
        if (is_wp_error($response)) {
            /* خطای شبکه را به پیام قابل‌فهم برای کاربر تبدیل می‌کنیم؛ متن خام cURL
               فقط برای مدیر در انتهای پیام می‌ماند. */
            $raw_message = $response->get_error_message();
            $friendly = $this->friendly_network_message($raw_message);
            $this->remember_network_error($raw_message, 'public_board_confirm');
            return new WP_Error('calculator_api_network', $friendly, ['status' => 504, 'raw' => $raw_message]);
        }
        $data = $response->get_data();
        if (!empty($data['valid']) && !empty($data['quote_id']) && !empty($data['result']['sale']['total_sale_rial'])) {
            set_transient('aryaman_quote_' . sanitize_key($data['quote_id']), [
                'calculator_type' => 'transformer',
                'quote_id' => sanitize_text_field($data['quote_id']),
                'quote_code' => sanitize_text_field($data['quote_code']),
                'quantity' => max(1, absint($data['result']['sale']['quantity'] ?? 1)),
                'result' => ['total_sale_rial' => (float) $data['result']['sale']['total_sale_rial']],
                'calculator_type' => 'board',
            ], HOUR_IN_SECONDS);
        }
        return $response;
    }

    /* Board payload whitelist — keep in sync with the plugin JS fields (v2 model). */
    private function sanitize_board_payload(array $payload): array {
        $allowed = ['pfc', 'sync', 'digital', 'comm', 'protect', 'input_ovp', 'emi', 'thermal', 'cc_ctrl', 'lownoise', 'adj_vout', 'multi_out', 'battery', 'display'];
        $features = [];
        foreach ((array) ($payload['features'] ?? []) as $feature) {
            $feature = sanitize_key((string) $feature);
            if (in_array($feature, $allowed, true)) $features[] = $feature;
        }
        $outputs = [];
        foreach (array_slice((array) ($payload['outputs'] ?? []), 0, 6) as $row) {
            $row = (array) $row;
            $voltage = (float) ($row['voltage_v'] ?? 0);
            $current = (float) ($row['current_a'] ?? 0);
            if ($voltage <= 0 || $current <= 0) continue;
            $outputs[] = [
                'voltage_v' => min(1000, $voltage),
                'current_a' => min(2000, $current),
                'isolated' => !empty($row['isolated']),
            ];
        }
        return [
            'project_title' => sanitize_text_field((string) ($payload['project_title'] ?? '')),
            'power_w' => min(100000, max(0, (float) ($payload['power_w'] ?? 0))),
            'input_type' => ((string) ($payload['input_type'] ?? 'ac')) === 'dc' ? 'dc' : 'ac',
            'input_voltage_v' => min(3000, max(0, (float) ($payload['input_voltage_v'] ?? 0))),
            'input_current_a' => min(5000, max(0, (float) ($payload['input_current_a'] ?? 0))),
            'input_isolated' => !empty($payload['input_isolated']),
            'wide_input' => !empty($payload['wide_input']),
            'outputs' => $outputs,
            'layers' => in_array((int) ($payload['layers'] ?? 2), [2, 4, 6, 8], true) ? (int) $payload['layers'] : 2,
            'features' => array_values(array_unique($features)),
            'width_mm' => min(2000, max(0, (float) ($payload['width_mm'] ?? 0))),
            'height_mm' => min(2000, max(0, (float) ($payload['height_mm'] ?? 0))),
            'max_component_height_mm' => min(500, max(0, (float) ($payload['max_component_height_mm'] ?? 0))),
            'board_shape' => ((string) ($payload['board_shape'] ?? 'rect')) === 'square' ? 'square' : 'rect',
            'delivery' => ((string) ($payload['delivery'] ?? 'standard')) === 'full_data' ? 'full_data' : 'standard',
            'notes' => sanitize_textarea_field((string) ($payload['notes'] ?? '')),
            'quantity' => max(1, min(10000, absint($payload['quantity'] ?? 1))),
            'customer_name' => sanitize_text_field((string) ($payload['customer_name'] ?? '')),
            'customer_phone' => sanitize_text_field((string) ($payload['customer_phone'] ?? '')),
            'customer_email' => sanitize_email((string) ($payload['customer_email'] ?? '')),
        ];
    }

    public function quote_route(WP_REST_Request $request) {
        $payload = $this->sanitize_quote_payload((array) $request->get_param('payload'));
        return $this->proxy(['action' => 'public_quote_preview', 'payload' => $payload], 'quote-preview-' . wp_generate_uuid4());
    }

    public function confirm_route(WP_REST_Request $request) {
        $payload = $this->sanitize_quote_payload((array) $request->get_param('payload'));
        $response = $this->proxy(['action' => 'public_quote_confirm', 'payload' => $payload], 'quote-confirm-' . wp_generate_uuid4());
        if (is_wp_error($response)) return $response;
        $data = $response->get_data();
        if (!empty($data['valid']) && !empty($data['quote_id'])) {
            set_transient('aryaman_quote_' . sanitize_key($data['quote_id']), [
                'calculator_type' => 'transformer',
                'quote_id' => sanitize_text_field($data['quote_id']),
                'quote_code' => sanitize_text_field($data['quote_code'] ?? ''),
                'result' => (array) ($data['result'] ?? []),
                'quantity' => absint($payload['quantity']),
            ], HOUR_IN_SECONDS);
        }
        return $response;
    }

    private function sanitize_quote_payload(array $raw): array {
        $order_type = ($raw['order_type'] ?? '') === 'production' ? 'production' : 'sample';
        $quantity = max(1, absint($raw['quantity'] ?? 1));
        if ($order_type === 'production') $quantity = max(100, $quantity);
        else $quantity = min(99, $quantity);
        $windings = [];
        foreach (array_slice((array) ($raw['windings'] ?? []), 0, 12) as $index => $row) {
            $row = (array) $row;
            $windings[] = [
                'name' => sanitize_text_field($row['name'] ?? ('سیم‌پیچ ' . ($index + 1))),
                'start_pin' => absint($row['start_pin'] ?? 0),
                'end_pin' => absint($row['end_pin'] ?? 0),
                'turns' => absint($row['turns'] ?? 0),
                'wire_id' => sanitize_text_field($row['wire_id'] ?? ''),
                'strands' => max(1, min(20, absint($row['strands'] ?? 1))),
                'arrangement' => ($row['arrangement'] ?? '') === 'bundle' ? 'bundle' : 'side',
                'layer_mode' => ($row['layer_mode'] ?? '') === 'manual' ? 'manual' : 'auto',
                'requested_layers' => max(1, absint($row['requested_layers'] ?? 1)),
                'insulation_wraps' => max(0, min(20, absint($row['insulation_wraps'] ?? 3))),
                'direction' => ($row['direction'] ?? '') === 'ccw' ? 'ccw' : 'cw',
            ];
        }
        return [
            'core_id' => sanitize_text_field($raw['core_id'] ?? ''),
            'bobbin_id' => sanitize_text_field($raw['bobbin_id'] ?? ''),
            'order_type' => $order_type,
            'quantity' => $quantity,
            'customer_name' => sanitize_text_field($raw['customer_name'] ?? ''),
            'customer_phone' => sanitize_text_field($raw['customer_phone'] ?? ''),
            'customer_email' => sanitize_email($raw['customer_email'] ?? ''),
            'project_title' => sanitize_text_field($raw['project_title'] ?? ''),
            'has_gap' => !empty($raw['has_gap']),
            'gap_value_um' => !empty($raw['has_gap']) && isset($raw['gap_value_um']) && (float) $raw['gap_value_um'] > 0 ? round((float) $raw['gap_value_um'], 1) : null,
            'windings' => $windings,
        ];
    }

    /**
     * 1.9.3: ووکامرس در درخواست‌های REST به‌صورت پیش‌فرض سبد/نشست مشتری را
     * بارگذاری نمی‌کند؛ نتیجه اینکه ردیف افزوده‌شده در نشست موقت ذخیره می‌شد و
     * صفحهٔ سبد همان سبد قدیمی مرورگر را نشان می‌داد («سفارش جدید ثبت نمی‌شود»).
     * اینجا نشست واقعی مشتری (کوکی ووکامرس) مقداردهی می‌شود تا ردیف‌ها بمانند.
     */
    private function ensure_customer_session(): string {
        $note = [];
        if (function_exists('wc_load_cart')) { wc_load_cart(); $note[] = 'wc_load_cart'; }
        if (function_exists('WC') && isset(WC()->session) && WC()->session) {
            if (method_exists(WC()->session, 'has_session') && !WC()->session->has_session()) {
                WC()->session->set_customer_session_cookie(true);
                $note[] = 'set_cookie';
            }
            if (method_exists(WC()->session, 'get_customer_id') && !WC()->session->get_customer_id()) {
                WC()->session->set_customer_session_cookie(true);
                $note[] = 'anon_session';
            }
        }
        return $note ? implode('+', $note) : 'session_present';
    }

    /**
     * 1.9.3: افزودن دسته‌ای سفارش‌های محاسبه به سبد در یک درخواست.
     * هر شناسه یک ردیف جدا می‌شود و نتیجهٔ هرکدام (موفق/ناموفق + علت) برگردانده می‌شود.
     */
    public function cart_batch_route(WP_REST_Request $request) {
        if (!function_exists('WC')) return new WP_Error('woocommerce_missing', 'ووکامرس فعال نیست.', ['status' => 503]);
        $this->ensure_customer_session();
        if (!WC()->cart) return new WP_Error('cart_unavailable', 'سبد خرید ووکامرس بارگذاری نشد؛ صفحه را رفرش کنید.', ['status' => 500]);
        $ids = $request->get_param('quote_ids');
        if (!is_array($ids)) $ids = [];
        $ids = array_values(array_unique(array_filter(array_map(fn($v) => sanitize_text_field((string) $v), array_slice($ids, 0, 50)))));
        if (!$ids) return new WP_Error('quote_ids_missing', 'شناسهٔ محاسبه‌ای ارسال نشده است.', ['status' => 400]);
        $results = [];
        $added = 0;
        foreach ($ids as $quote_id) {
            $single = $this->add_quote_to_cart($quote_id);
            if (is_wp_error($single)) {
                $results[] = ['quote_id' => $quote_id, 'ok' => false, 'code' => $single->get_error_code(), 'message' => $single->get_error_message()];
            } else {
                $added++;
                $results[] = ['quote_id' => $quote_id, 'ok' => true, 'cart_item_key' => $single];
            }
        }
        return rest_ensure_response(['ok' => $added > 0, 'added' => $added, 'lines' => count(WC()->cart->get_cart()), 'results' => $results, 'cart_url' => wc_get_cart_url()]);
    }

    /**
     * 1.9.0: تشخیص «فقط یک محصول در سبد». محصول اتصال را یک بار به سبد اضافه
     * می‌کند، تعداد ردیف‌ها را قبل/بعد گزارش می‌دهد و علت رد شدن ووکامرس را
     * برمی‌گرداند. فقط مدیر (manage_options) و فقط با پارامتر ?add=1 تغییر می‌کند.
     */
    public function cart_debug_route(WP_REST_Request $request) {
        if (!function_exists('WC')) return new WP_Error('woocommerce_missing', 'ووکامرس فعال نیست.', ['status' => 503]);
        if (function_exists('wc_load_cart')) wc_load_cart();
        if (!WC()->cart) return new WP_Error('cart_unavailable', 'سبد خرید ووکامرس بارگذاری نشد.', ['status' => 500]);
        $report['session'] = $this->ensure_customer_session();
        $products = $this->product_candidates();
        $report = [
            'currency' => strtoupper((string) get_woocommerce_currency()),
            'configured_products' => $products,
            'primary_product' => $products[0] ?? 0,
            'lines_before' => count(WC()->cart->get_cart()),
            'product_checks' => [],
        ];
        foreach ($products as $pid) {
            $product = wc_get_product($pid);
            if (!$product) { $report['product_checks'][] = ['product_id' => $pid, 'exists' => false]; continue; }
            $report['product_checks'][] = [
                'product_id' => $pid,
                'name' => method_exists($product, 'get_name') ? $product->get_name() : '',
                'exists' => true,
                'status' => method_exists($product, 'get_status') ? $product->get_status() : '',
                'price' => method_exists($product, 'get_price') ? $product->get_price() : null,
                'managing_stock' => method_exists($product, 'managing_stock') ? (bool) $product->managing_stock() : null,
                'in_stock' => method_exists($product, 'is_in_stock') ? (bool) $product->is_in_stock() : null,
                'sold_individually' => method_exists($product, 'is_sold_individually') ? (bool) $product->is_sold_individually() : null,
                'purchasable' => method_exists($product, 'is_purchasable') ? (bool) $product->is_purchasable() : null,
                'type' => method_exists($product, 'get_type') ? $product->get_type() : '',
            ];
        }
        if ((string) $request->get_param('add') === '1' && $products) {
            $added = [];
            foreach ($products as $pid) {
                if (function_exists('wc_clear_notices')) wc_clear_notices();
                $key = false;
                try {
                    $key = WC()->cart->add_to_cart($pid, 1, 0, [], ['aryaman_debug_probe' => gmdate('c'), 'unique_key' => md5('probe' . $pid . microtime(true))]);
                } catch (Throwable $e) {
                    $added[] = ['product_id' => $pid, 'ok' => false, 'exception' => $e->getMessage()];
                    continue;
                }
                $added[] = [
                    'product_id' => $pid,
                    'ok' => (bool) $key,
                    'cart_key' => $key ? (string) $key : '',
                    'notice' => $this->drain_cart_errors(),
                ];
            }
            $report['probe_results'] = $added;
            $report['lines_after'] = count(WC()->cart->get_cart());
        }
        // چیدن اطلاعات ردیف‌های فعلی سبد (بدون تغییر چیزی)
        $report['lines'] = [];
        foreach (WC()->cart->get_cart() as $key => $item) {
            $report['lines'][] = [
                'cart_key' => (string) $key,
                'product_id' => $item['product_id'] ?? 0,
                'quantity' => $item['quantity'] ?? 0,
                'quote_id' => $item['aryaman_quote_id'] ?? '',
                'quote_code' => $item['aryaman_quote_code'] ?? '',
                'unique_key' => $item['unique_key'] ?? '',
            ];
        }
        return rest_ensure_response($report);
    }

    public function cart_route(WP_REST_Request $request) {
        if (!class_exists('WooCommerce') || !function_exists('WC')) return new WP_Error('woocommerce_missing', 'WooCommerce فعال نیست.', ['status' => 503]);
        // 1.9.3: نشست واقعی مشتری مقداردهی می‌شود تا ردیف در سبد مرورگر بماند.
        $this->ensure_customer_session();
        if (!WC()->cart) return new WP_Error('cart_unavailable', 'سبد خرید ووکامرس بارگذاری نشد؛ صفحه را رفرش کنید و دوباره «افزودن سفارش به سبد خرید» را بزنید.', ['status' => 500]);
        $quote_id = sanitize_text_field((string) $request->get_param('quote_id'));
        $result = $this->add_quote_to_cart($quote_id);
        if (is_wp_error($result)) return $result;
        return rest_ensure_response(['ok' => true, 'cart_url' => wc_get_cart_url(), 'cart_item_key' => $result, 'lines' => count(WC()->cart->get_cart())]);
    }

    /**
     * یک سفارش محاسبه را به سبد اضافه می‌کند (مشترک بین مسیر تک و دسته‌ای).
     * کلید ردیف یا WP_Error برمی‌گرداند.
     */
    private function add_quote_to_cart(string $quote_id) {
        if (!function_exists('WC') || !WC()->cart) return new WP_Error('cart_unavailable', 'سبد خرید ووکامرس بارگذاری نشد؛ صفحه را رفرش کنید.', ['status' => 500]);
        $cached = get_transient('aryaman_quote_' . sanitize_key($quote_id));
        if (!$cached || empty($cached['result']['total_sale_rial'])) return new WP_Error('quote_expired', 'Snapshot قیمت یافت نشد یا منقضی شده است (لطفاً محاسبه را دوباره ثبت کنید).', ['status' => 410]);
        $candidates = $this->product_candidates();
        if (!$candidates) return new WP_Error('product_missing', 'محصول اتصال محاسبه‌گر در تنظیمات مشخص نشده است.', ['status' => 503]);
        $products = [];
        foreach ($candidates as $candidate_id) {
            if (wc_get_product($candidate_id)) $products[] = $candidate_id;
        }
        if (!$products) return new WP_Error('product_missing', 'هیچ‌یک از محصولات اتصال در تنظیمات معتبر نیست (حذف شده یا پیش‌نویس است).', ['status' => 503]);
        $quantity = max(1, absint($cached['quantity']));
        $total_rial = (float) $cached['result']['total_sale_rial'];
        $currency = strtoupper((string) get_woocommerce_currency());
        if ($currency === 'IRR') $store_total = $total_rial;
        elseif (in_array($currency, ['IRT', 'TMN', 'TOMAN'], true)) $store_total = $total_rial / 10;
        else return new WP_Error('currency_unsupported', 'ارز فروشگاه باید ریال یا تومان باشد.', ['status' => 503]);
        $effective_unit = $store_total / $quantity;
        // 1.9.0: ووکامرس می‌تواند افزودن را بی‌صدا رد کند (موجودی صفر، فروش تک‌به‌تک،
        // ناموجودی، محدودیت افزونهٔ دیگر). حالا همهٔ محصولات اتصال امتحان می‌شوند و
        // اگر هیچ‌کدام پذیرفته نشد، علت واقعی ووکامرس برگردانده می‌شود.
        $cart_key = false;
        $reasons = [];
        $thrown = 0;
        foreach ($products as $product_id) {
            if (function_exists('wc_clear_notices')) wc_clear_notices();
            // 1.8.8: هر خطای داخلی add_to_cart (فیلترهای قالب/افزونه‌های دیگر) باید به
            // پیام JSON تمیز برگردد، نه صفحهٔ fatal وردپرس.
            try {
                $cart_key = WC()->cart->add_to_cart($product_id, $quantity, 0, [], [
                    'aryaman_quote_id' => $cached['quote_id'],
                    'aryaman_quote_code' => $cached['quote_code'],
                    'aryaman_effective_unit_price' => $effective_unit,
                    'aryaman_snapshot_total_rial' => $total_rial,
                    'aryaman_quote_quantity' => $quantity,
                    'unique_key' => md5($cached['quote_id'] . microtime(true)),
                ]);
            } catch (Throwable $e) {
                $thrown++;
                $reasons[] = '#' . $product_id . ': ' . $e->getMessage();
                $cart_key = false;
            }
            if ($cart_key) break;
            $notice = $this->drain_cart_errors();
            if ($notice !== '') $reasons[] = '#' . $product_id . ': ' . $notice;
        }
        if (!$cart_key) {
            $detail = $reasons ? ' علت: ' . implode(' | ', array_unique($reasons)) : '';
            // اگر همهٔ تلاش‌ها با استثنا شکست خورده‌اند، کد خطای سرور حفظ می‌شود (سازگاری 1.8.8)
            $code = ($thrown > 0 && $thrown === count($products)) ? 'cart_exception' : 'cart_failed';
            return new WP_Error(
                $code,
                'افزودن سفارش محاسبه‌شده به سبد ناموفق بود (محصول اتصال موجود نیست یا موجودی/محدودیت فروش دارد).' . $detail,
                ['status' => 500]
            );
        }
        return (string) $cart_key;
    }

    /**
     * 1.8.9: ووکامرس کلید آیتم سبد را از product_id/variation و داده‌های آیتم می‌سازد؛
     * برای اطمینان، unique_key هر محاسبه به کلید اضافه می‌شود تا هیچ دو سفارش
     * محاسبه‌ای در یک ردیف ادغام نشوند.
     */
    /** 1.9.7: متن و کلاس «موجودیت» محصول اتصال در قالب‌ها. */
    public function force_availability_text($availability, $product) {
        if (!is_array($availability) || !is_object($product) || !method_exists($product, 'get_id')) return $availability;
        $candidates = array_map('intval', $this->product_candidates());
        if (!in_array((int) $product->get_id(), $candidates, true)) return $availability;
        $availability['class'] = 'in-stock';
        $availability['availability'] = __('موجود', 'aryaman-calculator');
        return $availability;
    }

    /**
     * 1.9.7: هم‌سان‌سازی متای محصول اتصال با تنظیمات (یک بار در هر نسخه).
     * علت: برخی قالب‌ها (Woodmart) نشان «ممنوع/ناموجود» را از _stock_status
     * می‌خوانند و فیلترهای PHP را دور می‌زنند.
     */
    public function sync_connection_product_stock(): void {
        if (!class_exists('WooCommerce')) return;
        $flag = 'aryaman_stock_synced_' . self::VERSION;
        if (get_option($flag)) return;
        foreach ($this->product_candidates() as $product_id) {
            if (!wc_get_product($product_id)) continue;
            foreach (['_stock_status', '_manage_stock', '_backorders'] as $meta) {
                $value = $meta === '_stock_status' ? 'instock' : ($meta === '_manage_stock' ? 'no' : 'no');
                update_post_meta($product_id, $meta, $value);
            }
            if (function_exists('wc_delete_product_transients')) wc_delete_product_transients($product_id);
        }
        update_option($flag, 1, false);
    }

    /**
     * 1.9.6: اطمینان از «قابل خرید/موجود» بودن محصول اتصال در همهٔ بررسی‌های قالب
     * و ووکامرس (علت نشان «ممنوع» کنار نام ردیف محاسبه در قالب Woodmart).
     */
    public function force_connection_product_purchasable($purchasable, $product) {
        if (!is_object($product) || !method_exists($product, 'get_id')) return $purchasable;
        $candidates = $this->product_candidates();
        if (in_array((int) $product->get_id(), array_map('intval', $candidates), true)) return true;
        return $purchasable;
    }

    public function force_connection_product_instock($status, $product) {
        if (!is_object($product) || !method_exists($product, 'get_id')) return $status;
        $candidates = $this->product_candidates();
        if (in_array((int) $product->get_id(), array_map('intval', $candidates), true)) return 'instock';
        return $status;
    }

    /** 1.9.5: «نام محصول + کد CALC» در سبد خرید. */
    public function filter_item_name($name, $cart_item) {
        $code = sanitize_text_field((string) ($cart_item['aryaman_quote_code'] ?? ''));
        if ($code === '') return $name;
        return $name . ' <span class="aryaman-quote-code" style="display:block;font-size:12px;color:#64748b">کد محاسبه: ' . esc_html($code) . '</span>';
    }

    /** 1.9.5: «نام محصول + کد CALC» در صفحهٔ سفارش و ایمیل‌ها. */
    public function filter_order_item_name($name, $item) {
        $code = '';
        if (is_object($item) && method_exists($item, 'get_meta')) $code = (string) $item->get_meta('_aryaman_quote_code', true);
        if ($code === '') $code = (string) ($item['aryaman_quote_code'] ?? '');
        if ($code === '') return $name;
        return $name . ' — کد محاسبه: ' . esc_html($code);
    }

    public function unique_cart_item_key($key, $product_id, $variation_id, $cart_item_data) {
        if (!empty($cart_item_data['unique_key'])) {
            $key .= '-' . $cart_item_data['unique_key'];
        }
        return $key;
    }

    public function lock_quote_quantity($passed, $cart_item_key, $values, $quantity): bool {
        if (!empty($values['aryaman_quote_id']) && absint($quantity) !== absint($values['aryaman_quote_quantity'] ?? 0)) {
            wc_add_notice('تعداد سفارش محاسبه‌شده ثابت است؛ برای تعداد جدید دوباره محاسبه کنید.', 'error');
            return false;
        }
        return (bool) $passed;
    }

    public function apply_cart_prices($cart): void {
        if (is_admin() && !wp_doing_ajax()) return;
        if (!is_object($cart) || !method_exists($cart, 'get_cart')) return;
        foreach ($cart->get_cart() as $item) {
            // 1.8.8: خطای یک آیتم نباید کل صفحه را fatal کند؛ رد می‌شویم.
            try {
                if (isset($item['aryaman_effective_unit_price'], $item['data']) && $item['data'] instanceof WC_Product) {
                    $item['data']->set_price((float) $item['aryaman_effective_unit_price']);
                    // 1.9.6: ردیف محاسبه‌شده همیشه «موجود» است. قالب‌هایی مثل Woodmart
                    // کنار نام محصولی که is_in_stock() منفی باشد نشان «ممنوع» می‌گذارند؛
                    // چون محصول اتصال قیمت ۰ و موجودی مدیریت‌نشده دارد، این حالت رخ می‌داد.
                    if (method_exists($item['data'], 'set_stock_status')) {
                        $item['data']->set_stock_status('instock');
                    }
                }
            } catch (Throwable $e) { continue; }
        }
    }

    public function copy_line_meta($item, $cart_item_key, $values, $order): void {
        if (empty($values['aryaman_quote_id'])) return;
        $item->add_meta_data('شناسه محاسبه آریامن', sanitize_text_field($values['aryaman_quote_id']), true);
        $item->add_meta_data('کد محاسبه آریامن', sanitize_text_field($values['aryaman_quote_code'] ?? ''), true);
        $item->add_meta_data('_aryaman_quote_id', sanitize_text_field($values['aryaman_quote_id']), true);
        $item->add_meta_data('_aryaman_quote_code', sanitize_text_field($values['aryaman_quote_code'] ?? ''), true);
    }

    public function copy_order_meta($order, $data): void {
        if (!function_exists('WC') || !WC()->cart) return;
        // 1.8.9: یک سفارش ووکامرس می‌تواند چند سفارش محاسبه داشته باشد. قبلاً فقط
        // شناسهٔ اولین ردیف با break ذخیره می‌شد و بقیهٔ محاسبه‌ها از دست می‌رفتند.
        $quote_ids = [];
        $quote_codes = [];
        foreach (WC()->cart->get_cart() as $cart_item) {
            if (!empty($cart_item['aryaman_quote_id'])) {
                $quote_ids[] = sanitize_text_field($cart_item['aryaman_quote_id']);
                $quote_codes[] = sanitize_text_field($cart_item['aryaman_quote_code'] ?? '');
            }
        }
        $quote_ids = array_values(array_unique(array_filter($quote_ids)));
        if (!$quote_ids) return;
        $quote_codes = array_values(array_unique(array_filter($quote_codes)));
        // سازگاری عقب‌رو: اولین محاسبه در متای تکی قبلی
        $order->update_meta_data(self::QUOTE_META, $quote_ids[0]);
        $order->update_meta_data('_aryaman_quote_code', $quote_codes[0] ?? '');
        // همهٔ محاسبه‌های این سفارش
        $order->update_meta_data('_aryaman_quote_ids', wp_json_encode($quote_ids));
        $order->update_meta_data('_aryaman_quote_codes', wp_json_encode($quote_codes));
    }

    public function send_order_event($order_id, string $event_type): void {
        if (!class_exists('WooCommerce')) return;
        $order = wc_get_order($order_id);
        if (!$order) return;
        // 1.8.9: همهٔ محاسبه‌های این سفارش — از متای آرایه‌ای، متای تکی قدیمی و متای ردیف‌ها.
        $quote_ids = [];
        $stored = $order->get_meta('_aryaman_quote_ids', true);
        if ($stored) {
            $decoded = json_decode((string) $stored, true);
            if (is_array($decoded)) $quote_ids = array_merge($quote_ids, $decoded);
        }
        $legacy = (string) $order->get_meta(self::QUOTE_META, true);
        if ($legacy !== '') $quote_ids[] = $legacy;
        foreach ($order->get_items() as $item) {
            $line_quote = (string) $item->get_meta('_aryaman_quote_id', true);
            if ($line_quote !== '') $quote_ids[] = $line_quote;
        }
        $quote_ids = array_values(array_unique(array_filter(array_map('strval', $quote_ids))));
        if (!$quote_ids) return;
        foreach ($quote_ids as $quote_id) {
            // کلید ایدم‌پوتنسی باید برای هر محاسبه جدا باشد؛ قبلاً فقط order_id بود
            // و رویداد محاسبه‌های بعدی «تکراری» تلقی و بی‌صدا دور ریخته می‌شد.
            $event_key = 'wp-' . md5(home_url('/') . '|' . $order_id . '|' . $event_type . '|' . $quote_id);
            $result = $this->proxy([
                'action' => 'site_event',
                'event_type' => $event_type,
                'quote_id' => $quote_id,
                'site_order_id' => (string) $order->get_order_number(),
                'status' => $order->get_status(),
                'reason' => $event_type === 'order_cancelled' ? 'لغو/بازپرداخت سفارش در WooCommerce' : '',
            ], $event_key);
            if (is_wp_error($result)) {
                $order->add_order_note('خطای ارسال رویداد به اتوماسیون آریامن (محاسبه ' . $quote_id . '): ' . $result->get_error_message());
            } else {
                $order->add_order_note('رویداد «' . $event_type . '» برای محاسبه ' . $quote_id . ' به اتوماسیون آریامن ارسال شد.');
            }
        }
    }

    /*
     * Public catalog with a server-side transient cache. The board calculator
     * renders instantly because its form is static; the transformer calculator
     * previously paid the full chain (WP → Supabase Edge → DB RPC) on every
     * page view with zero caching. Now the Edge round-trip happens at most
     * once per TTL and every other visitor gets a millisecond cached response.
     * TTL: filterable via aryaman_catalog_cache_ttl (default 10 minutes,
     * 0 = bypass). Cache busts itself on plugin upgrades (VERSION in the key)
     * and is purged whenever the admin saves connection settings.
     */
    public function catalog_route() {
        $ttl = (int) apply_filters('aryaman_catalog_cache_ttl', 600);
        $cache_key = 'aryaman_catalog_v' . self::VERSION;
        $cached = ($ttl > 0) ? get_transient($cache_key) : false;
        if (is_array($cached)) {
            $response = rest_ensure_response($cached);
        } else {
            $response = $this->proxy(['action' => 'public_catalog'], 'catalog');
            if (is_wp_error($response)) {
                /* 1.9.13: اگر شبکهٔ هاست لنگ بزند، فرم ترانس نباید خالی بماند.
                   آخرین کاتالوگ موفق (تا ۷ روز) نگه داشته می‌شود و در قطعی
                   شبکه به‌جای کارت خطا همان فرم با داده‌های قبلی ساخته می‌شود. */
                $stale = get_transient('aryaman_catalog_stale_v' . self::VERSION);
                if (is_array($stale) && isset($stale['data']) && is_array($stale['data']) && !empty($stale['data']['catalog'])) {
                    $data = (array) $stale['data'];
                    $data['catalog_stale'] = true;
                    $data['catalog_stale_at'] = (int) ($stale['at'] ?? 0);
                    $fallback = rest_ensure_response($data);
                    $fallback->header('X-Aryaman-Catalog-Stale', '1');
                    $fallback->header('Cache-Control', 'no-store');
                    return $fallback;
                }
                return $response;
            }
            if ($ttl > 0) set_transient($cache_key, $response->get_data(), $ttl);
            /* 1.9.13: نسخهٔ کهنه (۷ روز) برای روز مبادا — اگر شبکه لنگ زد، فرم ترانس
               با همین داده ساخته می‌شود تا کاربر صفحهٔ خالی نبیند. */
            $fresh = $response->get_data();
            if (is_array($fresh) && !empty($fresh['catalog']) && is_array($fresh['catalog'])) {
                set_transient('aryaman_catalog_stale_v' . self::VERSION, [
                    'data' => $fresh,
                    'at' => time(),
                ], 7 * DAY_IN_SECONDS);
            }
        }
        $browser = min(300, max(0, $ttl));
        if ($browser > 0) $response->header('Cache-Control', 'public, max-age=' . $browser . ', stale-while-revalidate=600');
        return $response;
    }

    /** اجبار IPv4 فقط برای دامنه‌های supabase.co (بی‌اثر روی بقیهٔ سایت). */
    public function force_ipv4_for_supabase($handle, $parsed_args = [], $url = ''): void {
        if (!function_exists('curl_setopt')) return;
        if (stripos((string) $url, 'supabase.co') === false) return;
        if (defined('CURLOPT_IPRESOLVE') && defined('CURL_IPRESOLVE_V4')) {
            curl_setopt($handle, CURLOPT_IPRESOLVE, CURL_IPRESOLVE_V4);
        }
    }

    /** 1.9.13: متن قابل‌فهم برای خطای شبکه؛ متن خام فقط در «جزئیات فنی» می‌ماند. */
    private function friendly_network_message(string $raw): string {
        if (stripos($raw, 'cURL error 28') !== false || stripos($raw, 'timed out') !== false) {
            return 'سرور سایت به سرویس محاسبه دسترسی ندارد (اتصال برقرار نشد). این مشکل از فرم یا تنظیمات محاسبه نیست؛ باید پشتیبانی هاست خروجی پورت ۴۴۳ به سرویس محاسبه را مجاز کند.';
        }
        if (stripos($raw, 'cURL error 6') !== false || stripos($raw, 'Could not resolve host') !== false) {
            return 'نشانی سرویس محاسبه در تنظیمات افزونه اشتباه است یا IP آن پیدا نمی‌شود.';
        }
        if (stripos($raw, 'cURL error 7') !== false || stripos($raw, 'Connection refused') !== false) {
            return 'سرویس محاسبه به درخواست پاسخ نداد (اتصال رد شد). چند لحظه بعد دوباره تلاش کنید.';
        }
        if (stripos($raw, 'cURL error 35') !== false || stripos($raw, 'SSL') !== false) {
            return 'اتصال امن (SSL) با سرویس محاسبه برقرار نشد.';
        }
        return 'ارتباط با سرویس محاسبه برقرار نشد. لطفاً چند لحظه بعد دوباره تلاش کنید.';
    }

    /** آخرین خطای شبکه برای نمایش در صفحهٔ تنظیمات (فقط مدیر می‌بیند). */
    private function remember_network_error(string $message, string $action = ''): void {
        set_transient('aryaman_last_network_error', [
            'message' => $message,
            'at' => time(),
            'action' => $action,
        ], 15 * MINUTE_IN_SECONDS);
    }

    private function proxy(array $payload, string $event_id) {
        $options = $this->options();
        $endpoint = (string) $options['endpoint_url'];
        $secret = (string) $options['shared_secret'];
        if (!$endpoint || strlen($secret) < 32) return new WP_Error('connector_not_configured', 'اتصال امن مرکز محاسبه هنوز پیکربندی نشده است.', ['status' => 503]);
        $timestamp = (string) time();
        // Some hosts strip custom X- headers; timestamp/eventId also travel inside
        // the signed body so the handshake survives both worlds.
        $payload['wp_timestamp'] = $timestamp;
        $payload['wp_event_id'] = $event_id;
        // Key inside the encrypted body: invisible to URL logs, survives header stripping.
        $payload['wp_api_key'] = $secret;
        $json = wp_json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        $signature = hash_hmac('sha256', $timestamp . '.' . $event_id . '.' . $json, $secret);
        // Hosts that strip custom X- headers also strip the signature header; query
        // params cannot be stripped, so all three travel on the URL as well.
        $request_url = add_query_arg([
            'api_key' => $secret,
            'aryaman_ts' => $timestamp,
            'aryaman_event' => $event_id,
            'aryaman_sig' => 'v1=' . $signature,
        ], $endpoint);
        $args = [
            'timeout' => 20,
            'redirection' => 0,
            'headers' => [
                'Content-Type' => 'application/json',
                'X-Ariaman-Timestamp' => $timestamp,
                'X-Ariaman-Event-Id' => $event_id,
                'X-Ariaman-Signature' => 'v1=' . $signature,
            ],
            'body' => $json,
            'data_format' => 'body',
        ];
        $response = wp_remote_post($request_url, $args);
        /* 1.9.11: اگر تلاش اول با timeout شبکه‌ای شکست خورد، یک بار دیگر امتحان کن
           (بار دوم با IPv4 اجباری). این کار روی هاست‌هایی که DNS ناپایدار دارند
           بیشتر مواقع جواب می‌دهد و کاربر لازم نیست دکمه را دوباره بزند. */
        if (is_wp_error($response) && stripos($response->get_error_message(), 'timed out') !== false) {
            $response = wp_remote_post($request_url, $args);
        }
        if (is_wp_error($response)) {
            /* 1.9.13: هر مسیری (کاتالوگ، ترانس، برد) خطای شبکه را با متن قابل‌فهم
               برمی‌گرداند؛ متن خام cURL در data['raw'] برای مدیر می‌ماند. */
            $raw_message = $response->get_error_message();
            $this->remember_network_error($raw_message, (string) ($payload['action'] ?? ''));
            return new WP_Error('calculator_api_network', $this->friendly_network_message($raw_message), [
                'status' => 504,
                'raw' => $raw_message,
            ]);
        }
        $status = wp_remote_retrieve_response_code($response);
        $body = json_decode(wp_remote_retrieve_body($response), true);
        if ($status < 200 || $status >= 300) {
            /* پاسخ اعتبارسنجی (422) با هندسهٔ کامل عبور می‌کند تا نوار «پرشدگی زنده» و پنل
               «بیش از ظرفیت» سایت همان دادهٔ اتوماسیون را داشته باشد؛ بقیهٔ خطاها مثل قبل WP_Error. */
            if ($status === 422 && is_array($body) && array_key_exists('engineering', $body)) {
                return new WP_REST_Response($body, 422);
            }
            $code = sanitize_text_field($body['code'] ?? '');
            $message = sanitize_text_field($body['error'] ?? 'خطا در سرویس محاسبه آریامن');
            if ($code !== '') $message .= ' [' . $code . ']';
            if (!empty($body['diag'])) $message .= ' {' . sanitize_text_field($body['diag']) . '}';
            if (!empty($body['errors']) && is_array($body['errors'])) {
                $msgs = [];
                foreach (array_slice($body['errors'], 0, 3) as $item) {
                    if (is_array($item)) { if (!empty($item['message'])) $msgs[] = sanitize_text_field((string) $item['message']); }
                    elseif (is_string($item) && $item !== '') $msgs[] = sanitize_text_field($item);
                }
                if ($msgs) $message .= ' {' . implode(' | ', $msgs) . '}';
            }
            $security_codes = ['WP_SECRET_MISSING', 'WP_TIMESTAMP', 'WP_SIGNATURE', 'WP_RATE_LIMIT', 'WP_FAILED'];
            if (in_array($code, $security_codes, true)) $message .= ' [secret=' . substr(hash('sha256', $secret), 0, 6) . ']';
            return new WP_Error('calculator_api_error', $message, ['status' => $status ?: 502]);
        }
        return rest_ensure_response(is_array($body) ? $body : []);
    }
}

Aryaman_Calculator_Connector::boot();
