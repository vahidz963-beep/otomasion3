<?php
if (!defined('ABSPATH')) exit;

/**
 * دیتاشیت محصولات (PDF) — نسخهٔ ۱.۲.۰
 *
 * هر محصول می‌تواند چند فایل دیتاشیت داشته باشد. متن دکمه از دو بخش ساخته می‌شود:
 *   «نام متغیر محصول» + «واژهٔ ثابت تنظیمات»   ← مثل:  ee25.20 datasheet
 * واژهٔ ثابت یک‌بار در تنظیمات افزونه تعیین می‌شود و در همهٔ محصولات یکسان است.
 *
 * جایگاه نمایش: زیر خلاصهٔ کوتاه محصول و بالای «در انبار» / جدول قیمت پلکانی.
 * کل دکمه (لوگو + متن) یک لینک است و در تب جدید باز می‌شود.
 *
 * متا:
 *   _aryaman_datasheets  => JSON: [{ "id": 12, "url": "", "label": "" }, ...]
 *   (سازگاری عقب‌رو: _aryaman_datasheet_id و _aryaman_datasheet_url همچنان خوانده می‌شوند)
 */
class ATP_Datasheet {

    const META_ITEMS   = '_aryaman_datasheets';
    const LEGACY_ID    = '_aryaman_datasheet_id';
    const LEGACY_URL   = '_aryaman_datasheet_url';
    const LEGACY_TITLE = '_aryaman_datasheet_title';
    const NONCE        = 'aryaman_datasheet_nonce';

    const OPTION_LOGO  = 'aryaman_datasheet_logo_id';
    const OPTION_WORD  = 'aryaman_datasheet_word';        // واژهٔ ثابت، مثل datasheet
    const OPTION_SOURCE= 'aryaman_datasheet_name_source'; // sku | name

    private static $printed = false;

    public static function init() {
        add_action('admin_init', [__CLASS__, 'register_options']);
        add_action('add_meta_boxes', [__CLASS__, 'metabox']);
        add_action('save_post_product', [__CLASS__, 'save'], 10, 2);
        add_action('admin_enqueue_scripts', [__CLASS__, 'admin_assets']);

        // هیچ فیلتری روی متن توضیح محصول ثبت نمی‌شود (تجربهٔ ۱.۲.۳ نشان داد این کار
        // می‌تواند متن توضیح را پاک کند). جایگاه با اکشن‌های امن انجام می‌شود و
        // در قالب‌های متفاوت با یک محافظ کوچک سمت مرورگر تثبیت می‌گردد.
        // ✅ جایگاه اصلی: خروجی «خط موجودی». در همهٔ قالب‌ها (از جمله وودمارت که
        // قلاب خلاصهٔ محصول را اجرا نمی‌کند) این قلاب همان «۳۸ در انبار» است، پس دکمه
        // همیشه دقیقاً وسط توضیح کوتاه و موجودی می‌نشیند.
        add_filter('woocommerce_get_stock_html', [__CLASS__, 'after_stock_html'], 10, 2);
        // پشتیبان‌ها: اگر قالب خط موجودی را نمایش ندهد
        add_action('woocommerce_single_product_summary', [__CLASS__, 'render'], 15);
        add_action('woocommerce_product_meta_start', [__CLASS__, 'render_fallback'], 1);
        add_action('woocommerce_after_single_product_summary', [__CLASS__, 'render_fallback'], 5);
        add_action('wp_enqueue_scripts', [__CLASS__, 'front_assets'], 30);
    }

    /* =============================================================
     * تنظیمات
     * =========================================================== */
    public static function register_options() {
        register_setting('atp_settings_group', self::OPTION_LOGO, ['type' => 'integer', 'sanitize_callback' => 'absint', 'default' => 0]);
        register_setting('atp_settings_group', self::OPTION_WORD, [
            'type' => 'string',
            'sanitize_callback' => function ($v) { $v = sanitize_text_field((string) $v); return $v === '' ? 'datasheet' : $v; },
            'default' => 'datasheet',
        ]);
        register_setting('atp_settings_group', self::OPTION_SOURCE, [
            'type' => 'string',
            'sanitize_callback' => function ($v) { return in_array($v, ['sku', 'name'], true) ? $v : 'sku'; },
            'default' => 'sku',
        ]);
    }

    public static function fixed_word() {
        $word = (string) get_option(self::OPTION_WORD, '');
        return $word !== '' ? $word : 'datasheet';
    }

    /** نام متغیر محصول: کد SKU یا نام محصول، بر اساس تنظیمات. */
    public static function product_variable_name($product_id) {
        $source = (string) get_option(self::OPTION_SOURCE, 'sku');
        $product = function_exists('wc_get_product') ? wc_get_product($product_id) : null;
        if (!$product) return '';
        if ($source === 'sku') {
            $sku = (string) $product->get_sku();
            if ($sku !== '') return $sku;
        }
        return (string) $product->get_name();
    }

    /* =============================================================
     * خواندن فایل‌ها
     * =========================================================== */
    /** @return array<int,array{url:string,label:string}> */
    public static function items($product_id) {
        $rows = [];
        $raw  = (string) get_post_meta($product_id, self::META_ITEMS, true);
        if ($raw !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) {
                foreach ($decoded as $row) {
                    if (!is_array($row)) continue;
                    $id    = isset($row['id']) ? absint($row['id']) : 0;
                    $url   = isset($row['url']) ? (string) $row['url'] : '';
                    $label = isset($row['label']) ? sanitize_text_field((string) $row['label']) : '';
                    // فایل آپلودشده اولویت دارد؛ نشانی دستی فقط پشتیبان است.
                    if ($id) {
                        $file = (string) wp_get_attachment_url($id);
                        if ($file !== '') $url = $file;
                    }
                    if ($url === '') continue;
                    $rows[] = ['url' => $url, 'label' => $label];
                }
            }
        }
        if ($rows) return $rows;

        // سازگاری عقب‌رو با نسخهٔ تک‌فایلی 1.1.x
        $legacyUrl = (string) get_post_meta($product_id, self::LEGACY_URL, true);
        if ($legacyUrl === '') {
            $legacyId = (int) get_post_meta($product_id, self::LEGACY_ID, true);
            if ($legacyId) $legacyUrl = (string) wp_get_attachment_url($legacyId);
        }
        if ($legacyUrl !== '') {
            $rows[] = ['url' => $legacyUrl, 'label' => ''];
        }
        return $rows;
    }

    public static function logo_url() {
        $id = (int) get_option(self::OPTION_LOGO, 0);
        if ($id) {
            $url = wp_get_attachment_image_url($id, 'thumbnail');
            if ($url) return $url;
        }
        return '';
    }

    /* =============================================================
     * پیشخوان: باکس چندفایلی
     * =========================================================== */
    public static function metabox() {
        add_meta_box('atp_datasheet_box', __('دیتاشیت محصول (PDF)', 'aryaman-tiered-pricing'), [__CLASS__, 'metabox_html'], 'product', 'side', 'default');
    }

    public static function metabox_html($post) {
        wp_nonce_field(self::NONCE, self::NONCE);
        $rows = [];
        $raw  = (string) get_post_meta($post->ID, self::META_ITEMS, true);
        if ($raw !== '') {
            $decoded = json_decode($raw, true);
            if (is_array($decoded)) $rows = $decoded;
        }
        if (!$rows) {
            $legacyUrl = (string) get_post_meta($post->ID, self::LEGACY_URL, true);
            $legacyId  = (int) get_post_meta($post->ID, self::LEGACY_ID, true);
            if ($legacyUrl === '' && $legacyId) $legacyUrl = (string) wp_get_attachment_url($legacyId);
            if ($legacyUrl !== '') $rows = [['id' => $legacyId, 'url' => $legacyUrl, 'label' => '']];
        }
        $word = self::fixed_word();
        ?>
        <p style="margin-top:0;color:#50575e">
            متن دکمه: <strong>«نام محصول» + «<?php echo esc_html($word); ?>»</strong><br>
            <span style="font-size:11px">واژهٔ ثابت را در تنظیمات افزونه تغییر دهید.</span>
        </p>
        <div id="aryaman-ds-rows">
            <?php if (!$rows): ?>
                <p class="aryaman-ds-empty" style="color:#a5453f">هنوز فایلی اضافه نشده است.</p>
            <?php endif; ?>
            <?php foreach ($rows as $i => $row):
                $id    = isset($row['id']) ? absint($row['id']) : 0;
                $url   = isset($row['url']) ? (string) $row['url'] : '';
                $label = isset($row['label']) ? (string) $row['label'] : '';
                if ($url === '' && $id) $url = (string) wp_get_attachment_url($id);
                ?>
                <div class="aryaman-ds-row" style="border:1px solid #dcdcde;border-radius:6px;padding:8px;margin-bottom:8px;background:#fff">
                    <input type="hidden" class="aryaman-ds-id" name="<?php echo esc_attr(self::META_ITEMS); ?>[<?php echo (int) $i; ?>][id]" value="<?php echo esc_attr((string) $id); ?>">
                    <input type="hidden" class="aryaman-ds-url" name="<?php echo esc_attr(self::META_ITEMS); ?>[<?php echo (int) $i; ?>][url]" value="<?php echo esc_attr($url); ?>">
                    <div class="aryaman-ds-file" style="font-size:12px;margin-bottom:6px;word-break:break-all">
                        <?php if ($url): ?>
                            <a href="<?php echo esc_url($url); ?>" target="_blank" rel="noopener"><?php echo esc_html(basename((string) parse_url($url, PHP_URL_PATH))); ?></a>
                        <?php else: ?>
                            <span style="color:#a5453f">بدون فایل</span>
                        <?php endif; ?>
                    </div>
                    <input type="text" class="aryaman-ds-label widefat" name="<?php echo esc_attr(self::META_ITEMS); ?>[<?php echo (int) $i; ?>][label]" value="<?php echo esc_attr($label); ?>" placeholder="نام متغیر (خالی = نام/SKU محصول)">
                    <p style="margin:6px 0 0;display:flex;gap:6px">
                        <button type="button" class="button button-small aryaman-ds-pick">انتخاب PDF</button>
                        <button type="button" class="button-link aryaman-ds-remove" style="color:#a5453f">حذف</button>
                    </p>
                </div>
            <?php endforeach; ?>
        </div>
        <p><button type="button" class="button" id="aryaman-ds-add">+ افزودن فایل جدید</button></p>
        <p style="font-size:11px;color:#646970">چند فایل مجاز است؛ هر فایل یک دکمهٔ جدا در صفحهٔ محصول می‌شود. اگر آپلود PDF در هاست محدود است، نشانی مستقیم فایل را در فیلد «نشانی» بگذارید (نسخهٔ ساده).</p>
        <?php
    }

    public static function admin_assets($hook) {
        $screen = function_exists('get_current_screen') ? get_current_screen() : null;
        $is_product  = $screen && $screen->post_type === 'product' && in_array($hook, ['post.php', 'post-new.php'], true);
        $is_settings = $screen && strpos((string) $screen->id, 'aryaman-tiered') !== false;
        if (!$is_product && !$is_settings) return;
        wp_enqueue_media();

        if ($is_settings) {
            $js = "(function(){var b=document.getElementById('aryaman-datasheet-logo-pick');"
                . "if(!b||!window.wp||!window.wp.media)return;b.addEventListener('click',function(e){e.preventDefault();"
                . "var f=window.wp.media({title:'انتخاب لوگو',library:{type:'image'},multiple:false});"
                . "f.on('select',function(){var a=f.state().get('selection').first().toJSON();"
                . "document.getElementById('aryaman-datasheet-logo-id').value=a.id;"
                . "var img=document.getElementById('aryaman-datasheet-logo-preview');"
                . "if(img){img.src=(a.sizes&&a.sizes.thumbnail?a.sizes.thumbnail.url:a.url);img.style.display='block';}"
                . "b.textContent='لوگو انتخاب شد ✓ — ذخیرهٔ تنظیمات را بزنید';});f.open();});})();";
            wp_register_script('aryaman-ds-admin', '', [], ATP_VERSION, true);
            wp_enqueue_script('aryaman-ds-admin');
            wp_add_inline_script('aryaman-ds-admin', $js);
            return;
        }

        $meta = self::META_ITEMS;
        $js = <<<JS
(function(){
  var wrap = document.getElementById('aryaman-ds-rows'); if (!wrap) return;
  var META = '{$meta}';
  function setNames(row, i) {
    var id = row.querySelector('.aryaman-ds-id'); if (id) id.name = META + '[' + i + '][id]';
    var url = row.querySelector('.aryaman-ds-url'); if (url) url.name = META + '[' + i + '][url]';
    var label = row.querySelector('.aryaman-ds-label'); if (label) label.name = META + '[' + i + '][label]';
  }
  function openPicker(row) {
    if (!window.wp || !window.wp.media) { alert('کتابخانهٔ رسانه بارگذاری نشد؛ صفحه را رفرش کنید.'); return; }
    var frame = window.wp.media({ title: 'انتخاب فایل PDF', library: { type: 'application/pdf,application/*' }, multiple: false });
    frame.on('select', function () {
      var att = frame.state().get('selection').first().toJSON();
      row.querySelector('.aryaman-ds-id').value = att.id;
      row.querySelector('.aryaman-ds-url').value = att.url;
      var box = row.querySelector('.aryaman-ds-file');
      box.textContent = '';
      var link = document.createElement('a');
      link.href = att.url; link.target = '_blank'; link.rel = 'noopener'; link.textContent = att.filename;
      box.appendChild(link);
    });
    frame.open();
  }
  function bind(row) {
    var pick = row.querySelector('.aryaman-ds-pick');
    if (pick) pick.addEventListener('click', function (e) { e.preventDefault(); openPicker(row); });
    var rm = row.querySelector('.aryaman-ds-remove');
    if (rm) rm.addEventListener('click', function (e) { e.preventDefault(); row.parentNode.removeChild(row); renumber(); });
  }
  function renumber() {
    var rows = wrap.querySelectorAll('.aryaman-ds-row');
    for (var i = 0; i < rows.length; i++) setNames(rows[i], i);
  }
  var existing = wrap.querySelectorAll('.aryaman-ds-row');
  for (var k = 0; k < existing.length; k++) bind(existing[k]);
  renumber();
  var addBtn = document.getElementById('aryaman-ds-add');
  if (addBtn) addBtn.addEventListener('click', function (e) {
    e.preventDefault();
    var row = document.createElement('div');
    row.className = 'aryaman-ds-row';
    row.style.cssText = 'border:1px solid #dcdcde;border-radius:6px;padding:8px;margin-bottom:8px;background:#fff';
    var hid = document.createElement('input'); hid.type = 'hidden'; hid.className = 'aryaman-ds-id'; row.appendChild(hid);
    var hur = document.createElement('input'); hur.type = 'hidden'; hur.className = 'aryaman-ds-url'; row.appendChild(hur);
    var box = document.createElement('div'); box.className = 'aryaman-ds-file'; box.style.cssText = 'font-size:12px;margin-bottom:6px;color:#a5453f'; box.textContent = 'بدون فایل'; row.appendChild(box);
    var lab = document.createElement('input'); lab.type = 'text'; lab.className = 'aryaman-ds-label widefat'; lab.placeholder = 'نام متغیر (خالی = نام/SKU محصول)'; row.appendChild(lab);
    var bar = document.createElement('p'); bar.style.cssText = 'margin:6px 0 0;display:flex;gap:6px';
    var pick = document.createElement('button'); pick.type = 'button'; pick.className = 'button button-small aryaman-ds-pick'; pick.textContent = 'انتخاب PDF'; bar.appendChild(pick);
    var rm = document.createElement('button'); rm.type = 'button'; rm.className = 'button-link aryaman-ds-remove'; rm.style.color = '#a5453f'; rm.textContent = 'حذف'; bar.appendChild(rm);
    row.appendChild(bar);
    wrap.appendChild(row);
    renumber(); bind(row); openPicker(row);
  });
})();
JS;
        wp_register_script('aryaman-ds-admin', '', [], ATP_VERSION, true);
        wp_enqueue_script('aryaman-ds-admin');
        wp_add_inline_script('aryaman-ds-admin', $js);
    }

    public static function save($post_id, $post = null) {
        if (defined('DOING_AUTOSAVE') && DOING_AUTOSAVE) return;
        if (!current_user_can('edit_post', $post_id)) return;
        if (!isset($_POST[self::NONCE]) || !wp_verify_nonce(sanitize_text_field(wp_unslash($_POST[self::NONCE])), self::NONCE)) return;

        $rows = [];
        if (isset($_POST[self::META_ITEMS]) && is_array($_POST[self::META_ITEMS])) {
            foreach (wp_unslash($_POST[self::META_ITEMS]) as $row) {
                if (!is_array($row)) continue;
                $id    = isset($row['id']) ? absint($row['id']) : 0;
                $url   = isset($row['url']) ? esc_url_raw(trim((string) $row['url'])) : '';
                $label = isset($row['label']) ? sanitize_text_field((string) $row['label']) : '';
                if ($url === '' && $id) $url = (string) wp_get_attachment_url($id);
                if ($url === '') continue;
                $rows[] = ['id' => $id, 'url' => $url, 'label' => $label];
            }
        }
        if ($rows) {
            update_post_meta($post_id, self::META_ITEMS, wp_json_encode($rows));
            delete_post_meta($post_id, self::LEGACY_ID);
            delete_post_meta($post_id, self::LEGACY_URL);
            delete_post_meta($post_id, self::LEGACY_TITLE);
        } else {
            delete_post_meta($post_id, self::META_ITEMS);
        }
    }

    /* =============================================================
     * فرانت
     * =========================================================== */
    public static function front_assets() {
        if (!function_exists('is_product') || !is_product()) return;
        $css = '.aryaman-datasheet{margin:10px 0 14px;display:flex;flex-direction:column;gap:6px}'
             . '.aryaman-datasheet__link{display:inline-flex;align-items:center;gap:8px;padding:6px 10px;'
             . 'border:1px solid #dbe3ec;border-radius:10px;background:#f8fafc;color:#1b344f;text-decoration:none;'
             . 'font-size:14px;font-weight:700;line-height:1.6;transition:all .18s ease;max-width:max-content}'
             . '.aryaman-datasheet__link:hover,.aryaman-datasheet__link:focus{background:#fff7e6;border-color:#F2B705;color:#b45309;'
             . 'text-decoration:none;box-shadow:0 2px 10px rgba(242,183,5,.22);transform:translateY(-1px)}'
             . '.aryaman-datasheet__link:focus{outline:2px solid #F2B705;outline-offset:2px}'
             . '.aryaman-datasheet__logo{width:22px;height:22px;object-fit:contain;border-radius:4px;flex:0 0 auto}'
             . '.aryaman-datasheet__icon{width:20px;height:20px;flex:0 0 auto;color:currentColor}'
             . '.aryaman-datasheet__text{white-space:nowrap}'
             . '@media(max-width:600px){.aryaman-datasheet__link{width:100%;max-width:100%}.aryaman-datasheet__text{white-space:normal}}'
             . '.aryaman-datasheet{margin:14px 0 10px;clear:both}'
             . '.woocommerce-product-details__short-description .aryaman-datasheet{margin:10px 0 8px}'
             . '.product_meta .aryaman-datasheet{margin-top:0}'
             . '.aryaman-datasheet + p.stock{margin-top:6px}';
        wp_register_style('aryaman-datasheet', '', [], ATP_VERSION);
        wp_enqueue_style('aryaman-datasheet');
        wp_add_inline_style('aryaman-datasheet', $css);

        // جایگاه با فیلتر خروجی خط موجودی تضمین می‌شود؛ نیازی به جابه‌جایی سمت مرورگر نیست.
    }

    private static function icon_svg() {
        return '<svg class="aryaman-datasheet__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">'
             . '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>'
             . '<path d="M14 2v6h6"/><path d="M8 13h8"/><path d="M8 17h5"/></svg>';
    }

    public static function html($product_id) {
        $rows = self::items($product_id);
        if (!$rows) return '';
        $word    = self::fixed_word();
        $logo    = self::logo_url();
        $product = self::product_variable_name($product_id);
        $out = '<div class="aryaman-datasheet">';
        foreach ($rows as $row) {
            $name  = $row['label'] !== '' ? $row['label'] : $product;
            $label = trim($name . ' ' . $word);
            if ($label === '') $label = $word;
            $media = $logo !== '' ? '<img class="aryaman-datasheet__logo" src="' . esc_url($logo) . '" alt="" loading="lazy">' : self::icon_svg();
            $fid = 'aryaman-ds-' . $product_id . '-' . substr(md5($row['url']), 0, 6);
            $out .= '<a class="aryaman-datasheet__link" id="' . esc_attr($fid) . '" href="' . esc_url($row['url']) . '" target="_blank" rel="noopener nofollow"'
                  . ' aria-label="' . esc_attr($label) . '">' . $media
                  . '<span class="aryaman-datasheet__text">' . esc_html($label) . '</span></a>';
        }
        $out .= '</div>';
        return $out;
    }

    /** جایگاه اصلی: بعد از توضیح کوتاه محصول (بالای «در انبار» و جدول پلکانی) */
    public static function render() {
        if (self::$printed) return;
        echo self::html(get_the_ID()); // phpcs:ignore WordPress.Security.EscapeOutput
        self::$printed = true;
    }

    /**
     * دکمهٔ دیتاشیت را دقیقاً «بالای» خط موجودی می‌گذارد.
     * این قلاب در ووکامرس با woocommerce_get_stock_html رندر می‌شود و متن موجودی
     * عیناً برگردانده می‌شود (هیچ متنی تغییر نمی‌کند).
     */
    public static function after_stock_html($html, $product = null) {
        if (self::$printed) return $html;
        $id = $product && is_object($product) && method_exists($product, 'get_id') ? (int) $product->get_id() : (int) get_the_ID();
        $block = self::html($id);
        if ($block === '') return $html;
        self::$printed = true;
        return $block . $html;
    }

    /** پشتیبان: اگر قالب، خلاصهٔ محصول را با هوک‌های دیگر چاپ کند */
    public static function render_fallback() {
        if (self::$printed) return;
        self::render();
    }
}
