<?php
/**
 * Plugin Name: Aryaman Warehouse Bridge
 * Plugin URI:  https://aryaman-co.ir
 * Description: پل همگام‌سازی انبار اتوماسیون آریامن (Supabase) با ووکامرس — رزرو پس از پرداخت، کسر پس از پایان تولید، آزادسازی پس از لغو، همگام‌سازی موجودی دوطرفه با صف تلاش مجدد، HMAC و لاگ کامل.
 * Version: 1.2.1
 * Author: Aryaman Automation
 * Text Domain: aryaman-warehouse-bridge
 * Requires PHP: 7.4
 * Requires at least: 5.8
 */

if (!defined('ABSPATH')) exit;

final class AryamanWarehouseBridge {

    const VERSION      = '1.2.1';
    const OPTION_KEY   = 'aryaman_bridge_settings';
    const SECRET_KEY   = 'aryaman_bridge_secret';
    const REST_NS      = 'aryaman-bridge/v1';
    const CRON_HOOK    = 'aryaman_bridge_queue_tick';
    const SYNC_CRON    = 'aryaman_bridge_auto_sync';
    const AUTO_LOG_KEY = 'aryaman_bridge_auto_sync_log'; // آرایه: چند دور آخر همگام‌سازی خودکار
    const CAP          = 'manage_woocommerce';

    /** @var AryamanWarehouseBridge */
    private static $instance = null;

    private $settings = null;
    private $current_tab = 'settings';

    public static function instance(): AryamanWarehouseBridge {
        if (self::$instance === null) self::$instance = new self();
        return self::$instance;
    }

    private function __construct() {
        register_activation_hook(__FILE__, [__CLASS__, 'activate']);
        register_deactivation_hook(__FILE__, [__CLASS__, 'deactivate']);

        add_action('init', [$this, 'schedule_cron']);
        add_filter('cron_schedules', [$this, 'cron_interval']);
        add_action(self::CRON_HOOK, [$this, 'process_queue']);
        add_action(self::SYNC_CRON, [$this, 'run_auto_sync']);

        // 1.2.1: اجبار IPv4 برای تماس‌های خروجی به Supabase (مسیر IPv6 روی هاست‌های ایرانی بسته است)
        add_action('http_api_curl', [$this, 'force_ipv4_for_supabase'], 10, 3);
        add_action('admin_menu', [$this, 'admin_menu']);
        add_action('admin_init', [$this, 'admin_init']);
        add_action('admin_enqueue_scripts', [$this, 'admin_assets']);
        add_action('rest_api_init', [$this, 'routes']);

        add_action('admin_post_aryaman_bridge_test', [$this, 'handle_connection_test']);
        add_action('admin_post_aryaman_bridge_fullsync', [$this, 'handle_full_sync']);
        add_action('admin_post_aryaman_bridge_regenerate_secret', [$this, 'handle_regenerate_secret']);
        add_action('add_meta_boxes', [$this, 'product_metabox']);
        add_action('admin_init', [$this, 'add_inventory_column']);
        add_action('pre_get_posts', [$this, 'search_products_by_item_code']);
        add_action('save_post_product', [$this, 'save_product_metabox'], 20, 1);

        /* پرداخت = رزرو در اتوماسیون */
        add_action('woocommerce_payment_complete', [$this, 'on_order_paid'], 20, 1);
        add_action('woocommerce_order_status_processing', [$this, 'on_order_paid'], 20, 1);

        /* لغو / برگشت = آزادسازی رزرو در اتوماسیون */
        add_action('woocommerce_order_status_cancelled', [$this, 'on_order_cancelled'], 20, 1);
        add_action('woocommerce_order_status_refunded', [$this, 'on_order_cancelled'], 20, 1);
    }

    /* ------------------------------------------------------------
     * فعال‌سازی: ساخت جدول‌های صف و لاگ + تولید راز HMAC
     * ------------------------------------------------------------ */
    public static function activate(): void {
        global $wpdb;
        require_once ABSPATH . 'wp-admin/includes/upgrade.php';
        $charset = $wpdb->get_charset_collate();

        $queue = "CREATE TABLE {$wpdb->prefix}aryaman_bridge_queue (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            event_type VARCHAR(32) NOT NULL,
            event_id VARCHAR(64) NOT NULL,
            payload LONGTEXT NOT NULL,
            attempts INT NOT NULL DEFAULT 0,
            next_attempt_at DATETIME NOT NULL,
            last_error TEXT NULL,
            status VARCHAR(16) NOT NULL DEFAULT 'pending',
            created_at DATETIME NOT NULL,
            UNIQUE KEY event_id (event_id),
            KEY status_next (status, next_attempt_at)
        ) $charset;";
        $logs = "CREATE TABLE {$wpdb->prefix}aryaman_bridge_logs (
            id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            level VARCHAR(10) NOT NULL DEFAULT 'info',
            context VARCHAR(40) NOT NULL DEFAULT '',
            message TEXT NOT NULL,
            data LONGTEXT NULL,
            created_at DATETIME NOT NULL,
            PRIMARY KEY (id),
            KEY created (created_at)
        ) $charset;";
        dbDelta([$queue, $logs]);

        if (!get_option(self::SECRET_KEY)) {
            update_option(self::SECRET_KEY, wp_generate_password(48, false, false));
        }
        $settings = get_option(self::OPTION_KEY);
        if (!is_array($settings)) {
            update_option(self::OPTION_KEY, self::defaults());
        }
    }

    public static function deactivate(): void {
        wp_clear_scheduled_hook(self::CRON_HOOK);
    }

    private static function defaults(): array {
        return [
            'supabase_url'        => '',
            'service_role_key'    => '',
            'shared_secret'       => '',   // همان WORDPRESS_SHARED_SECRET سمت اتوماسیون
            'stock_endpoint'      => '/functions/v1/warehouse-bridge',
            'sync_prices'         => 'yes',           // همگام‌سازی قیمت فروش از effective_sale_price
            'price_divisor'       => 10,              // ریال → تومان (قیمت انبار ریالی است)
            'enabled'             => 'no',
            'reserve_on'          => 'payment',
            'stock_status_low'    => 'outofstock',
            'auto_queue_retry'    => 'yes',
            'auto_sync'           => 'yes',
            'auto_sync_interval'  => 'aryaman_bridge_15min',
            'max_attempts'        => 5,
            'log_enabled'         => 'yes',
        ];
    }

    private function settings(): array {
        if ($this->settings === null) {
            $this->settings = wp_parse_args((array) get_option(self::OPTION_KEY, []), self::defaults());
        }
        return $this->settings;
    }

    private function secret(): string {
        $custom = trim((string) ($this->settings()['shared_secret'] ?? ''));
        if ($custom !== '') return $custom;
        return (string) get_option(self::SECRET_KEY, '');
    }

    private function log(string $level, string $context, string $message, $data = null): void {
        if ($this->settings()['log_enabled'] !== 'yes') return;
        global $wpdb;
        $wpdb->insert(
            "{$wpdb->prefix}aryaman_bridge_logs",
            [
                'level'      => in_array($level, ['info', 'warn', 'error'], true) ? $level : 'info',
                'context'    => substr($context, 0, 40),
                'message'    => $message,
                'data'       => $data !== null ? wp_json_encode($data) : null,
                'created_at' => current_time('mysql'),
            ],
            ['%s', '%s', '%s', '%s', '%s']
        );
    }

    /* ------------------------------------------------------------
     * امضای HMAC — هم‌الگوریتم با calculator-api اتوماسیون:
     * پیام = timestamp + '.' + eventId + '.' + body
     * هدرها: X-Aryaman-Timestamp / X-Aryaman-Event-Id / X-Aryaman-Signature
     * ------------------------------------------------------------ */
    private function sign(string $timestamp, string $eventId, string $body): string {
        return hash_hmac('sha256', $timestamp . '.' . $eventId . '.' . $body, $this->secret());
    }

    private function verify(string $timestamp, string $eventId, string $body, string $signature): bool {
        if (abs(time() - (int) $timestamp) > 300) return false; // پنجرهٔ ۵ دقیقه‌ای
        if ($eventId === '' || strlen($eventId) > 120) return false;
        return hash_equals($this->sign($timestamp, $eventId, $body), $signature);
    }

    /* ------------------------------------------------------------
     * ارسال خروجی به اتوماسیون — با صف و تلاش مجدد
     * ------------------------------------------------------------ */
    private function enqueue(string $eventType, array $payload): void {
        global $wpdb;
        $wpdb->insert(
            "{$wpdb->prefix}aryaman_bridge_queue",
            [
                'event_type'      => $eventType,
                'event_id'        => wp_generate_uuid4(),
                'payload'         => wp_json_encode($payload),
                'attempts'        => 0,
                'next_attempt_at' => current_time('mysql'),
                'status'          => 'pending',
                'created_at'      => current_time('mysql'),
            ],
            ['%s', '%s', '%s', '%d', '%s', '%s', '%s']
        );
        $this->log('info', 'queue', "رویداد {$eventType} در صف قرار گرفت", $payload);
        $this->process_queue();
    }

    public function process_queue(): void {
        global $wpdb;
        $settings = $this->settings();
        if ($settings['enabled'] !== 'yes') return;

        $max = max(1, (int) $settings['max_attempts']);
        $rows = $wpdb->get_results(
            "SELECT * FROM {$wpdb->prefix}aryaman_bridge_queue
             WHERE status = 'pending' AND next_attempt_at <= NOW()
             ORDER BY id ASC LIMIT 20",
            ARRAY_A
        );
        if (!$rows) return;

        $url = untrailingslashit($settings['supabase_url']) . $settings['stock_endpoint'];

        foreach ($rows as $row) {
            $body    = (string) $row['payload'];
            $ts      = (string) time();
            $eventId = (string) $row['event_id'];
            $attempt = (int) $row['attempts'] + 1;

            $response = wp_remote_post($url, [
                'timeout' => 20,
                'headers' => [
                    'Content-Type'           => 'application/json',
                    'X-Aryaman-Timestamp'    => $ts,
                    'X-Aryaman-Event-Id'     => $eventId,
                    'X-Aryaman-Signature'    => $this->sign($ts, $eventId, $body),
                    'X-Aryaman-Event'        => $row['event_type'],
                ],
                'body' => $body,
            ]);

            $ok    = !is_wp_error($response) && (int) wp_remote_retrieve_response_code($response) < 300;
            $error = is_wp_error($response) ? $response->get_error_message() : (string) wp_remote_retrieve_body($response);

            if ($ok) {
                $wpdb->update("{$wpdb->prefix}aryaman_bridge_queue",
                    ['status' => 'done'], ['id' => $row['id']], ['%s'], ['%d']);
                $this->log('info', 'send', "رویداد {$row['event_type']} #{$row['id']} ارسال شد");
            } elseif ($attempt >= $max) {
                $wpdb->update("{$wpdb->prefix}aryaman_bridge_queue",
                    ['status' => 'failed', 'attempts' => $attempt, 'last_error' => substr($error, 0, 900)],
                    ['id' => $row['id']], ['%s', '%d', '%s'], ['%d']);
                $this->log('error', 'send', "رویداد {$row['event_type']} #{$row['id']} بعد از {$attempt} تلاش شکست خورد", ['error' => $error]);
            } else {
                $delay = min(3600, 60 * pow(2, $attempt)); // backoff نمایی تا ۱ ساعت
                $wpdb->update("{$wpdb->prefix}aryaman_bridge_queue",
                    ['attempts' => $attempt, 'last_error' => substr($error, 0, 900),
                     'next_attempt_at' => gmdate('Y-m-d H:i:s', strtotime(current_time('mysql')) + $delay)],
                    ['id' => $row['id']], ['%d', '%s', '%s'], ['%d']);
                $this->log('warn', 'send', "رویداد {$row['event_type']} #{$row['id']} تلاش {$attempt} ناموفق؛ تلاش بعدی {$delay} ثانیه بعد", ['error' => $error]);
            }
        }
    }

    public function cron_interval($schedules): array {
        if (!isset($schedules['aryaman_bridge_5min'])) {
            $schedules['aryaman_bridge_5min'] = ['interval' => 300, 'display' => 'هر ۵ دقیقه (پل انبار آریامن)'];
        }
        if (!isset($schedules['aryaman_bridge_15min'])) {
            $schedules['aryaman_bridge_15min'] = ['interval' => 900, 'display' => 'هر ۱۵ دقیقه (همگام‌سازی خودکار پل انبار)'];
        }
        return $schedules;
    }

    public function schedule_cron(): void {
        $s = $this->settings();
        if ($s['auto_queue_retry'] === 'yes' && !wp_next_scheduled(self::CRON_HOOK)) {
            wp_schedule_event(time() + 120, 'aryaman_bridge_5min', self::CRON_HOOK);
        }
        // همگام‌سازی خودکار محصولات: اگر روشن است، فقط با فاصلهٔ انتخابی زمان‌بندی شود
        if ($s['auto_sync'] === 'yes') {
            $next = wp_next_scheduled(self::SYNC_CRON);
            if (!$next) {
                wp_schedule_event(time() + 300, $s['auto_sync_interval'], self::SYNC_CRON);
            } elseif (wp_get_scheduled_event(self::SYNC_CRON)->interval !== (int) $this->interval_seconds($s['auto_sync_interval'])) {
                wp_unschedule_event($next, self::SYNC_CRON);
                wp_schedule_event(time() + 60, $s['auto_sync_interval'], self::SYNC_CRON);
            }
        }
    }

    private function interval_seconds(string $key): int {
        $map = ['aryaman_bridge_5min' => 300, 'aryaman_bridge_15min' => 900, 'hourly' => 3600];
        return $map[$key] ?? 900;
    }

    /* ------------------------------------------------------------
     * همگام‌سازی خودکار: همان موتور همگام‌سازی کامل، بدون ریدایرکت و با گزارش
     * ------------------------------------------------------------ */
    public function run_auto_sync(): void {
        $result = $this->perform_full_sync(true);
        if (is_array($result)) {
            $log = (array) get_option(self::AUTO_LOG_KEY, []);
            array_unshift($log, ['at' => current_time('mysql'), 'summary' => $result]);
            update_option(self::AUTO_LOG_KEY, array_slice($log, 0, 20), false);
            $this->log('info', 'auto-sync', 'همگام‌سازی خودکار: ' . wp_json_encode($result));
        }
    }

    /* ------------------------------------------------------------
     * هوک‌های ووکامرس: پرداخت → رزرو | لغو → آزادسازی
     * ------------------------------------------------------------ */
    public function on_order_paid($order_id): void {
        $settings = $this->settings();
        if ($settings['enabled'] !== 'yes') return;
        $order = wc_get_order($order_id);
        if (!$order) return;

        $items = [];
        foreach ($order->get_items() as $item) {
            foreach ($this->codes_for_product((int) $item->get_product_id()) as $code) {
                $items[] = ['item_code' => $code, 'qty' => (int) $item->get_quantity()];
            }
        }
        if (!$items) return;

        $this->enqueue('order_reserve', [
            'event'     => 'order_reserve',
            'wc_order'  => $order->get_order_number(),
            'quote_id'  => $order->get_meta('_aryaman_quote_id'),
            'items'     => $items,
            'paid_at'   => $order->get_date_paid() ? $order->get_date_paid()->date('c') : null,
        ]);
    }

    public function on_order_cancelled($order_id): void {
        $settings = $this->settings();
        if ($settings['enabled'] !== 'yes') return;
        $order = wc_get_order($order_id);
        if (!$order) return;

        $items = [];
        foreach ($order->get_items() as $item) {
            foreach ($this->codes_for_product((int) $item->get_product_id()) as $code) {
                $items[] = ['item_code' => $code, 'qty' => (int) $item->get_quantity()];
            }
        }
        if (!$items) return;

        $this->enqueue('order_release', [
            'event'       => 'order_release',
            'wc_order'    => $order->get_order_number(),
            'quote_id'    => $order->get_meta('_aryaman_quote_id'),
            'items'       => $items,
        ]);
    }

    private function item_code_for_product(int $productId): string {
        $code = get_post_meta($productId, '_aryaman_item_code', true);
        if ($code !== '') return (string) $code;
        $product = wc_get_product($productId);
        if ($product && $product->get_sku()) return $product->get_sku(); // نگاشت پیش‌فرض: SKU == item_code
        return '';
    }

    /* ------------------------------------------------------------
     * REST ورودی: اتوماسیون تغییر موجودی را به ووکامرس می‌فرستد
     *   POST /wp-json/aryaman-bridge/v1/stock-update
     *   POST /wp-json/aryaman-bridge/v1/sync-batch   (دستگاهی؛ چند قلم هم‌زمان)
     * هدرها: X-Aryaman-Timestamp / X-Aryaman-Signature (HMAC-SHA256 روی ts.body)
     * بدنه: {"event":"stock_update","items":[{"item_code":"BOB-…","qty":123,"available":120}]}
     * ------------------------------------------------------------ */
    public function routes(): void {
        register_rest_route(self::REST_NS, '/stock-update', [
            'methods'             => 'POST',
            'callback'            => [$this, 'rest_stock_update'],
            'permission_callback' => [$this, 'rest_verify'],
        ]);
        register_rest_route(self::REST_NS, '/sync-batch', [
            'methods'             => 'POST',
            'callback'            => [$this, 'rest_stock_update'],
            'permission_callback' => [$this, 'rest_verify'],
        ]);
    }

    public function rest_verify(WP_REST_Request $request) {
        $ts  = (string) $request->get_header('x-aryaman-timestamp');
        $sig = (string) $request->get_header('x-aryaman-signature');
        $eid = (string) $request->get_header('x-aryaman-event-id');
        if ($ts === '' || $sig === '' || $eid === '') {
            return new WP_Error('ary_bridge_auth', 'هدرهای امضا ناقص است', ['status' => 401]);
        }
        $body = (string) $request->get_body();
        if (!$this->verify($ts, $eid, $body, $sig)) {
            $this->log('warn', 'auth', 'امضای درخواست ورودی نامعتبر بود', ['event_id' => $eid]);
            return new WP_Error('ary_bridge_auth', 'امضا یا زمان درخواست نامعتبر است', ['status' => 403]);
        }
        return true;
    }

    /* کمینهٔ موجودی اجزا — قلب محصول ترکیبی */
    private function codes_for_product(int $productId): array {
        $list = get_post_meta($productId, '_aryaman_item_codes', true);
        if (is_array($list) && $list) return array_values(array_unique(array_map('strtoupper', array_map('trim', $list))));
        $one = strtoupper(trim((string) get_post_meta($productId, '_aryaman_item_code', true)));
        if ($one !== '') return [$one];
        $sku = strtoupper(trim((string) get_post_meta($productId, '_sku', true)));
        return $sku !== '' ? [$sku] : [];
    }

    private function fetch_catalog(array $codes): array {
        $settings = $this->settings();
        if (!$codes) return [];
        $quoted = implode(',', array_map(function ($c) { return '"' . rawurlencode($c) . '"'; }, $codes));
        $url = untrailingslashit($settings['supabase_url']) . '/rest/v1/v_app_inventory_catalog?select=item_code,available_for_sale_qty,effective_sale_price&item_code=in.(' . $quoted . ')';
        $res = wp_remote_get($url, ['timeout' => 20, 'headers' => [
            'apikey'        => $settings['service_role_key'],
            'Authorization' => 'Bearer ' . $settings['service_role_key'],
        ]]);
        if (is_wp_error($res) || (int) wp_remote_retrieve_response_code($res) !== 200) return [];
        $body = json_decode(wp_remote_retrieve_body($res), true);
        $out = [];
        foreach ((array) $body as $row) {
            $c = strtoupper(trim((string) ($row['item_code'] ?? '')));
            if ($c !== '') $out[$c] = ['qty' => max(0, (int) round((float) ($row['available_for_sale_qty'] ?? 0))), 'price' => (float) ($row['effective_sale_price'] ?? 0)];
        }
        return $out;
    }

    private function apply_bundle_stock(int $productId, array $catalog, array $codes): ?array {
        $min = null; $missing = []; $priceSum = 0.0;
        foreach ($codes as $c) {
            if (isset($catalog[$c])) {
                $min = $min === null ? $catalog[$c]['qty'] : min($min, $catalog[$c]['qty']);
                $priceSum += max(0.0, $catalog[$c]['price']);
            } else {
                $missing[] = $c;
            }
        }
        if ($min === null) return null; // هیچ جزئی در کاتالوگ نبود
        $product = wc_get_product($productId);
        if (!$product) return null;
        $low = $this->settings()['stock_status_low'];
        wc_update_product_stock($product, $min, 'set');
        $fresh = wc_get_product($productId);
        if ($fresh) {
            if ($min > 0) $fresh->set_stock_status('instock');
            else $fresh->set_stock_status($low === 'onbackorder' ? 'onbackorder' : 'outofstock');
            $priced = false;
            if ($this->settings()['sync_prices'] === 'yes' && $priceSum > 0 && !$fresh->is_type('variable')) {
                $storePrice = $priceSum / max(1, (int) ($this->settings()['price_divisor'] ?: 10));
                $fresh->set_regular_price((string) $storePrice);
                $fresh->set_price((string) $storePrice);
                $priced = true;
            }
            $fresh->save();
        }
        return ['qty' => $min, 'missing' => $missing, 'bundle' => count($codes) > 1, 'priced' => $priced, 'priceApplied' => $priceSum / max(1, (int) ($this->settings()['price_divisor'] ?: 10))];
    }

    public function rest_stock_update(WP_REST_Request $request) {
        $settings = $this->settings();
        if ($settings['enabled'] !== 'yes') {
            return new WP_Error('ary_bridge_off', 'پل انبار غیرفعال است', ['status' => 409]);
        }
        $body  = json_decode((string) $request->get_body(), true);
        $items = is_array($body['items'] ?? null) ? $body['items'] : [];
        if (!$items) return new WP_Error('ary_bridge_input', 'بدنهٔ درخواست فاقد اقلام است', ['status' => 400]);

        // همهٔ محصولاتی که هر یک از کدهای تغییرکرده جزء ترکیب‌شان است
        $affected = [];
        foreach ($items as $row) {
            $code = strtoupper(trim((string) ($row['item_code'] ?? '')));
            if ($code === '') continue;
            foreach ($this->product_ids_for_item_code($code) as $pid) $affected[(int) $pid] = true;
        }
        if (!$affected) return rest_ensure_response(['ok' => true, 'updated' => [['result' => 'not_mapped']]]);

        // یک کوئری برای همهٔ اجزای همهٔ محصولات متناظر؛ موجودی = کمینهٔ اجزا
        $allCodes = [];
        $map = [];
        foreach (array_keys($affected) as $pid) {
            $codes = $this->codes_for_product($pid);
            $map[$pid] = $codes;
            $allCodes = array_merge($allCodes, $codes);
        }
        $catalog = $this->fetch_catalog(array_values(array_unique($allCodes)));
        $updated = [];
        foreach ($map as $pid => $codes) {
            if (!$codes) continue;
            $result = $this->apply_bundle_stock((int) $pid, $catalog, $codes);
            if ($result === null) {
                $updated[] = ['product' => $pid, 'result' => 'catalog_missing', 'codes' => $codes];
                continue;
            }
            $updated[] = ['product' => $pid, 'result' => 'ok', 'qty' => $result['qty'], 'bundle' => $result['bundle'], 'missing_parts' => $result['missing']];
            $this->log('info', 'stock', "موجودی محصول {$pid} روی {$result['qty']} (کمینهٔ اجزا) به‌روزرسانی شد");
        }
        return rest_ensure_response(['ok' => true, 'updated' => $updated]);
    }

    /** همهٔ محصولاتی که این کد در ترکیب/نگاشت‌شان است (متاباکس ترکیبی، تک‌کد یا SKU) */
    private function product_ids_for_item_code(string $code): array {
        global $wpdb;
        $code = strtoupper(trim($code));
        if ($code === '') return [];
        $ids = [];
        $rows = $wpdb->get_col($wpdb->prepare(
            "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key = '_aryaman_item_codes' AND meta_value LIKE %s", '%' . $wpdb->esc_like('"' . $code . '"') . '%'));
        foreach ((array) $rows as $id) $ids[] = (int) $id;
        $rows = $wpdb->get_col($wpdb->prepare(
            "SELECT DISTINCT post_id FROM {$wpdb->postmeta} WHERE meta_key = '_aryaman_item_code' AND UPPER(TRIM(meta_value)) = %s LIMIT 50", $code));
        foreach ((array) $rows as $id) $ids[] = (int) $id;
        $rows = $wpdb->get_col($wpdb->prepare(
            "SELECT p.ID FROM {$wpdb->posts} p
             JOIN {$wpdb->postmeta} m ON m.post_id = p.ID AND m.meta_key = '_sku' AND UPPER(TRIM(m.meta_value)) = %s
             WHERE p.post_type IN ('product','product_variation') AND p.post_status IN ('publish','draft') LIMIT 50", $code));
        foreach ((array) $rows as $id) $ids[] = (int) $id;
        return array_values(array_unique($ids));
    }

    /* ------------------------------------------------------------
     * صفحهٔ مدیریت
     * ------------------------------------------------------------ */
    public function admin_menu(): void {
        $page = isset($_GET['tab']) ? sanitize_key(wp_unslash($_GET['tab'])) : 'settings';
        add_submenu_page(
            'woocommerce', 'پل انبار آریامن', 'پل انبار آریامن',
            self::CAP, 'aryaman-warehouse-bridge', [$this, 'render_admin']
        );
        $this->current_tab = $page;
    }

    public function admin_assets($hook): void {
        if (strpos($hook, 'aryaman-warehouse-bridge') === false) return;
        wp_add_inline_style('wp-admin', '.arybr-grid{display:grid;grid-template-columns:1fr 1fr;gap:14px;max-width:920px}.arybr-grid .full{grid-column:1/-1}.arybr-card{background:#fff;border:1px solid #dcdcde;border-radius:10px;padding:16px}.arybr-hint{color:#646970;font-size:12px;line-height:1.7;margin-top:4px}.arybr-status{display:inline-block;border-radius:999px;padding:4px 12px;font-weight:700}.arybr-status.ok{background:#e7f7ee;color:#1c7a44}.arybr-status.bad{background:#fdf0ef;color:#a04038}.arybr-code{background:#f0f0f1;padding:10px;border-radius:8px;font-family:monospace;direction:ltr;overflow:auto;white-space:pre-wrap;word-break:break-all;font-size:11px}.arybr-table{width:100%;border-collapse:collapse}.arybr-table th,.arybr-table td{border-bottom:1px solid #e2e4e7;padding:7px;text-align:right;font-size:12.5px}');
    }

    public function admin_init(): void {
        register_setting('aryaman_bridge', self::OPTION_KEY, [
            'type' => 'array',
            'sanitize_callback' => function ($raw) {
                $d = self::defaults();
                $in = is_array($raw) ? $raw : [];
                $old = (array) get_option(self::OPTION_KEY, []);
                $key = trim($in['service_role_key'] ?? '');
                if ($key === '') $key = (string) ($old['service_role_key'] ?? ''); // خالی = بدون تغییر
                return [
                    'supabase_url'     => untrailingslashit(esc_url_raw(trim($in['supabase_url'] ?? ''))),
                    'service_role_key' => $key,
                    'shared_secret'    => trim($in['shared_secret'] ?? ''),
                    'stock_endpoint'   => trim($in['stock_endpoint'] ?? '/functions/v1/warehouse-bridge'),
                    'sync_prices'      => isset($in['sync_prices']) ? 'yes' : 'no',
                    'price_divisor'    => max(1, (int) ($in['price_divisor'] ?? 10)),
                    'auto_sync'        => isset($in['auto_sync']) ? 'yes' : 'no',
                    'auto_sync_interval' => in_array(($in['auto_sync_interval'] ?? ''), ['aryaman_bridge_5min', 'aryaman_bridge_15min', 'hourly'], true) ? $in['auto_sync_interval'] : 'aryaman_bridge_15min',
                    'enabled'          => ($in['enabled'] ?? 'no') === 'yes' ? 'yes' : 'no',
                    'reserve_on'       => ($in['reserve_on'] ?? 'payment') === 'processing' ? 'processing' : 'payment',
                    'stock_status_low' => in_array($in['stock_status_low'] ?? 'outofstock', ['outofstock', 'onbackorder'], true) ? $in['stock_status_low'] : 'outofstock',
                    'auto_queue_retry' => ($in['auto_queue_retry'] ?? 'yes') === 'yes' ? 'yes' : 'no',
                    'max_attempts'     => max(1, min(20, (int) ($in['max_attempts'] ?? 5))),
                    'log_enabled'      => ($in['log_enabled'] ?? 'yes') === 'yes' ? 'yes' : 'no',
                ];
            },
        ]);
    }

    /**
     * کادر «کد قلم انبار» در ویرایش محصول — چون بسیاری از قالب‌ها فیلد SKU را پنهان می‌کنند،
     * نگاشت مستقیم با متای اختصاصی _aryaman_item_code (اولویت یک mapping) اینجا در دسترس است.
     */
    public function add_inventory_column(): void {
        if (!current_user_can(self::CAP)) return;
        foreach (['product', 'edit-product'] as $screen) {
            add_filter("manage_{$screen}_posts_columns", function ($columns) {
                $columns['aryaman_bridge_link'] = 'اتصال انبار';
                return $columns;
            });
            add_action("manage_{$screen}_posts_custom_column", function ($column, $postId) {
                if ($column !== 'aryaman_bridge_link') return;
                $codes = $this->codes_for_product($postId);
                if ($codes) {
                    $label = implode(' + ', array_slice($codes, 0, 3)) . (count($codes) > 3 ? ' …' : '');
                    echo '<span class="arybr-status ' . (count($codes) > 1 ? 'ok' : 'ok') . '" style="display:inline-block">' . (count($codes) > 1 ? 'ترکیب: ' : 'متصل ') . esc_html($label) . '</span>';
                } else echo '<span class="arybr-status bad" style="display:inline-block">متصل نیست</span>';
            }, 10, 2);
        }
    }

    public function search_products_by_item_code($query): void {
        if (!is_admin() || !function_exists('wc_get_product')) return;
        $type = (array) $query->get('post_type');
        if (!in_array('product', $type, true)) return;
        $term = (string) $query->get('s');
        if ($term === '' || !preg_match('/^[A-Za-z0-9_\-]{2,}$/', $term)) return;
        global $wpdb;
        $like = '%' . $wpdb->esc_like(strtoupper(trim($term))) . '%';
        $ids = $wpdb->get_col($wpdb->prepare(
            "SELECT DISTINCT post_id FROM {$wpdb->postmeta}
             WHERE (meta_key = '_aryaman_item_code' OR meta_key = '_sku') AND UPPER(TRIM(meta_value)) LIKE %s", $like));
        if ($ids) {
            $query->set('post__in', array_map('intval', $ids));
            $query->set('s', '');
        }
    }

    public function product_metabox(): void {
        add_meta_box('aryaman_bridge_item_code', 'پل انبار آریامن — کد قلم انبار', [$this, 'render_product_metabox'], 'product', 'side', 'default');
    }

    public function render_product_metabox($post): void {
        wp_nonce_field('aryaman_bridge_item_code', 'aryaman_bridge_item_code_nonce');
        $codes = $this->codes_for_product($post->ID);
        $sku = '';
        $product = wc_get_product($post->ID);
        if ($product && $product->get_sku()) $sku = $product->get_sku();
        ?>
        <p style="margin:0 0 6px">
            <label style="display:block;font-weight:600;margin-bottom:4px">کدهای قلم انبار — هر سطر یک کد</label>
            <textarea class="widefat ltr" dir="ltr" rows="<?php echo max(3, count($codes) + 1); ?>" name="aryaman_item_codes" placeholder="مثلاً:&#10;1015&#10;1016"><?php echo esc_textarea(implode("\n", $codes)); ?></textarea>
        </p>
        <p style="margin:0;font-size:11px;color:#646970;line-height:1.7">
            محصول ساده ← یک سطر. <b>محصول ترکیبی</b> (مثل «هسته EE25» = هسته + بوبین) ← چند سطر؛
            موجودی نمایش‌داده‌شده = <b>کمینه</b> اجزا و قیمت = جمع قیمت اجزا.
            پرداخت سفارش ← رزرو همهٔ اجزا در اتوماسیون.
            <?php if ($sku !== '') : ?>SKU فعلی: <code dir="ltr"><?php echo esc_html($sku); ?></code><?php endif; ?>
            <?php if ($codes) : ?><br>وضعیت: متصل به <code dir="ltr"><?php echo esc_html(implode(' + ', $codes)); ?></code><?php else : ?><br>وضعیت: بدون نگاشت (در همگام‌سازی بی‌اثر).<?php endif; ?>
        </p>
        <?php
    }

    public function save_product_metabox($postId): void {
        if (!isset($_POST['aryaman_bridge_item_code_nonce']) || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST['aryaman_bridge_item_code_nonce'])), 'aryaman_bridge_item_code')) return;
        if (defined('DOING_AUTOSAVE') && DOING_AUTOSAVE) return;
        if (!current_user_can('edit_post', $postId)) return;
        $raw = isset($_POST['aryaman_item_codes']) ? (string) wp_unslash($_POST['aryaman_item_codes']) : '';
        if ($raw === '' && isset($_POST['aryaman_item_code'])) $raw = (string) wp_unslash($_POST['aryaman_item_code']); // سازگاری فرم قدیمی
        $codes = [];
        foreach (preg_split('/[\r\n,]+/', $raw) as $line) {
            $c = strtoupper(trim(sanitize_text_field($line)));
            if ($c !== '') $codes[] = $c;
        }
        $codes = array_values(array_unique($codes));
        if (!$codes) {
            delete_post_meta($postId, '_aryaman_item_code');
            delete_post_meta($postId, '_aryaman_item_codes');
        } else {
            update_post_meta($postId, '_aryaman_item_codes', $codes);
            update_post_meta($postId, '_aryaman_item_code', $codes[0]); // سازگاری نسخه‌های قبل و ستون فهرست
        }
    }

    /** اجبار IPv4 فقط برای دامنه‌های supabase.co (بی‌اثر روی بقیهٔ سایت). */
    public function force_ipv4_for_supabase($handle, $parsed_args = [], $url = ''): void {
        if (!function_exists('curl_setopt')) return;
        if (stripos((string) $url, 'supabase.co') === false) return;
        if (defined('CURLOPT_IPRESOLVE') && defined('CURL_IPRESOLVE_V4')) {
            curl_setopt($handle, CURLOPT_IPRESOLVE, CURL_IPRESOLVE_V4);
        }
    }

    public function handle_connection_test(): void {
        if (!current_user_can(self::CAP)) wp_die('دسترسی مجاز نیست');
        check_admin_referer('aryaman_bridge_test');
        $settings = $this->settings();
        $url = untrailingslashit($settings['supabase_url']) . '/rest/v1/warehouse_items?select=item_code&limit=1';
        $res = wp_remote_get($url, [
            'timeout' => 15,
            'headers' => [
                'apikey'        => $settings['service_role_key'],
                'Authorization' => 'Bearer ' . $settings['service_role_key'],
            ],
        ]);
        $code = is_wp_error($res) ? 0 : (int) wp_remote_retrieve_response_code($res);
        if ($code === 200) {
            set_transient('aryaman_bridge_test_result', 'ok', 90);
        } else {
            $snippet = is_wp_error($res) ? $res->get_error_message() : substr(wp_strip_all_tags((string) wp_remote_retrieve_body($res)), 0, 160);
            $hint = ($code === 0 || stripos((string) $snippet, 'html') !== false || stripos((string) $snippet, '<!doctype') !== false) ? ' (آدرس Supabase به سایت می‌خورد نه پروژه — باید https://xxxx.supabase.co باشد)' : '';
            set_transient('aryaman_bridge_test_result', 'fail:' . $code . ' — ' . $snippet . $hint, 120);
        }
        wp_safe_redirect(admin_url('admin.php?page=aryaman-warehouse-bridge'));
        exit;
    }

    public function handle_full_sync(): void {
        if (!current_user_can(self::CAP)) wp_die('دسترسی مجاز نیست');
        check_admin_referer('aryaman_bridge_fullsync');
        $result = $this->perform_full_sync(false);
        if (is_string($result)) set_transient('aryaman_bridge_fullsync_result', $result, 120);
        wp_safe_redirect(admin_url('admin.php?page=aryaman-warehouse-bridge'));
        exit;
    }

    /**
     * موتور مشترک همگام‌سازی کامل (دکمهٔ دستی و کران خودکار).
     * خروجی: رشتهٔ «fail:…» یا آرایهٔ گزارش.
     */
    private function perform_full_sync(bool $auto): array {
        $settings = $this->settings();
        if ($settings['enabled'] !== 'yes') return ['error' => 'پل غیرفعال است'];
        $url = untrailingslashit($settings['supabase_url']) . '/rest/v1/v_app_inventory_catalog?select=item_code,item_name_fa,current_qty,available_for_sale_qty,effective_sale_price&order=item_code.asc';
        $res = wp_remote_get($url, [
            'timeout' => 30,
            'headers' => [
                'apikey'        => $settings['service_role_key'],
                'Authorization' => 'Bearer ' . $settings['service_role_key'],
                'Range-Count'   => 'exact',
            ],
        ]);
        $http = is_wp_error($res) ? 0 : (int) wp_remote_retrieve_response_code($res);
        $raw  = is_wp_error($res) ? wp_remote_retrieve_response_message($res) : wp_remote_retrieve_body($res);
        $body = is_wp_error($res) ? null : json_decode(wp_remote_retrieve_body($res), true);
        if (is_wp_error($res)) return ['error' => 'خطای شبکه: ' . $res->get_error_message()];
        if ($http !== 200)    return ['error' => 'HTTP ' . $http . ' — ' . substr(wp_strip_all_tags((string) $raw), 0, 180)];
        if (!is_array($body) || (isset($body[0]) && !is_array($body[0]))) return ['error' => 'پاسخ JSON فهرست کالا نبود — ' . substr(wp_strip_all_tags((string) $raw), 0, 180)];

        $catalog = [];
        foreach ($body as $row) {
            if (!is_array($row)) continue;
            $code = strtoupper(trim((string) ($row['item_code'] ?? '')));
            if ($code === '') continue;
            $catalog[$code] = ['qty' => max(0, (int) round((float) ($row['available_for_sale_qty'] ?? 0))), 'price' => (float) ($row['effective_sale_price'] ?? 0)];
        }
        $productIds = get_posts(['post_type' => ['product', 'product_variation'], 'post_status' => ['publish', 'draft', 'pending'], 'numberposts' => -1, 'fields' => 'ids']);
        $synced = 0; $bundles = 0; $prices = 0; $changed = 0; $incomplete = []; $unmappedProducts = 0;
        foreach ($productIds as $pid) {
            $codes = $this->codes_for_product((int) $pid);
            if (!$codes) { $unmappedProducts++; continue; }
            $before = (int) round((float) wc_get_product($pid) ? (float) wc_get_product($pid)->get_stock_quantity('edit') : 0);
            $beforePrice = ($p = wc_get_product($pid)) ? (float) $p->get_price('edit') : 0.0;
            $result = $this->apply_bundle_stock((int) $pid, $catalog, $codes);
            if ($result === null) { $incomplete[] = implode('+', $codes); continue; }
            $synced++;
            if ($result['bundle']) $bundles++;
            if ($result['priced']) $prices++;
            if ($result['qty'] !== $before || ($result['priced'] && abs($result['priceApplied'] - $beforePrice) > 0.0001)) $changed++;
        }
        return [
            'mode'       => $auto ? 'auto' : 'manual',
            'catalog'    => count($body),
            'products'   => count($productIds),
            'ok'         => $synced,
            'bundles'    => $bundles,
            'price'      => $prices,
            'changed'    => $changed,
            'unmapped'   => $unmappedProducts,
            'incomplete' => count($incomplete),
            'codes'      => array_slice($incomplete, 0, 12),
            'at'         => current_time('mysql'),
        ];
    }

    public function handle_regenerate_secret(): void {
        if (!current_user_can(self::CAP)) wp_die('دسترسی مجاز نیست');
        check_admin_referer('aryaman_bridge_regenerate');
        update_option(self::SECRET_KEY, wp_generate_password(48, false, false));
        set_transient('aryaman_bridge_secret_regenerated', 'yes', 90);
        wp_safe_redirect(admin_url('admin.php?page=aryaman-warehouse-bridge'));
        exit;
    }

    public function render_admin(): void {
        if (!current_user_can(self::CAP)) return;
        $s = $this->settings();
        $tab = isset($_GET['tab']) ? sanitize_key(wp_unslash($_GET['tab'])) : 'settings';
        $base = admin_url('admin.php?page=aryaman-warehouse-bridge');
        echo '<div class="wrap"><h1>پل انبار آریامن <span class="arybr-status ' . ($s['enabled'] === 'yes' ? 'ok' : 'bad') . '">' . ($s['enabled'] === 'yes' ? 'فعال' : 'غیرفعال') . '</span></h1>';
        echo '<nav class="nav-tab-wrapper">';
        echo '<a href="' . esc_url($base . '&tab=settings') . '" class="nav-tab ' . ($tab === 'settings' ? 'nav-tab-active' : '') . '">تنظیمات و ابزارها</a>';
        echo '<a href="' . esc_url($base . '&tab=products') . '" class="nav-tab ' . ($tab === 'products' ? 'nav-tab-active' : '') . '">وضعیت محصولات</a>';
        echo '</nav>';
        if ($tab === 'products') { $this->render_products_tab(); return; }
        // ادامه: صفحهٔ تنظیمات (بدون h1 تکراری)
        ob_start();
        $test = get_transient('aryaman_bridge_test_result');
        $full = get_transient('aryaman_bridge_fullsync_result');
        $secret = $this->secret();
        global $wpdb;
        $queueStats = $wpdb->get_row("SELECT
            SUM(status='pending') AS pending,
            SUM(status='failed')  AS failed,
            SUM(status='done')    AS done
            FROM {$wpdb->prefix}aryaman_bridge_queue", ARRAY_A);
        $logs = $wpdb->get_results("SELECT * FROM {$wpdb->prefix}aryaman_bridge_logs ORDER BY id DESC LIMIT 25", ARRAY_A);
        $serviceMasked = $s['service_role_key'] ? substr($s['service_role_key'], 0, 10) . '…' . substr($s['service_role_key'], -4) : '';
        ?>
        <div class="wrap" dir="rtl">
        <p class="arybr-hint">همگام‌سازی انبار اتوماسیون (Supabase) با فروشگاه ووکامرس: پرداخت → رزرو، پایان تولید → کسر (از سمت اتوماسیون به ووکامرس)، لغو → آزادسازی.</p>

        <?php if ($test === 'ok') echo '<div class="notice notice-success"><p>اتصال به اتوماسیون موفق بود ✓</p></div>'; ?>
        <?php if (is_string($test) && strpos($test, 'fail') === 0) echo '<div class="notice notice-error"><p>اتصال ناموفق (کد ' . esc_html($test) . ') — URL و کلید service_role را بررسی کنید.</p></div>'; ?>
        <?php if (is_string($full) && strpos($full, 'ok') === 0) echo '<div class="notice notice-success"><p>همگام‌سازی کامل انجام شد: ' . esc_html(substr($full, 3)) . ' قلم به‌روزرسانی شد.</p></div>'; ?>
        <?php
if (is_string($full) && strpos($full, 'fail:') === 0) echo '<div class="notice notice-error"><p><b>همگام‌سازی ناموفق:</b> ' . esc_html(substr($full, 5)) . '</p></div>';
elseif (is_string($full)) {
    $parts = explode('|', $full); $kv = [];
    foreach ($parts as $p) { $x = explode(':', $p, 2); $kv[$x[0]] = $x[1] ?? ''; }
    echo '<div class="notice notice-success"><p><b>گزارش آخرین همگام‌سازی:</b> فهرست انبار: ' . esc_html($kv['catalog'] ?? '0') . ' · محصول به‌روزرسانی: ' . esc_html($kv['ok'] ?? '0') . ' · ترکیبی: ' . esc_html($kv['bundles'] ?? '0') . ' · قیمت به‌روزرسانی: ' . esc_html($kv['price'] ?? '0') . ' · ترکیب ناقص: ' . esc_html($kv['incomplete'] ?? '0') . (!empty($kv['codes']) ? ' — کدهای ناقص/بی‌تطابق: <code dir="ltr">' . esc_html($kv['codes']) . '</code>' : '') . '</p></div>';
}
$autoLog = (array) get_option(self::AUTO_LOG_KEY, []);
if ($autoLog) {
    echo '<div class="arybr-card full"><h2>گزارش همگام‌سازی‌های خودکار (آخرین ' . count($autoLog) . ' دور)</h2><table class="arybr-table"><thead><tr><th>زمان</th><th>محصول به‌روز</th><th>تغییر کرده</th><th>ترکیبی</th><th>قیمت</th><th>ناقص/بی‌تطابق</th></tr></thead><tbody>';
    foreach ($autoLog as $run) {
        $r = (array) $run; $d = is_array($r['summary'] ?? null) ? $r['summary'] : [];
        echo '<tr><td>' . esc_html($r['at'] ?? '') . '</td><td>' . (int) ($d['ok'] ?? 0) . '</td><td>' . (int) ($d['changed'] ?? 0) . '</td><td>' . (int) ($d['bundles'] ?? 0) . '</td><td>' . (int) ($d['price'] ?? 0) . '</td><td>' . (int) ($d['incomplete'] ?? 0) . (!empty($d['codes']) ? ' <code dir="ltr">' . esc_html(implode(',', $d['codes'])) . '</code>' : '') . '</td></tr>';
    }
    echo '</tbody></table><p class="arybr-hint">همگام‌سازی خودکار هر دور همهٔ محصولات نگاشت‌شده را با کمینهٔ اجزا و جمع قیمت به‌روز می‌کند؛ «تغییر کرده» = محصولاتی که در این دور موجودی یا قیمت‌شان واقعاً عوض شد.</p></div>';
}
?>

        <form method="post" action="options.php">
        <?php settings_fields('aryaman_bridge'); ?>
        <div class="arybr-grid">
            <div class="arybr-card full">
                <h2>اتصال به اتوماسیون</h2>
                <table class="form-table">
                    <tr><th>فعال‌سازی پل</th><td><select name="<?php echo self::OPTION_KEY; ?>[enabled]">
                        <option value="yes" <?php selected($s['enabled'], 'yes'); ?>>فعال</option>
                        <option value="no" <?php selected($s['enabled'], 'no'); ?>>غیرفعال</option>
                    </select></td></tr>
                    <tr><th>آدرس Supabase</th><td><input class="regular-text ltr" type="url" name="<?php echo self::OPTION_KEY; ?>[supabase_url]" value="<?php echo esc_attr($s['supabase_url']); ?>" placeholder="https://xxxx.supabase.co">
                        <p class="arybr-hint">بدون اسلش انتهایی.</p></td></tr>
                    <tr><th>کلید service_role</th><td><input class="regular-text ltr" type="password" name="<?php echo self::OPTION_KEY; ?>[service_role_key]" value="" placeholder="<?php echo $serviceMasked ? esc_attr($serviceMasked) : 'sb_secret_…'; ?>" autocomplete="new-password">
                        <p class="arybr-hint">فقط سمت سرور استفاده می‌شود و هرگز به مرورگر فرستاده نمی‌شود. برای تغییر دوباره تایپ کنید؛ خالی بماند بدون تغییر می‌ماند.</p></td></tr>
                    <tr><th>همگام‌سازی قیمت فروش</th><td><label><input type="checkbox" name="<?php echo self::OPTION_KEY; ?>[sync_prices]" <?php checked($s['sync_prices'], 'yes'); ?>> قیمت فروش از انبار (effective_sale_price)</label><p class="arybr-hint">قیمت انبار ریالی است؛ با «نرخ تبدیل» به واحد فروشگاه تبدیل می‌شود (۱۰ = تومان). صفرِ انبار قیمت را تغییر نمی‌دهد.</p></td></tr>
                    <tr><th>نرخ تبدیل قیمت</th><td><input class="small-text" type="number" min="1" step="1" name="<?php echo self::OPTION_KEY; ?>[price_divisor]" value="<?php echo esc_attr($s['price_divisor']); ?>"> <span class="arybr-hint">تقسیم ریال بر این عدد (۱۰ = تومان)</span></td></tr>
                    <tr><th>مسیر تابع انبار</th><td><input class="regular-text ltr" type="text" name="<?php echo self::OPTION_KEY; ?>[stock_endpoint]" value="<?php echo esc_attr($s['stock_endpoint']); ?>">
                        <p class="arybr-hint">مسیر Edge Function سمت اتوماسیون که رویدادهای رزرو/آزادسازی را می‌پذیرد.</p></td></tr>
                    <tr><th>راز مشترک HMAC</th><td><input class="regular-text ltr" type="text" name="<?php echo self::OPTION_KEY; ?>[shared_secret]" value="" placeholder="همان WORDPRESS_SHARED_SECRET اتوماسیون" autocomplete="off">
                        <p class="arybr-hint">اگر خالی بماند، راز داخلی زیر استفاده می‌شود (دو راز باید با تنظیمات اتوماسیون یکی باشد).<br>
                        <span class="arybr-code"><?php echo esc_html($secret); ?></span>
                        <a class="button" href="<?php echo wp_nonce_url(admin_url('admin-post.php?action=aryaman_bridge_regenerate_secret'), 'aryaman_bridge_regenerate'); ?>">تولید راز جدید</a></p></td></tr>
                </table>
            </div>

            <div class="arybr-card">
                <h2>رفتار همگام‌سازی</h2>
                <table class="form-table">
                    <tr><th>رزرو هنگام</th><td><select name="<?php echo self::OPTION_KEY; ?>[reserve_on]">
                        <option value="payment" <?php selected($s['reserve_on'], 'payment'); ?>>پرداخت موفق (payment_complete)</option>
                        <option value="processing" <?php selected($s['reserve_on'], 'processing'); ?>>ورود به وضعیت در حال پردازش</option>
                    </select></td></tr>
                    <tr><th>وضعیت وقتی موجودی صفر است</th><td><select name="<?php echo self::OPTION_KEY; ?>[stock_status_low]">
                        <option value="outofstock" <?php selected($s['stock_status_low'], 'outofstock'); ?>>ناموجود</option>
                        <option value="onbackorder" <?php selected($s['stock_status_low'], 'onbackorder'); ?>>پیش‌خرید</option>
                    </select></td></tr>
                    <tr><th>همگام‌سازی خودکار محصولات</th><td><label><input type="checkbox" name="<?php echo self::OPTION_KEY; ?>[auto_sync]" <?php checked($s['auto_sync'], 'yes'); ?>> روشن — بدون دکمه، خودش همهٔ محصولات را با انبار هم‌قیمت و هم‌موجودی نگه می‌دارد</label></td></tr>
                    <tr><th>فاصلهٔ همگام‌سازی خودکار</th><td><select name="<?php echo self::OPTION_KEY; ?>[auto_sync_interval]">
                        <option value="aryaman_bridge_5min" <?php selected($s['auto_sync_interval'], 'aryaman_bridge_5min'); ?>>هر ۵ دقیقه</option>
                        <option value="aryaman_bridge_15min" <?php selected($s['auto_sync_interval'], 'aryaman_bridge_15min'); ?>>هر ۱۵ دقیقه</option>
                        <option value="hourly" <?php selected($s['auto_sync_interval'], 'hourly'); ?>>هر ساعت</option>
                    </select><p class="arybr-hint">تعداد آپدیت‌شده‌ها در پایان هر دور، در همین صفحه (گزارش خودکار) و در تب «وضعیت محصولات» نوشته می‌شود.</p></td></tr>
                    <tr><th>تلاش مجدد خودکار صف</th><td><select name="<?php echo self::OPTION_KEY; ?>[auto_queue_retry]">
                        <option value="yes" <?php selected($s['auto_queue_retry'], 'yes'); ?>>بله (cron هر ۵ دقیقه، backoff نمایی)</option>
                        <option value="no" <?php selected($s['auto_queue_retry'], 'no'); ?>>خیر</option>
                    </select></td></tr>
                    <tr><th>حداکثر تلاش هر رویداد</th><td><input type="number" min="1" max="20" name="<?php echo self::OPTION_KEY; ?>[max_attempts]" value="<?php echo esc_attr($s['max_attempts']); ?>"></td></tr>
                    <tr><th>ثبت لاگ</th><td><select name="<?php echo self::OPTION_KEY; ?>[log_enabled]">
                        <option value="yes" <?php selected($s['log_enabled'], 'yes'); ?>>بله</option>
                        <option value="no" <?php selected($s['log_enabled'], 'no'); ?>>خیر</option>
                    </select></td></tr>
                </table>
                <?php submit_button('ذخیرهٔ تنظیمات'); ?>
            </div>

            <div class="arybr-card">
                <h2>نگاشت محصولات</h2>
                <p class="arybr-hint">هر محصول ووکامرس با یکی از دو روش به قلم انبار وصل می‌شود:
                ۱) فیلد اختصاصی <code>_aryaman_item_code</code> ۲) برابر بودن SKU با کد قلم انبار.
                کدهای انبار را عیناً از اتوماسیون بگیرید (مثلاً <code>BOB-PQ3230-V66</code> یا <code>TAPE-MYLAR-W12</code>).</p>
            </div>

            <div class="arybr-card">
                <h2>ابزارها</h2>
                <p><a class="button button-primary" href="<?php echo wp_nonce_url(admin_url('admin-post.php?action=aryaman_bridge_test'), 'aryaman_bridge_test'); ?>">تست اتصال به اتوماسیون</a>
                <a class="button" href="<?php echo wp_nonce_url(admin_url('admin-post.php?action=aryaman_bridge_fullsync'), 'aryaman_bridge_fullsync'); ?>">همگام‌سازی کامل موجودی</a></p>
                <p class="arybr-hint">صف: <?php echo (int) $queueStats['pending']; ?> در انتظار · <?php echo (int) $queueStats['failed']; ?> شکست‌خورده · <?php echo (int) $queueStats['done']; ?> ارسال‌شده.</p>
            </div>

            <div class="arybr-card full">
                <h2>قرارداد endpoints (برای سمت اتوماسیون)</h2>
                <p class="arybr-hint">ورودی از اتوماسیون — امضای HMAC-SHA256 روی <code>timestamp + '.' + eventId + '.' + body</code> با راز مشترک (هم‌الگوریتم calculator-api):</p>
                <div class="arybr-code">POST <?php echo esc_html(rest_url(self::REST_NS . '/stock-update')); ?>
POST <?php echo esc_html(rest_url(self::REST_NS . '/sync-batch')); ?>
Headers: X-Aryaman-Timestamp / X-Aryaman-Event-Id / X-Aryaman-Signature
Body: {"event":"stock_update","items":[{"item_code":"BOB-PQ3230-V66","qty":450,"available":447}]}</div>
                <p class="arybr-hint">خروجی به اتوماسیون — از سمت ووکامرس با همان هدرها:</p>
                <div class="arybr-code">event: order_reserve  → { wc_order, quote_id, items:[{item_code, qty}] }   (پرداخت = رزرو)
event: order_release  → { wc_order, quote_id, items:[{item_code, qty}] }   (لغو/برگشت = آزادسازی)</div>
            </div>

            <div class="arybr-card full">
                <h2>آخرین لاگ‌ها</h2>
                <table class="arybr-table"><thead><tr><th>زمان</th><th>سطح</th><th>زمینه</th><th>پیام</th></tr></thead><tbody>
                <?php foreach ((array) $logs as $row) : ?>
                    <tr><td><?php echo esc_html($row['created_at']); ?></td>
                    <td><?php echo esc_html($row['level']); ?></td>
                    <td><?php echo esc_html($row['context']); ?></td>
                    <td><?php echo esc_html($row['message']); ?></td></tr>
                <?php endforeach; if (!$logs) echo '<tr><td colspan="4">لاگی ثبت نشده است.</td></tr>'; ?>
                </tbody></table>
            </div>
        </div>
        </form>
        </div>
        <?php
        $body = ob_get_clean();
        echo $body;
        echo '</div>';
    }

    /** تب «وضعیت محصولات»: جدول همهٔ محصولات با کدها، موجودی انبار، کمینهٔ ترکیب و وضعیت */
    private function render_products_tab(): void {
        $settings = $this->settings();
        $catalog = [];
        $fetchOk = false;
        $url = untrailingslashit($settings['supabase_url']) . '/rest/v1/v_app_inventory_catalog?select=item_code,item_name_fa,available_for_sale_qty,effective_sale_price&order=item_code.asc';
        $res = wp_remote_get($url, ['timeout' => 25, 'headers' => [
            'apikey'        => $settings['service_role_key'],
            'Authorization' => 'Bearer ' . $settings['service_role_key'],
        ]]);
        $body = (!is_wp_error($res) && (int) wp_remote_retrieve_response_code($res) === 200) ? json_decode(wp_remote_retrieve_body($res), true) : null;
        if (is_array($body)) {
            $fetchOk = true;
            foreach ($body as $row) {
                if (!is_array($row)) continue;
                $c = strtoupper(trim((string) ($row['item_code'] ?? '')));
                if ($c !== '') $catalog[$c] = ['name' => (string) ($row['item_name_fa'] ?? ''), 'qty' => max(0, (int) round((float) ($row['available_for_sale_qty'] ?? 0))), 'price' => (float) ($row['effective_sale_price'] ?? 0)];
            }
        }
        $productIds = get_posts(['post_type' => ['product', 'product_variation'], 'post_status' => ['publish', 'draft', 'pending', 'private'], 'numberposts' => -1, 'fields' => 'ids']);
        $counts = ['synced' => 0, 'bundle' => 0, 'incomplete' => 0, 'unmapped' => 0];
        echo '<div class="wrap">';
        if (!$fetchOk) echo '<div class="notice notice-error"><p>فهرست انبار خوانده نشد — تنظیمات اتصال را در تب «تنظیمات و ابزارها» چک کنید.</p></div>';
        echo '<table class="widefat striped"><thead><tr><th>محصول</th><th>کدهای قلم انبار</th><th>موجودی انبار اجزا</th><th>موجودی سایت (کمینه)</th><th>وضعیت هماهنگی</th></tr></thead><tbody>';
        foreach ($productIds as $pid) {
            $product = wc_get_product($pid);
            if (!$product) continue;
            $codes = $this->codes_for_product((int) $pid);
            $editLink = get_edit_post_link($pid);
            $title = esc_html($product->get_name());
            $row = '<tr><td><a href="' . esc_url($editLink) . '">' . $title . '</a> <small style="color:#646970">#' . (int) $pid . '</small></td>';
            if (!$codes) {
                $counts['unmapped']++;
                echo $row . '<td>—</td><td>—</td><td>' . esc_html((string) $product->get_stock_quantity()) . '</td><td><span class="arybr-status bad">بدون نگاشت</span></td></tr>';
                continue;
            }
            $qtyCells = []; $min = null; $missing = [];
            foreach ($codes as $c) {
                if (isset($catalog[$c])) { $qtyCells[] = esc_html($c) . ': ' . (int) $catalog[$c]['qty']; $min = $min === null ? $catalog[$c]['qty'] : min($min, $catalog[$c]['qty']); }
                else { $qtyCells[] = '<b style="color:#a04038">' . esc_html($c) . ': در انبار نیست</b>'; $missing[] = $c; }
            }
            $siteQty = (int) $product->get_stock_quantity();
            if ($min === null) { $counts['incomplete']++; $status = '<span class="arybr-status bad">ترکیب ناقص</span>'; }
            elseif ($missing) { $counts['incomplete']++; $status = '<span class="arybr-status bad">ناقص — جزء غایب: ' . esc_html(implode('، ', $missing)) . '</span>'; }
            elseif ($siteQty === $min) { $counts['synced']++; $status = '<span class="arybr-status ok">هماهنگ (' . $min . ')</span>'; }
            else { $status = '<span class="arybr-status" style="background:#fff8e7;color:#765617">ناهماهنگ — سینک لازم (' . $siteQty . ' → ' . $min . ')</span>'; }
            if (count($codes) > 1) $counts['bundle']++;
            echo $row . '<td dir="ltr" style="text-align:right">' . esc_html(implode(' + ', $codes)) . '</td><td>' . implode('<br>', $qtyCells) . '</td><td>' . $siteQty . '</td><td>' . $status . '</td></tr>';
        }
        echo '</tbody></table>';
        echo '<p class="arybr-hint">خلاصه: هماهنگ: ' . (int) $counts['synced'] . ' · ترکیبی: ' . (int) $counts['bundle'] . ' · ناقص: ' . (int) $counts['incomplete'] . ' · بدون نگاشت: ' . (int) $counts['unmapped'] . ' — جمع محصولات: ' . count($productIds) . '</p>';
        echo '</div>';
    }
}

AryamanWarehouseBridge::instance();
