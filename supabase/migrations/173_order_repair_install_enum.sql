-- Run and commit separately before migration 174 uses this enum value.
alter type public.order_sales_path add value if not exists 'repair_install';
