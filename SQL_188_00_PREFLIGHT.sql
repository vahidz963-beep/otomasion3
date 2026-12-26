-- صرفاً خواندنی؛ وجود جدول و توابع ضروری را مشخص می‌کند.
select to_regclass('calculator.formula_versions') as calculator_formula_versions,
       to_regclass('public.orders') as orders,
       to_regclass('public.finance_documents') as finance_documents,
       to_regprocedure('public.fn_calculator_list_transformer_quotes(integer)') as calculator_171,
       to_regprocedure('public.fn_finance_update_loan_installment_rebalance(uuid,numeric,date,text)') as loan_170,
       to_regprocedure('public.fn_update_order_stage_safe(uuid,jsonb,jsonb,text,integer)') as order_edit;
