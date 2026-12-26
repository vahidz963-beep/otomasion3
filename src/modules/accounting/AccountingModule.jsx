import { buildFlatLoanSchedule, flatAnnualRateFromTotal, flatInstallmentCount } from '../../lib/loanFlatInterest.js';
import { buildLoanSchedule, loanAnnualRateFromTotal } from '../../lib/loanAmortization.js';
import { useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  BarChart3,
  BookOpen,
  CalendarClock,
  ClipboardList,
  Edit3,
  FileText,
  Link2,
  ListChecks,
  Printer,
  PackageCheck,
  Search,
  RefreshCcw,
  RotateCcw,
  ShieldCheck,
  Settings,
  Trash2,
  Users,
  WalletCards,
} from 'lucide-react';
import { useAccountingData, useFinanceDocumentBundle, usePartyStatement } from '../../hooks/useAccountingData';
import { useAuth } from '../../auth/AuthProvider';
import ReferralPanel from '../../components/referrals/ReferralPanel';
import JalaliDateInput from '../../components/JalaliDateInput';
import JalaliMonthInput from '../../components/JalaliMonthInput';
import MoneyInput from '../../components/MoneyInput';
import { formatJalaliDate, formatToman, gregorianToJalali, loadCurrencyDisplayPreference, setCurrencyDisplayPreference, toEnglishDigits, toPersianDigits } from '../../lib/formatters';
import { isCompleteJalaliMonth, normalizeJalaliMonth } from '../../lib/jalaliInput';
import { formatInvoiceRialNumber, formatStatementNumber, statementCurrencyUnit, statementDisplayValue } from '../../lib/currencyOutput';
import { formatRial, numberToPersianWords, rialToPersianWords } from '../../lib/persianNumbers';
import {
  closeFiscalPeriod,
  closeFiscalYear,
  convertProformaToInvoice,
  createAutomationReferral,
  createSalesInvoiceFromOrder,
  createFinanceCheck,
  createFinanceDocument,
  createFinancePayment,
  createFinanceFiscalYear,
  fetchFinanceBalanceSheet,
  getFinancePaymentForEdit,
  updateFinancePayment,
  voidFinancePayment,
  voidDirectTransfer,
  voidFinanceLoanInstallmentPayment,
  createIoDocument,
  createSalesReturnFromInvoice,
  downloadCsv,
  downloadExcelHtml,
  openPrintableDocument,
  openOfficialFinancePrint,
  getFinancePrintSettings,
  saveFinancePrintSettings,
  DEFAULT_FINANCE_PRINT_SETTINGS,
  postFinanceDocument,
  reopenFiscalPeriod,
  reopenFiscalYear,
  updateFinanceCheckStatus,
  updateFinanceDocument,
  updateNumberingRule,
  voidFinanceDocument,
  settleFinanceCheck,
  syncPurchaseInvoiceInventory,
  createFinanceInvestment,
  updateFinanceInvestment,
  sellFinanceInvestmentFull,
  archiveFinanceInvestment,
  createFixedAsset,
  createFinanceLoanWithDisbursement,
  addLoanDisbursement,
  addFixedAssetCapex,
  runFixedAssetDepreciation,
  sellFixedAsset,
  createFinanceParty,
  updateFinanceParty,
  archiveFinanceParty,
  createFinancePartiesBulk,
  createFinanceOrderCost,
  createFinanceIncomeExpenseCategory,
  updateFinanceIncomeExpenseCategory,
  archiveFinanceIncomeExpenseCategory,
  createFinanceLoan,
  updateFinanceLoan,
  archiveFinanceLoan,
  createFinancePayrollEmployee,
  updateFinancePayrollEmployee,
  archiveFinancePayrollEmployee,
  saveFinancePayrollSlip,
  archiveFinancePayrollSlip,
  registerFinancePayrollPayment,
  updateFinancePayrollPayment,
  voidFinancePayrollPayment,
  markFinanceLoanInstallmentPaid,
  registerFinanceLoanPayment,
  fetchFinancePaymentJournal,
  fetchFinanceEntryHead,
  fetchFinanceEntryLines,
  updateFinanceLoanInstallment,
  createFinanceBankAccount,
  updateFinanceBankAccount,
  archiveFinanceBankAccount,
} from '../../lib/financeApi';
import {
  FinanceCheckForm,
  FinanceDocumentForm,
  FinanceModal,
  FinancePaymentForm,
  FinanceReferralForm,
  OrderInvoiceForm,
} from './AccountingForms';
import FinanceDocumentDetails from './FinanceDocumentDetails';
import './AccountingModule.css';
import { getFriendlyErrorMessage, getTechnicalErrorMessage } from '../../lib/errorMessages';
import { downloadRtlTableDocx } from '../../lib/officeExport';

const COPY = {
  fa: {
    title: 'مالی و حسابداری',
    subtitle: 'فاکتور، دریافت/پرداخت، چک، صورت‌حساب اشخاص، سود سفارش، دوره مالی و تنظیمات شماره‌گذاری',
    refresh: 'به‌روزرسانی',
    tabs: {
      overview: 'نمای کلی',
      documents: 'فاکتورها',
      parties: 'اشخاص و صورت‌حساب‌ها',
      cashflow: 'صندوق و گردش حساب',
      incomeExpense: 'هزینه‌ها و درآمدها',
      checks: 'چک‌ها',
      itemKardex: 'کاردکس کالاها',
      profitability: 'سود سفارش‌ها',
      payroll: 'حقوق و دستمزد',
      loans: 'وام‌ها',
      fiscal: 'دوره مالی',
      referrals: 'ارجاعات',
      settings: 'تنظیمات',
    },
    loading: 'در حال دریافت اطلاعات...',
    error: 'دریافت اطلاعات مالی با خطا روبه‌رو شد. احتمالاً migrationهای مالی هنوز روی Supabase اجرا نشده‌اند.',
    noData: 'هنوز داده‌ای ثبت نشده است.',
    receivable: 'دریافتنی‌ها',
    payable: 'پرداختنی‌ها',
    overdue: 'سررسید گذشته',
    monthSales: 'دریافت‌های ماه (با حواله مستقیم)',
    monthCosts: 'پرداخت‌های ماه (با حواله مستقیم)',
    monthProfit: 'خالص گردش ماه',
    openReferrals: 'ارجاع باز مالی',
    selectParty: 'برای مشاهده گردش، یک شخص را انتخاب کنید.',
    official: 'حساب رسمی',
    unofficial: 'حساب غیررسمی',
    all: 'همه',
    debtors: 'بدهکارها',
    creditors: 'بستانکارها',
    settled: 'تسویه‌شده‌ها',
    debitOnly: 'فقط بدهکار',
    creditOnly: 'فقط بستانکار',
    printPdf: 'چاپ / PDF',
    exportCsv: 'خروجی Excel',
  },
  en: {
    title: 'Accounting & Finance',
    subtitle: 'Invoices, payments, checks, statements, order profit, fiscal periods, and numbering settings',
    refresh: 'Refresh',
    tabs: { overview: 'Overview', documents: 'Invoices', parties: 'Parties', cashflow: 'Cash & Bank', incomeExpense: 'Income & Expense', checks: 'Checks', itemKardex: 'Item Kardex', profitability: 'Order Profit', payroll: 'Payroll', loans: 'Loans', fiscal: 'Fiscal', referrals: 'Referrals', settings: 'Settings' },
    loading: 'Loading finance data...',
    error: 'Finance data failed to load. Finance migrations may not be applied yet.',
    noData: 'No data yet.',
    receivable: 'Receivables', payable: 'Payables', overdue: 'Overdue', monthSales: 'Month receipts (incl. direct transfers)', monthCosts: 'Month payments (incl. direct transfers)', monthProfit: 'Month net cashflow', openReferrals: 'Open referrals',
    selectParty: 'Select a party to view statement.', official: 'Official account', unofficial: 'Unofficial account', all: 'All', debtors: 'Debtors', creditors: 'Creditors', settled: 'Settled', debitOnly: 'Debit only', creditOnly: 'Credit only', printPdf: 'Print / PDF', exportCsv: 'Export Excel',
  },
};

const DOC_LABELS = {
  sales_proforma: { fa: 'پیش‌فاکتور فروش', en: 'Sales proforma' },
  sales_invoice: { fa: 'فاکتور فروش', en: 'Sales invoice' },
  purchase_invoice: { fa: 'فاکتور خرید', en: 'Purchase invoice' },
  sales_return: { fa: 'فاکتور برگشتی فروش', en: 'Sales return' },
  purchase_return: { fa: 'برگشت از خرید', en: 'Purchase return' },
  expense_invoice: { fa: 'هزینه', en: 'Expense invoice' },
  credit_note: { fa: 'یادداشت بستانکار', en: 'Credit note' },
  debit_note: { fa: 'یادداشت بدهکار', en: 'Debit note' },
  opening_balance: { fa: 'مانده افتتاحیه', en: 'Opening balance' },
};

const PAYMENT_METHOD_LABELS = {
  bank_transfer: { fa: 'واریز/انتقال بانکی', en: 'Bank transfer' },
  card: { fa: 'کارت', en: 'Card' },
  pos: { fa: 'کارت‌خوان', en: 'POS' },
  cash: { fa: 'نقدی/صندوق', en: 'Cash' },
  check: { fa: 'چک', en: 'Cheque' },
  offset: { fa: 'تهاتر', en: 'Offset' },
  loan_payment: { fa: 'پرداخت وام', en: 'Loan payment' },
  loan_receipt: { fa: 'دریافت وجه وام', en: 'Loan receipt' },
  account_transfer: { fa: 'انتقال بین حساب‌ها', en: 'Account transfer' },
  direct_expense_offset: { fa: 'حواله مستقیم', en: 'Direct transfer' },
  opening_balance: { fa: 'مانده اول دوره', en: 'Opening balance' },
  other: { fa: 'سایر', en: 'Other' },
};

function methodLabel(method, lang = 'fa') {
  if (!method) return '—';
  const labels = PAYMENT_METHOD_LABELS[method];
  return labels ? (labels[lang] || labels.fa) : method;
}

const STATUS_LABELS = {
  draft: { fa: 'پیش‌نویس', en: 'Draft' },  pending_approval: { fa: 'در انتظار تأیید', en: 'Pending' },
  approved: { fa: 'تأیید شده', en: 'Approved' },
  sent: { fa: 'ارسال شده', en: 'Sent' },
  partially_paid: { fa: 'بخشی تسویه', en: 'Partially paid' },
  paid: { fa: 'تسویه شده', en: 'Paid' },
  cancelled: { fa: 'لغو شده', en: 'Cancelled' },
  void: { fa: 'باطل شده', en: 'Void' },
  open: { fa: 'باز', en: 'Open' },
  in_progress: { fa: 'در حال انجام', en: 'In progress' },
  answered: { fa: 'پاسخ داده شده', en: 'Answered' },
  done: { fa: 'انجام شده', en: 'Done' },
  in_hand: { fa: 'در دست', en: 'In hand' },
  deposited: { fa: 'خوابانده‌شده', en: 'Deposited' },
  cleared: { fa: 'پاس‌شده', en: 'Cleared' },
  returned: { fa: 'برگشتی', en: 'Returned' },
  issued: { fa: 'صادر شده', en: 'Issued' },
  pending: { fa: 'در انتظار', en: 'Pending' },
  overdue: { fa: 'عقب‌افتاده', en: 'Overdue' },
};

function normalizeFinanceSearch(value) {
  return toEnglishDigits(String(value ?? ''))
    .toLocaleLowerCase('fa')
    .replace(/ي/g, 'ی')
    .replace(/ك/g, 'ک')
    .replace(/[\u200c\u200f\u202a-\u202e]/g, ' ')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function financeDocumentMatchesSearch(document, query) {
  const normalized = normalizeFinanceSearch(query);
  if (!normalized) return true;
  const typeLabel = DOC_LABELS[document.document_type] || {};
  const statusLabel = STATUS_LABELS[document.status] || {};
  const haystack = normalizeFinanceSearch([
    document.doc_number,
    document.document_type,
    typeLabel.fa,
    typeLabel.en,
    document.status,
    statusLabel.fa,
    statusLabel.en,
    document.party_name,
    document.party_type,
    document.customer_code,
    document.party_phone,
    document.party_economic_code,
    document.order_code,
    document.related_order_id,
    document.issue_date,
    document.due_date,
    formatJalaliDate(document.issue_date),
    formatJalaliDate(document.due_date),
    document.source_module,
    document.description,
    document.item_search_text,
    document.subtotal_amount,
    document.discount_amount,
    document.tax_amount,
    document.total_amount,
    document.paid_amount,
    document.balance_amount,
    document.is_overdue ? 'سررسید گذشته overdue' : '',
  ].join(' '));
  return normalized.split(/\s+/).every((token) => haystack.includes(token));
}

export default function AccountingModule({ lang = 'fa' }) {
  const { profile } = useAuth();
  const userRoles = [...new Set([profile?.role, ...(profile?.additional_roles || [])].filter(Boolean))];
  const isAdmin = userRoles.includes('admin');
  const [currencyDisplay, setCurrencyDisplay] = useState(() => loadCurrencyDisplayPreference(profile?.id || 'default'));
  useEffect(() => { setCurrencyDisplay(loadCurrencyDisplayPreference(profile?.id || 'default')); }, [profile?.id]);
  function changeCurrencyDisplay(value) { setCurrencyDisplayPreference(value, profile?.id || 'default'); setCurrencyDisplay(value); }
  const t = COPY[lang];
  const dir = lang === 'fa' ? 'rtl' : 'ltr';
  const [tab, setTab] = useState('overview');
  const [partyFilter, setPartyFilter] = useState('all');
  const [statementFlowFilter, setStatementFlowFilter] = useState('all');
  const [selectedPartyId, setSelectedPartyId] = useState(null);
  const [selectedDocumentId, setSelectedDocumentId] = useState(null);
  const [statementDetail, setStatementDetail] = useState(null);
  const [directExpenseDetailId, setDirectExpenseDetailId] = useState(null);
  const [modal, setModal] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [confirmAction, setConfirmAction] = useState(null);
  const [investmentModal, setInvestmentModal] = useState(null);
  const [investmentSaleModal, setInvestmentSaleModal] = useState(null);
  const [fixedAssetModal, setFixedAssetModal] = useState(null);
  const [fixedAssetCapexModal, setFixedAssetCapexModal] = useState(null);
  const [fixedAssetSaleModal, setFixedAssetSaleModal] = useState(null);
  const [depreciationModal, setDepreciationModal] = useState(null);
  const [partyModal, setPartyModal] = useState(null);
  const [partyDeleteModal, setPartyDeleteModal] = useState(null);
  const [partyImportModal, setPartyImportModal] = useState(false);
  const [orderCostModal, setOrderCostModal] = useState(null);
  const [incomeExpenseCategoryModal, setIncomeExpenseCategoryModal] = useState(null);
  const [incomeExpensePaymentDeleteModal, setIncomeExpensePaymentDeleteModal] = useState(null);
  const [loanModal, setLoanModal] = useState(null);
  const [loanDisburseModal, setLoanDisburseModal] = useState(null);
  const [loanDeleteModal, setLoanDeleteModal] = useState(null);
  const [loanPaymentModal, setLoanPaymentModal] = useState(null);
  const [loanInstallmentEditModal, setLoanInstallmentEditModal] = useState(null);
  const [loanInstallmentDetail, setLoanInstallmentDetail] = useState(null);
  const [journalViewer, setJournalViewer] = useState(null);
  const [payrollEmployeeModal, setPayrollEmployeeModal] = useState(null);
  const [payrollSlipModal, setPayrollSlipModal] = useState(null);
  const [payrollDeleteModal, setPayrollDeleteModal] = useState(null);
  const [payrollPaymentModal, setPayrollPaymentModal] = useState(null);
  const [accountModal, setAccountModal] = useState(null);
  const [accountDeleteModal, setAccountDeleteModal] = useState(null);

  const data = useAccountingData();
  const selectedParty = useMemo(() => data.parties.find((p) => p.party_id === selectedPartyId), [data.parties, selectedPartyId]);
  const statement = usePartyStatement(selectedPartyId, statementFlowFilter);
  const documentBundle = useFinanceDocumentBundle(selectedDocumentId);
  const modalDocumentId = typeof modal === 'object' && modal?.type === 'document' ? modal.documentId : null;
  const editDocumentBundle = useFinanceDocumentBundle(modalDocumentId);
  const statementDocumentBundle = useFinanceDocumentBundle(statementDetail?.type === 'document' ? statementDetail.documentId : null);
  const selectedDocument = useMemo(() => data.documents.find((d) => d.id === selectedDocumentId), [data.documents, selectedDocumentId]);
  const activeDocuments = useMemo(() => data.documents.filter((d) => d.status !== 'void'), [data.documents]);
  const directExpenseDetailRows = useMemo(
    () => (data.directExpenseDetails || []).filter((row) => row.settlement_id === directExpenseDetailId).sort((a, b) => Number(a.line_no || 0) - Number(b.line_no || 0)),
    [data.directExpenseDetails, directExpenseDetailId]
  );

  const filteredParties = useMemo(() => data.parties.filter((p) => {
    const b = Number(p.balance || 0);
    if (partyFilter === 'debtors') return b > 0;
    if (partyFilter === 'creditors') return b < 0;
    if (partyFilter === 'settled') return b === 0;
    return true;
  }), [data.parties, partyFilter]);

  const accounts = useMemo(() => ({
    official: data.bankAccounts.filter((a) => a.account_usage === 'official'),
    unofficial: data.bankAccounts.filter((a) => a.account_usage === 'unofficial'),
  }), [data.bankAccounts]);

  async function runAction(fn, successMessage) {
    setBusy(true);
    setNotice('');
    try {
      await fn();
      setNotice(typeof successMessage === 'function' ? successMessage() : successMessage);
      setModal(null);
      setDirectExpenseDetailId(null);
      setInvestmentModal(null);
      setInvestmentSaleModal(null);
      setFixedAssetModal(null);
      setFixedAssetCapexModal(null);
      setFixedAssetSaleModal(null);
      setDepreciationModal(null);
      setPartyModal(null);
      setPartyDeleteModal(null);
      setPartyImportModal(false);
      setOrderCostModal(null);
      setIncomeExpenseCategoryModal(null);
      setIncomeExpensePaymentDeleteModal(null);
      setLoanModal(null);
      setLoanDisburseModal(null);
      setLoanDeleteModal(null);
      setLoanPaymentModal(null);
      setPayrollEmployeeModal(null);
      setPayrollSlipModal(null);
      setPayrollDeleteModal(null);
      setPayrollPaymentModal(null);
      setAccountModal(null);
      setAccountDeleteModal(null);
      await data.refetch();
      documentBundle.refetch?.();
    } catch (e) {
      setNotice(getFriendlyErrorMessage(e, 'خطا در اجرای عملیات'));
    } finally {
      setBusy(false);
    }
  }

  function submitDocument(payload) {
    const existing = payload.documentId ? (documentBundle.document || data.documents.find((d) => d.id === payload.documentId)) : null;
    if (existing && !['draft', 'pending_approval'].includes(existing.status)) {
      setConfirmAction({
        type: 'edit_document',
        id: payload.documentId,
        payload,
        title: 'ویرایش فاکتور تأییدشده',
        message: 'این فاکتور قبلاً تأیید یا سند حسابداری آن ثبت شده است. با تأیید شما، سند حسابداری قبلی باطل و سند جدید براساس اطلاعات اصلاح‌شده ثبت می‌شود؛ سند خروج انبار قبلی هم لغو و سند جدید صادر می‌شود. دلیل اصلاح را وارد کنید.',
      });
      return;
    }
    runAction(
      () => payload.documentId ? updateFinanceDocument(payload.documentId, payload) : createFinanceDocument(payload),
      payload.documentId ? 'سند مالی ویرایش شد.' : 'سند مالی با شماره خودکار ثبت شد.'
    );
  }
  const submitOrderInvoice = (orderId) => runAction(() => createSalesInvoiceFromOrder(orderId), 'فاکتور فروش از سفارش ساخته شد.');
  const submitPayment = (payload) => {
    const isDirectExpense = payload.payment?.method === 'direct_expense_offset';
    const isDirectRevision = Boolean(payload.payment?.direct_settlement_id);
    return runAction(
      () => isDirectExpense
        ? createFinancePayment(payload)
        : payload.paymentId
          ? updateFinancePayment(payload.paymentId, { ...payload, reason: 'ویرایش از صندوق و گردش حساب / هزینه‌ها و درآمدها' })
          : createFinancePayment(payload),
      isDirectExpense
        ? (isDirectRevision ? 'نسخه قبلی باطل و نسخه اصلاح‌شده حواله مستقیم ثبت شد.' : 'حواله مستقیم و همه ردیف‌های هزینه/پرداخت با سند حسابداری متوازن ثبت شد.')
        : payload.paymentId
          ? 'دریافت/پرداخت ویرایش و سند حسابداری آن به‌روز شد.'
          : 'دریافت/پرداخت ثبت و سند حسابداری آن ایجاد شد.'
    );
  };
  async function openPaymentEdit(paymentRow) {
    if (!paymentRow?.id) return;
    setBusy(true);
    setNotice('');
    try {
      const payment = await getFinancePaymentForEdit(paymentRow.id);
      if (payment.method === 'direct_expense_offset') {
        const settlementId = payment.source_record_id || (data.directExpenseDetails || []).find((row) => row.payment_id === payment.id)?.settlement_id;
        if (settlementId) setDirectExpenseDetailId(settlementId);
        else setNotice('سند مادر حواله مستقیم یافت نشد.');
        return;
      }
      if (payment.method === 'loan_payment') {
        const installment = (data.loanInstallments || []).find((item) => item.payment_id === payment.id);
        if (installment) {
          setLoanInstallmentDetail(installment);
          return;
        }
      }
      const payrollPayment = (data.payrollPayments || []).find((item) => item.payment_id === payment.id);
      if (payrollPayment) {
        const slip = (data.payrollSlips || []).find((item) => item.id === payrollPayment.slip_id);
        setTab('payroll');
        setPayrollPaymentModal({ payment: payrollPayment, slip });
        return;
      }
      // Payments created by other modules (orders, purchases, transfers, ...)
      // stay editable from «صندوق و گردش حساب»; the safe update voids the old
      // journal entry and reposts, so no history is lost. Only check-linked
      // payments are routed to the checks section, because their state is
      // managed by check settlement.
      const linkedCheck = (data.checks || []).find((item) => item.related_payment_id === payment.id);
      if (linkedCheck) {
        setNotice(`این سند به چک ${linkedCheck.check_number || linkedCheck.internal_check_code || ''} متصل است؛ مدیریت آن از بخش چک‌ها انجام می‌شود.`);
        return;
      }
      const modalType = payment.category_id || payment.source_module === 'accounting' ? 'incomeExpense' : 'payment';
      setModal({ type: modalType, direction: payment.direction, payment });
    } catch (e) {
      setNotice(getFriendlyErrorMessage(e, 'خطا در آماده‌سازی سند برای ویرایش'));
    } finally {
      setBusy(false);
    }
  }
  function editDirectExpenseOffset(rows) {
    const header = rows?.[0];
    if (!header || header.status !== 'posted') return;
    setDirectExpenseDetailId(null);
    setModal({
      type: 'payment',
      method: 'direct_expense_offset',
      payment: {
        id: header.payment_id,
        method: 'direct_expense_offset',
        direction: 'receipt',
        party_id: header.party_id,
        payment_date: header.settlement_date,
        amount: header.total_amount,
        currency: 'IRR',
        description: header.settlement_description || '',
        document_id: header.related_document_id || '',
        related_order_id: header.related_order_id || null,
        direct_settlement_id: header.settlement_id,
      },
      directLines: rows,
    });
  }
  const submitCheck = (payload) => runAction(() => createFinanceCheck(payload), 'چک با کد داخلی ثبت شد.');
  const submitReferral = (payload) => runAction(() => createAutomationReferral(payload), 'ارجاع با شماره خودکار ثبت شد.');

  const monthlyCashflow = useMemo(() => {
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().slice(0, 10);
    const base = (data.paymentLedger || []).reduce((acc, row) => {
      if (row.status && row.status !== 'confirmed') return acc;
      const day = String(row.payment_date || row.created_at || '').slice(0, 10);
      if (!day || day < monthStart) return acc;
      if (row.direction === 'receipt') acc.receipts += Number(row.amount || 0);
      if (row.direction === 'payment') acc.payments += Number(row.amount || 0);
      return acc;
    }, { receipts: 0, payments: 0 });
    // حواله‌های مستقیم در KPI ورود/خروج ماه هم محاسبه می‌شوند؛ ورود و خروج
    // هر حواله برابر است، بنابراین «خالص گردش» تغییر نمی‌کند و خزانه بانک/صندوق
    // همچنان دست‌نخورده می‌ماند.
    const directSettlements = new Map();
    (data.directExpenseDetails || []).forEach((row) => {
      if (row.status !== 'posted') return;
      const day = String(row.settlement_date || row.created_at || '').slice(0, 10);
      if (!day || day < monthStart) return;
      const current = directSettlements.get(row.settlement_id) || { received: 0, allocated: 0 };
      current.received = Math.max(current.received, Number(row.total_amount || 0));
      current.allocated += Number(row.line_amount || 0);
      directSettlements.set(row.settlement_id, current);
    });
    const direct = [...directSettlements.values()].reduce((acc, item) => ({ received: acc.received + item.received, allocated: acc.allocated + Math.min(item.allocated, item.received) }), { received: 0, allocated: 0 });
    return { receipts: base.receipts + direct.received, payments: base.payments + direct.allocated };
  }, [data.paymentLedger, data.directExpenseDetails]);
  const monthlyNetCashflow = monthlyCashflow.receipts - monthlyCashflow.payments;

  const kpis = [
    { label: t.receivable, value: data.dashboard.receivable_total, icon: ArrowDownLeft, accent: 'green', target: 'documents' },
    { label: t.payable, value: data.dashboard.payable_total, icon: ArrowUpRight, accent: 'red', target: 'documents' },
    { label: t.overdue, value: data.dashboard.overdue_total, icon: Banknote, accent: 'amber', target: 'documents' },
    { label: t.monthSales, value: monthlyCashflow.receipts, icon: BarChart3, accent: 'green', target: 'cashflow' },
    { label: t.monthCosts, value: monthlyCashflow.payments, icon: WalletCards, accent: 'red', target: 'cashflow' },
    { label: t.monthProfit, value: monthlyNetCashflow, icon: BookOpen, accent: Number(monthlyNetCashflow) >= 0 ? 'green' : 'red', target: 'cashflow' },
  ];

  return (
    <div className="accounting-page" dir={dir} lang={lang}>
      <header className="accounting-hero">
        <div>
          <div className="eyebrow">Automation Finance</div>
          <h1>{t.title}</h1>
          <p>{t.subtitle}</p>
        </div>
        <div className="hero-actions">
          <button type="button" className="primary" onClick={() => setModal('orderInvoice')}><FileText size={16} /> فاکتور از سفارش</button>
          <button type="button" onClick={() => setModal('document')}><FileText size={16} /> فاکتور جدید</button>
          <button type="button" onClick={() => setModal('payment')}><Banknote size={16} /> دریافت/پرداخت</button>
          <button type="button" onClick={() => setModal({ type: 'incomeExpense', direction: 'payment' })}><WalletCards size={16} /> هزینه/درآمد</button>
          <button type="button" onClick={data.refetch}><RefreshCcw size={16} /> به‌روزرسانی</button>
        </div>
      </header>

      {modal && (() => {
        const modalType = typeof modal === 'string' ? modal : modal.type;
        const activeEditBundle = modalDocumentId ? editDocumentBundle : documentBundle;
        return (
          <FinanceModal title={(typeof modal === 'object' && modal.method === 'direct_expense_offset') ? (modal.payment?.direct_settlement_id ? 'اصلاح نسخه‌دار حواله مستقیم' : 'ثبت حواله مستقیم') : modalTitle(modalType)} onClose={() => setModal(null)}>
            {modalType === 'document' && modalDocumentId && activeEditBundle.loading && <p className="muted">در حال دریافت اطلاعات فاکتور برای ویرایش...</p>}
            {modalType === 'document' && (!modalDocumentId || (!activeEditBundle.loading && activeEditBundle.document)) && <FinanceDocumentForm parties={data.parties} orders={data.orders} stock={data.stock} initialDocument={modalDocumentId ? activeEditBundle.document : null} initialItems={modalDocumentId ? activeEditBundle.items : []} busy={busy} onCancel={() => setModal(null)} onSubmit={submitDocument} />}
            {modalType === 'document' && modalDocumentId && !activeEditBundle.loading && activeEditBundle.error && <div className="accounting-message error">{getFriendlyErrorMessage(activeEditBundle.error, 'خطا در دریافت فاکتور برای ویرایش')}</div>}
            {modalType === 'orderInvoice' && <OrderInvoiceForm orders={data.orders} busy={busy} onCancel={() => setModal(null)} onSubmit={submitOrderInvoice} />}
            {modalType === 'payment' && <FinancePaymentForm parties={data.parties} documents={activeDocuments} accounts={data.bankAccounts} cashboxes={data.cashboxes || []} loans={data.loans || []} categories={data.incomeExpenseCategories || []} initialDocumentId={modalDocumentId} initialMethod={typeof modal === 'object' ? modal.method : ''} initialPayment={typeof modal === 'object' ? modal.payment : null} initialDirectLines={typeof modal === 'object' ? (modal.directLines || []) : []} busy={busy} onCancel={() => setModal(null)} onSubmit={submitPayment} />}
            {modalType === 'incomeExpense' && <FinancePaymentForm parties={data.parties} documents={[]} accounts={data.bankAccounts} cashboxes={data.cashboxes || []} loans={data.loans || []} categories={data.incomeExpenseCategories || []} initialDirection={(typeof modal === 'object' && modal.direction) || 'payment'} initialPayment={typeof modal === 'object' ? modal.payment : null} categoryMode busy={busy} onCancel={() => setModal(null)} onSubmit={submitPayment} />}
            {modalType === 'check' && <FinanceCheckForm parties={data.parties} busy={busy} onCancel={() => setModal(null)} onSubmit={submitCheck} />}
            {modalType === 'referral' && <FinanceReferralForm documents={activeDocuments} initialDocumentId={modalDocumentId} busy={busy} onCancel={() => setModal(null)} onSubmit={submitReferral} />}
          </FinanceModal>
        );
      })()}

      {confirmAction && <FinanceConfirmModal action={confirmAction} busy={busy} onClose={() => setConfirmAction(null)} onConfirm={(reason) => {
        const action = confirmAction;
        setConfirmAction(null);
        if (action.type === 'void') runAction(() => voidFinanceDocument(action.id, reason), 'سند باطل شد و از لیست فعال حذف شد.');
        if (action.type === 'return') runAction(() => createSalesReturnFromInvoice(action.id, reason), 'فاکتور برگشتی ساخته شد.');
        if (action.type === 'edit_document') runAction(() => updateFinanceDocument(action.id, { ...action.payload, syncLinkedDocuments: true, edit_reason: reason }), 'فاکتور و اسناد مرتبط با آن ویرایش و همگام شد.');
      }} />}
      {investmentModal && <InvestmentModal initial={investmentModal.item} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setInvestmentModal(null)} onSubmit={(payload) => runAction(() => investmentModal.item ? updateFinanceInvestment(investmentModal.item.id, payload) : createFinanceInvestment(payload), investmentModal.item ? 'اطلاعات ارزش‌گذاری سرمایه‌گذاری ویرایش شد.' : payload.acquisition_mode === 'existing_asset' ? 'دارایی از قبل موجود بدون برداشت از بانک/صندوق ثبت شد.' : 'خرید سرمایه‌گذاری و برداشت حساب به‌صورت اتمیک ثبت شد.')} />}
      {investmentSaleModal && <InvestmentSaleModal investment={investmentSaleModal.item} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setInvestmentSaleModal(null)} onSubmit={(payload) => runAction(() => sellFinanceInvestmentFull(investmentSaleModal.item.id, payload), 'فروش کامل سرمایه‌گذاری و واریز خالص وجه به حساب مقصد ثبت شد.')} />}
      {fixedAssetModal && <FixedAssetModal initial={fixedAssetModal.item} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setFixedAssetModal(null)} onSubmit={(payload) => runAction(() => createFixedAsset(payload), payload.acquisition_mode === 'existing_asset' ? 'دارایی از قبل موجود با سند افتتاحیه ثبت شد (بدون گردش بانک/صندوق).' : 'خرید دارایی ثابت و برداشت حساب به‌صورت اتمیک ثبت شد.')} />}
      {fixedAssetCapexModal && <FixedAssetCapexModal asset={fixedAssetCapexModal.item} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setFixedAssetCapexModal(null)} onSubmit={(payload) => { const state = { result: null }; return runAction(async () => { state.result = await addFixedAssetCapex(fixedAssetCapexModal.item.id, payload); }, () => { const r = state.result; const asset = fixedAssetCapexModal.item; if (!r) return 'اصلاح کلی (capex) به بهای دارایی افزوده شد.'; const monthly = Number(asset.useful_life_months) > 0 ? (Number(r.new_cost) - Number(asset.salvage_rial)) / Number(asset.useful_life_months) : 0; return `اصلاح کلی ثبت شد؛ بهای جدید ${formatMoney(r.new_cost, 'fa')} ریال · استهلاک ماهانهٔ جدید ${formatMoney(monthly, 'fa')} ریال`; }); }} />}
      {fixedAssetSaleModal && <FixedAssetSaleModal asset={fixedAssetSaleModal.item} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setFixedAssetSaleModal(null)} onSubmit={(payload) => { const state = { result: null }; return runAction(async () => { state.result = await sellFixedAsset(fixedAssetSaleModal.item.id, payload); }, () => { const r = state.result; if (!r) return 'فروش دارایی ثابت ثبت شد.'; const gain = Number(r.gain_loss || 0); return `فروش دارایی ثبت شد · ${gain >= 0 ? 'سود' : 'زیان'} ${formatMoney(Math.abs(gain), 'fa')} ریال (بهای دفتری ${formatMoney(r.book_value, 'fa')}، وجه فروش ${formatMoney(r.sale_amount, 'fa')})`; }); }} />}
      {depreciationModal && <DepreciationRunModal assets={data.fixedAssets || []} busy={busy} onClose={() => setDepreciationModal(null)} onSubmit={(payload) => { const state = { result: null }; return runAction(async () => { state.result = await runFixedAssetDepreciation(payload.period); }, () => { const r = state.result || {}; const skipped = Number(r.skipped_assets || 0); return `استهلاک دورهٔ ${r.period || ''} ثبت شد: ${Number(r.created_assets || 0)} دارایی · جمع ${formatMoney(r.total_amount || 0, 'fa')} ریال${skipped > 0 ? ` · ${skipped} مورد تکراری/غیرقابل محاسبه رد شد` : ''}`; }); }} />}
      {partyModal && <PartyModal initial={partyModal.party} busy={busy} onClose={() => setPartyModal(null)} onDelete={(party) => { setPartyModal(null); setPartyDeleteModal({ party }); }} onSubmit={(payload) => runAction(() => partyModal.party ? updateFinanceParty(partyModal.party.party_id || partyModal.party.id, payload) : createFinanceParty(payload), partyModal.party ? 'اطلاعات شخص ویرایش شد.' : 'شخص جدید ثبت و با بانک مشتریان هماهنگ شد.')} />}
      {partyDeleteModal && <PartyDeleteModal party={partyDeleteModal.party} busy={busy} onClose={() => setPartyDeleteModal(null)} onConfirm={(reason) => runAction(() => archiveFinanceParty(partyDeleteModal.party.party_id || partyDeleteModal.party.id, reason), 'شخص مالی حذف/غیرفعال شد و از لیست خارج شد.')} />}
      {partyImportModal && <PartyImportModal busy={busy} onClose={() => setPartyImportModal(false)} onSubmit={(rows) => runAction(() => createFinancePartiesBulk(rows), `${rows.length} شخص از فایل اکسل ثبت شد.`)} />}
      {incomeExpenseCategoryModal && <IncomeExpenseCategoryModal initial={incomeExpenseCategoryModal.category} type={incomeExpenseCategoryModal.type} categories={data.incomeExpenseCategories || []} busy={busy} onClose={() => setIncomeExpenseCategoryModal(null)} onSubmit={(payload) => runAction(() => incomeExpenseCategoryModal.category ? updateFinanceIncomeExpenseCategory(incomeExpenseCategoryModal.category.id, payload) : createFinanceIncomeExpenseCategory(payload), incomeExpenseCategoryModal.category ? 'دسته ویرایش شد.' : 'دسته هزینه/درآمد ثبت شد.')} onArchive={(category) => runAction(() => archiveFinanceIncomeExpenseCategory(category.id), 'دسته غیرفعال شد.')} />}
      {incomeExpensePaymentDeleteModal && <IncomeExpensePaymentDeleteModal payment={incomeExpensePaymentDeleteModal.payment} busy={busy} onClose={() => setIncomeExpensePaymentDeleteModal(null)} onConfirm={(reason) => runAction(() => voidFinancePayment(incomeExpensePaymentDeleteModal.payment.id, reason), 'سند هزینه/درآمد باطل و از لیست فعال حذف شد.')} />}
      {orderCostModal && <OrderCostModal order={orderCostModal.order} busy={busy} onClose={() => setOrderCostModal(null)} onSubmit={(payload) => runAction(() => createFinanceOrderCost(payload), 'هزینه سفارش ثبت شد و در سود سفارش لحاظ می‌شود.')} />}
      {loanModal && <LoanModal initial={loanModal.loan} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setLoanModal(null)} onSubmit={(payload) => { const disburse = !loanModal.loan && payload.loan.disburse === 'yes' && payload.disbursement?.account; return runAction(() => loanModal.loan ? updateFinanceLoan(loanModal.loan.id, payload) : disburse ? createFinanceLoanWithDisbursement({ loan: payload.loan, disbursement: payload.disbursement }) : createFinanceLoan(payload), loanModal.loan ? 'اطلاعات وام و اقساط باز ویرایش شد.' : disburse ? `وام و واریز وجه اتمیک ثبت شد؛ ماندهٔ حساب +${formatMoney(payload.disbursement.amount || payload.loan.principal_amount, 'fa')} ریال و بدهی وام در 2010 ثبت شد.` : 'وام و برنامه اقساط ثبت شد (بدون گردش مالی).'); }} />}
      {loanDisburseModal && <LoanDisbursementModal loan={loanDisburseModal.loan} accounts={data.treasuryAccounts || []} busy={busy} onClose={() => setLoanDisburseModal(null)} onSubmit={(payload) => { const state = { result: null }; return runAction(async () => { state.result = await addLoanDisbursement(loanDisburseModal.loan.id, payload); }, () => `واریز وام ثبت شد؛ ماندهٔ حساب +${formatMoney(state.result?.amount || payload.amount_rial, 'fa')} ریال و بدهی وام در 2010 ثبت شد.`); }} />}
      {loanDeleteModal && <LoanDeleteModal loan={loanDeleteModal.loan} busy={busy} onClose={() => setLoanDeleteModal(null)} onConfirm={(reason) => runAction(() => archiveFinanceLoan(loanDeleteModal.loan.id, reason), 'وام حذف/بایگانی شد و از لیست فعال خارج شد.')} />}
      {payrollEmployeeModal && <PayrollEmployeeModal initial={payrollEmployeeModal.employee} busy={busy} onClose={() => setPayrollEmployeeModal(null)} onSubmit={(payload) => runAction(() => payrollEmployeeModal.employee ? updateFinancePayrollEmployee(payrollEmployeeModal.employee.id, payload) : createFinancePayrollEmployee(payload), payrollEmployeeModal.employee ? 'اطلاعات کارمند ویرایش شد.' : 'کارمند حقوق و دستمزد ثبت شد.')} />}
      {payrollSlipModal && <PayrollSlipModal initial={payrollSlipModal.slip} employee={payrollSlipModal.employee} employees={data.payrollEmployees || []} lines={data.payrollLines || []} slips={data.payrollSlips || []} busy={busy} onClose={() => setPayrollSlipModal(null)} onSubmit={(payload) => runAction(() => saveFinancePayrollSlip(payload), payrollSlipModal.slip ? 'فیش حقوقی ویرایش شد.' : 'فیش حقوقی ثبت شد.')} />}
      {payrollPaymentModal && <PayrollPaymentModal slip={payrollPaymentModal.slip} payment={payrollPaymentModal.payment} accounts={data.bankAccounts || []} cashboxes={data.cashboxes || []} busy={busy} onClose={() => setPayrollPaymentModal(null)} onSubmit={(payload) => runAction(() => payrollPaymentModal.payment ? updateFinancePayrollPayment(payload) : registerFinancePayrollPayment(payload), payrollPaymentModal.payment ? 'سند پرداخت حقوق ویرایش و گردش حساب و سند حسابداری آن همگام شد.' : 'سند پرداخت حقوق ثبت شد و مانده فیش کاهش یافت.')} />}
      {payrollDeleteModal && <PayrollDeleteModal item={payrollDeleteModal.item} kind={payrollDeleteModal.kind} busy={busy} onClose={() => setPayrollDeleteModal(null)} onConfirm={(reason) => runAction(() => payrollDeleteModal.kind === 'employee' ? archiveFinancePayrollEmployee(payrollDeleteModal.item.id, reason) : payrollDeleteModal.kind === 'payment' ? voidFinancePayrollPayment(payrollDeleteModal.item.id, reason) : archiveFinancePayrollSlip(payrollDeleteModal.item.id, reason), payrollDeleteModal.kind === 'employee' ? 'کارمند حذف/غیرفعال شد.' : payrollDeleteModal.kind === 'payment' ? 'سند پرداخت حقوق باطل شد؛ مبلغ به مانده فیش برگشت و گردش حساب همگام شد.' : 'فیش حقوقی حذف/بایگانی شد.')} />}
      {loanPaymentModal && <LoanPaymentModal installment={loanPaymentModal.installment} payments={data.payments} bankAccounts={data.bankAccounts || []} cashboxes={data.cashboxes || []} busy={busy} onClose={() => setLoanPaymentModal(null)} onSubmit={(payload) => { if (payload.mode === 'document') return runAction(() => registerFinanceLoanPayment(payload), 'سند پرداخت وام در دریافت/پرداخت ثبت و به اقساط متصل شد.'); return runAction(() => markFinanceLoanInstallmentPaid(payload), payload.mode === 'none' ? 'تسویه قسط وام بدون سند ثبت شد.' : 'پرداخت قسط وام به سند موجود متصل شد.'); }} />}
      {loanInstallmentEditModal && <LoanInstallmentEditModal installment={loanInstallmentEditModal} busy={busy} onClose={() => setLoanInstallmentEditModal(null)} onSubmit={(payload) => runAction(() => updateFinanceLoanInstallment(loanInstallmentEditModal.id, payload), 'اطلاعات قسط وام ویرایش شد.')} />}
      {journalViewer && <JournalEntryModal viewer={journalViewer} busy={busy} onClose={() => setJournalViewer(null)} />}
      {loanInstallmentDetail && <LoanInstallmentDetailModal installment={loanInstallmentDetail} busy={busy} onClose={() => setLoanInstallmentDetail(null)} onViewJournal={(installment) => { setLoanInstallmentDetail(null); setJournalViewer(installment.payment_id ? { paymentId: installment.payment_id, title: `سند پرداخت قسط ${installment.installment_no || ''}` } : null); }} onDeletePayment={(installmentId) => { if (window.confirm('پرداخت این قسط حذف امن شود؟ پس از تأیید، مبلغ به مانده قسط برمی‌گردد و می‌توانید دوباره پرداخت ثبت کنید. اگر سند پرداخت مشترک چند قسط باشد، همهٔ اقساط مرتبط با همان سند بازگردانده می‌شوند؛ پرداخت بدون سند هم حذف می‌شود.')) { setLoanInstallmentDetail(null); runAction(() => voidFinanceLoanInstallmentPayment(installmentId, 'حذف پرداخت قسط از جزئیات وام'), 'پرداخت قسط حذف شد و مانده قسط بازگردانده شد.'); }}} />}
      {accountModal && <BankAccountModal initial={accountModal.account} busy={busy} onClose={() => setAccountModal(null)} onSubmit={(payload) => runAction(() => accountModal.account ? updateFinanceBankAccount(accountModal.account.id || accountModal.account.account_id, payload) : createFinanceBankAccount(payload), accountModal.account ? 'اطلاعات حساب/کارت ویرایش شد.' : 'حساب/کارت بانکی اضافه شد.')} />}
      {statementDetail?.type === 'document' && <div className="finance-detail-modal-backdrop" onMouseDown={(e)=>e.target===e.currentTarget&&setStatementDetail(null)}><div className="finance-detail-modal"><FinanceDocumentDetails bundle={statementDocumentBundle} loading={statementDocumentBundle.loading} busy={busy} onPost={(id) => runAction(() => postFinanceDocument(id), 'سند حسابداری فاکتور ثبت شد.')} onEdit={(id) => setModal({ type: 'document', documentId: id })} onConvert={(id) => runAction(() => convertProformaToInvoice(id), 'پیش‌فاکتور به فاکتور تبدیل شد.')} onVoid={(id) => setConfirmAction({ type: 'void', id, title: 'ابطال فاکتور', message: 'آیا از ابطال این سند مطمئن هستید؟' })} onReturn={(id) => setConfirmAction({ type: 'return', id, title: 'فاکتور برگشتی', message: 'دلیل فاکتور برگشتی را وارد کنید.' })} onNewPayment={(id) => setModal({ type: 'payment', documentId: id })} onNewReferral={(id) => setModal({ type: 'referral', documentId: id })} onClose={() => setStatementDetail(null)} /></div></div>}
      {statementDetail?.type === 'payment' && <PaymentDetailModal payment={statementDetail.payment} row={statementDetail.row} onClose={() => setStatementDetail(null)} />}
      {directExpenseDetailId && <DirectTransferDetailModal rows={directExpenseDetailRows} busy={busy} onClose={() => setDirectExpenseDetailId(null)} onOpenVersion={setDirectExpenseDetailId} onEdit={() => editDirectExpenseOffset(directExpenseDetailRows)} onVoid={(reason) => { const settlementId = directExpenseDetailId; setDirectExpenseDetailId(null); runAction(() => voidDirectTransfer(settlementId, reason), 'حواله مستقیم به‌صورت امن باطل شد؛ تمام آثار فعال اشخاص، هزینه‌ها و فاکتور مرتبط بازگردانده شدند و سابقه حسابرسی باقی ماند.'); }} />}
      {accountDeleteModal && <BankAccountDeleteModal account={accountDeleteModal.account} busy={busy} isAdmin={isAdmin} onClose={() => setAccountDeleteModal(null)} onConfirm={(reason) => runAction(() => archiveFinanceBankAccount(accountDeleteModal.account.id || accountDeleteModal.account.account_id, reason), 'حساب/کارت بانکی با تأیید مدیر غیرفعال شد.')} />}

      <nav className="accounting-tabs">
        {Object.entries(t.tabs).map(([key, label]) => <button key={key} className={tab === key ? 'active' : ''} onClick={() => setTab(key)}>{label}</button>)}
      </nav>

      {notice && <div className="accounting-message">{notice}</div>}
      {data.loading && <div className="accounting-message">{t.loading}</div>}
      {!data.loading && data.error && <div className="accounting-message error">{getFriendlyErrorMessage(data.error, t.error)}<br /><small dir="ltr">{getTechnicalErrorMessage(data.error)}</small></div>}

      {!data.loading && tab === 'overview' && <Overview kpis={kpis} dashboard={data.dashboard} docs={activeDocuments} profit={data.profitability} payments={data.paymentLedger} checks={data.checks} lang={lang} t={t} setTab={setTab} />}
      {!data.loading && tab === 'documents' && <DocumentsSection docs={activeDocuments} purchaseInventoryReconciliation={data.purchaseInventoryReconciliation || []} selectedDocument={selectedDocument} documentBundle={documentBundle} lang={lang} t={t} busy={busy} onSelect={setSelectedDocumentId} onCloseDetails={() => setSelectedDocumentId(null)} onSyncPurchase={(id, reason, force) => runAction(() => syncPurchaseInvoiceInventory(id, reason, force), 'فاکتور خرید و سند ورود انبار همگام شدند.')} onBatchSyncPurchase={(rows) => runAction(async () => { const failures=[]; for (const row of rows) { try { await syncPurchaseInvoiceInventory(row.id, 'تطبیق و اعمال فاکتور خرید تاریخی', row.possible_manual_receipt); } catch (error) { failures.push(`${row.doc_number}: ${error.message}`); } } if (failures.length) throw new Error(`بخشی از تطبیق‌ها ناموفق بود: ${failures.join(' | ')}`); }, `${rows.length} فاکتور خرید تاریخی با انبار تطبیق و اعمال شد.`)} onPost={(id) => runAction(() => postFinanceDocument(id), 'سند حسابداری فاکتور ثبت شد.')} onEdit={(id) => setModal({ type: 'document', documentId: id })} onConvert={(id) => runAction(() => convertProformaToInvoice(id), 'پیش‌فاکتور به فاکتور تبدیل شد و به فاکتور فروش منتقل شد.')} onVoid={(id) => setConfirmAction({ type: 'void', id, title: 'ابطال فاکتور', message: 'آیا از ابطال این سند مطمئن هستید؟ بعد از ابطال از لیست فعال حذف می‌شود.' })} onReturn={(id) => setConfirmAction({ type: 'return', id, title: 'فاکتور برگشتی', message: 'دلیل و توضیح ایجاد فاکتور برگشتی را وارد کنید.' })} onNewPayment={(id) => setModal({ type: 'payment', documentId: id })} onNewReferral={(id) => setModal({ type: 'referral', documentId: id })} />}
      {!data.loading && tab === 'parties' && <PartiesSection parties={filteredParties} allParties={data.parties} payments={data.payments} filter={partyFilter} setFilter={setPartyFilter} selectedPartyId={selectedPartyId} setSelectedPartyId={setSelectedPartyId} selectedParty={selectedParty} statement={statement} statementFlowFilter={statementFlowFilter} setStatementFlowFilter={setStatementFlowFilter} lang={lang} t={t} onNewParty={() => setPartyModal({})} onEditParty={(party) => setPartyModal({ party })} onDeleteParty={(party) => setPartyDeleteModal({ party })} onImportParties={() => setPartyImportModal(true)} onDownloadTemplate={downloadPartyImportTemplate} onOpenStatementDocument={(documentId, row) => setStatementDetail({ type: 'document', documentId, row })} onOpenStatementPayment={(payment, row) => { const directDetail = (data.directExpenseDetails || []).find((item) => item.payment_id === (payment?.id || row?.payment_id)); const settlementId = payment?.source_record_id || row?.source_record_id || directDetail?.settlement_id; if ((payment?.method === 'direct_expense_offset' || directDetail) && settlementId) setDirectExpenseDetailId(settlementId); else setStatementDetail({ type: 'payment', payment, row }); }} currencyDisplay={currencyDisplay} />}
      {!data.loading && tab === 'cashflow' && <CashFlowSection accounts={data.treasuryAccounts} bankAccounts={data.bankAccounts} ledger={data.paymentLedger} investments={data.investments} lang={lang} onNewPayment={() => setModal('payment')} onDeletePayment={(payment) => { if (window.confirm(`سند ${payment.payment_number || ''} باطل و از لیست فعال حذف شود؟ این عملیات سابقه حسابداری را حفظ می‌کند و مبلغ دیگر در مانده حساب محاسبه نمی‌شود.`)) runAction(() => voidFinancePayment(payment.id, 'ابطال از صندوق و گردش حساب'), 'سند باطل و از لیست فعال حذف شد.'); }} onNewIncomeExpense={(direction) => setModal({ type: 'incomeExpense', direction })} onEditPayment={openPaymentEdit} onOpenJournal={(row) => setJournalViewer(row.journal_entry_id ? { entryId: row.journal_entry_id, title: `سند حسابداری ${row.journal_entry_number || ''}` } : null)} onNewAccount={() => setAccountModal({})} onEditAccount={(account) => setAccountModal({ account })} onDeleteAccount={(account) => setAccountDeleteModal({ account })} isAdmin={isAdmin} onNewInvestment={() => setInvestmentModal({})} onEditInvestment={(item) => setInvestmentModal({ item })} onSellInvestment={(item) => setInvestmentSaleModal({ item })} onArchiveInvestment={(item) => runAction(() => archiveFinanceInvestment(item.id), 'سرمایه‌گذاری آرشیو شد.')} fixedAssets={data.fixedAssets || []} onNewFixedAsset={() => setFixedAssetModal({})} onCapexFixedAsset={(item) => setFixedAssetCapexModal({ item })} onSellFixedAsset={(item) => setFixedAssetSaleModal({ item })} onRunDepreciation={() => setDepreciationModal({})} />}
      {!data.loading && tab === 'incomeExpense' && <IncomeExpenseSection categories={data.incomeExpenseCategories || []} ledger={data.incomeExpenseLedger || []} directExpenseDetails={data.directExpenseDetails || []} lang={lang} onNewCategory={(type) => setIncomeExpenseCategoryModal({ type })} onEditCategory={(category) => setIncomeExpenseCategoryModal({ category, type: category.category_type })} onNewPayment={(direction) => setModal({ type: 'incomeExpense', direction })} onNewDirectExpense={() => setModal({ type: 'payment', method: 'direct_expense_offset' })} onViewDirectExpense={(settlementId) => setDirectExpenseDetailId(settlementId)} onEditPayment={(payment) => setModal({ type: 'incomeExpense', direction: payment.direction, payment })} onVoidPayment={(payment) => setIncomeExpensePaymentDeleteModal({ payment })} />}
      {!data.loading && tab === 'checks' && <ChecksSection checks={data.checks} parties={data.parties} accounts={data.bankAccounts} lang={lang} busy={busy} onNewCheck={() => setModal('check')} onSettle={(payload) => runAction(() => settleFinanceCheck(payload), 'وضعیت چک و گردش بانک ثبت شد.')} onChangeStatus={(id, status) => runAction(() => updateFinanceCheckStatus(id, status), 'وضعیت چک تغییر کرد.')} />}
      {!data.loading && tab === 'itemKardex' && <ItemKardexSection stock={data.stock} rows={data.itemKardex} lastSales={data.itemLastSales} lang={lang} />}
      {!data.loading && tab === 'profitability' && <ProfitCard rows={data.profitability} lang={lang} t={t} full onAddCost={(order) => setOrderCostModal({ order })} orderCosts={data.orderCosts} />}
      {!data.loading && tab === 'payroll' && <PayrollSection employees={data.payrollEmployees || []} slips={data.payrollSlips || []} lines={data.payrollLines || []} payments={data.payrollPayments || []} lang={lang} busy={busy} onNewEmployee={() => setPayrollEmployeeModal({})} onEditEmployee={(employee) => setPayrollEmployeeModal({ employee })} onDeleteEmployee={(employee) => setPayrollDeleteModal({ kind: 'employee', item: employee })} onNewSlip={(employee) => setPayrollSlipModal({ employee })} onEditSlip={(slip) => setPayrollSlipModal({ slip })} onPaySlip={(slip) => setPayrollPaymentModal({ slip })} onEditPayment={(payment, slip) => setPayrollPaymentModal({ payment, slip })} onDeletePayment={(payment) => setPayrollDeleteModal({ kind: 'payment', item: payment })} onDeleteSlip={(slip) => setPayrollDeleteModal({ kind: 'slip', item: slip })} /> }
      {!data.loading && tab === 'loans' && <LoansSection loans={data.loans || []} installments={data.loanInstallments || []} payments={data.payments || []} lang={lang} busy={busy} onNewLoan={() => setLoanModal({})} onEditLoan={(loan) => setLoanModal({ loan })} onDeleteLoan={(loan) => setLoanDeleteModal({ loan })} onPayInstallment={(installment) => setLoanPaymentModal({ installment })} onDisburseLoan={(loan) => setLoanDisburseModal({ loan })} onEditInstallment={(installment) => setLoanInstallmentEditModal(installment)} onViewInstallment={(installment) => setLoanInstallmentDetail(installment)} onOpenJournal={(installment) => setJournalViewer(installment.payment_id ? { paymentId: installment.payment_id, title: `سند پرداخت قسط ${installment.installment_no || ''}` } : null)} onDeleteInstallmentPayment={(installment) => { if (window.confirm('پرداخت این قسط حذف امن شود؟ مبلغ به مانده قسط برمی‌گردد؛ اگر سند پرداخت مشترک چند قسط باشد همهٔ اقساط مرتبط بازگردانده می‌شوند.')) runAction(() => voidFinanceLoanInstallmentPayment(installment.id, 'حذف پرداخت قسط از جدول وام'), 'پرداخت قسط حذف شد و مانده بازگردانده شد.'); }} />}
      {!data.loading && tab === 'fiscal' && <FiscalSection fiscalYears={data.fiscalYears} fiscalPeriods={data.fiscalPeriods} lang={lang} busy={busy} onCreateYear={(payload) => runAction(() => createFinanceFiscalYear(payload), 'سال مالی جدید ثبت شد و ۱۲ ماه آن به‌صورت خودکار ساخته شد.')} onClosePeriod={(id) => runAction(() => closeFiscalPeriod(id), 'ماه مالی بسته شد.')} onReopenPeriod={(id) => runAction(() => reopenFiscalPeriod(id), 'ماه مالی بازگشایی شد.')} onCloseYear={(id) => runAction(() => closeFiscalYear(id), 'سال مالی و همه ماه‌های آن بسته شد.')} onReopenYear={(id) => runAction(() => reopenFiscalYear(id), 'سال مالی و همه ماه‌های آن بازگشایی شد.')} />}
      {!data.loading && tab === 'referrals' && <div className="accounting-grid"><ReferralPanel sourceModule="accounting" title="ارجاعات" defaultTarget="sales" /></div>}
      {!data.loading && tab === 'settings' && <SettingsSection numbering={data.numbering} ioDocuments={data.ioDocuments} lang={lang} busy={busy} currencyDisplay={currencyDisplay} onCurrencyDisplayChange={changeCurrencyDisplay} onUpdateNumbering={(ruleKey, patch) => runAction(() => updateNumberingRule(ruleKey, patch), 'تنظیمات شماره‌گذاری ذخیره شد.')} onAddIo={(type) => runAction(() => createIoDocument({ io_type: type, title_fa: type === 'incoming' ? 'سند ورودی نمونه' : 'سند خروجی نمونه', source_module: 'accounting', status: 'registered' }), 'سند ورودی/خروجی ثبت شد.')} />}
    </div>
  );
}

function Overview({ kpis, docs, profit, payments, checks, lang, t, setTab }) {
  return <>
    <section className="finance-kpi-grid clickable-kpis">
      {kpis.map((kpi) => <button key={kpi.label} className="kpi-button" onClick={() => setTab(kpi.target || 'cashflow')}><FinanceKPI {...kpi} lang={lang} /></button>)}
      <button className="kpi-button" onClick={() => setTab('referrals')}><div className="finance-kpi referral-kpi"><ClipboardList size={20} /><span>{t.openReferrals}</span><strong>مشاهده</strong></div></button>
    </section>
    <div className="accounting-grid three overview-finance-grid">
      <DocumentsCard title="آخرین فاکتورها" docs={docs.filter(d=>d.document_type!=='sales_proforma').slice(0, 10)} lang={lang} t={t} />
      <section className="finance-card"><CardHeader icon={Banknote} title="آخرین گردش بانک و صندوق" />{payments.length ? <div className="table-scroll limited-list"><table className="finance-table compact"><thead><tr><th>تاریخ</th><th>حساب</th><th>نوع</th><th>مبلغ</th></tr></thead><tbody>{payments.slice(0, 12).map(p=><tr key={p.id}><td>{formatDate(p.payment_date, lang)}</td><td>{p.account_name || '—'}</td><td>{p.direction==='receipt'?'واریز':'برداشت'}</td><td>{formatMoney(p.amount, lang)}</td></tr>)}</tbody></table></div> : <Empty t={t}/>}</section>
      <section className="finance-card"><CardHeader icon={WalletCards} title="چک‌های نزدیک و باز" />{checks.length ? <div className="table-scroll limited-list"><table className="finance-table compact"><thead><tr><th>کد</th><th>سررسید</th><th>وضعیت</th><th>مبلغ</th></tr></thead><tbody>{checks.slice(0, 12).map(c=><tr key={c.id}><td dir="ltr">{c.internal_check_code||c.check_number}</td><td>{formatDate(c.due_date, lang)}</td><td><StatusBadge status={c.status} lang={lang}/></td><td>{formatMoney(c.amount, lang)}</td></tr>)}</tbody></table></div> : <Empty t={t}/>}</section>
    </div>
    <div className="accounting-grid"><ProfitCard rows={profit.slice(0, 12)} lang={lang} t={t} /></div>
  </>;
}
function FinanceKPI({ label, value, icon: Icon, accent, lang }) {
  return <div className={`finance-kpi ${accent}`}><Icon size={20} /><span>{label}</span><strong>{formatMoney(value, lang)}</strong></div>;
}

function DocumentsSection({ docs, purchaseInventoryReconciliation = [], selectedDocument, documentBundle, lang, t, busy, onSelect, onCloseDetails, onSyncPurchase, onBatchSyncPurchase, onPost, onEdit, onConvert, onVoid, onReturn, onNewPayment, onNewReferral }) {
  const [showPurchaseReconciliation, setShowPurchaseReconciliation] = useState(false);
  const [selectedHistoricalPurchases, setSelectedHistoricalPurchases] = useState([]);
  const proformas = docs.filter(d => d.document_type === 'sales_proforma' && !docs.some(inv => inv.converted_from_document_id === d.id && inv.status !== 'void'));
  const salesInvoices = docs.filter(d => ['sales_invoice', 'sales_return'].includes(d.document_type));
  const purchaseInvoices = docs.filter(d => ['purchase_invoice', 'purchase_return', 'expense_invoice'].includes(d.document_type));
  const otherDocs = docs.filter(d => !['sales_proforma','sales_invoice','sales_return','purchase_invoice','purchase_return','expense_invoice'].includes(d.document_type));
  const purchaseCandidates = purchaseInventoryReconciliation.filter((row) => ['approved','sent','partially_paid','paid'].includes(row.status) && ['ready','review_required'].includes(row.reconciliation_status));
  function openPurchaseReconciliation() {
    setSelectedHistoricalPurchases(purchaseCandidates.filter((row) => row.reconciliation_status === 'ready').map((row) => row.id));
    setShowPurchaseReconciliation(true);
  }
  function toggleHistoricalPurchase(id) {
    setSelectedHistoricalPurchases((ids) => ids.includes(id) ? ids.filter((value) => value !== id) : [...ids,id]);
  }
  const quickBundle = selectedDocument ? {
    ...documentBundle,
    document: documentBundle.document || selectedDocument,
    items: documentBundle.document ? documentBundle.items : [],
    payments: documentBundle.document ? documentBundle.payments : [],
    events: documentBundle.document ? documentBundle.events : [],
    referrals: documentBundle.document ? documentBundle.referrals : [],
    ioDocuments: documentBundle.document ? documentBundle.ioDocuments : [],
    party: documentBundle.document ? documentBundle.party : null,
    order: documentBundle.document ? documentBundle.order : null,
  } : documentBundle;
  return <div className="accounting-grid document-workspace finance-doc-split document-modal-workspace">
    {purchaseCandidates.length > 0 && <section className="finance-card purchase-reconciliation-banner"><div><PackageCheck size={22}/><span><b>{formatNumber(purchaseCandidates.length,lang)} فاکتور خرید تاریخی نیازمند تطبیق انبار</b><small>قبل از ساخت رسید خودکار، احتمال رسید دستی بررسی می‌شود تا موجودی دوباره شمرده نشود.</small></span></div><button disabled={busy} onClick={openPurchaseReconciliation}>بررسی و اعمال کنترل‌شده</button></section>}
    <DocumentsCard title="پیش‌فاکتورهای فروش" docs={proformas} lang={lang} t={t} full kind="proforma" onSelect={onSelect} onEdit={onEdit} busy={busy} onConvert={onConvert} onVoid={onVoid} />
    <DocumentsCard title="فاکتورهای فروش" docs={salesInvoices} lang={lang} t={t} full kind="sales" onSelect={onSelect} onEdit={onEdit} busy={busy} onVoid={onVoid} onReturn={onReturn} />
    <DocumentsCard title="فاکتورهای خرید و هزینه" docs={purchaseInvoices} lang={lang} t={t} full kind="purchase" onSelect={onSelect} onEdit={onEdit} busy={busy} onVoid={onVoid} onSyncPurchase={onSyncPurchase} />
    {otherDocs.length > 0 && <DocumentsCard title="سایر اسناد مالی" docs={otherDocs} lang={lang} t={t} full kind="other" onSelect={onSelect} onEdit={onEdit} busy={busy} onVoid={onVoid} />}
    {showPurchaseReconciliation && <div className="finance-detail-modal-backdrop" onMouseDown={(event)=>event.target===event.currentTarget&&setShowPurchaseReconciliation(false)}><div className="finance-detail-modal purchase-reconciliation-modal"><section className="finance-card"><div className="finance-card-header between"><CardHeader icon={PackageCheck} title="تطبیق فاکتورهای خرید قدیمی با انبار" bare/><button className="detail-close-btn" onClick={()=>setShowPurchaseReconciliation(false)}>×</button></div><div className="finance-note warning">ردیف‌های «نیازمند بررسی» رسید دستی مشابه در بازه زمانی نزدیک دارند. انتخاب آن‌ها به‌معنای تأیید شما برای ساخت Delta/رسید خودکار است.</div><div className="table-scroll limited-list"><table className="finance-table"><thead><tr><th>انتخاب</th><th>شماره</th><th>تاریخ</th><th>طرف حساب</th><th>اقلام انباری</th><th>ارزیابی</th></tr></thead><tbody>{purchaseCandidates.map((row)=><tr key={row.id} className={row.reconciliation_status==='review_required'?'overdue':''}><td><input type="checkbox" checked={selectedHistoricalPurchases.includes(row.id)} onChange={()=>toggleHistoricalPurchase(row.id)}/></td><td dir="ltr">{row.doc_number}</td><td>{formatDate(row.issue_date,lang)}</td><td>{row.party_name||'—'}</td><td>{formatNumber(row.inventory_line_count,lang)} ردیف · {formatNumber(row.inventory_quantity,lang)}</td><td>{row.reconciliation_status==='review_required'?<span className="status-badge overdue">احتمال رسید دستی؛ بررسی شود</span>:<span className="status-badge paid">آماده اعمال</span>}</td></tr>)}</tbody></table></div><div className="finance-form-actions"><button onClick={()=>setShowPurchaseReconciliation(false)}>انصراف</button><button disabled={busy||selectedHistoricalPurchases.length===0} onClick={()=>onBatchSyncPurchase?.(purchaseCandidates.filter((row)=>selectedHistoricalPurchases.includes(row.id)))}>اعمال {formatNumber(selectedHistoricalPurchases.length,lang)} فاکتور انتخابی</button></div></section></div></div>}
    {selectedDocument && <div className="finance-detail-modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onCloseDetails?.()}><div className="finance-detail-modal"><FinanceDocumentDetails bundle={quickBundle} loading={documentBundle.loading} busy={busy} onPost={onPost} onEdit={onEdit} onConvert={onConvert} onVoid={onVoid} onReturn={onReturn} onNewPayment={onNewPayment} onNewReferral={onNewReferral} onClose={onCloseDetails} /></div></div>}
  </div>;
}

function DocumentsCard({ title, docs, lang, t, full, kind, onSelect, onEdit, busy, onConvert, onVoid, onReturn, onSyncPurchase }) {
  const [sort, setSort] = useState({ key: 'issue_date', dir: 'desc' });
  const [query, setQuery] = useState('');
  const rows = useMemo(
    () => sortRows((docs || []).filter((document) => financeDocumentMatchesSearch(document, query)), sort),
    [docs, query, sort],
  );
  const th = (key, label) => <th><button className="sort-th" onClick={() => setSort(nextSort(sort, key))}>{label}<span>{sort.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button></th>;
  return <section className="finance-card invoice-list-card">
    <div className="finance-card-header between">
      <CardHeader icon={FileText} title={title} bare />
      {full && <button className="mini-btn" disabled={rows.length === 0} onClick={() => exportDocuments(rows, lang)}>{t.exportCsv}</button>}
    </div>
    {full && <div className="document-search-row">
      <Search size={18} aria-hidden="true" />
      <input value={query} onChange={(event) => setQuery(event.target.value)} autoComplete="off" aria-label={`جست‌وجو در ${title}`} placeholder="جست‌وجوی شماره یا نوع سند، کد/نام مشتری، سفارش، کالا، مبلغ، مانده یا تاریخ..." />
      <span>{formatNumber(rows.length, lang)} از {formatNumber((docs || []).length, lang)}</span>
      {query && <button type="button" onClick={() => setQuery('')} aria-label="پاک‌کردن جست‌وجو">×</button>}
    </div>}
    {rows.length === 0 ? <Empty t={{ ...t, noData: query ? 'سندی مطابق عبارت جست‌وجو پیدا نشد.' : t.noData }} /> : <div className="table-scroll limited-list"><table className="finance-table"><thead><tr>{th('doc_number','شماره')}{th('issue_date','تاریخ')}{th('document_type','نوع')}{th('status','وضعیت')}{th('party_name','شخص')}{th('customer_code','کد مشتری')}{th('order_code','سفارش')}{th('total_amount','مبلغ')}{th('balance_amount','مانده')}{full && <th>عملیات</th>}</tr></thead><tbody>{rows.map((d) => <tr key={d.id} className={d.is_overdue ? 'overdue clickable-row' : 'clickable-row'} onClick={() => onSelect?.(d.id)}><td dir="ltr">{d.doc_number}</td><td>{formatDate(d.issue_date, lang)}</td><td>{docLabel(d.document_type, lang)}</td><td><StatusBadge status={d.status} lang={lang} /></td><td>{d.party_name || '—'}</td><td dir="ltr">{d.customer_code || '—'}</td><td dir="ltr">{d.order_code || '—'}</td><td>{formatInvoiceRialNumber(d.total_amount)}</td><td className={Number(d.balance_amount) > 0 ? 'negative-soft' : 'positive'}>{formatInvoiceRialNumber(d.balance_amount)}</td>{full && <td className="actions-cell" onClick={(e)=>e.stopPropagation()}><button disabled={busy} onClick={() => onSelect?.(d.id)}>جزئیات</button><button disabled={busy || ['void','cancelled'].includes(d.status)} title={['draft','pending_approval'].includes(d.status) ? 'ویرایش پیش‌نویس' : 'اصلاح فاکتور تأییدشده و همگام‌سازی امن اسناد'} onClick={() => onEdit?.(d.id)}>{['draft','pending_approval'].includes(d.status) ? 'ویرایش' : 'اصلاح'}</button><button className="note-action" disabled={busy || ['void','cancelled'].includes(d.status)} title="ثبت / ویرایش جزئیات زیر فاکتور در چاپ" onClick={() => onEdit?.(d.id)}>📝 جزئیات</button>{d.document_type === 'sales_proforma' && <button disabled={busy} onClick={() => onConvert?.(d.id)}>تبدیل</button>}{d.document_type === 'sales_invoice' && <button disabled={busy} onClick={() => onReturn?.(d.id)}>برگشتی</button>}{kind==='purchase'&&d.document_type==='purchase_invoice'&&['approved','sent','partially_paid','paid'].includes(d.status)&&<button disabled={busy} title="ایجاد/همگام‌سازی Idempotent سند ورود انبار" onClick={()=>onSyncPurchase?.(d.id,'همگام‌سازی دستی کنترل‌شده از لیست فاکتورهای خرید',false)}>ورود انبار</button>}<button disabled={busy || d.status === 'void'} onClick={() => onVoid?.(d.id)}>ابطال</button><button onClick={() => printSimpleDocument(d, lang)}>PDF</button></td>}</tr>)}</tbody></table></div>}
  </section>;
}

function PartiesSection({ parties, allParties, payments = [], filter, setFilter, selectedPartyId, setSelectedPartyId, selectedParty, statement, statementFlowFilter, setStatementFlowFilter, lang, t, onNewParty, onEditParty, onDeleteParty, onImportParties, onDownloadTemplate, onOpenStatementDocument, onOpenStatementPayment, currencyDisplay }) {
  const [partySearch, setPartySearch] = useState('');
  const visibleParties = useMemo(() => {
    const q = partySearch.trim().toLowerCase();
    if (!q) return parties;
    return parties.filter((p) => `${p.display_name || ''} ${p.phone || ''} ${p.economic_code || ''} ${p.registration_number || ''} ${p.national_id || ''} ${p.postal_code || ''} ${p.address || ''}`.toLowerCase().includes(q));
  }, [parties, partySearch]);
  return <>
    <div className="accounting-grid two parties-layout">
      <section className="finance-card"><div className="finance-card-header between"><CardHeader icon={Users} title="اشخاص مالی" bare /><div className="actions-cell party-import-actions"><button className="mini-btn" onClick={onNewParty}>＋ شخص جدید</button><button className="mini-btn" onClick={onDownloadTemplate}>قالب Excel</button><button className="mini-btn primary-soft" onClick={onImportParties}>ورود از Excel</button></div></div><div className="toolbar-line parties-toolbar"><input value={partySearch} onChange={(e)=>setPartySearch(e.target.value)} placeholder="جست‌وجوی نام، تلفن، کد اقتصادی، شناسه ملی..." autoComplete="off" /><select value={filter} onChange={(e) => setFilter(e.target.value)}><option value="all">{t.all}</option><option value="debtors">{t.debtors}</option><option value="creditors">{t.creditors}</option><option value="settled">{t.settled}</option></select></div>{visibleParties.length === 0 ? <Empty t={{ noData: partySearch ? 'شخصی با این جست‌وجو پیدا نشد.' : t.noData }} /> : <div className="party-list">{visibleParties.map((p) => <article key={p.party_id} className={selectedPartyId === p.party_id ? 'party-row active party-row-card' : 'party-row party-row-card'}><button type="button" className="party-main-btn" onClick={() => setSelectedPartyId(p.party_id)}><span><strong>{p.display_name}</strong><small>{p.customer_code ? `کد مشتری: ${p.customer_code} · ` : ''}{partyTypeLabel(p.party_type, lang)} · {p.phone || p.economic_code || p.national_id || '—'}</small></span><b className={Number(p.balance) >= 0 ? 'positive' : 'negative'}>{formatMoney(p.balance, lang)}</b></button><div className="party-row-actions"><button type="button" onClick={() => onEditParty?.(p)}>ویرایش</button><button type="button" className="danger" onClick={() => onDeleteParty?.(p)}>حذف</button></div></article>)}</div>}</section>
      <section className="finance-card"><div className="finance-card-header between"><CardHeader icon={BookOpen} title={selectedParty ? `صورت‌حساب: ${selectedParty.display_name}` : 'صورت‌حساب شخص'} bare />{selectedParty && <div className="actions-cell"><span className="muted">واحد خروجی: {currencyDisplay === 'rial' ? 'ریال' : 'تومان'}</span><button className="mini-btn" onClick={() => printStatement(selectedParty, statement.rows, lang, currencyDisplay)}>{t.printPdf}</button><button className="mini-btn" onClick={() => exportStatement(selectedParty, statement.rows, lang, currencyDisplay)}>خروجی Excel</button></div>}</div><div className="toolbar-line"><select value={statementFlowFilter} onChange={(e) => setStatementFlowFilter(e.target.value)}><option value="all">{t.all}</option><option value="debit">{t.debitOnly}</option><option value="credit">{t.creditOnly}</option></select></div>{!selectedPartyId ? <p className="muted">{t.selectParty}</p> : statement.loading ? <p className="muted">{t.loading}</p> : statement.rows.length === 0 ? <Empty t={t} /> : <StatementTable rows={statement.rows} payments={payments} lang={lang} onOpenDocument={onOpenStatementDocument} onOpenPayment={onOpenStatementPayment} />}</section>
    </div>
    <section className="finance-card"><div className="finance-card-header between"><CardHeader icon={ListChecks} title="لیست بدهکاران و بستانکاران" bare /><button className="mini-btn" onClick={() => exportBalances(allParties, filter, lang)}>{t.exportCsv}</button></div><BalanceTable parties={visibleParties} lang={lang} /></section>
  </>;
}


function StatementTable({ rows, payments = [], lang, onOpenDocument, onOpenPayment }) {
  const paymentById = useMemo(() => Object.fromEntries((payments || []).map((p) => [p.id, p])), [payments]);
  const totals = useMemo(() => rows.reduce((a, r) => ({ debit: a.debit + Number(r.debit_amount || 0), credit: a.credit + Number(r.credit_amount || 0) }), { debit: 0, credit: 0 }), [rows]);
  const finalBalance = Number(rows[rows.length - 1]?.running_balance || 0);
  function openRow(row) {
    if (row.document_id) { onOpenDocument?.(row.document_id, row); return; }
    if (row.payment_id) onOpenPayment?.(paymentById[row.payment_id] || null, row);
  }
  return <div className="party-statement-wrap"><div className="statement-summary-cards"><div><span>جمع بدهکار</span><b>{formatMoney(totals.debit, lang)}</b></div><div><span>جمع بستانکار</span><b>{formatMoney(totals.credit, lang)}</b></div><div><span>مانده نهایی</span><b className={finalBalance >= 0 ? 'negative' : 'positive'}>{formatMoney(Math.abs(finalBalance), lang)} · {finalBalance >= 0 ? 'بدهکار' : 'بستانکار'}</b></div></div><div className="table-scroll"><table className="finance-table compact"><thead><tr><th>تاریخ</th><th>شماره</th><th>نوع</th><th>شرح</th><th>بدهکار</th><th>بستانکار</th><th>وضعیت</th><th>مانده</th><th>جزئیات</th></tr></thead><tbody>{rows.map((r, i) => { const clickable = Boolean(r.document_id || r.payment_id); return <tr key={`${r.ref_number}-${i}`} className={clickable ? 'clickable-row statement-clickable-row' : ''} onClick={() => clickable && openRow(r)}><td>{formatDate(r.entry_date, lang)}</td><td dir="ltr">{r.ref_number}</td><td>{entryTypeLabel(r.entry_type, lang)}</td><td>{r.description || '—'}</td><td>{Number(r.debit_amount) ? formatMoney(r.debit_amount, lang) : '—'}</td><td>{Number(r.credit_amount) ? formatMoney(r.credit_amount, lang) : '—'}</td><td>{Number(r.running_balance) >= 0 ? 'بدهکار' : 'بستانکار'}</td><td className={Number(r.running_balance) >= 0 ? 'negative' : 'positive'}>{formatMoney(Math.abs(r.running_balance), lang)}</td><td>{clickable ? <button type="button" className="mini-btn" onClick={(e)=>{e.stopPropagation();openRow(r);}}>مشاهده</button> : '—'}</td></tr>; })}</tbody></table></div></div>;
}

function PaymentDetailModal({ payment, row, onClose }) {
  const direction = payment?.direction || row?.entry_type;
  const isReceipt = direction === 'receipt';
  const amount = payment?.amount ?? (isReceipt ? row?.credit_amount : row?.debit_amount);
  return <div className="finance-detail-modal-backdrop" onMouseDown={(e)=>e.target===e.currentTarget&&onClose()}><div className="finance-detail-modal payment-detail-modal"><section className="finance-card document-detail-card"><header className="detail-header"><div><span className="detail-eyebrow">{isReceipt ? 'سند دریافت' : 'سند پرداخت'}</span><h2 dir="ltr">{payment?.payment_number || row?.ref_number || '—'}</h2><p>{payment?.description || row?.description || 'بدون توضیح'}</p></div><div className="detail-header-actions"><span className={`status-badge ${payment?.status || 'confirmed'}`}>{payment?.status === 'draft' ? 'پیش‌نویس' : payment?.status === 'confirmed' ? 'تأیید شده' : payment?.status || 'ثبت‌شده'}</span><button type="button" className="detail-close-btn" onClick={onClose}>×</button></div></header><div className="detail-grid"><Info label="نوع" value={isReceipt ? 'دریافت / واریز' : 'پرداخت / برداشت'} /><Info label="تاریخ" value={formatDate(payment?.payment_date || row?.entry_date, 'fa')} /><Info label="مبلغ" value={formatMoney(amount, 'fa')} highlight /><Info label="حساب" value={payment?.account_name || '—'} /><Info label="بانک" value={payment?.bank_name || '—'} /><Info label="شخص" value={payment?.party_name || '—'} /><Info label="روش" value={methodLabel(payment?.method, 'fa')} /><Info label="شماره سفارش" value={payment?.order_code || '—'} /></div><div className="detail-block"><h3>شرح سند</h3><p className="muted">{payment?.description || row?.description || 'شرحی ثبت نشده است.'}</p></div></section></div></div>;
}

function DirectTransferDetailModal({ rows = [], busy, onClose, onEdit, onVoid, onOpenVersion }) {
  const [voidReason, setVoidReason] = useState('');
  const header = rows[0];
  if (!header) {
    return <div className="finance-detail-modal-backdrop" onMouseDown={(e)=>e.target===e.currentTarget&&onClose()}><div className="finance-detail-modal payment-detail-modal"><section className="finance-card document-detail-card"><header className="detail-header"><div><span className="detail-eyebrow">حواله مستقیم</span><h2>در حال دریافت جزئیات...</h2></div><button type="button" className="detail-close-btn" onClick={onClose}>×</button></header><p className="muted">اگر جزئیات نمایش داده نشد، یک‌بار «به‌روزرسانی» را بزنید.</p></section></div></div>;
  }
  const isPosted = header.status === 'posted';
  const lineTotal = rows.reduce((sum, row) => sum + Number(row.line_amount || 0), 0);
  const expenseTotal = rows.filter((row) => row.line_type !== 'party_payment').reduce((sum, row) => sum + Number(row.line_amount || 0), 0);
  const partyPaymentTotal = rows.filter((row) => row.line_type === 'party_payment').reduce((sum, row) => sum + Number(row.line_amount || 0), 0);
  return <div className="finance-detail-modal-backdrop" onMouseDown={(e)=>e.target===e.currentTarget&&onClose()}><div className="finance-detail-modal direct-expense-detail-modal"><section className="finance-card document-detail-card"><header className="detail-header"><div><span className="detail-eyebrow">حواله مستقیم غیرنقدی</span><h2 dir="ltr">{header.settlement_number}</h2><p>{header.settlement_description || 'بدون شرح کلی'}</p></div><div className="detail-header-actions"><span className={`status-badge ${isPosted ? 'confirmed' : 'void'}`}>{isPosted ? 'فعال / ثبت‌شده' : 'باطل‌شده'}</span><button type="button" className="detail-close-btn" onClick={onClose}>×</button></div></header>
    <div className="direct-expense-noncash-banner"><ShieldCheck size={20}/><div><b>کاملاً خارج از بانک و صندوق</b><span>مبلغ از صورت‌حساب شخص مبدأ کسر شده، هزینه‌های واقعی ثبت شده‌اند و پرداخت‌های شخصی از طلب مقصد کم شده‌اند؛ هیچ گردش خزانه‌ای ساخته نشده است.</span></div></div>
    <div className="detail-grid"><Info label="شخص مبدأ" value={header.party_name || '—'} /><Info label="تاریخ حواله" value={formatDate(header.settlement_date, 'fa')} /><Info label="مبلغ دریافتی" value={formatMoney(header.total_amount, 'fa')} highlight /><Info label="جمع تخصیص‌ها" value={formatMoney(lineTotal, 'fa')} /><Info label="جمع هزینه‌ها" value={formatMoney(expenseTotal, 'fa')} /><Info label="پرداخت به اشخاص" value={formatMoney(partyPaymentTotal, 'fa')} /><Info label="فاکتور مرتبط" value={header.related_document_number || 'بدون تخصیص'} /><Info label="سفارش مرتبط" value={header.order_code || '—'} /><Info label="شماره دریافت مبدأ" value={header.payment_number || '—'} /><Info label="شماره سند روزنامه" value={header.journal_entry_number || '—'} /></div>
    <div className="detail-block"><h3>ردیف‌های پرداخت حواله</h3><div className="table-scroll"><table className="finance-table compact direct-transfer-detail-table"><thead><tr><th>ردیف</th><th>نوع</th><th>دسته هزینه / شخص مقصد</th><th>اثر حسابداری</th><th>شرح</th><th>مبلغ</th></tr></thead><tbody>{rows.map((row)=>{ const isParty = row.line_type === 'party_payment'; return <tr key={row.line_id}><td>{formatNumber(row.line_no,'fa')}</td><td><span className={`direct-transfer-line-kind ${isParty ? 'party' : 'expense'}`}>{isParty ? 'پرداخت به شخص' : 'هزینه'}</span></td><td>{isParty ? row.target_party_name || '—' : `${row.parent_category_name_fa ? `${row.parent_category_name_fa} / ` : ''}${row.category_name_fa || '—'}`}</td><td>{isParty ? 'کاهش طلب شخص مقصد' : `${row.expense_account_code || '—'} · ${row.expense_account_name_fa || 'حساب هزینه'}`}</td><td>{row.line_description || '—'}</td><td>{formatMoney(row.line_amount,'fa')}</td></tr>;})}</tbody><tfoot><tr><th colSpan="5">جمع دقیق ردیف‌ها = مبلغ دریافتی</th><th>{formatMoney(lineTotal,'fa')}</th></tr></tfoot></table></div></div>
    {(header.replaces_settlement_id || header.replaced_by_settlement_id || header.revision_reason) && <div className="detail-block direct-expense-version-history"><h3>سابقه اصلاح نسخه‌دار</h3>{header.revision_reason && <p><b>دلیل اصلاح:</b> {header.revision_reason}</p>}<div className="actions-cell">{header.replaces_settlement_id && <button type="button" className="mini-btn" onClick={()=>onOpenVersion?.(header.replaces_settlement_id)}>نسخه قبلی: {header.replaces_settlement_number || 'مشاهده'}</button>}{header.replaced_by_settlement_id && <button type="button" className="mini-btn primary-soft" onClick={()=>onOpenVersion?.(header.replaced_by_settlement_id)}>نسخه جایگزین: {header.replaced_by_settlement_number || 'مشاهده'}</button>}</div></div>}
    {!isPosted && <div className="detail-block direct-expense-void-history"><h3>اطلاعات ابطال امن</h3><p>{header.void_reason || 'دلیل ثبت نشده'}</p><small>{header.voided_by_name || '—'} · {header.voided_at ? formatDate(header.voided_at,'fa') : '—'}</small></div>}
    {isPosted && <div className="direct-expense-safe-actions"><label className="finance-field full"><span>دلیل ابطال امن</span><textarea value={voidReason} onChange={(e)=>setVoidReason(e.target.value)} placeholder="برای ابطال، دلیل را وارد کنید؛ آثار فعال معکوس/خارج می‌شوند و هیچ رکورد حسابرسی حذف فیزیکی نمی‌شود." /></label><div className="finance-form-actions"><button type="button" onClick={onClose}>بستن</button><button type="button" onClick={onEdit} disabled={busy}>اصلاح نسخه‌دار</button><button type="button" className="danger-btn" onClick={()=>onVoid?.(voidReason)} disabled={busy || !voidReason.trim()}>ابطال امن حواله</button></div></div>}
    {!isPosted && <div className="finance-form-actions"><button type="button" onClick={onClose}>بستن</button></div>}
  </section></div></div>;
}

function BalanceTable({ parties, lang }) {
  const [sort, setSort] = useState({ key: 'balance', dir: 'desc' });
  const rows = useMemo(() => sortRows(parties.filter((p) => Number(p.balance) !== 0), sort), [parties, sort]);
  const th = (key, label) => <th><button className="sort-th" onClick={() => setSort(nextSort(sort, key))}>{label}<span>{sort.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button></th>;
  return <div className="table-scroll limited-list"><table className="finance-table"><thead><tr>{th('display_name','شخص')}{th('customer_code','کد مشتری')}{th('party_type','نوع')}{th('balance','وضعیت')}{th('total_debit','بدهکار')}{th('total_credit','بستانکار')}{th('balance','مانده')}</tr></thead><tbody>{rows.map((p) => <tr key={p.party_id}><td>{p.display_name}</td><td dir="ltr">{p.customer_code || '—'}</td><td>{partyTypeLabel(p.party_type, lang)}</td><td>{Number(p.balance) > 0 ? 'بدهکار' : 'بستانکار'}</td><td>{Number(p.balance) > 0 ? formatMoney(p.balance, lang) : '—'}</td><td>{Number(p.balance) < 0 ? formatMoney(Math.abs(p.balance), lang) : '—'}</td><td className={Number(p.balance) >= 0 ? 'positive' : 'negative'}>{formatMoney(p.balance, lang)}</td></tr>)}</tbody></table></div>;
}

function CashFlowSection({ accounts, bankAccounts = [], ledger, investments, fixedAssets = [], lang, onNewPayment, onNewIncomeExpense, onEditPayment, onDeletePayment, onOpenJournal, onNewAccount, onEditAccount, onDeleteAccount, isAdmin, onNewInvestment, onEditInvestment, onSellInvestment, onArchiveInvestment, onNewFixedAsset, onCapexFixedAsset, onSellFixedAsset, onRunDepreciation }) {
  const [filters, setFilters] = useState({ accountId: 'all', direction: 'all', from: '', to: '', q: '' });
  const [sort, setSort] = useState({ key: 'payment_date', dir: 'asc' });
  const detailsById = useMemo(() => Object.fromEntries((bankAccounts || []).map((a) => [a.id, a])), [bankAccounts]);
  const enrichedAccounts = useMemo(() => accounts.map((a) => ({ ...a, ...(detailsById[a.account_id] || {}) })).filter((a) => a.is_active !== false), [accounts, detailsById]);
  const filtered = useMemo(() => sortRows(ledger.filter((r) => !['void', 'cancelled', 'draft', 'pending'].includes(r.status) && (filters.accountId === 'all' || r.account_id === filters.accountId) && (filters.direction === 'all' || r.direction === filters.direction) && (!filters.from || r.payment_date >= filters.from) && (!filters.to || r.payment_date <= filters.to) && (!filters.q || `${r.payment_number || ''} ${r.party_name || ''} ${r.description || ''}`.includes(filters.q))), sort), [ledger, filters, sort]);
  const ledgerWithBalances = useMemo(() => {
    const opening = new Map((accounts || []).map((a) => [String(a.account_id), Number(a.opening_balance || 0)]));
    const balances = new Map();
    const initialized = new Set();
    const chronological = [...(ledger || [])].filter((row) => !['void', 'cancelled', 'draft', 'pending'].includes(row.status)).sort((a, b) => `${a.payment_date || ''} ${a.created_at || ''}`.localeCompare(`${b.payment_date || ''} ${b.created_at || ''}`));
    const calculated = new Map();
    chronological.forEach((row) => {
      const source = String(row.account_id || '');
      const amount = Number(row.amount || 0);
      const isOpening = row.method === 'opening_balance';
      const isTransfer = row.method === 'account_transfer';
      let sourceBalance;
      if (isOpening) {
        sourceBalance = amount;
        initialized.add(source);
      } else {
        const previous = initialized.has(source) ? (balances.get(source) || 0) : (opening.get(source) || 0);
        sourceBalance = previous + (isTransfer || row.direction === 'payment' ? -amount : amount);
        initialized.add(source);
      }
      balances.set(source, sourceBalance);
      calculated.set(row.id, sourceBalance);
    });
    return filtered.map((row) => ({ ...row, running_balance: row.running_balance !== null && row.running_balance !== undefined ? Number(row.running_balance) : (calculated.get(row.id) ?? (opening.get(String(row.account_id)) || 0)) }));
  }, [accounts, ledger, filtered]);
  const th = (key, label) => <th><button className="sort-th" onClick={() => setSort(nextSort(sort, key))}>{label}<span>{sort.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button></th>;
  return <div className="accounting-grid cashflow-layout finance-cashflow-full">
    <section className="finance-card cashflow-main-card full-width"><div className="finance-card-header between"><CardHeader icon={Banknote} title="صندوق و گردش حساب" bare /><div className="actions-cell"><button className="mini-btn" onClick={onNewAccount}>＋ افزودن حساب/کارت</button><button className="mini-btn" onClick={onNewPayment}>＋ دریافت/پرداخت</button><button className="mini-btn primary-soft" onClick={() => onNewIncomeExpense?.('payment')}>＋ هزینه/درآمد</button></div></div><div className="cash-account-grid bank-card-grid">{enrichedAccounts.map((a) => <BankFlipCard key={`${a.account_kind}-${a.account_id}`} account={a} lang={lang} onEdit={onEditAccount} onDelete={onDeleteAccount} isAdmin={isAdmin} />)}</div><div className="toolbar-line"><select value={filters.accountId} onChange={(e)=>setFilters({...filters,accountId:e.target.value})}><option value="all">همه حساب‌ها</option>{enrichedAccounts.map(a=><option key={a.account_id} value={a.account_id}>{a.account_name}</option>)}</select><select value={filters.direction} onChange={(e)=>setFilters({...filters,direction:e.target.value})}><option value="all">همه گردش‌ها</option><option value="receipt">واریزی</option><option value="payment">برداشت</option></select><input value={filters.q} onChange={(e)=>setFilters({...filters,q:e.target.value})} placeholder="جست‌وجوی شماره، شخص، شرح..." /></div><div className="table-scroll limited-list tall"><table className="finance-table cashflow-ledger-table"><thead><tr>{th('payment_date','تاریخ')}{th('payment_number','شماره')}{th('account_name','حساب')}{th('party_name','شخص')}{th('direction','نوع')}{th('method','روش')}{th('amount','مبلغ')}<th>مانده حساب</th><th>شرح</th><th>ویرایش</th></tr></thead><tbody>{ledgerWithBalances.map(r=><tr key={r.id}><td>{formatDate(r.payment_date, lang)}</td><td dir="ltr">{r.payment_number}</td><td>{r.account_name || '—'}</td><td>{r.party_name || '—'}</td><td className={r.direction==='receipt'?'receipt-text':'payment-text'}>{r.method === 'opening_balance' ? 'موجودی اول دوره' : r.direction === 'receipt' ? 'واریز' : 'برداشت'}</td><td>{methodLabel(r.method, lang)}</td><td className={r.direction==='receipt'?'receipt-text':'payment-text'}>{formatMoney(r.amount, lang)}</td><td className="running-balance-cell">{r.running_balance === null ? '—' : formatMoney(r.running_balance, lang)}</td><td>{r.description || '—'}</td><td className="cashflow-edit-cell">{r.method === 'opening_balance' ? <span className="finance-note">سیستمی</span> : <><button type="button" className="row-round-edit-btn" title="ویرایش سند دریافت/پرداخت" aria-label="ویرایش سند دریافت/پرداخت" onClick={() => onEditPayment?.(r.method === 'bank_transfer' && String(r.description || '').startsWith('واریز انتقال بین بانکی') ? { ...r, id: r.source_record_id } : r)}><Edit3 size={14} /></button><button type="button" className="row-round-edit-btn danger" title="باطل/حذف از لیست فعال" aria-label="باطل/حذف از لیست فعال" onClick={() => onDeletePayment?.(r.method === 'bank_transfer' && String(r.description || '').startsWith('واریز انتقال بین بانکی') ? { ...r, id: r.source_record_id } : r)}><Trash2 size={14} /></button></>}</td></tr>)}</tbody></table></div></section>
    <section className="finance-card investment-full-card full-width"><div className="finance-card-header between"><CardHeader icon={WalletCards} title="خرید و فروش کامل سرمایه‌گذاری‌ها" bare /><button className="mini-btn" onClick={onNewInvestment}>＋ ثبت خرید / دارایی موجود</button></div>{investments.length === 0 ? <Empty t={{noData:'سرمایه‌گذاری ثبت نشده است.'}}/> : <div className="investment-list investment-list-full investment-ledger-list">{investments.filter((i)=>i.status!=='archived').map(i=><article key={i.id} className={i.status==='sold'?'investment-sold':''}><div className="investment-main"><b>{i.title_fa}</b><span>{investmentType(i.asset_type)} · {formatDate(i.acquisition_date, lang)} · {i.acquisition_mode==='existing_asset'?'دارایی از قبل موجود؛ بدون برداشت نقدی':'خرید پرداخت‌شده'}</span><small>{i.purchase_account_name ? `حساب خرید: ${i.purchase_account_name}` : 'بدون گردش بانک/صندوق در زمان ثبت'}{i.sale_account_name ? ` · حساب فروش: ${i.sale_account_name}` : ''}</small></div><div className="investment-values"><span>ارزش مبنا <b>{formatMoney(i.carrying_amount ?? i.purchase_amount, lang)}</b></span><span>{i.status==='sold'?'خالص فروش':'ارزش برآوردی'} <b>{formatMoney(i.status==='sold'?i.sale_cash_amount:i.current_estimated_value, lang)}</b></span>{i.status==='sold'&&<span className={Number(i.realized_profit_loss)>=0?'positive':'negative'}>سود/زیان <b>{formatMoney(i.realized_profit_loss,lang)}</b></span>}</div><div className="investment-actions"><span className={`finance-status ${i.status}`}>{i.status==='sold'?'فروخته‌شده':'فعال'}</span><button onClick={()=>onEditInvestment(i)}>ارزش‌گذاری/یادداشت</button>{i.status==='active'&&<button className="primary-soft" onClick={()=>onSellInvestment(i)}>فروش کامل</button>}{i.status!=='active'&&<button onClick={()=>onArchiveInvestment(i)}>آرشیو</button>}</div></article>)}</div>}</section>
<section className="finance-card investment-full-card full-width"><div className="finance-card-header between"><CardHeader icon={PackageCheck} title="دارایی‌های ثابت (ماشین‌آلات، نقلیه، اثاثه)" bare /><div className="fixed-asset-header-actions"><button className="mini-btn" onClick={onRunDepreciation}>اجرای استهلاک ماه</button><button className="mini-btn" onClick={onNewFixedAsset}>＋ ثبت دارایی ثابت</button></div></div>{fixedAssets.length === 0 ? <Empty t={{noData:'دارایی ثابتی ثبت نشده است. از «ثبت دارایی ثابت» خرید جدید یا دارایی از قبل موجود را ثبت کنید.'}}/> : <div className="investment-list investment-list-full investment-ledger-list">{fixedAssets.map((a) => { const accTotal = Number(a.accumulated_opening_rial || 0) + Number(a.accumulated_run_rial || 0); return <article key={a.id} className={a.status !== 'active' ? 'investment-sold' : ''}><div className="investment-main"><b>{a.asset_code} · {a.title_fa}</b><span>{fixedAssetCategory(a.category)} · خرید {formatDate(a.acquisition_date, lang)} · بهره‌برداری {formatDate(a.in_service_date, lang)} · عمر مفید {a.useful_life_months} ماه</span><small>{a.location ? `محل: ${a.location}` : ''}{a.acquisition_mode === 'existing_asset' ? ' · ثبت افتتاحیه‌ای؛ بدون گردش نقدی' : ''}{a.status === 'sold' ? ` · فروش در ${formatDate(a.sale_date, lang)}` : ''}{a.notes ? ` · ${a.notes}` : ''}</small></div><div className="investment-values"><span>بهای تمام‌شده <b>{formatMoney(a.cost_rial, lang)}</b></span><span>استهلاک انباشته <b>{formatMoney(accTotal, lang)}</b></span><span>ارزش دفتری <b>{formatMoney(a.book_value_rial, lang)}</b></span><span>استهلاک ماهانه <b>{formatMoney(a.monthly_depreciation_rial ?? 0, lang)}</b></span>{a.status === 'sold' && <span className={Number(a.gain_loss_rial) >= 0 ? 'positive' : 'negative'}>سود/زیان فروش <b>{formatMoney(a.gain_loss_rial, lang)}</b></span>}</div><div className="investment-actions"><span className={`finance-status ${a.status === 'active' ? 'active' : 'sold'}`}>{a.status === 'active' ? 'فعال' : a.status === 'sold' ? 'فروخته‌شده' : 'متوقف'}</span>{a.status === 'active' && <button onClick={() => onCapexFixedAsset(a)}>اصلاح کلی (capex)</button>}{a.status === 'active' && <button className="primary-soft" onClick={() => onSellFixedAsset(a)}>فروش دارایی</button>}</div></article>; })}</div>}</section>
  </div>;
}

function getJalaliMonthKey(value) {
  if (!value) return '';
  const clean = value instanceof Date ? value : String(value).slice(0, 10);
  const date = clean instanceof Date ? clean : new Date(`${clean}T00:00:00`);
  if (Number.isNaN(date.getTime())) return '';
  const j = gregorianToJalali(date.getFullYear(), date.getMonth() + 1, date.getDate());
  return `${j.jy}/${String(j.jm).padStart(2, '0')}`;
}

function IncomeExpenseSection({ categories = [], ledger = [], directExpenseDetails = [], lang, onNewCategory, onEditCategory, onNewPayment, onNewDirectExpense, onViewDirectExpense, onEditPayment, onVoidPayment }) {
  const [typeFilter, setTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [monthFilter, setMonthFilter] = useState(() => getJalaliMonthKey(new Date().toISOString().slice(0, 10)));
  const [exportingWord, setExportingWord] = useState(false);
  const [exportError, setExportError] = useState('');
  const [directTransferSearch, setDirectTransferSearch] = useState('');
  const [directTransferStatus, setDirectTransferStatus] = useState('all');
  const expenseCategories = categories.filter((c) => c.category_type === 'expense');
  const incomeCategories = categories.filter((c) => c.category_type === 'income');
  const directExpenseHistory = useMemo(() => {
    const bySettlement = new Map();
    (directExpenseDetails || []).forEach((row) => {
      const current = bySettlement.get(row.settlement_id) || {
        ...row,
        expense_line_count: 0,
        party_payment_line_count: 0,
        expense_amount: 0,
        party_payment_amount: 0,
      };
      const isPartyPayment = row.line_type === 'party_payment';
      if (isPartyPayment) {
        current.party_payment_line_count += 1;
        current.party_payment_amount += Number(row.line_amount || 0);
      } else {
        current.expense_line_count += 1;
        current.expense_amount += Number(row.line_amount || 0);
      }
      bySettlement.set(row.settlement_id, current);
    });
    return [...bySettlement.values()].sort((a, b) => `${b.settlement_date || ''} ${b.created_at || ''}`.localeCompare(`${a.settlement_date || ''} ${a.created_at || ''}`));
  }, [directExpenseDetails]);
  const filteredDirectTransfers = useMemo(() => directExpenseHistory.filter((row) => {
    const text = `${row.settlement_number || ''} ${row.party_name || ''} ${row.settlement_description || ''} ${row.order_code || ''}`.toLowerCase();
    return (directTransferStatus === 'all' || row.status === directTransferStatus)
      && (!directTransferSearch || text.includes(directTransferSearch.toLowerCase()));
  }), [directExpenseHistory, directTransferSearch, directTransferStatus]);
  const monthOptions = useMemo(() => {
    const keys = new Set((ledger || []).map((row) => getJalaliMonthKey(row.payment_date)).filter(Boolean));
    const current = getJalaliMonthKey(new Date().toISOString().slice(0, 10));
    if (current) keys.add(current);
    return [...keys].sort((a, b) => b.localeCompare(a, 'fa'));
  }, [ledger]);
  const monthRows = useMemo(() => (ledger || []).filter((row) => monthFilter === 'all' || getJalaliMonthKey(row.payment_date) === monthFilter), [ledger, monthFilter]);
  const monthlyTotals = useMemo(() => monthRows.reduce((acc, row) => {
    const isIncome = row.direction === 'receipt' || row.flow_type === 'income';
    if (isIncome) acc.income += Number(row.amount || 0);
    else acc.expense += Number(row.amount || 0);
    return acc;
  }, { income: 0, expense: 0 }), [monthRows]);
  const filteredLedger = useMemo(() => sortRows(monthRows.filter((row) => {
    const flow = row.flow_type || row.category_type || (row.direction === 'receipt' ? 'income' : 'expense');
    const text = `${row.payment_number || ''} ${row.party_name || ''} ${row.subject || ''} ${row.category_name_fa || ''} ${row.parent_category_name_fa || ''} ${row.description || ''} ${row.category_note || ''} ${row.order_code || ''}`.toLowerCase();
    return (typeFilter === 'all' || flow === typeFilter)
      && (!search || text.includes(search.toLowerCase()));
  }), { key: 'payment_date', dir: 'desc' }), [monthRows, typeFilter, search]);
  const totals = useMemo(() => filteredLedger.reduce((acc, row) => {
    const isIncome = row.direction === 'receipt' || row.flow_type === 'income';
    if (isIncome) acc.income += Number(row.amount || 0);
    else acc.expense += Number(row.amount || 0);
    return acc;
  }, { income: 0, expense: 0 }), [filteredLedger]);

  const periodLabel = monthFilter === 'all' ? 'همه ماه‌ها' : `ماه ${monthFilter}`;
  const listTitle = typeFilter === 'expense'
    ? `لیست هزینه‌های ${periodLabel}`
    : typeFilter === 'income'
      ? `لیست درآمدهای ${periodLabel}`
      : `لیست هزینه‌ها و درآمدهای ${periodLabel}`;
  const exportHeaders = ['ردیف', 'تاریخ', 'شماره سند', 'نوع', 'عنوان', 'شخص/شرکت', 'مبلغ', 'حساب', 'منبع', 'شرح'];
  const exportRows = useMemo(() => filteredLedger.map((row, index) => {
    const isIncome = row.direction === 'receipt' || row.flow_type === 'income';
    const category = row.parent_category_name_fa
      ? `${row.parent_category_name_fa} / ${row.category_name_fa || 'بدون عنوان'}`
      : row.category_name_fa || 'بدون عنوان';
    return [
      formatNumber(index + 1, lang),
      formatDate(row.payment_date, lang),
      row.payment_number || '—',
      isIncome ? 'درآمد / دریافت' : 'هزینه / پرداخت',
      category,
      row.party_name || '—',
      formatMoney(row.amount, lang),
      row.bank_account_name || row.cashbox_name || '—',
      row.source_record_id ? moduleLabel(row.source_module, lang) : 'دستی',
      row.category_note || row.description || '—',
    ];
  }), [filteredLedger, lang]);
  const exportSummary = [
    `دوره گزارش: ${periodLabel}`,
    `تعداد ردیف: ${formatNumber(filteredLedger.length, lang)}`,
    `جمع درآمد: ${formatMoney(totals.income, lang)}`,
    `جمع هزینه: ${formatMoney(totals.expense, lang)}`,
    `خالص: ${formatMoney(totals.income - totals.expense, lang)}`,
  ];

  function exportPdf() {
    const bodyRows = exportRows.map((row, index) => `<tr class="${index % 2 ? 'alt' : ''}">${row.map((cell, cellIndex) => `<td${cellIndex === 6 ? ' class="money"' : ''}>${htmlSafe(cell)}</td>`).join('')}</tr>`).join('');
    const headerCells = exportHeaders.map((header) => `<th>${htmlSafe(header)}</th>`).join('');
    openPrintableDocument(listTitle, `
      <div class="meta">
        <div><b>دوره گزارش:</b> ${htmlSafe(periodLabel)}</div>
        <div><b>تعداد ردیف:</b> ${htmlSafe(formatNumber(filteredLedger.length, lang))}</div>
        <div><b>جمع درآمد:</b> ${htmlSafe(formatMoney(totals.income, lang))}</div>
        <div><b>جمع هزینه:</b> ${htmlSafe(formatMoney(totals.expense, lang))}</div>
      </div>
      <table><thead><tr>${headerCells}</tr></thead><tbody>${bodyRows}</tbody></table>
      <div class="meta"><div><b>خالص گزارش:</b> ${htmlSafe(formatMoney(totals.income - totals.expense, lang))}</div></div>
    `);
  }

  async function exportWord() {
    setExportingWord(true);
    setExportError('');
    try {
      const typeSlug = typeFilter === 'all' ? 'income-expense' : typeFilter;
      const monthSlug = String(monthFilter === 'all' ? 'all-months' : monthFilter).replace('/', '-');
      await downloadRtlTableDocx({
        filename: `${typeSlug}-${monthSlug}.docx`,
        title: listTitle,
        subtitle: 'گزارش هزینه‌ها و درآمدهای اتوماسیون مالی',
        headers: exportHeaders,
        rows: exportRows,
        summary: exportSummary,
      });
    } catch (error) {
      setExportError(getFriendlyErrorMessage(error, 'ساخت فایل Word با خطا روبه‌رو شد.'));
    } finally {
      setExportingWord(false);
    }
  }

  return <div className="accounting-grid income-expense-workspace">
    <section className="finance-card income-expense-header">
      <div className="finance-card-header between"><CardHeader icon={WalletCards} title="هزینه‌ها و درآمدها" bare /><div className="actions-cell"><button className="mini-btn" onClick={() => onNewPayment('payment')}>＋ ثبت هزینه</button><button className="mini-btn primary-soft" onClick={() => onNewPayment('receipt')}>＋ ثبت درآمد</button></div></div>
      <div className="toolbar-line income-expense-toolbar"><input value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="جست‌وجوی شماره، شخص، موضوع، دسته، سفارش..." /><select value={monthFilter} onChange={(e)=>setMonthFilter(e.target.value)}><option value="all">همه ماه‌ها</option>{monthOptions.map((key)=><option key={key} value={key}>{key}</option>)}</select><select value={typeFilter} onChange={(e)=>setTypeFilter(e.target.value)}><option value="all">همه هزینه‌ها و درآمدها</option><option value="expense">فقط هزینه‌ها</option><option value="income">فقط درآمدها</option></select></div>
    </section>

    <section className="finance-card direct-expense-history-card direct-transfer-card">
      <div className="finance-card-header between">
        <div><CardHeader icon={Link2} title="حواله‌های مستقیم" bare /><p className="finance-note">دریافت غیرنقدی از یک شخص و تخصیص دقیق آن به هزینه‌ها یا پرداخت به اشخاص دیگر؛ بدون هرگونه گردش بانک و صندوق.</p></div>
        <button type="button" className="mini-btn primary-soft" onClick={onNewDirectExpense}>＋ ثبت حواله مستقیم</button>
      </div>
      <div className="toolbar-line direct-transfer-toolbar">
        <input value={directTransferSearch} onChange={(event) => setDirectTransferSearch(event.target.value)} placeholder="جست‌وجوی شماره حواله، شخص مبدأ، شرح یا سفارش..." />
        <select value={directTransferStatus} onChange={(event) => setDirectTransferStatus(event.target.value)}><option value="all">همه وضعیت‌ها</option><option value="posted">فقط فعال</option><option value="void">فقط باطل‌شده</option></select>
      </div>
      <div className="loan-kpis direct-transfer-kpis"><Info label="تعداد حواله‌ها" value={formatNumber(filteredDirectTransfers.length, lang)} /><Info label="مبلغ دریافتی فعال" value={formatMoney(filteredDirectTransfers.filter((row) => row.status === 'posted').reduce((sum, row) => sum + Number(row.total_amount || 0), 0), lang)} highlight /><Info label="هزینه ثبت‌شده فعال" value={formatMoney(filteredDirectTransfers.filter((row) => row.status === 'posted').reduce((sum, row) => sum + Number(row.expense_amount || 0), 0), lang)} /><Info label="پرداخت به اشخاص فعال" value={formatMoney(filteredDirectTransfers.filter((row) => row.status === 'posted').reduce((sum, row) => sum + Number(row.party_payment_amount || 0), 0), lang)} /></div>
      {filteredDirectTransfers.length === 0 ? <Empty t={{noData: directExpenseHistory.length ? 'حواله‌ای با این جست‌وجو و وضعیت پیدا نشد.' : 'هنوز حواله مستقیمی ثبت نشده است.'}} /> : <div className="table-scroll limited-list"><table className="finance-table direct-transfer-table"><thead><tr><th>تاریخ</th><th>شماره حواله</th><th>شخص مبدأ</th><th>مبلغ دریافتی</th><th>هزینه‌ها</th><th>پرداخت به اشخاص</th><th>وضعیت</th><th>نسخه</th><th>مدیریت</th></tr></thead><tbody>{filteredDirectTransfers.map((row)=><tr key={row.settlement_id}><td>{formatDate(row.settlement_date,lang)}</td><td dir="ltr">{row.settlement_number}</td><td>{row.party_name || '—'}</td><td><b>{formatMoney(row.total_amount,lang)}</b></td><td>{formatMoney(row.expense_amount,lang)}<small>{formatNumber(row.expense_line_count,lang)} ردیف</small></td><td>{formatMoney(row.party_payment_amount,lang)}<small>{formatNumber(row.party_payment_line_count,lang)} ردیف</small></td><td><span className={`status-badge ${row.status === 'posted' ? 'confirmed' : 'void'}`}>{row.status === 'posted' ? 'فعال' : 'باطل'}</span></td><td>{row.replaces_settlement_number ? `جایگزین ${row.replaces_settlement_number}` : row.replaced_by_settlement_number ? `جایگزین‌شده با ${row.replaced_by_settlement_number}` : 'نسخه اصلی'}</td><td><button type="button" className="mini-btn" onClick={()=>onViewDirectExpense?.(row.settlement_id)}>مشاهده / مدیریت</button></td></tr>)}</tbody></table></div>}
      <div className="finance-note direct-transfer-audit-note"><ShieldCheck size={15}/> ویرایش فقط با ایجاد نسخه جایگزین و حذف فقط با ابطال امن انجام می‌شود؛ ردیف‌های حسابرسی هرگز حذف فیزیکی نمی‌شوند.</div>
    </section>

    <section className="finance-card income-expense-ledger-card">
      <div className="finance-card-header between">
        <CardHeader icon={ListChecks} title={listTitle} bare />
        <div className="actions-cell income-expense-export-actions">
          <button type="button" className="mini-btn" disabled={filteredLedger.length === 0} onClick={exportPdf}><Printer size={14} /> خروجی PDF</button>
          <button type="button" className="mini-btn primary-soft" disabled={filteredLedger.length === 0 || exportingWord} onClick={exportWord}><FileText size={14} /> {exportingWord ? 'در حال ساخت Word...' : 'خروجی Word'}</button>
        </div>
      </div>
      <p className="finance-note">این فهرست دقیقاً مطابق جست‌وجو، ماه و نوع انتخاب‌شده نمایش داده و خروجی گرفته می‌شود. فقط ردیف‌های «هزینه» حواله مستقیم در گزارش هزینه ظاهر می‌شوند؛ ردیف‌های «پرداخت به شخص» هزینه نیستند و فقط در کارت مستقل حواله‌ها و صورت‌حساب اشخاص دیده می‌شوند.</p>
      {exportError && <div className="accounting-message error">{exportError}</div>}
      <div className="loan-kpis income-expense-month-kpis"><Info label={monthFilter === 'all' ? 'کل درآمدها' : `درآمد ماه ${monthFilter}`} value={formatMoney(monthlyTotals.income, lang)} highlight /><Info label={monthFilter === 'all' ? 'کل هزینه‌ها' : `هزینه ماه ${monthFilter}`} value={formatMoney(monthlyTotals.expense, lang)} highlight={monthlyTotals.expense > 0} /><Info label={monthFilter === 'all' ? 'خالص کل' : `خالص ماه ${monthFilter}`} value={formatMoney(monthlyTotals.income - monthlyTotals.expense, lang)} highlight /><Info label="تعداد سند ماه" value={formatNumber(monthRows.length, lang)} /></div>
      <div className="loan-kpis income-expense-filter-kpis"><Info label="جمع درآمد فیلتر" value={formatMoney(totals.income, lang)} /><Info label="جمع هزینه فیلتر" value={formatMoney(totals.expense, lang)} /><Info label="خالص فیلتر" value={formatMoney(totals.income - totals.expense, lang)} /><Info label="تعداد فیلتر" value={formatNumber(filteredLedger.length, lang)} /></div>
      {filteredLedger.length === 0 ? <Empty t={{noData:'سند هزینه/درآمدی برای این فیلتر ثبت نشده است.'}} /> : <div className="table-scroll limited-list tall"><table className="finance-table income-expense-table has-row-numbers"><thead><tr><th className="row-number-column">ردیف</th><th>تاریخ</th><th>شماره</th><th>نوع</th><th>عنوان</th><th>شخص/شرکت</th><th>مبلغ</th><th>حساب</th><th>منبع</th><th>شرح</th><th>عملیات</th></tr></thead><tbody>{filteredLedger.map((row, index) => {
        const isIncome = row.direction === 'receipt' || row.flow_type === 'income';
        const isDirectExpense = row.method === 'direct_expense_offset' || Boolean(row.direct_settlement_id);
        const editable = !row.source_record_id && !isDirectExpense;
        return <tr key={row.id} className={isDirectExpense ? 'direct-expense-ledger-row' : ''}><td className="row-number-column">{formatNumber(index + 1, lang)}</td><td>{formatDate(row.payment_date, lang)}</td><td dir="ltr">{row.payment_number || '—'}</td><td className={isIncome ? 'receipt-text' : 'payment-text'}>{isDirectExpense ? 'هزینه غیرنقدی' : isIncome ? 'درآمد / دریافت' : 'هزینه / پرداخت'}</td><td>{row.parent_category_name_fa ? `${row.parent_category_name_fa} / ${row.category_name_fa}` : row.category_name_fa || 'بدون عنوان'}</td><td>{row.party_name || '—'}</td><td className={isIncome ? 'receipt-text' : 'payment-text'}>{formatMoney(row.amount, lang)}</td><td>{isDirectExpense ? <span className="noncash-badge">بدون گردش بانک/صندوق</span> : row.bank_account_name || row.cashbox_name || '—'}</td><td>{isDirectExpense ? 'حواله مستقیم' : editable ? 'دستی' : moduleLabel(row.source_module, lang)}</td><td>{row.category_note || row.description || '—'}</td><td className="actions-cell income-expense-actions">{isDirectExpense ? <button className="mini-btn primary-soft" onClick={() => onViewDirectExpense?.(row.direct_settlement_id)}>مشاهده سند</button> : editable ? <><button className="mini-btn" onClick={() => onEditPayment?.(row)}>ویرایش</button><button className="mini-btn danger-btn" onClick={() => onVoidPayment?.(row)}>حذف</button></> : <span className="auto-source-badge">از بخش اصلی</span>}</td></tr>;
      })}</tbody><tfoot><tr><td colSpan={6}><b>{monthFilter === 'all' ? 'جمع کل اسناد نمایش‌داده‌شده' : `جمع ماه ${monthFilter}`}</b></td><td colSpan={5}><b>درآمد: {formatMoney(totals.income, lang)} · هزینه: {formatMoney(totals.expense, lang)} · خالص: {formatMoney(totals.income - totals.expense, lang)}</b></td></tr></tfoot></table></div>}
    </section>

    <div className="income-expense-category-intro"><h3>عناوین هزینه و درآمد</h3><p className="finance-note">تعریف و ویرایش عنوان‌ها و زیرعنوان‌ها پس از لیست ماهانه قرار گرفته است.</p></div>
    <div className="accounting-grid two income-expense-category-grid"><CategoryCard title="عنوان‌های هزینه" type="expense" rows={expenseCategories} onNew={() => onNewCategory('expense')} onEdit={onEditCategory} /><CategoryCard title="عنوان‌های درآمد" type="income" rows={incomeCategories} onNew={() => onNewCategory('income')} onEdit={onEditCategory} /></div>
  </div>;
}

function CategoryCard({ title, type, rows, onNew, onEdit }) {
  const parents = rows.filter((r) => !r.parent_id);
  const childrenByParent = rows.reduce((map, row) => { if (row.parent_id) { if (!map[row.parent_id]) map[row.parent_id] = []; map[row.parent_id].push(row); } return map; }, {});
  return <section className={`finance-card category-card ${type}`}><div className="finance-card-header between"><CardHeader icon={type === 'expense' ? ArrowUpRight : ArrowDownLeft} title={title} bare /><button className="mini-btn" onClick={onNew}>＋ دسته جدید</button></div>{rows.length === 0 ? <Empty t={{ noData: 'دسته‌ای ثبت نشده است.' }} /> : <div className="category-list">{parents.map((cat) => <article key={cat.id} className="category-item"><div><b>{cat.name_fa}</b><small>{cat.code || '—'} {cat.notes ? `· ${cat.notes}` : ''}</small></div><button onClick={() => onEdit(cat)}>ویرایش</button>{(childrenByParent[cat.id] || []).map((child) => <div key={child.id} className="category-child"><span>{child.name_fa}</span><button onClick={() => onEdit(child)}>ویرایش</button></div>)}</article>)}</div>}</section>;
}

function IncomeExpenseCategoryModal({ initial, type = 'expense', categories = [], busy, onClose, onSubmit, onArchive }) {
  const [form, setForm] = useState({ category_type: initial?.category_type || type || 'expense', parent_id: initial?.parent_id || '', code: initial?.code || '', name_fa: initial?.name_fa || '', name_en: initial?.name_en || '', notes: initial?.notes || '', is_active: initial?.is_active !== false });
  const parentOptions = categories.filter((c) => c.category_type === form.category_type && c.id !== initial?.id && !c.parent_id);
  return <FinanceModal title={initial ? 'ویرایش دسته هزینه/درآمد' : `دسته جدید ${form.category_type === 'income' ? 'درآمد' : 'هزینه'}`} onClose={onClose}><div className="finance-form-grid"><label className="finance-field"><span>نوع دسته</span><select value={form.category_type} onChange={(e)=>setForm({...form, category_type:e.target.value, parent_id:''})}><option value="expense">هزینه</option><option value="income">درآمد</option></select></label><label className="finance-field"><span>زیرمجموعه دسته</span><select value={form.parent_id} onChange={(e)=>setForm({...form,parent_id:e.target.value})}><option value="">دسته اصلی</option>{parentOptions.map((c)=><option key={c.id} value={c.id}>{c.name_fa}</option>)}</select></label><label className="finance-field"><span>کد اختیاری</span><input dir="ltr" value={form.code} onChange={(e)=>setForm({...form,code:e.target.value})} placeholder="EXP-REPAIR" /></label><label className="finance-field"><span>عنوان</span><input value={form.name_fa} onChange={(e)=>setForm({...form,name_fa:e.target.value})} required placeholder="مثلاً هزینه تعمیر دستگاه" /></label><label className="finance-field full"><span>توضیحات</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})} /></label></div><div className="finance-note warning">این دسته‌ها در فرم دریافت/پرداخت قابل انتخاب هستند و اسناد هزینه/درآمد را در بخش «هزینه‌ها و درآمدها» دسته‌بندی می‌کنند.</div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button>{initial && <button className="danger-btn" disabled={busy} onClick={()=>onArchive?.(initial)}>غیرفعال</button>}<button disabled={busy || !form.name_fa.trim()} onClick={()=>onSubmit(form)}>{initial ? 'ذخیره ویرایش' : 'ثبت دسته'}</button></div></FinanceModal>;
}


function IncomeExpensePaymentDeleteModal({ payment, busy, onClose, onConfirm }) {
  const [reason, setReason] = useState('حذف/ابطال سند هزینه یا درآمد با تأیید حسابداری');
  const isIncome = payment?.direction === 'receipt' || payment?.flow_type === 'income';
  return <FinanceModal title="حذف / ابطال سند هزینه و درآمد" onClose={onClose}>
    <div className="confirm-finance income-expense-delete-confirm">
      <p>آیا از حذف امن این سند مطمئن هستید؟</p>
      <div className="finance-note warning">حذف به معنی پاک‌کردن کامل نیست؛ برای حفظ سوابق مالی، سند «باطل» می‌شود و سند حسابداری قبلی هم از حالت فعال خارج می‌شود.</div>
      <div className="delete-summary-box">
        <span>شماره: <b dir="ltr">{payment?.payment_number || '—'}</b></span>
        <span>نوع: <b>{isIncome ? 'درآمد / دریافت' : 'هزینه / پرداخت'}</b></span>
        <span>تاریخ: <b>{formatDate(payment?.payment_date, 'fa')}</b></span>
        <span>مبلغ: <b>{formatMoney(payment?.amount || 0, 'fa')}</b></span>
      </div>
      <textarea value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="دلیل حذف/ابطال را بنویسید..." />
      <div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button className="danger-btn" disabled={busy || !reason.trim()} onClick={()=>onConfirm(reason)}>تأیید حذف امن</button></div>
    </div>
  </FinanceModal>;
}


function bankCardVariant(account) {
  const text = String(account.account_id || account.id || account.account_name || '0');
  const sum = [...text].reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  return (sum % 6) + 1;
}
function BankFlipCard({ account, lang, onEdit, onDelete, isAdmin }) {
  const [flipped, setFlipped] = useState(false);
  const isBank = account.account_kind === 'bank';
  const cardNumber = account.card_number || 'ثبت نشده';
  const groupedCard = String(cardNumber).replace(/\s+/g, '').replace(/(.{4})/g, '$1 ').trim();
  const variant = bankCardVariant(account);
  return <article className={`bank-flip-card ${flipped ? 'flipped' : ''} ${isBank ? 'bank' : 'cash'} v${variant}`} onClick={() => setFlipped((v) => !v)} title="برای نمایش پشت کارت کلیک کنید">
    <div className="bank-card-inner">
      <div className="bank-card-face bank-card-front">
        <div className="bank-card-chip" />
        <span>{isBank ? (account.bank_name || 'بانک') : 'صندوق'}</span>
        <b>{account.account_name}</b>
        <strong>{formatMoney(account.current_balance, lang)}</strong>
        <small>واریز {formatMoney(account.total_receipts, lang)} · برداشت {formatMoney(account.total_payments, lang)}</small>
        {isBank && <div className="bank-front-actions"><button type="button" title="ویرایش کارت" aria-label="ویرایش کارت" onClick={(e)=>{e.stopPropagation(); onEdit?.(account);}}><Edit3 size={13} /></button><button type="button" className="danger" aria-label="حذف کارت" title={isAdmin ? 'حذف/غیرفعال‌سازی با تأیید مدیر' : 'حذف کارت فقط با دسترسی مدیر کل مجاز است'} onClick={(e)=>{e.stopPropagation(); onDelete?.(account);}}><Trash2 size={13} /></button></div>}
        <em>{isBank ? 'کلیک روی کارت برای مشخصات کامل' : 'گردش صندوق'}</em>
      </div>
      <div className="bank-card-face bank-card-back">
        <div className="bank-back-scroll">
          <b>{account.account_holder_name || account.account_name}</b>
          <small>بانک: <span>{account.bank_name || '—'}</span></small>
          <small>شماره کارت: <span dir="ltr">{groupedCard}</span></small>
          <small>شماره حساب: <span dir="ltr">{account.account_number || '—'}</span></small>
          <small className="iban-row">شبا: <span dir="ltr" className="iban-text">{account.iban || '—'}</span></small>
          <small>شعبه: <span>{account.branch_name || '—'}</span></small>
          <small>نوع: <span>{account.account_usage === 'official' ? 'رسمی' : account.account_usage === 'unofficial' ? 'غیررسمی' : 'صندوق'}</span></small>
          {account.notes && <small>یادداشت: <span>{account.notes}</span></small>}
        </div>
        <div className="bank-card-actions">
          {isBank && <button type="button" title="ویرایش کارت" aria-label="ویرایش کارت" onClick={(e)=>{e.stopPropagation(); onEdit?.(account);}}><Edit3 size={13} /><span>ویرایش</span></button>}
          {isBank && <button type="button" className="danger" aria-label="حذف کارت" title={isAdmin ? 'حذف/غیرفعال‌سازی با تأیید مدیر' : 'حذف کارت فقط با دسترسی مدیر کل مجاز است'} onClick={(e)=>{e.stopPropagation(); onDelete?.(account);}}><Trash2 size={13} /><span>حذف</span></button>}
        </div>
      </div>
    </div>
  </article>;
}

function BankAccountDeleteModal({ account, busy, isAdmin, onClose, onConfirm }) {
  const [reason, setReason] = useState('حذف/غیرفعال‌سازی کارت بانکی با تأیید مدیر');
  return <FinanceModal title="حذف / غیرفعال‌سازی کارت بانکی" onClose={onClose}>
    <div className="confirm-finance bank-delete-confirm">
      {!isAdmin ? <>
        <p>حذف کارت بانکی نیاز به دسترسی مدیر کل دارد.</p>
        <p className="muted">لطفاً از مدیر کل بخواهید با حساب مدیر وارد شود و حذف را تأیید کند.</p>
        <div className="finance-form-actions"><button type="button" onClick={onClose}>متوجه شدم</button></div>
      </> : <>
        <p>آیا مطمئن هستید کارت/حساب «{account?.account_name}» حذف یا غیرفعال شود؟</p>
        <p className="muted">این عملیات به صورت امن انجام می‌شود و حساب غیرفعال خواهد شد تا تاریخچه پرداخت‌ها حفظ شود.</p>
        <textarea value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="دلیل حذف/غیرفعال‌سازی را بنویسید..." autoFocus />
        <div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button className="danger-btn" disabled={busy || !reason.trim()} onClick={()=>onConfirm(reason)}>تأیید مدیر و حذف کارت</button></div>
      </>}
    </div>
  </FinanceModal>;
}


function ChecksSection({ checks, accounts, lang, busy, onNewCheck, onSettle, onChangeStatus }) {
  const [filters, setFilters] = useState({ status: 'all', type: 'all', q: '' });
  const [sort, setSort] = useState({ key: 'due_date', dir: 'asc' });
  const [settle, setSettle] = useState(null);
  const filtered = useMemo(() => sortRows(checks.filter((c) => {
    const text = `${c.internal_check_code || ''} ${c.check_number || ''} ${c.owner_name || ''} ${c.bank_name || ''} ${c.branch_name || ''}`.toLowerCase();
    return (filters.status === 'all' || c.status === filters.status)
      && (filters.type === 'all' || c.check_type === filters.type)
      && (!filters.q || text.includes(filters.q.toLowerCase()));
  }), sort), [checks, filters, sort]);
  const th = (key, label) => <th><button className="sort-th" onClick={() => setSort(nextSort(sort, key))}>{label}<span>{sort.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button></th>;
  const totalOpen = filtered.filter((c)=>!['cleared','cancelled'].includes(c.status)).reduce((sum,c)=>sum+Number(c.amount||0),0);
  return <section className="finance-card checks-workspace checks-full-card"><div className="finance-card-header between"><CardHeader icon={WalletCards} title="چک‌ها" bare /><div className="actions-cell"><span className="finance-note">جمع چک‌های باز: {formatMoney(totalOpen, lang)}</span><button className="mini-btn primary-soft" onClick={onNewCheck}>＋ ثبت چک</button></div></div><div className="toolbar-line"><select value={filters.type} onChange={(e)=>setFilters({...filters,type:e.target.value})}><option value="all">همه نوع‌ها</option><option value="received">دریافتی</option><option value="issued">پرداختی</option></select><select value={filters.status} onChange={(e)=>setFilters({...filters,status:e.target.value})}><option value="all">همه وضعیت‌ها</option>{['in_hand','deposited','cleared','returned','issued','cancelled'].map(st=><option key={st} value={st}>{STATUS_LABELS[st]?.[lang]||st}</option>)}</select><input value={filters.q} onChange={(e)=>setFilters({...filters,q:e.target.value})} placeholder="شماره/بانک/صاحب/شعبه..." /></div>{filtered.length === 0 ? <Empty t={{noData:'چکی برای نمایش وجود ندارد.'}} /> : <div className="table-scroll limited-list tall"><table className="finance-table checks-table"><thead><tr>{th('internal_check_code','کد داخلی')}{th('check_type','نوع')}{th('check_number','شماره')}{th('bank_name','بانک')}{th('branch_name','شعبه')}{th('owner_name','صاحب')}{th('issue_date','تاریخ صدور')}{th('due_date','تاریخ وصول')}{th('cleared_date','تاریخ تسویه')}{th('amount','مبلغ')}{th('status','وضعیت')}<th>عملیات</th></tr></thead><tbody>{filtered.map(c=><tr key={c.id}><td dir="ltr">{c.internal_check_code||'—'}</td><td>{c.check_type==='received'?'دریافتی':'پرداختی'}</td><td dir="ltr">{c.check_number}</td><td>{c.bank_name||'—'}</td><td>{c.branch_name||'—'}</td><td>{c.owner_name||'—'}</td><td>{formatDate(c.issue_date, lang)}</td><td>{formatDate(c.due_date, lang)}</td><td>{c.cleared_date ? formatDate(c.cleared_date, lang) : '—'}</td><td>{formatMoney(c.amount, lang)}</td><td><StatusBadge status={c.status} lang={lang}/></td><td className="actions-cell"><button disabled={busy} onClick={()=>setSettle(c)}>وصول/تسویه</button><select disabled={busy} value={c.status} onChange={(e)=>onChangeStatus(c.id,e.target.value)}>{['in_hand','deposited','cleared','returned','issued','cancelled'].map(st=><option key={st} value={st}>{STATUS_LABELS[st]?.[lang]||st}</option>)}</select></td></tr>)}</tbody></table></div>}{settle&&<CheckSettleModal check={settle} accounts={accounts} busy={busy} onClose={()=>setSettle(null)} onSubmit={(payload)=>{setSettle(null);onSettle(payload)}} />}</section>;
}

export function ItemKardexSection({ stock = [], rows = [], lastSales = [], lang = 'fa', selectedItemId: controlledItemId, onSelectItem }) {
  const [filters, setFilters] = useState({ itemId: controlledItemId || 'all', direction: 'all', q: '' });
  const [sort, setSort] = useState({ key: 'created_at', dir: 'desc' });

  useEffect(() => {
    if (controlledItemId !== undefined) {
      setFilters((current) => ({ ...current, itemId: controlledItemId || 'all' }));
    }
  }, [controlledItemId]);

  function selectItem(itemId) {
    setFilters((current) => ({ ...current, itemId }));
    onSelectItem?.(itemId === 'all' ? null : itemId);
  }

  const lastSaleByItem = useMemo(() => Object.fromEntries((lastSales || []).map((sale) => [sale.warehouse_item_id, sale])), [lastSales]);
  const stockById = useMemo(() => Object.fromEntries((stock || []).map((item) => [item.item_id, item])), [stock]);
  const query = filters.q.trim().toLowerCase();

  const visibleStock = useMemo(() => {
    const base = (stock || []).filter((item) => {
      if (!query) return true;
      return `${item.item_code || ''} ${item.item_name_fa || ''} ${item.item_name_en || ''} ${item.item_group || ''} ${item.category || ''}`.toLowerCase().includes(query);
    });
    return sortRows(base, { key: 'item_name_fa', dir: 'asc' }).slice(0, 180);
  }, [stock, query]);

  const filteredRows = useMemo(() => sortRows((rows || []).filter((row) => {
    const item = stockById[row.item_id] || {};
    const text = `${row.item_code || ''} ${row.item_name_fa || ''} ${item.item_name_en || ''} ${row.doc_number || ''} ${row.note || ''}`.toLowerCase();
    const selectedItemOnly = filters.itemId !== 'all';
    return (filters.itemId === 'all' || row.item_id === filters.itemId)
      && (selectedItemOnly || !isAdjustmentKardexRow(row))
      && (filters.direction === 'all' || row.direction === filters.direction)
      && (!query || text.includes(query));
  }), sort), [rows, stockById, filters, query, sort]);

  const selectedItem = filters.itemId === 'all' ? null : (stockById[filters.itemId] || rows.find((row) => row.item_id === filters.itemId));
  const selectedLastSale = selectedItem ? lastSaleByItem[selectedItem.item_id] : null;
  const selectedOpeningRow = selectedItem
    ? [...(rows || [])]
      .filter((row) => row.item_id === selectedItem.item_id && isOpeningKardexRow(row))
      .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))[0]
    : null;
  const generalMovementCount = useMemo(() => (rows || []).filter((row) => !isAdjustmentKardexRow(row)).length, [rows]);
  const totals = filteredRows.reduce((acc, row) => {
    const qty = Number(row.quantity || 0);
    if (row.direction === 'out' || row.transaction_type === 'issue') acc.outQty += qty;
    else acc.inQty += qty;
    acc.count += 1;
    return acc;
  }, { inQty: 0, outQty: 0, count: 0 });

  const th = (key, label) => <th><button className="sort-th" onClick={() => setSort(nextSort(sort, key))}>{label}<span>{sort.key === key ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span></button></th>;
  const selectedCurrentQty = Number(selectedItem?.current_qty ?? selectedItem?.running_balance ?? 0);
  const selectedAvailableQty = Number(selectedItem?.available_for_sale_qty ?? selectedCurrentQty ?? 0);
  const selectedOpeningQty = selectedOpeningRow ? Number(selectedOpeningRow.quantity || 0) : null;

  return <div className="accounting-grid item-kardex-workspace">
    <section className="finance-card item-kardex-header-card">
      <div className="finance-card-header between">
        <CardHeader icon={PackageCheck} title="کاردکس کالاها" bare />
        <div className="actions-cell">
          <button className="mini-btn" onClick={() => exportItemKardex(filteredRows, lang)}>خروجی Excel</button>
          <button className="mini-btn" onClick={() => printItemKardex(selectedItem, filteredRows, lang)}><Printer size={14} /> چاپ / PDF</button>
        </div>
      </div>
      <div className="toolbar-line item-kardex-toolbar">
        <label><Search size={14} /><input value={filters.q} onChange={(e) => setFilters({ ...filters, q: e.target.value })} placeholder="جست‌وجوی کد، نام کالا، سند یا شرح..." /></label>
        <select value={filters.itemId} onChange={(e) => selectItem(e.target.value)}>
          <option value="all">همه کالاها (بدون اصلاحات)</option>
          {stock.map((item) => <option key={item.item_id} value={item.item_id}>{item.item_code || 'بدون کد'} · {item.item_name_fa || item.item_name_en || 'کالا'}</option>)}
        </select>
        <select value={filters.direction} onChange={(e) => setFilters({ ...filters, direction: e.target.value })}>
          <option value="all">همه گردش‌ها</option>
          <option value="in">ورود</option>
          <option value="out">خروج</option>
        </select>
        <button className="mini-btn" onClick={() => { setFilters({ itemId: 'all', direction: 'all', q: '' }); onSelectItem?.(null); }}>پاک‌کردن فیلتر</button>
      </div>
      <div className="detail-grid item-kardex-kpis">
        <Info label="تعداد گردش نمایش‌داده‌شده" value={formatNumber(totals.count, lang)} />
        <Info label="جمع ورود" value={formatNumber(totals.inQty, lang)} highlight />
        <Info label="جمع خروج" value={formatNumber(totals.outQty, lang)} highlight />
        <Info label="آخرین قیمت فروش" value={selectedLastSale ? formatMoney(selectedLastSale.last_sale_unit_price, lang) : '—'} />
      </div>
      {selectedItem && <div className="selected-item-strip">
        <div><span>کالای انتخاب‌شده</span><b>{selectedItem.item_name_fa || selectedItem.item_name_en || '—'}</b><small dir="ltr">{selectedItem.item_code || '—'}</small></div>
        <div><span>گروه</span><b>{productionItemLabel(selectedItem)}</b></div>
        <div><span>موجودی اول دوره</span><b>{selectedOpeningQty === null ? 'ثبت نشده' : `${formatNumber(selectedOpeningQty, lang)} ${selectedItem.unit || ''}`}</b></div>
        <div><span>موجودی فعلی</span><b>{formatNumber(selectedCurrentQty, lang)} {selectedItem.unit || ''}</b></div>
        <div><span>قابل فروش</span><b>{formatNumber(selectedAvailableQty, lang)} {selectedItem.unit || ''}</b></div>
      </div>}
    </section>

    <div className="accounting-grid two item-kardex-split">
      <section className="finance-card item-catalog-card">
        <div className="finance-card-header between"><CardHeader icon={Search} title="انتخاب سریع کالا" bare /><span className="finance-note">{formatNumber(visibleStock.length, lang)} مورد</span></div>
        {visibleStock.length === 0 ? <Empty t={{ noData: 'کالایی برای نمایش پیدا نشد.' }} /> : <div className="item-kardex-list">
          <button className={filters.itemId === 'all' ? 'item-kardex-row active' : 'item-kardex-row'} onClick={() => selectItem('all')}><span><b>همه کالاها</b><small>گردش‌های عادی؛ بدون موجودی اول دوره و اصلاحات</small></span><strong>{formatNumber(generalMovementCount, lang)}</strong></button>
          {visibleStock.map((item) => {
            const lastSale = lastSaleByItem[item.item_id];
            return <button key={item.item_id} className={filters.itemId === item.item_id ? 'item-kardex-row active' : 'item-kardex-row'} onClick={() => selectItem(item.item_id)}>
              <span><b>{item.item_name_fa || item.item_name_en || '—'}</b><small dir="ltr">{item.item_code || '—'} · {productionItemLabel(item)}</small></span>
              <strong>{formatNumber(item.current_qty || 0, lang)} {item.unit || ''}</strong>
              <em>{lastSale ? formatMoney(lastSale.last_sale_unit_price, lang) : 'بدون فروش'}</em>
            </button>;
          })}
        </div>}
      </section>

      <section className="finance-card item-kardex-table-card">
        <div className="finance-card-header between"><CardHeader icon={ListChecks} title={selectedItem ? `کاردکس کامل ${selectedItem.item_name_fa || selectedItem.item_code || 'کالا'}` : 'گردش عادی کالاها'} bare /><span className="finance-note">{selectedItem ? 'موجودی اول دوره، اصلاحات و تمام ورود و خروج‌های همین کالا' : 'موجودی اول دوره و اسناد اصلاحی فقط پس از انتخاب یک کالا نمایش داده می‌شوند'}</span></div>
        {filteredRows.length === 0 ? <Empty t={{ noData: 'گردشی برای این فیلتر وجود ندارد.' }} /> : <div className="table-scroll limited-list tall"><table className="finance-table item-kardex-table"><thead><tr>{th('created_at','تاریخ')}{th('item_code','کد')}{th('item_name_fa','کالا')}{th('direction','نوع')}{th('quantity','تعداد')}{th('running_balance','مانده')}{th('doc_number','سند')}{th('document_status','وضعیت سند')}<th>شرح</th></tr></thead><tbody>{filteredRows.map((row) => <tr key={`${row.item_id}-${row.tx_id}`}><td>{formatDate(row.created_at, lang)}</td><td dir="ltr">{row.item_code || '—'}</td><td>{row.item_name_fa || stockById[row.item_id]?.item_name_fa || '—'}</td><td><span className={`movement-pill ${movementClass(row)}`}>{movementLabel(row)}</span></td><td className={row.direction === 'out' ? 'payment-text' : 'receipt-text'}>{row.direction === 'out' ? '−' : '+'}{formatNumber(row.quantity, lang)}</td><td>{formatNumber(row.running_balance, lang)}</td><td dir="ltr">{row.doc_number || '—'}</td><td><StatusBadge status={row.document_status || 'final'} lang={lang} /></td><td>{row.note || '—'}</td></tr>)}</tbody></table></div>}
      </section>
    </div>
  </div>;
}

function isOpeningKardexRow(row) {
  const referenceType = String(row?.reference_type || '').toLowerCase();
  const documentKind = String(row?.document_kind || '').toLowerCase();
  const documentNumber = String(row?.doc_number || '').toUpperCase();
  const note = String(row?.note || '');
  return row?.is_opening_balance === true
    || documentKind === 'opening_balance'
    || ['snapshot', 'opening_balance'].includes(referenceType)
    || documentNumber.startsWith('WH-OPEN-')
    || note.includes('موجودی اول دوره')
    || note.includes('موجودی اولیه');
}

function isAdjustmentKardexRow(row) {
  const referenceType = String(row?.reference_type || '').toLowerCase();
  const documentKind = String(row?.document_kind || '').toLowerCase();
  const documentNumber = String(row?.doc_number || '').toUpperCase();
  const note = String(row?.note || '').toLowerCase();
  return isOpeningKardexRow(row)
    || row?.is_adjustment === true
    || documentKind === 'adjustment'
    || referenceType === 'adjustment'
    || row?.transaction_type === 'adjustment'
    || documentNumber.startsWith('WH-ADJ-')
    || note.startsWith('count_correction');
}

function movementClass(row) {
  if (isOpeningKardexRow(row)) return 'opening';
  if (isAdjustmentKardexRow(row)) return 'adjustment';
  return row.direction === 'out' || row.transaction_type === 'issue' ? 'out' : 'in';
}

function movementLabel(row) {
  if (isOpeningKardexRow(row)) return 'موجودی اول دوره';
  if (isAdjustmentKardexRow(row)) return 'اصلاح موجودی';
  if (row.transaction_type === 'issue' || row.direction === 'out') return 'خروج';
  if (row.transaction_type === 'receipt') return 'ورود';
  if (row.transaction_type === 'reversal') return 'برگشت';
  return row.direction === 'in' ? 'ورود' : 'گردش';
}

function exportItemKardex(rows, lang) {
  const headers = ['تاریخ', 'کد کالا', 'نام کالا', 'نوع گردش', 'تعداد', 'مانده', 'شماره سند', 'وضعیت سند', 'شرح'];
  const body = rows.map((row) => [formatDate(row.created_at, lang), row.item_code, row.item_name_fa, movementLabel(row), row.quantity, row.running_balance, row.doc_number, row.document_status, row.note]);
  downloadExcelHtml(`item-kardex-${new Date().toISOString().slice(0, 10)}.xls`, headers, body, 'گزارش کاردکس کالاها');
}

function printItemKardex(item, rows, lang) {
  const title = item ? `کاردکس کالا ${item.item_name_fa || item.item_name_en || item.item_code || ''}` : 'کاردکس همه کالاها';
  const totals = rows.reduce((acc, row) => {
    const qty = Number(row.quantity || 0);
    if (row.direction === 'out' || row.transaction_type === 'issue') acc.outQty += qty;
    else acc.inQty += qty;
    return acc;
  }, { inQty: 0, outQty: 0 });
  const bodyRows = rows.map((row, index) => `<tr class="${index % 2 ? 'alt' : ''}"><td>${index + 1}</td><td>${formatDate(row.created_at, lang)}</td><td dir="ltr">${htmlSafe(row.item_code || '—')}</td><td>${htmlSafe(row.item_name_fa || '—')}</td><td>${movementLabel(row)}</td><td class="money">${formatNumber(row.quantity, lang)}</td><td class="money">${formatNumber(row.running_balance, lang)}</td><td dir="ltr">${htmlSafe(row.doc_number || '—')}</td><td>${htmlSafe(row.note || '—')}</td></tr>`).join('');
  openOfficialFinancePrint({
    title,
    reportLabel: 'کاردکس کالا',
    subtitle: 'بوشهر، بهمنی، خلیج فارس، پردیس فناوری',
    body: `
      <section class="box-row">
        <div class="box-grid four">
          <div class="field"><b>کالا:</b> ${htmlSafe(item?.item_name_fa || item?.item_name_en || 'همه کالاها')}</div>
          <div class="field"><b>کد:</b> <span dir="ltr">${htmlSafe(item?.item_code || '—')}</span></div>
          <div class="field"><b>جمع ورود:</b> <span class="money">${formatNumber(totals.inQty, lang)}</span></div>
          <div class="field"><b>جمع خروج:</b> <span class="money">${formatNumber(totals.outQty, lang)}</span></div>
        </div>
      </section>
      <table class="official-table">
        <thead><tr><th>ردیف</th><th>تاریخ</th><th>کد</th><th>کالا</th><th>نوع</th><th>تعداد</th><th>مانده</th><th>سند</th><th>شرح</th></tr></thead>
        <tbody>${bodyRows || '<tr><td colspan="9">گردشی برای نمایش وجود ندارد.</td></tr>'}</tbody>
      </table>
    `,
  });
}

function FinanceConfirmModal({ action, busy, onClose, onConfirm }) {
  const [reason, setReason] = useState('');
  return <FinanceModal title={action.title} onClose={onClose}><div className="confirm-finance"><p>{action.message}</p><textarea value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="دلیل/شرح عملیات..." autoFocus/><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || !reason.trim()} onClick={()=>onConfirm(reason)}>تأیید</button></div></div></FinanceModal>;
}

function CheckSettleModal({ check, accounts, busy, onClose, onSubmit }) {
  const [form, setForm] = useState({ bankAccountId: accounts[0]?.id || '', status: 'cleared', clearedDate: new Date().toISOString().slice(0,10), note: '' });
  return <FinanceModal title="وصول/تسویه چک" onClose={onClose}><div className="form-grid finance-form-grid"><label className="finance-field"><span>چک</span><input readOnly value={`${check.check_number} · ${formatMoney(check.amount,'fa')}`} /></label><label className="finance-field"><span>حساب مقصد/مبدأ</span><select value={form.bankAccountId} onChange={(e)=>setForm({...form,bankAccountId:e.target.value})}>{accounts.map(a=><option key={a.id} value={a.id}>{a.account_name} · {a.bank_name}</option>)}</select></label><label className="finance-field"><span>وضعیت</span><select value={form.status} onChange={(e)=>setForm({...form,status:e.target.value})}><option value="deposited">خوابانده‌شده</option><option value="cleared">پاس/وصول‌شده</option><option value="returned">برگشتی</option><option value="cancelled">لغو</option></select></label><label className="finance-field"><span>تاریخ وصول/تسویه</span><JalaliDateInput value={form.clearedDate} onChange={(value)=>setForm({...form,clearedDate:value})}/></label><label className="finance-field full"><span>شرح</span><textarea value={form.note} onChange={(e)=>setForm({...form,note:e.target.value})}/></label></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || !form.bankAccountId} onClick={()=>onSubmit({checkId:check.id,bankAccountId:form.bankAccountId,status:form.status,note:form.note,clearedDate:form.clearedDate})}>ثبت وضعیت چک</button></div></FinanceModal>;
}

function InvestmentModal({ initial, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account) => account.is_active !== false);
  const firstAccount = activeAccounts[0];
  const [form, setForm] = useState({
    acquisition_mode: initial?.acquisition_mode || 'paid_purchase',
    asset_type: initial?.asset_type || 'gold',
    title_fa: initial?.title_fa || '',
    acquisition_date: initial?.acquisition_date || new Date().toISOString().slice(0,10),
    quantity: initial?.quantity || 1,
    unit: initial?.unit || 'عدد',
    purchase_amount: initial?.purchase_amount || 0,
    purchase_fee_amount: initial?.purchase_fee_amount || 0,
    current_estimated_value: initial?.current_estimated_value ?? initial?.purchase_amount ?? 0,
    location: initial?.location || '',
    notes: initial?.notes || '',
    accountKey: firstAccount ? `${firstAccount.account_kind}:${firstAccount.account_id}` : '',
  });
  const selectedAccount = activeAccounts.find((account) => `${account.account_kind}:${account.account_id}` === form.accountKey);
  const isExisting = form.acquisition_mode === 'existing_asset';
  function submit() {
    onSubmit({
      ...form,
      purchase_fee_amount: isExisting ? 0 : form.purchase_fee_amount,
      account: isExisting ? null : selectedAccount,
    });
  }
  if (initial) return <FinanceModal title="ویرایش ارزش‌گذاری سرمایه‌گذاری" onClose={onClose}><div className="investment-immutable-note"><ShieldCheck size={19}/><span>خرید، مقدار و گردش مالی ثبت‌شده ثابت می‌مانند. فقط عنوان، ارزش روز، محل و یادداشت قابل اصلاح است.</span></div><div className="finance-form-grid"><label className="finance-field"><span>عنوان</span><input value={form.title_fa} onChange={(e)=>setForm({...form,title_fa:e.target.value})}/></label><label className="finance-field"><span>ارزش روز ریال</span><MoneyInput value={form.current_estimated_value} onChange={(value)=>setForm({...form,current_estimated_value:value})}/></label><label className="finance-field"><span>محل نگهداری</span><input value={form.location} onChange={(e)=>setForm({...form,location:e.target.value})}/></label><label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy||!form.title_fa.trim()} onClick={submit}>ذخیره اطلاعات</button></div></FinanceModal>;

  return <FinanceModal title="ثبت خرید یا دارایی از قبل موجود" onClose={onClose}><div className="investment-mode-picker"><button type="button" className={!isExisting?'active':''} onClick={()=>setForm({...form,acquisition_mode:'paid_purchase'})}><Banknote size={18}/><b>خرید با پرداخت</b><small>وجه از بانک/صندوق انتخابی کسر می‌شود</small></button><button type="button" className={isExisting?'active':''} onClick={()=>setForm({...form,acquisition_mode:'existing_asset',purchase_fee_amount:0})}><WalletCards size={18}/><b>دارایی از قبل موجود</b><small>بدون برداشت از بانک یا صندوق</small></button></div><div className={`investment-mode-note ${isExisting?'existing':''}`}>{isExisting?'این دارایی با ارزش مبنا ثبت می‌شود و هیچ ردیف دریافت/پرداختی در گردش حساب ساخته نمی‌شود.':'خرید و برداشت وجه در یک تراکنش اتمیک ثبت می‌شوند.'}</div><div className="finance-form-grid"><label className="finance-field"><span>نوع دارایی</span><select value={form.asset_type} onChange={(e)=>setForm({...form,asset_type:e.target.value})}><option value="gold">طلا</option><option value="silver">نقره</option><option value="land">زمین</option><option value="currency">ارز</option><option value="equipment">تجهیزات</option><option value="stock">سهام</option><option value="fund">صندوق سرمایه‌گذاری</option><option value="other">سایر</option></select></label><label className="finance-field"><span>عنوان</span><input value={form.title_fa} onChange={(e)=>setForm({...form,title_fa:e.target.value})} required/></label><label className="finance-field"><span>{isExisting?'تاریخ ورود به دارایی‌ها':'تاریخ خرید'}</span><JalaliDateInput value={form.acquisition_date} onChange={(value)=>setForm({...form,acquisition_date:value})}/></label><label className="finance-field"><span>مقدار</span><input type="number" min="0.000001" step="any" value={form.quantity} onChange={(e)=>setForm({...form,quantity:e.target.value})}/></label><label className="finance-field"><span>واحد</span><input value={form.unit} onChange={(e)=>setForm({...form,unit:e.target.value})}/></label><label className="finance-field"><span>{isExisting?'ارزش مبنای دارایی ریال':'مبلغ خرید ریال'}</span><MoneyInput value={form.purchase_amount} onChange={(value)=>setForm({...form,purchase_amount:value,current_estimated_value:form.current_estimated_value||value})}/></label>{!isExisting&&<><label className="finance-field"><span>کارمزد/هزینه خرید ریال</span><MoneyInput value={form.purchase_fee_amount} onChange={(value)=>setForm({...form,purchase_fee_amount:value})}/></label><label className="finance-field"><span>برداشت از حساب</span><select value={form.accountKey} onChange={(e)=>setForm({...form,accountKey:e.target.value})}><option value="">انتخاب بانک/صندوق</option>{activeAccounts.map((account)=><option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind==='cashbox'?'صندوق':'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance,'fa')}</option>)}</select></label></>}<label className="finance-field"><span>ارزش روز/برآورد فعلی ریال</span><MoneyInput value={form.current_estimated_value} onChange={(value)=>setForm({...form,current_estimated_value:value})}/></label><label className="finance-field"><span>محل نگهداری</span><input value={form.location} onChange={(e)=>setForm({...form,location:e.target.value})}/></label><label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy||!form.title_fa.trim()||Number(form.quantity)<=0||(!isExisting&&(!selectedAccount||Number(form.purchase_amount)<=0))} onClick={submit}>{busy?'در حال ثبت...':isExisting?'ثبت دارایی بدون برداشت':'ثبت خرید و برداشت وجه'}</button></div></FinanceModal>;
}

function InvestmentSaleModal({ investment, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account)=>account.is_active!==false);
  const firstAccount = activeAccounts[0];
  const [form,setForm]=useState({sale_date:new Date().toISOString().slice(0,10),gross_amount:investment.current_estimated_value||0,fee_amount:0,accountKey:firstAccount?`${firstAccount.account_kind}:${firstAccount.account_id}`:'',notes:''});
  const selectedAccount=activeAccounts.find((account)=>`${account.account_kind}:${account.account_id}`===form.accountKey);
  const net=Math.max(0,Number(form.gross_amount||0)-Number(form.fee_amount||0));
  const carrying=Number(investment.carrying_amount??investment.purchase_amount??0);
  const profit=net-carrying;
  return <FinanceModal title={`فروش کامل «${investment.title_fa}»`} onClose={onClose}><div className="investment-immutable-note sale"><ShieldCheck size={19}/><span>فروش فقط به‌صورت کامل انجام می‌شود؛ مقدار دارایی یکجا بسته و خالص وجه به حساب مقصد واریز خواهد شد.</span></div><div className="investment-sale-summary"><span>مقدار کامل<b>{formatNumber(investment.quantity)} {investment.unit}</b></span><span>ارزش مبنا<b>{formatMoney(carrying,'fa')}</b></span><span>خالص واریزی<b>{formatMoney(net,'fa')}</b></span><span className={profit>=0?'positive':'negative'}>سود/زیان<b>{formatMoney(profit,'fa')}</b></span></div><div className="finance-form-grid"><label className="finance-field"><span>تاریخ فروش</span><JalaliDateInput value={form.sale_date} onChange={(value)=>setForm({...form,sale_date:value})}/></label><label className="finance-field"><span>مبلغ ناخالص فروش ریال</span><MoneyInput value={form.gross_amount} onChange={(value)=>setForm({...form,gross_amount:value})}/></label><label className="finance-field"><span>کارمزد/هزینه فروش ریال</span><MoneyInput value={form.fee_amount} onChange={(value)=>setForm({...form,fee_amount:value})}/></label><label className="finance-field"><span>واریز به حساب</span><select value={form.accountKey} onChange={(e)=>setForm({...form,accountKey:e.target.value})}><option value="">انتخاب بانک/صندوق مقصد</option>{activeAccounts.map((account)=><option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind==='cashbox'?'صندوق':'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance,'fa')}</option>)}</select></label><label className="finance-field full"><span>یادداشت فروش</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy||!selectedAccount||Number(form.gross_amount)<=0||Number(form.fee_amount)<0||Number(form.fee_amount)>=Number(form.gross_amount)} onClick={()=>onSubmit({...form,account:selectedAccount})}>{busy?'در حال ثبت...':'تأیید فروش کامل و واریز وجه'}</button></div></FinanceModal>;
}


function BankAccountModal({ initial, busy, onClose, onSubmit }) {
  const [form, setForm] = useState({
    account_name: initial?.account_name || '',
    bank_name: initial?.bank_name || '',
    account_number: initial?.account_number || '',
    card_number: initial?.card_number || '',
    iban: initial?.iban || '',
    branch_name: initial?.branch_name || '',
    account_holder_name: initial?.account_holder_name || '',
    account_usage: initial?.account_usage === 'cash' ? 'official' : (initial?.account_usage || 'official'),
    opening_balance: initial?.opening_balance || 0,
    currency: initial?.currency || 'IRR',
    notes: initial?.notes || '',
    is_active: initial?.is_active !== false,
  });
  function submit(e) {
    e.preventDefault();
    onSubmit(form);
  }
  return <FinanceModal title={initial ? 'ویرایش حساب / کارت بانکی' : 'افزودن حساب / کارت بانکی'} onClose={onClose}><form onSubmit={submit}><div className="finance-form-grid"><label className="finance-field"><span>عنوان حساب/کارت</span><input value={form.account_name} onChange={(e)=>setForm({...form,account_name:e.target.value})} placeholder="مثلاً حساب بانک ملی شرکت" required /></label><label className="finance-field"><span>نام بانک</span><input value={form.bank_name} onChange={(e)=>setForm({...form,bank_name:e.target.value})} placeholder="بانک ایران، ملی، صادرات..." /></label><label className="finance-field"><span>صاحب حساب</span><input value={form.account_holder_name} onChange={(e)=>setForm({...form,account_holder_name:e.target.value})} placeholder="نام صاحب حساب" /></label><label className="finance-field"><span>نوع حساب</span><select value={form.account_usage} onChange={(e)=>setForm({...form,account_usage:e.target.value})}><option value="official">رسمی</option><option value="unofficial">غیررسمی / داخلی</option></select></label><label className="finance-field"><span>شماره کارت</span><input dir="ltr" value={form.card_number} onChange={(e)=>setForm({...form,card_number:e.target.value})} placeholder="---- ---- ---- ----" /></label><label className="finance-field"><span>شماره حساب</span><input dir="ltr" value={form.account_number} onChange={(e)=>setForm({...form,account_number:e.target.value})} /></label><label className="finance-field"><span>شماره شبا</span><input dir="ltr" value={form.iban} onChange={(e)=>setForm({...form,iban:e.target.value})} placeholder="IR..." /></label><label className="finance-field"><span>شعبه</span><input value={form.branch_name} onChange={(e)=>setForm({...form,branch_name:e.target.value})} /></label><label className="finance-field"><span>مانده اول دوره ریال</span><MoneyInput value={form.opening_balance} onChange={(value)=>setForm({...form,opening_balance:value})} /></label><label className="finance-field"><span>ارز</span><select value={form.currency} onChange={(e)=>setForm({...form,currency:e.target.value})}><option value="IRR">ریال</option><option value="USD">دلار</option><option value="EUR">یورو</option><option value="AED">درهم</option></select></label><label className="finance-field"><span>وضعیت</span><select value={form.is_active ? 'true' : 'false'} onChange={(e)=>setForm({...form,is_active:e.target.value === 'true'})}><option value="true">فعال</option><option value="false">غیرفعال</option></select></label><label className="finance-field full"><span>یادداشت / اطلاعات تکمیلی</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})} placeholder="اطلاعات کارت‌خوان، توضیح حساب، محدودیت استفاده و..." /></label></div><div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button type="submit" disabled={busy || !form.account_name.trim()}>{busy ? 'در حال ذخیره...' : 'ذخیره حساب/کارت'}</button></div></form></FinanceModal>;
}

function TreasurySection({ payments, checks, accounts, lang, t, busy, onChangeCheckStatus }) {
  return <div className="accounting-grid two"><section className="finance-card"><CardHeader icon={Banknote} title="حساب‌ها" /><div className="finance-kpi-grid compact-kpis"><MiniAccount title={t.official} rows={accounts.official} lang={lang} /><MiniAccount title={t.unofficial} rows={accounts.unofficial} lang={lang} /></div><CardHeader icon={WalletCards} title="دریافت و پرداخت‌ها" /><SimplePaymentsTable rows={payments} lang={lang} /></section><section className="finance-card"><CardHeader icon={CalendarClock} title="چک‌ها" /><SimpleChecksTable rows={checks} lang={lang} busy={busy} onChangeStatus={onChangeCheckStatus} /></section></div>;
}

function MiniAccount({ title, rows, lang }) {
  const total = rows.reduce((s, r) => s + Number(r.opening_balance || 0), 0);
  return <div className="finance-kpi"><span>{title}</span><strong>{formatMoney(total, lang)}</strong><small>{rows.map((r) => r.account_name).join('، ') || '—'}</small></div>;
}

function SimplePaymentsTable({ rows, lang }) {
  return rows.length === 0 ? <Empty t={{ noData: 'داده‌ای نیست' }} /> : <div className="table-scroll"><table className="finance-table"><thead><tr><th>شماره</th><th>نوع</th><th>روش</th><th>تاریخ</th><th>مبلغ</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td dir="ltr">{r.payment_number}</td><td>{r.direction === 'receipt' ? 'دریافت' : 'پرداخت'}</td><td>{r.method}</td><td>{formatDate(r.payment_date, lang)}</td><td>{formatMoney(r.amount, lang)}</td></tr>)}</tbody></table></div>;
}

function SimpleChecksTable({ rows, lang, busy, onChangeStatus }) {
  const flow = ['in_hand', 'deposited', 'cleared', 'returned', 'spent', 'issued', 'cancelled'];
  return rows.length === 0 ? <Empty t={{ noData: 'داده‌ای نیست' }} /> : <div className="table-scroll"><table className="finance-table"><thead><tr><th>کد داخلی</th><th>نوع</th><th>شماره</th><th>بانک</th><th>سررسید</th><th>مبلغ</th><th>وضعیت</th><th>تغییر وضعیت</th></tr></thead><tbody>{rows.map((r) => <tr key={r.id}><td dir="ltr">{r.internal_check_code || '—'}</td><td>{r.check_type === 'received' ? 'دریافتی' : 'پرداختی'}</td><td dir="ltr">{r.check_number}</td><td>{r.bank_name || '—'}</td><td>{formatDate(r.due_date, lang)}</td><td>{formatMoney(r.amount, lang)}</td><td><StatusBadge status={r.status} lang={lang} /></td><td><select disabled={busy} value={r.status} onChange={(e) => onChangeStatus(r.id, e.target.value)}>{flow.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]?.[lang] || s}</option>)}</select></td></tr>)}</tbody></table></div>;
}



function LoansSection({ loans = [], installments = [], payments = [], lang, busy, onNewLoan, onEditLoan, onDeleteLoan, onPayInstallment, onEditInstallment, onViewInstallment, onOpenJournal, onDeleteInstallmentPayment, onDisburseLoan }) {
  // همه وام‌ها، حتی بسته/تسویه‌شده، باید در لیست بمانند؛ فقط وام بایگانی‌شده حذف‌شده محسوب می‌شود.
  const visibleLoans = loans.filter((loan) => loan.status !== 'archived');
  const [selectedId, setSelectedId] = useState(visibleLoans[0]?.id || '');
  const selected = visibleLoans.find((loan) => loan.id === selectedId) || visibleLoans[0];
  const selectedInstallments = installments.filter((i) => i.loan_id === selected?.id && i.status !== 'cancelled');
  const totals = visibleLoans.reduce((acc, loan) => {
    acc.totalDebt += Number(loan.remaining_debt || 0);
    acc.overdue += Number(loan.overdue_amount || 0);
    acc.paid += Number(loan.paid_total || 0);
    return acc;
  }, { totalDebt: 0, overdue: 0, paid: 0 });
  const dueThisMonth = installments.filter((i) => i.status !== 'paid' && i.status !== 'cancelled' && String(i.due_date || '').slice(0,7) === new Date().toISOString().slice(0,7)).reduce((s, i) => s + Number(i.amount_due || 0), 0);
  return <div className="accounting-grid loans-workspace"><section className="finance-card loan-overview-card"><div className="finance-card-header between"><CardHeader icon={WalletCards} title="وام‌های شرکت" bare /><button className="mini-btn primary-soft" onClick={onNewLoan}>＋ افزودن وام</button></div><div className="loan-kpis"><Info label="جمع بدهی وام‌ها" value={formatMoney(totals.totalDebt, lang)} highlight /><Info label="اقساط عقب‌افتاده" value={formatMoney(totals.overdue, lang)} highlight={totals.overdue > 0} /><Info label="پرداخت‌شده" value={formatMoney(totals.paid, lang)} /><Info label="سررسید این ماه" value={formatMoney(dueThisMonth, lang)} /></div>{visibleLoans.length === 0 ? <Empty t={{noData:'وامی ثبت نشده است.'}} /> : <div className="loan-card-grid">{visibleLoans.map((loan) => <article key={loan.id} className={selected?.id === loan.id ? 'loan-card active' : 'loan-card'} onClick={() => setSelectedId(loan.id)}><span>{loan.loan_number}</span><b>{loan.title_fa}</b><small>{loan.lender_name} · {loan.bank_name || '—'}</small><strong>{formatMoney(loan.remaining_debt, lang)}</strong><em>{loan.overdue_installments > 0 ? `${formatNumber(loan.overdue_installments, lang)} قسط عقب‌افتاده` : loan.status === 'closed' ? 'تسویه/بسته‌شده' : 'طبق برنامه'}{loan.disbursement_payment_id ? ` · واریز ثبت‌شده در ${formatDate(loan.disbursement_date, lang)}` : ''}</em><div className="loan-card-actions">{loan.status === 'active' && !loan.disbursement_payment_id && <button type="button" onClick={(e)=>{e.stopPropagation();onDisburseLoan?.(loan);}}>ثبت واریز وام</button>}<button type="button" onClick={(e)=>{e.stopPropagation();onEditLoan?.(loan);}}>ویرایش وام</button><button type="button" className="danger" onClick={(e)=>{e.stopPropagation();onDeleteLoan?.(loan);}}>حذف وام</button></div></article>)}</div>}</section><section className="finance-card loan-installments-card"><div className="finance-card-header between"><CardHeader icon={ListChecks} title={selected ? `اقساط وام: ${selected.title_fa}` : 'اقساط وام'} bare />{selected && <span className="finance-note">«ثبت پرداخت» سند پرداخت بانک/صندوق می‌سازد و در دریافت/پرداخت ثبت می‌کند؛ شمارهٔ سند زیر همان قسط قابل کلیک است و جریانات سند را نشان می‌دهد.</span>}</div>{!selected ? <Empty t={{noData:'یک وام را انتخاب کنید.'}} /> : selectedInstallments.length === 0 ? <Empty t={{noData:'قسطی برای این وام ثبت نشده است.'}} /> : <div className="table-scroll limited-list tall"><table className="finance-table"><thead><tr><th>قسط</th><th>سررسید</th><th>مبلغ</th><th>پرداخت‌شده</th><th>وضعیت</th><th>سند پرداخت</th><th>عملیات</th></tr></thead><tbody>{selectedInstallments.map((i) => <tr key={i.id} className={i.status === 'overdue' ? 'overdue' : ''}><td>{formatNumber(i.installment_no, lang)}</td><td>{formatDate(i.due_date, lang)}</td><td>{formatMoney(i.amount_due, lang)}</td><td>{i.paid_amount ? formatMoney(i.paid_amount, lang) : '—'}</td><td><StatusBadge status={i.status} lang={lang} /></td><td className="loan-voucher-cell" dir="ltr">{i.payment_number ? <button type="button" className={i.payment_status === 'void' ? 'loan-voucher-btn void' : 'loan-voucher-btn'} title="نمایش جریانات سند پرداخت" disabled={busy} onClick={() => onOpenJournal?.(i)}>{i.payment_number}{i.payment_status === 'void' ? ' · باطل' : ''}</button> : i.paid_amount ? <span className="loan-voucher-none">بدون سند</span> : '—'}</td><td><button className="mini-btn" onClick={() => onViewInstallment?.(i)}>جزئیات</button><button className="mini-btn" disabled={busy} onClick={() => onEditInstallment?.(i)}>ویرایش</button><button className="mini-btn" disabled={busy || i.status === 'paid'} onClick={() => onPayInstallment(i)}>{i.status === 'paid' ? 'پرداخت شده' : 'ثبت پرداخت'}</button>{i.paid_amount ? <button className="mini-btn danger" disabled={busy} onClick={() => onDeleteInstallmentPayment?.(i)}>حذف پرداخت</button> : null}</td></tr>)}</tbody></table></div>}</section></div>;
}

export function LoanModal({ initial, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account) => account.is_active !== false);
  const firstAccount = activeAccounts[0];
  const [confirmRebuild, setConfirmRebuild] = useState(false);
  const legacyLoan = !!initial && (initial.interest_method || 'legacy') === 'legacy';
  const [yearsText, setYearsText] = useState(String((Number(initial?.duration_months || (Number(initial?.installment_count || 12) * Number(initial?.installment_interval_months || 1))) / 12).toFixed(6)).replace(/\.?0+$/, ''));
  const [form, setForm] = useState({ interest_method: initial ? (initial.interest_method || 'legacy') : 'flat_simple', duration_months: Number(initial?.duration_months || (Number(initial?.installment_count || 12) * Number(initial?.installment_interval_months || 1))), idempotency_key: globalThis.crypto?.randomUUID?.() || `loan-${Date.now()}-${Math.random().toString(16).slice(2)}`, title_fa: initial?.title_fa || '', lender_name: initial?.lender_name || '', lender_type: initial?.lender_type || 'bank', bank_name: initial?.bank_name || '', principal_amount: initial?.principal_amount || 0, total_payable_amount: initial?.total_payable_amount || initial?.principal_amount || 0, installment_count: initial?.installment_count || 12, installment_interval_months: initial?.installment_interval_months || 1, interest_rate: initial?.interest_rate || 0, received_date: initial?.received_date || new Date().toISOString().slice(0,10), first_due_date: initial?.first_due_date || new Date().toISOString().slice(0,10), status: initial?.status || 'active', notes: initial?.notes || '', disburse: initial ? null : 'yes', disbursement_amount: initial?.disbursement_amount || initial?.principal_amount || 0, disbursement_accountKey: firstAccount ? `${firstAccount.account_kind}:${firstAccount.account_id}` : '' });
  let schedule = []; let planError = form._loanError || '';
  try { schedule = form.interest_method === 'flat_simple' ? buildFlatLoanSchedule(form.principal_amount, form.interest_rate, form.duration_months, form.installment_interval_months) : buildLoanSchedule(form.principal_amount, form.interest_rate, form.installment_count, form.installment_interval_months); } catch (error) { planError = error.message; }
  const planTotal = schedule.reduce((sum, row) => sum + row.amount_due, 0);
  const monthly = schedule[0]?.amount_due || 0;
  function patchLoan(fields, mode = 'rate') {
    setForm((current) => {
      const next = { ...current, ...fields };
      try {
        next._loanError = '';
        if (mode === 'years') {
          const months = Number(fields._years) * 12;
          if (!Number.isFinite(months) || months <= 0 || Math.abs(months - Math.round(months)) > 0.00001) { next._yearsInvalid = true; throw new Error('مدت سال باید معادل تعداد صحیح ماه باشد.'); }
          next._yearsInvalid = false; next.duration_months = Math.round(months);
          next.installment_count = flatInstallmentCount(next.duration_months, next.installment_interval_months);
        } else if (mode === 'count') {
          next._yearsInvalid = false; next.duration_months = Number(next.installment_count) * Number(next.installment_interval_months);
        } else if (mode === 'interval') {
          next.installment_count = flatInstallmentCount(next.duration_months, next.installment_interval_months);
        }
        if (next._yearsInvalid) throw new Error('مدت سال باید معادل تعداد صحیح ماه باشد.');
        if (next.interest_method !== 'flat_simple' && next.duration_months !== Number(next.installment_count) * Number(next.installment_interval_months)) throw new Error('در وام قدیمی مدت باید مضرب فاصله اقساط باشد.');
        if (mode === 'total') next.interest_rate = next.interest_method === 'flat_simple' ? flatAnnualRateFromTotal(next.principal_amount, next.total_payable_amount, next.duration_months) : loanAnnualRateFromTotal(Number(next.principal_amount), Number(next.total_payable_amount), Number(next.installment_count), Number(next.installment_interval_months));
        const rows = next.interest_method === 'flat_simple' ? buildFlatLoanSchedule(next.principal_amount, next.interest_rate, next.duration_months, next.installment_interval_months) : buildLoanSchedule(next.principal_amount, next.interest_rate, next.installment_count, next.installment_interval_months);
        const computedTotal = rows.reduce((sum, row) => sum + row.amount_due, 0);
        if (mode === 'total' && computedTotal !== Number(fields.total_payable_amount)) throw new Error('جمع واردشده با دقت نرخ سود قابل نمایش نیست؛ مبلغ یا نرخ سود را اصلاح کنید.');
        next.total_payable_amount = computedTotal;
      } catch (error) { next._loanError = error.message; }
      return next;
    });
  }
  const title = initial ? `ویرایش وام ${initial.loan_number || ''}` : 'ثبت وام جدید';
  return <FinanceModal title={title} onClose={onClose}><form onSubmit={(e)=>{e.preventDefault();if (planError || (initial && !confirmRebuild) || (form.disburse === 'yes' && !activeAccounts.find((a) => `${a.account_kind}:${a.account_id}` === form.disbursement_accountKey))) return; onSubmit({ loan: { ...form, total_payable_amount: planTotal }, regenerateInstallments: true, disbursement: form.disburse === 'yes' ? { amount: form.disbursement_amount, date: form.received_date, account: activeAccounts.find((account) => `${account.account_kind}:${account.account_id}` === form.disbursement_accountKey) } : null });}}><div className="finance-form-grid"><label className="finance-field"><span>عنوان وام</span><input value={form.title_fa} onChange={(e)=>setForm({...form,title_fa:e.target.value})} required placeholder="مثلاً وام سرمایه در گردش" /></label><label className="finance-field"><span>وام‌دهنده / بانک</span><input value={form.lender_name} onChange={(e)=>setForm({...form,lender_name:e.target.value})} required /></label><label className="finance-field"><span>نام بانک</span><input value={form.bank_name} onChange={(e)=>setForm({...form,bank_name:e.target.value})} /></label><label className="finance-field"><span>نوع وام‌دهنده</span><select value={form.lender_type} onChange={(e)=>setForm({...form,lender_type:e.target.value})}><option value="bank">بانک</option><option value="person">شخص</option><option value="company">شرکت</option><option value="other">سایر</option></select></label><label className="finance-field"><span>مبلغ اصل وام ریال</span><MoneyInput value={form.principal_amount} onChange={(value)=>patchLoan({principal_amount:value})} /></label><label className="finance-field"><span>جمع قابل پرداخت ریال</span><MoneyInput value={form.total_payable_amount} onChange={(value)=>patchLoan({total_payable_amount:value}, 'total')} /></label><label className="finance-field"><span>مدت وام (سال)</span><input type="number" min="0" step="any" value={yearsText} onChange={(e)=>{setYearsText(e.target.value);patchLoan({_years:e.target.value},'years');}} /></label><label className="finance-field"><span>مدت وام (ماه)</span><input readOnly value={form.duration_months} /></label><label className="finance-field"><span>تعداد اقساط</span><input type="number" min="1" value={form.installment_count} onChange={(e)=>{const v=e.target.value;setYearsText(String(Number(v)*Number(form.installment_interval_months)/12));patchLoan({installment_count:v},'count');}} /></label><label className="finance-field"><span>فاصله اقساط (ماه)</span><input type="number" min="1" value={form.installment_interval_months} onChange={(e)=>patchLoan({installment_interval_months:e.target.value},'interval')} /></label><label className="finance-field"><span>نرخ سود سالانه % {form.interest_method === 'flat_simple' ? '(روی اصل وام)' : '(روش قدیمی روی مانده)'}</span><input type="number" min="0" step="any" value={form.interest_rate} onChange={(e)=>patchLoan({interest_rate:e.target.value})} /></label><label className="finance-field"><span>تاریخ دریافت وام</span><JalaliDateInput value={form.received_date} onChange={(v)=>setForm({...form,received_date:v})}/></label><label className="finance-field"><span>اولین سررسید</span><JalaliDateInput value={form.first_due_date} onChange={(v)=>setForm({...form,first_due_date:v})}/></label><label className="finance-field"><span>مبلغ قسط اول (ریال)</span><input readOnly value={monthly} /></label>{!initial && <><label className="finance-field full" style={{display:'flex',alignItems:'center',gap:'10px',background:'#f5f8fa',borderRadius:'12px',padding:'10px 12px'}}><input type="checkbox" checked={form.disburse === 'yes'} onChange={(e)=>setForm({...form,disburse:e.target.checked?'yes':'no'})} style={{width:'18px',height:'18px',accentColor:'#a8672e'}}/><span style={{margin:0}}>وجه وام به بانک/صندوق واریز شده است (سند دریافت + ثبت بدهی در 2010)</span></label>{form.disburse === 'yes' && <><label className="finance-field"><span>مبلغ واریز ریال</span><MoneyInput value={form.disbursement_amount} onChange={(value)=>setForm({...form,disbursement_amount:value})}/></label><label className="finance-field"><span>واریز به حساب</span><select value={form.disbursement_accountKey} onChange={(e)=>setForm({...form,disbursement_accountKey:e.target.value})}><option value="">انتخاب بانک/صندوق</option>{activeAccounts.map((account)=><option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind==='cashbox'?'صندوق':'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance,'fa')}</option>)}</select></label></>}</>}{initial && initial.disbursement_payment_id && <label className="finance-field"><span>واریز وام</span><input readOnly value={`ثبت‌شده در ${formatDate(initial.disbursement_date, 'fa')} — برای ابطال از گردش حساب اقدام کنید`}/></label>}{initial && <label className="finance-field"><span>وضعیت</span><select value={form.status} onChange={(e)=>setForm({...form,status:e.target.value})}><option value="active">فعال</option><option value="closed">بسته/تسویه</option><option value="cancelled">لغوشده</option><option value="archived">بایگانی</option></select></label>}<label className="finance-field full"><span>جزئیات / توضیحات</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div>{legacyLoan && <label className="finance-field full" style={{display:'block',padding:'12px',background:'#fff7e6',borderRadius:'10px'}}><span><input type="checkbox" checked={form.convert_legacy_to_flat === true} onChange={(e)=>{const checked=e.target.checked;setConfirmRebuild(false);patchLoan({convert_legacy_to_flat:checked,interest_method:checked?'flat_simple':'legacy'});}} /> محاسبه این وام قدیمی با سود ساده سالانه روی اصل وام</span><small> با انتخاب این گزینه و تأیید بازسازی، برنامه قبلی اقساط بدون پرداخت جایگزین می‌شود. تبدیل وام دارای قسط پرداخت‌شده، پرداخت جزئی یا لغوشده مجاز نیست.</small></label>}{legacyLoan && form.convert_legacy_to_flat && <div className="finance-note warning">جمع ثبت‌شده قبلی: {formatMoney(initial.total_payable_amount, 'fa')} ریال؛ جمع جدید: {formatMoney(planTotal, 'fa')} ریال. قبل از تأیید با قرارداد و مانده بدهی تطبیق دهید.</div>}<div className="finance-note">{form.interest_method === 'flat_simple' ? 'سود ساده = اصل × سود سالانه × مدت به سال؛ مبلغ دوره کوتاه‌تر متناسب با مدت آن است.' : 'این وام قدیمی با روش سود روی مانده حفظ شده است.'} قسط آخر اختلاف گرد کردن را جذب می‌کند. جمع محاسبه‌شده: {formatMoney(planTotal, 'fa')} ریال؛ کارمزد و بیمه منظور نشده است. {planError && <b>{planError}</b>}</div><div className="finance-note warning">{initial ? 'ویرایش برنامه فقط زمانی مجاز است که هیچ قسط پرداخت کامل یا جزئی یا لغوشده نداشته باشد. اصل و سود هر قسط بازسازی می‌شود.' : 'سیستم بر اساس تعداد اقساط و تاریخ اولین سررسید، جدول اقساط ماهانه را خودکار می‌سازد.'}</div>{initial && <label className="finance-field full"><span><input type="checkbox" checked={confirmRebuild} onChange={(e)=>setConfirmRebuild(e.target.checked)} /> تأیید می‌کنم برنامه اقساط این وام با مشخصات فعلی بازسازی شود و تغییرات دستی اقساط بدون پرداخت از بین برود.</span></label>}<div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button type="submit" disabled={busy || (initial && !confirmRebuild) || !form.title_fa || !form.lender_name || !!planError || (form.disburse === 'yes' && !form.disbursement_accountKey)}>{busy?'در حال ذخیره...':initial?'ذخیره ویرایش وام':'ثبت وام و اقساط'}</button></div></form></FinanceModal>;
}

function LoanDisbursementModal({ loan, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account) => account.is_active !== false);
  const firstAccount = activeAccounts[0];
  const [form, setForm] = useState({
    amount_rial: loan.disbursement_amount || loan.principal_amount || 0,
    date: loan.received_date || new Date().toISOString().slice(0, 10),
    accountKey: firstAccount ? `${firstAccount.account_kind}:${firstAccount.account_id}` : '',
    notes: '',
  });
  const selectedAccount = activeAccounts.find((account) => `${account.account_kind}:${account.account_id}` === form.accountKey);
  return <FinanceModal title={`ثبت واریز وام «${loan.title_fa}»`} onClose={onClose}>
    <div className="investment-immutable-note"><ShieldCheck size={19}/><span>این عملیات سند «دریافت وجه وام» ثبت می‌کند: بدهکار بانک/صندوق انتخابی، بستانکار 2010 وام‌های پرداختنی. ماندهٔ حساب انتخابی به مبلغ واریز افزایش می‌یابد و بدهی وام در ترازنامه ظاهر می‌شود.</span></div>
    <div className="finance-note warning">اگر وجه این وام قبلاً با یک «دریافت» عمومی دیگر در سیستم ثبت شده، ابتدا همان ردیف را از تب نقد و بانک ابطال کنید و سپس اینجا واریز را ثبت کنید تا ماندهٔ حساب دوباره‌شماری نشود. اگر واریز قبلاً در سیستم ثبت نشده بوده، همین دکمه ماندهٔ واقعی بانک را اصلاح می‌کند.</div>
    <div className="finance-form-grid">
      <label className="finance-field"><span>مبلغ واریز ریال</span><MoneyInput value={form.amount_rial} onChange={(value) => setForm({ ...form, amount_rial: value })}/></label>
      <label className="finance-field"><span>تاریخ واریز</span><JalaliDateInput value={form.date} onChange={(value) => setForm({ ...form, date: value })}/></label>
      <label className="finance-field"><span>واریز به حساب</span><select value={form.accountKey} onChange={(e) => setForm({ ...form, accountKey: e.target.value })}><option value="">انتخاب بانک/صندوق</option>{activeAccounts.map((account) => <option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind === 'cashbox' ? 'صندوق' : 'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance, 'fa')}</option>)}</select></label>
      <label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}/></label>
    </div>
    <div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || Number(form.amount_rial) <= 0 || !selectedAccount} onClick={() => onSubmit({ ...form, account: selectedAccount })}>{busy ? 'در حال ثبت...' : 'ثبت واریز و سند حسابداری'}</button></div>
  </FinanceModal>;
}

function LoanDeleteModal({ loan, busy, onClose, onConfirm }) {
  const [reason, setReason] = useState('حذف/بایگانی وام از لیست فعال');
  return <FinanceModal title="حذف / بایگانی وام" onClose={onClose}><div className="confirm-finance loan-delete-confirm"><p>آیا مطمئن هستید وام «{loan?.loan_number} · {loan?.title_fa}» از لیست فعال حذف/بایگانی شود؟</p><p className="muted">این عملیات امن است؛ وام واقعاً از دیتابیس پاک نمی‌شود، فقط بایگانی می‌شود و اقساط پرداخت‌نشده لغو می‌شوند تا سابقه پرداخت‌ها باقی بماند.</p><textarea value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="دلیل حذف/بایگانی وام..." autoFocus /><div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button className="danger-btn" disabled={busy || !reason.trim()} onClick={()=>onConfirm(reason)}>تأیید حذف وام</button></div></div></FinanceModal>;
}


function LoanInstallmentEditModal({ installment, busy, onClose, onSubmit }) {
  const [form, setForm] = useState({ amount_due: installment?.amount_due || 0, due_date: installment?.due_date || new Date().toISOString().slice(0,10), notes: installment?.notes || '' });
  return <FinanceModal title={`ویرایش قسط ${installment?.installment_no || ''}`} onClose={onClose}><div className="finance-form-grid"><label className="finance-field"><span>مبلغ قسط ریال</span><MoneyInput value={form.amount_due} onChange={(v)=>setForm({...form,amount_due:v})}/></label><label className="finance-field"><span>تاریخ سررسید</span><JalaliDateInput value={form.due_date} onChange={(v)=>setForm({...form,due_date:v})}/></label><label className="finance-field full"><span>شرح</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-note warning">با تغییر مبلغ، مانده بین اقساط بعدی به‌طور مساوی توزیع می‌شود. اگر این قسط یا قسط بعدی پرداخت شده باشد، تغییر مبلغ مجاز نیست؛ مجموع اصل، سود و کارمزد محدوده حفظ می‌شود.</div><div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button disabled={busy || Number(form.amount_due) <= 0} onClick={()=>onSubmit(form)}>ذخیره ویرایش</button></div></FinanceModal>;
}

function LoanInstallmentDetailModal({ installment, busy, onClose, onDeletePayment, onViewJournal }) {
  return <FinanceModal title={`جزئیات قسط ${installment?.installment_no || ''}`} onClose={onClose}><div className="detail-grid"><Info label="وام" value={installment?.loan_title || '—'} /><Info label="سررسید" value={formatDate(installment?.due_date, 'fa')} /><Info label="مبلغ قسط" value={formatMoney(installment?.amount_due || 0, 'fa')} /><Info label="پرداخت‌شده" value={formatMoney(installment?.paid_amount || 0, 'fa')} /><Info label="مانده قسط" value={formatMoney(Math.max(Number(installment?.amount_due || 0) - Number(installment?.paid_amount || 0), 0), 'fa')} /><Info label="وضعیت" value={installment?.status || '—'} /><Info label="شماره سند پرداخت" value={installment?.payment_number || '—'} /><Info label="تاریخ سند پرداخت" value={installment?.payment_date ? formatDate(installment.payment_date, 'fa') : '—'} /></div><div className="detail-block"><h3>شرح سند پرداخت</h3><p className="muted">{installment?.payment_description || 'برای این قسط سند پرداختی ثبت نشده است.'}</p></div><div className="finance-form-actions">{installment?.payment_id && <button type="button" disabled={busy} onClick={() => onViewJournal?.(installment)}>نمایش جریانات سند پرداخت</button>}{(installment?.payment_id || Number(installment?.paid_amount || 0) > 0) && <button className="danger-btn" disabled={busy} onClick={() => onDeletePayment?.(installment.id)}>حذف پرداخت و بازگردانی مانده</button>}<button onClick={onClose}>بستن</button></div></FinanceModal>;
}

function LoanPaymentModal({ installment, payments = [], bankAccounts = [], cashboxes = [], busy, onClose, onSubmit }) {
  const payablePayments = payments.filter((p) => p.direction === 'payment' && p.status === 'confirmed');
  const remaining = Math.max(Number(installment?.amount_due || 0) - Number(installment?.paid_amount || 0), 0);
  const [mode, setMode] = useState('document');
  const [form, setForm] = useState({ paymentId: '', paidAmount: remaining, paidAt: new Date().toISOString().slice(0,10), accountKind: 'bank', accountId: '', notes: '' });
  const accounts = form.accountKind === 'bank' ? bankAccounts : cashboxes;
  const selectedAccount = accounts.find((a) => a.id === form.accountId);
  const amountOk = Number(form.paidAmount || 0) > 0;
  const documentReady = mode !== 'document' || (form.accountId && amountOk);
  const linkReady = mode !== 'link' || form.paymentId;
  return <FinanceModal title={`ثبت پرداخت قسط ${installment?.installment_no || ''}`} onClose={onClose}>
    <div className="loan-pay-mode-picker">
      <button type="button" className={mode === 'document' ? 'active' : ''} onClick={() => setMode('document')}><b>پرداخت با سند بانک/صندوق</b><small>سند در «دریافت/پرداخت» ثبت و به اقساط متصل می‌شود</small></button>
      <button type="button" className={mode === 'link' ? 'active' : ''} onClick={() => setMode('link')}><b>اتصال به پرداخت موجود</b><small>یکی از سندهای ثبت‌شدهٔ دریافت/پرداخت را قسط بزنید</small></button>
      <button type="button" className={mode === 'none' ? 'active' : ''} onClick={() => setMode('none')}><b>بدون سند</b><small>فقط تسویه قسط؛ بدون گردش بانک/صندوق — قابل حذف</small></button>
    </div>
    <div className="finance-form-grid">
      <label className="finance-field"><span>قسط شروع پرداخت</span><input readOnly value={`${installment?.loan_title || 'وام'} · قسط ${installment?.installment_no || '—'} · مانده ${formatMoney(remaining, 'fa')}`} /></label>
      <label className="finance-field"><span>مبلغ پرداختی ریال</span><MoneyInput value={form.paidAmount} onChange={(value)=>setForm({...form,paidAmount:value})}/></label>
      <label className="finance-field"><span>تاریخ پرداخت</span><JalaliDateInput value={form.paidAt} onChange={(v)=>setForm({...form,paidAt:v})}/></label>
      {mode === 'document' && <>
        <label className="finance-field"><span>نوع حساب پرداخت</span><select value={form.accountKind} onChange={(e)=>setForm({...form,accountKind:e.target.value,accountId:''})}><option value="bank">حساب بانکی</option><option value="cashbox">صندوق</option></select></label>
        <label className="finance-field full"><span>حساب بانکی / صندوق</span><select value={form.accountId} onChange={(e)=>setForm({...form,accountId:e.target.value})}><option value="">انتخاب حساب پرداخت</option>{accounts.map((a)=><option key={a.id} value={a.id}>{form.accountKind === 'bank' ? 'بانک' : 'صندوق'} · {a.account_name || a.name}{a.bank_name ? ` · ${a.bank_name}` : ''}{a.card_number ? ` · ${a.card_number}` : ''}</option>)}</select>{selectedAccount && <small className="field-help">پرداخت از این حساب در گردش بانک/صندوق ثبت و سند حسابداری آن ساخته می‌شود.</small>}</label>
      </>}
      {mode === 'link' && <label className="finance-field full"><span>سند پرداخت موجود</span><select value={form.paymentId} onChange={(e)=>setForm({...form,paymentId:e.target.value})}><option value="">انتخاب سند پرداخت</option>{payablePayments.map((p)=><option key={p.id} value={p.id}>{p.payment_number} · {p.account_name || '—'} · {formatMoney(p.amount, 'fa')} · {formatDate(p.payment_date, 'fa')}</option>)}</select></label>}
      <label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label>
    </div>
    <div className="finance-note warning">{mode === 'document' ? 'این پرداخت در بخش دریافت/پرداخت با روش «پرداخت وام» ثبت می‌شود؛ در جدول اقساط، شماره سند زیر همان قسط قابل کلیک و نمایش جریانات سند است و حذف امن هم دارد.' : mode === 'link' ? 'سند انتخاب‌شده به قسط متصل می‌شود؛ برای حذف، همهٔ اقساط مرتبط با همان سند بازگردانده می‌شوند.' : 'بدون سند، فقط وضعیت قسط تسویه می‌شود؛ بعداً با دکمهٔ «حذف پرداخت» قابل بازگردانی است.'}</div>
    <div className="finance-form-actions">
      <button type="button" onClick={onClose}>انصراف</button>
      <button disabled={busy || !documentReady || !linkReady || !amountOk} onClick={()=>onSubmit(mode === 'document' ? { mode, loanId: installment.loan_id, installmentId: installment.id, paidAmount: form.paidAmount, paidAt: form.paidAt, bankAccountId: form.accountKind === 'bank' ? form.accountId : null, cashboxId: form.accountKind === 'cashbox' ? form.accountId : null, notes: form.notes } : { mode, loanId: installment.loan_id, installmentId: installment.id, paymentId: form.paymentId || null, paidAmount: form.paidAmount, paidAt: form.paidAt, notes: form.notes })}>تأیید پرداخت قسط</button>
    </div>
  </FinanceModal>;
}

// نمایش جریانات سند حسابداری یک پرداخت (شماره سند زیر هر پرداخت/قسط روی همین مودال کلیک می‌خورد).
function JournalEntryModal({ viewer, busy, onClose }) {
  const [state, setState] = useState({ loading: true, entry: null, lines: [], error: '' });
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let entry = null;
        let lines = [];
        if (viewer.entryId) {
          entry = await fetchFinanceEntryHead(viewer.entryId);
          if (entry) lines = await fetchFinanceEntryLines(entry.id);
        } else if (viewer.paymentId) {
          const bundle = await fetchFinancePaymentJournal(viewer.paymentId);
          entry = bundle.entry;
          lines = bundle.lines;
        }
        if (!alive) return;
        setState({ loading: false, entry, lines, error: entry ? '' : 'برای این پرداخت سند حسابداری ثبت نشده است.' });
      } catch (error) {
        if (!alive) return;
        setState({ loading: false, entry: null, lines: [], error: error.message || 'خطا در دریافت جریانات سند' });
      }
    })();
    return () => { alive = false; };
  }, [viewer.entryId, viewer.paymentId]);
  const totalDebit = state.lines.reduce((sum, l) => sum + Number(l.debit_amount || 0), 0);
  const totalCredit = state.lines.reduce((sum, l) => sum + Number(l.credit_amount || 0), 0);
  return <FinanceModal title={viewer.title || 'جریانات سند حسابداری'} onClose={onClose}>
    {state.loading ? <p className="muted">در حال دریافت جریانات سند…</p> : state.error ? <p className="finance-note warning">{state.error}</p> : <>
      <div className="detail-grid"><Info label="شماره سند" value={state.entry.entry_number || '—'} /><Info label="تاریخ سند" value={formatDate(state.entry.entry_date, 'fa')} /><Info label="وضعیت" value={state.entry.status === 'posted' ? 'قطعی (posted)' : state.entry.status === 'void' ? 'باطل' : 'پیش‌نویس'} /></div>
      <div className="detail-block"><h3>شرح سند</h3><p className="muted">{state.entry.description || '—'}</p></div>
      <div className="table-scroll"><table className="finance-table"><thead><tr><th>کد حساب</th><th>نام حساب</th><th>شرح</th><th>بدهکار (ریال)</th><th>بستانکار (ریال)</th></tr></thead><tbody>{state.lines.map((line) => <tr key={line.id}><td dir="ltr">{line.finance_accounts?.code || '—'}</td><td>{line.finance_accounts?.name_fa || '—'}</td><td>{line.description || '—'}</td><td className="payment-text">{Number(line.debit_amount || 0) ? formatMoney(line.debit_amount, 'fa') : '—'}</td><td className="receipt-text">{Number(line.credit_amount || 0) ? formatMoney(line.credit_amount, 'fa') : '—'}</td></tr>)}</tbody><tfoot><tr><th colSpan={3}>جمع</th><th className="payment-text">{formatMoney(totalDebit, 'fa')}</th><th className="receipt-text">{formatMoney(totalCredit, 'fa')}</th></tr></tfoot></table></div>
    </>}
    <div className="finance-form-actions"><button onClick={onClose} disabled={busy}>بستن</button></div>
  </FinanceModal>;
}

function defaultPayrollMonth() {
  try {
    return new Intl.DateTimeFormat('fa-IR-u-ca-persian', { year: 'numeric', month: '2-digit' }).format(new Date());
  } catch {
    return new Date().toISOString().slice(0, 7);
  }
}
function payrollLineTypeLabel(type) {
  return ({ earning: 'مزایا', deduction: 'کسورات', carry: 'مانده قبل', payment: 'پرداخت', note: 'یادداشت' }[type] || type || '—');
}
function PayrollSection({ employees = [], slips = [], lines = [], payments = [], lang, busy, onNewEmployee, onEditEmployee, onDeleteEmployee, onNewSlip, onEditSlip, onPaySlip, onEditPayment, onDeletePayment, onDeleteSlip }) {
  const [month, setMonth] = useState(defaultPayrollMonth());
  const [search, setSearch] = useState('');
  const [selectedEmployeeId, setSelectedEmployeeId] = useState(employees[0]?.id || '');
  const selectedEmployee = employees.find((e) => e.id === selectedEmployeeId) || employees[0];
  const visibleEmployees = employees.filter((e) => !search || `${e.employee_code || ''} ${e.display_name || ''} ${e.role_title || ''} ${e.department || ''} ${e.phone || ''}`.toLowerCase().includes(search.toLowerCase()));
  const monthSlips = slips.filter((s) => String(s.payroll_month || '') === String(month || ''));
  const employeeSlips = selectedEmployee ? slips.filter((s) => s.employee_id === selectedEmployee.id).sort((a,b)=>String(b.payroll_month).localeCompare(String(a.payroll_month),'fa')) : [];
  const paymentsBySlip = useMemo(() => payments.reduce((map, p) => { if (!map[p.slip_id]) map[p.slip_id] = []; map[p.slip_id].push(p); return map; }, {}), [payments]);
  const employeePayments = selectedEmployee ? payments.filter((p) => p.employee_id === selectedEmployee.id).sort((a,b)=>new Date(b.paid_at||0)-new Date(a.paid_at||0)) : [];
  const slipLinesById = useMemo(() => lines.reduce((map, line) => { if (!map[line.slip_id]) map[line.slip_id] = []; map[line.slip_id].push(line); return map; }, {}), [lines]);
  const totals = monthSlips.reduce((acc, slip) => {
    acc.net += Number(slip.net_payable || 0);
    acc.paid += Number(slip.paid_amount || 0);
    acc.remaining += Number(slip.remaining_balance || 0);
    return acc;
  }, { net: 0, paid: 0, remaining: 0 });
  function exportMonth() {
    const headers = ['ماه', 'کد پرسنلی', 'نام', 'واحد', 'حقوق پایه', 'مانده قبل', 'مزایا', 'کسورات', 'خالص', 'پرداخت‌شده', 'مانده'];
    const rows = monthSlips.map((s) => [s.payroll_month, s.employee_code, s.employee_name, s.department || s.role_title || '—', s.base_salary, s.carried_balance, s.benefits_total, s.deductions_total, s.net_payable, s.paid_amount, s.remaining_balance]);
    downloadExcelHtml(`payroll-${month || 'month'}.xls`, headers, rows, `لیست حقوق ${month || ''}`);
  }
  function printMonth() {
    const bodyRows = monthSlips.map((s, i) => `<tr><td>${i + 1}</td><td dir="ltr">${htmlSafe(s.employee_code || '—')}</td><td>${htmlSafe(s.employee_name || '—')}</td><td>${htmlSafe(s.department || s.role_title || '—')}</td><td class="money">${formatRial(s.base_salary)}</td><td class="money">${formatRial(s.net_payable)}</td><td class="money">${formatRial(s.paid_amount)}</td><td class="money">${formatRial(s.remaining_balance)}</td></tr>`).join('');
    openOfficialFinancePrint({
      title: `لیست حقوق ${month || ''}`,
      reportLabel: 'لیست حقوق و دستمزد ماهانه',
      orientation: 'landscape',
      layout: 'invoice',
      meta: { number: month || '—', date: formatDate(new Date().toISOString().slice(0,10), lang) },
      body: `<div class="section-label">لیست حقوق ماه ${htmlSafe(month || '—')}</div><table class="official-table"><thead><tr><th>ردیف</th><th>کد</th><th>نام</th><th>واحد</th><th>حقوق پایه</th><th>خالص</th><th>پرداخت‌شده</th><th>مانده</th></tr></thead><tbody>${bodyRows || '<tr><td colspan="8">فیشی برای این ماه ثبت نشده است.</td></tr>'}</tbody><tfoot><tr class="alt"><td colspan="5"><b>جمع کل</b></td><td class="money"><b>${formatRial(totals.net)}</b></td><td class="money"><b>${formatRial(totals.paid)}</b></td><td class="money"><b>${formatRial(totals.remaining)}</b></td></tr></tfoot></table><section class="signatures"><span>حسابداری</span><span>مدیر عامل</span><span>تنظیم‌کننده</span></section>`,
    });
  }
  return <div className="accounting-grid payroll-workspace"><section className="finance-card payroll-header-card"><div className="finance-card-header between"><CardHeader icon={Users} title="حقوق و دستمزد" bare /><div className="actions-cell"><button className="mini-btn" onClick={onNewEmployee}>＋ افزودن کارمند</button><button className="mini-btn primary-soft" onClick={() => onNewSlip(selectedEmployee)}>＋ ثبت حقوق ماهانه</button><button className="mini-btn" onClick={exportMonth}>Excel ماه</button><button className="mini-btn" onClick={printMonth}>PDF ماه</button></div></div><div className="loan-kpis"><Info label="جمع خالص ماه" value={formatMoney(totals.net, lang)} highlight /><Info label="پرداخت‌شده" value={formatMoney(totals.paid, lang)} /><Info label="مانده انتقالی" value={formatMoney(totals.remaining, lang)} highlight={totals.remaining > 0} /><Info label="تعداد فیش" value={formatNumber(monthSlips.length, lang)} /></div><div className="toolbar-line payroll-toolbar"><JalaliMonthInput value={month} onChange={setMonth} placeholder="ماه حقوق، مثال: ۱۴۰۵/۰۵" aria-label="ماه حقوق" /><input value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="جستجوی کارمند، کد، واحد..." /></div></section><div className="accounting-grid two payroll-main-grid"><section className="finance-card"><div className="finance-card-header between"><CardHeader icon={Users} title="کارکنان" bare /><span className="finance-note">{formatNumber(visibleEmployees.length, lang)} نفر</span></div>{visibleEmployees.length === 0 ? <Empty t={{noData:'کارمندی ثبت نشده است.'}} /> : <div className="payroll-employee-list">{visibleEmployees.map((employee) => { const lastSlip = slips.filter((s)=>s.employee_id===employee.id).sort((a,b)=>String(b.payroll_month).localeCompare(String(a.payroll_month),'fa'))[0]; return <article key={employee.id} className={selectedEmployee?.id === employee.id ? 'payroll-employee-card active' : 'payroll-employee-card'}><button type="button" onClick={() => setSelectedEmployeeId(employee.id)}><b>{employee.display_name}</b><small>{employee.employee_code || 'بدون کد'} · {employee.department || employee.role_title || '—'}</small><strong>مانده قبلی: {formatMoney(lastSlip?.remaining_balance || 0, lang)}</strong></button><div><button onClick={()=>onNewSlip(employee)}>حقوق ماه</button><button onClick={()=>onEditEmployee(employee)}>ویرایش</button><button className="danger" onClick={()=>onDeleteEmployee(employee)}>حذف</button></div></article>; })}</div>}</section><section className="finance-card"><div className="finance-card-header between"><CardHeader icon={ListChecks} title={`لیست حقوق ${month || ''}`} bare /><span className="finance-note">برای پرداخت حقوق، روی «سند پرداخت» همان فیش بزنید.</span></div>{monthSlips.length === 0 ? <Empty t={{noData:'برای این ماه فیش حقوقی ثبت نشده است.'}} /> : <div className="table-scroll limited-list tall"><table className="finance-table payroll-table"><thead><tr><th>فیش</th><th>کارمند</th><th>واحد</th><th>خالص</th><th>پرداخت‌شده</th><th>مانده</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{monthSlips.map((slip) => <tr key={slip.id} className={selectedEmployee?.id === slip.employee_id ? 'selected-row' : ''}><td dir="ltr">{slip.slip_number}</td><td>{slip.employee_name}</td><td>{slip.department || slip.role_title || '—'}</td><td>{formatMoney(slip.net_payable, lang)}</td><td>{formatMoney(slip.paid_amount, lang)}</td><td className={Number(slip.remaining_balance) > 0 ? 'negative' : 'positive'}>{formatMoney(slip.remaining_balance, lang)}</td><td><StatusBadge status={slip.status} lang={lang} /></td><td className="actions-cell"><button className="mini-btn" onClick={()=>onEditSlip(slip)}>ویرایش</button><button className="mini-btn primary-soft" disabled={busy || Number(slip.remaining_balance || 0) <= 0} onClick={()=>onPaySlip?.(slip)}>سند پرداخت</button><button className="mini-btn" onClick={()=>printPayrollSlip(slip, slipLinesById[slip.id] || [], lang)}>فیش</button><button className="mini-btn danger" disabled={busy} onClick={()=>onDeleteSlip(slip)}>حذف</button></td></tr>)}</tbody></table></div>}</section></div>{selectedEmployee && <section className="finance-card payroll-history-card"><div className="finance-card-header between"><CardHeader icon={BookOpen} title={`پرونده حقوق: ${selectedEmployee.display_name}`} bare /><span className="finance-note">تمام ماه‌ها و سندهای پرداختی این شخص</span></div><div className="accounting-grid two payroll-history-grid"><div className="table-scroll limited-list"><table className="finance-table compact"><thead><tr><th>ماه</th><th>فیش</th><th>خالص</th><th>پرداخت‌شده</th><th>مانده</th><th>عملیات</th></tr></thead><tbody>{employeeSlips.map((slip)=><tr key={slip.id}><td>{slip.payroll_month}</td><td dir="ltr">{slip.slip_number}</td><td>{formatMoney(slip.net_payable, lang)}</td><td>{formatMoney(slip.paid_amount, lang)}</td><td className={Number(slip.remaining_balance)>0?'negative':'positive'}>{formatMoney(slip.remaining_balance, lang)}</td><td className="actions-cell"><button className="mini-btn" onClick={()=>printPayrollSlip(slip, slipLinesById[slip.id] || [], lang)}>فیش</button><button className="mini-btn primary-soft" disabled={busy || Number(slip.remaining_balance || 0) <= 0} onClick={()=>onPaySlip?.(slip)}>ثبت پرداخت</button></td></tr>)}</tbody></table></div><div className="table-scroll limited-list"><table className="finance-table compact"><thead><tr><th>تاریخ پرداخت</th><th>شماره سند</th><th>مبلغ</th><th>حساب</th><th>یادداشت</th><th>عملیات</th></tr></thead><tbody>{employeePayments.length ? employeePayments.map((p)=><tr key={p.id}><td>{formatDate(p.paid_at, lang)}</td><td dir="ltr">{p.payment_number || '—'}</td><td className="payment-text">{formatMoney(p.paid_amount, lang)}</td><td>{p.bank_account_name || p.cashbox_name || '—'}</td><td>{p.notes || '—'}</td><td className="actions-cell"><button className="mini-btn" disabled={busy} onClick={()=>onEditPayment?.(p, slips.find((s)=>s.id===p.slip_id))}>ویرایش</button><button className="mini-btn danger" disabled={busy} onClick={()=>onDeletePayment?.(p)}>حذف</button></td></tr>) : <tr><td colSpan={6}>سند پرداختی برای این کارمند ثبت نشده است.</td></tr>}</tbody></table></div></div></section>}</div>;
}

function printPayrollSlip(slip, lines = [], lang = 'fa') {
  const earningRows = lines.length ? lines : [
    { line_no: 1, line_type: 'earning', title_fa: 'حقوق پایه ماهانه', amount: slip.base_salary },
    { line_no: 2, line_type: 'carry', title_fa: 'مانده پرداخت‌نشده از ماه قبل', amount: slip.carried_balance },
    { line_no: 3, line_type: 'earning', title_fa: 'مزایا / پاداش', amount: slip.benefits_total },
    { line_no: 4, line_type: 'deduction', title_fa: 'کسورات', amount: slip.deductions_total },
  ];
  const rows = earningRows.map((line, index) => `<tr class="${index % 2 ? 'alt' : ''}"><td>${index + 1}</td><td>${htmlSafe(line.title_fa)}</td><td>${payrollLineTypeLabel(line.line_type)}</td><td class="money">${formatRial(line.amount)}</td></tr>`).join('');
  openOfficialFinancePrint({
    title: `فیش حقوقی ${slip.employee_name || ''}`,
    reportLabel: 'فیش حقوقی',
    orientation: 'portrait',
    layout: 'statement',
    meta: { number: slip.slip_number || '—', date: formatDate(slip.issue_date, lang) },
    body: `<div class="section-label">مشخصات کارمند</div><section class="box-row"><div class="box-grid three"><div class="field"><b>کد پرسنلی:</b> ${htmlSafe(slip.employee_code || '—')}</div><div class="field"><b>نام:</b> ${htmlSafe(slip.employee_name || '—')}</div><div class="field"><b>واحد:</b> ${htmlSafe(slip.department || slip.role_title || '—')}</div><div class="field"><b>ماه حقوق:</b> ${htmlSafe(slip.payroll_month || '—')}</div><div class="field"><b>شماره ملی:</b> ${htmlSafe(slip.national_id || '—')}</div><div class="field"><b>شماره حساب:</b> ${htmlSafe(slip.bank_account_number || '—')}</div></div></section><div class="section-label">ریز حقوق و مزایا / کسورات</div><table class="official-table"><thead><tr><th>ردیف</th><th>شرح</th><th>نوع</th><th>مبلغ</th></tr></thead><tbody>${rows}</tbody></table><section class="totals-wrap"><table class="totals-table"><tbody><tr><td>جمع ناخالص</td><td class="money">${formatRial(slip.gross_amount)}</td></tr><tr><td>کسورات</td><td class="money">${formatRial(slip.deductions_total)}</td></tr><tr><td>خالص قابل پرداخت</td><td class="money">${formatRial(slip.net_payable)}</td></tr><tr><td>پرداخت‌شده</td><td class="money">${formatRial(slip.paid_amount)}</td></tr><tr><td>مانده انتقالی</td><td class="money">${formatRial(slip.remaining_balance)}</td></tr></tbody></table><div class="amount-words"><b>مبلغ خالص به حروف:</b> ${rialToPersianWords(slip.net_payable)}<br><b>توضیحات:</b> ${htmlSafe(slip.notes || 'مانده پرداخت‌نشده به ماه بعد منتقل می‌شود.')}</div></section><section class="signatures"><span>امضاء کارمند</span><span>تأیید مدیر عامل</span><span>حسابداری</span></section>`,
  });
}
function PayrollEmployeeModal({ initial, busy, onClose, onSubmit }) {
  const [form, setForm] = useState({ employee_code: initial?.employee_code || '', display_name: initial?.display_name || '', role_title: initial?.role_title || '', department: initial?.department || '', national_id: initial?.national_id || '', phone: initial?.phone || '', bank_account_number: initial?.bank_account_number || '', bank_iban: initial?.bank_iban || '', base_salary: initial?.base_salary || 0, notes: initial?.notes || '', is_active: initial?.is_active !== false });
  return <FinanceModal title={initial ? 'ویرایش کارمند' : 'افزودن کارمند حقوق'} onClose={onClose}><div className="finance-form-grid"><label className="finance-field"><span>کد پرسنلی</span><input value={form.employee_code} onChange={(e)=>setForm({...form,employee_code:e.target.value})}/></label><label className="finance-field"><span>نام و نام خانوادگی</span><input value={form.display_name} onChange={(e)=>setForm({...form,display_name:e.target.value})} required/></label><label className="finance-field"><span>سمت</span><input value={form.role_title} onChange={(e)=>setForm({...form,role_title:e.target.value})}/></label><label className="finance-field"><span>واحد</span><input value={form.department} onChange={(e)=>setForm({...form,department:e.target.value})}/></label><label className="finance-field"><span>شناسه/کد ملی</span><input dir="ltr" value={form.national_id} onChange={(e)=>setForm({...form,national_id:e.target.value})}/></label><label className="finance-field"><span>تلفن</span><input dir="ltr" value={form.phone} onChange={(e)=>setForm({...form,phone:e.target.value})}/></label><label className="finance-field"><span>شماره حساب</span><input dir="ltr" value={form.bank_account_number} onChange={(e)=>setForm({...form,bank_account_number:e.target.value})}/></label><label className="finance-field"><span>شبا</span><input dir="ltr" value={form.bank_iban} onChange={(e)=>setForm({...form,bank_iban:e.target.value})}/></label><label className="finance-field"><span>حقوق پایه ریال</span><MoneyInput value={form.base_salary} onChange={(value)=>setForm({...form,base_salary:value})}/></label><label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || !form.display_name.trim()} onClick={()=>onSubmit(form)}>{initial ? 'ذخیره ویرایش' : 'ثبت کارمند'}</button></div></FinanceModal>;
}
function PayrollSlipModal({ initial, employee, employees = [], lines = [], slips = [], busy, onClose, onSubmit }) {
  const activeEmployee = employee || employees.find((e) => e.id === initial?.employee_id) || employees[0];
  const previousRemaining = activeEmployee ? slips.filter((s) => s.employee_id === activeEmployee.id && s.id !== initial?.id && s.status !== 'archived').sort((a,b)=>String(b.payroll_month).localeCompare(String(a.payroll_month),'fa'))[0]?.remaining_balance || 0 : 0;
  const [slip, setSlip] = useState({ id: initial?.id || null, employee_id: initial?.employee_id || activeEmployee?.id || '', payroll_month: initial?.payroll_month || defaultPayrollMonth(), issue_date: initial?.issue_date || new Date().toISOString().slice(0,10), base_salary: initial?.base_salary || activeEmployee?.base_salary || 0, paid_amount: initial?.paid_amount || 0, status: initial?.status || 'approved', notes: initial?.notes || '' });
  const initialLines = initial ? lines.filter((l)=>l.slip_id===initial.id).map((l)=>({ line_type:l.line_type, title_fa:l.title_fa, amount:l.amount, notes:l.notes || '' })) : [
    { line_type: 'carry', title_fa: 'مانده پرداخت‌نشده از ماه قبل', amount: previousRemaining },
    { line_type: 'earning', title_fa: 'مزایا / پاداش / اضافه‌کاری', amount: 0 },
    { line_type: 'deduction', title_fa: 'کسورات بیمه / مالیات / سایر', amount: 0 },
  ];
  const [rows, setRows] = useState(initialLines);
  function updateRow(index, patch) { setRows((list)=>list.map((row,i)=>i===index?{...row,...patch}:row)); }
  const totals = useMemo(() => {
    const benefits = rows.filter((l)=>l.line_type==='earning').reduce((s,l)=>s+Number(l.amount||0),0);
    const carry = rows.filter((l)=>l.line_type==='carry').reduce((s,l)=>s+Number(l.amount||0),0);
    const deductions = rows.filter((l)=>l.line_type==='deduction').reduce((s,l)=>s+Number(l.amount||0),0);
    const gross = Number(slip.base_salary||0)+benefits+carry;
    const net = gross-deductions;
    return { gross, net, remaining: net-Number(slip.paid_amount||0) };
  }, [rows, slip.base_salary, slip.paid_amount]);
  return <FinanceModal title={initial ? 'ویرایش فیش حقوقی' : 'ثبت حقوق ماهانه'} onClose={onClose}><div className="finance-form-grid"><label className="finance-field"><span>کارمند</span><select value={slip.employee_id} onChange={(e)=>{ const emp=employees.find((x)=>x.id===e.target.value); setSlip({...slip,employee_id:e.target.value,base_salary:emp?.base_salary||slip.base_salary}); }}><option value="">انتخاب کارمند</option>{employees.map((e)=><option key={e.id} value={e.id}>{e.employee_code || '—'} · {e.display_name}</option>)}</select></label><label className="finance-field"><span>ماه حقوق</span><JalaliMonthInput value={slip.payroll_month} onChange={(value)=>setSlip({...slip,payroll_month:value})} placeholder="۱۴۰۵/۰۵" required /></label><label className="finance-field"><span>تاریخ صدور</span><JalaliDateInput value={slip.issue_date} onChange={(v)=>setSlip({...slip,issue_date:v})}/></label><label className="finance-field"><span>حقوق پایه ریال</span><MoneyInput value={slip.base_salary} onChange={(value)=>setSlip({...slip,base_salary:value})}/></label><label className="finance-field"><span>پرداخت‌شده ریال (خودکار)</span><input readOnly value={formatMoney(slip.paid_amount || 0, 'fa')} title="مبلغ پرداخت‌شده فقط از طریق اسناد پرداخت حقوق محاسبه می‌شود." /></label><label className="finance-field"><span>وضعیت</span><select value={slip.status} onChange={(e)=>setSlip({...slip,status:e.target.value})}><option value="draft">پیش‌نویس</option><option value="approved">تأییدشده</option><option value="paid" disabled>پرداخت‌شده (خودکار از اسناد پرداخت)</option><option value="void">باطل</option></select></label><label className="finance-field full"><span>توضیحات</span><textarea value={slip.notes} onChange={(e)=>setSlip({...slip,notes:e.target.value})}/></label></div><div className="line-editor payroll-line-editor"><table><thead><tr><th>نوع</th><th>شرح</th><th>مبلغ ریال</th><th></th></tr></thead><tbody>{rows.map((row,index)=><tr key={index}><td><select value={row.line_type} onChange={(e)=>updateRow(index,{line_type:e.target.value})}><option value="earning">مزایا</option><option value="deduction">کسورات</option><option value="carry">مانده قبل</option><option value="note">یادداشت</option></select></td><td><input value={row.title_fa} onChange={(e)=>updateRow(index,{title_fa:e.target.value})}/></td><td><MoneyInput value={row.amount} onChange={(value)=>updateRow(index,{amount:value})}/></td><td><button type="button" onClick={()=>setRows((list)=>list.filter((_,i)=>i!==index))}>×</button></td></tr>)}</tbody></table><button type="button" className="mini-btn" onClick={()=>setRows((list)=>[...list,{line_type:'earning',title_fa:'ردیف جدید',amount:0}])}>＋ افزودن ردیف</button></div><div className="form-summary"><span>ناخالص: {formatMoney(totals.gross,'fa')}</span><span>خالص: {formatMoney(totals.net,'fa')}</span><b>مانده انتقالی: {formatMoney(totals.remaining,'fa')}</b></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || !slip.employee_id || !isCompleteJalaliMonth(slip.payroll_month)} onClick={()=>onSubmit({ slip: { ...slip, payroll_month: normalizeJalaliMonth(slip.payroll_month) }, lines: rows })}>{initial ? 'ذخیره ویرایش' : 'ثبت فیش حقوقی'}</button></div></FinanceModal>;
}
function PayrollPaymentModal({ slip, payment, accounts = [], cashboxes = [], busy, onClose, onSubmit }) {
  const isEdit = Boolean(payment?.id);
  const currentRemaining = Number(slip?.remaining_balance ?? slip?.net_payable ?? 0);
  const editableMaximum = currentRemaining + Number(payment?.paid_amount || 0);
  const initialAccountType = payment?.cashbox_id ? 'cash' : payment?.bank_account_id ? 'bank' : accounts[0]?.id ? 'bank' : 'cash';
  const [form, setForm] = useState({
    paidAmount: isEdit ? Number(payment?.paid_amount || 0) : Number(slip?.remaining_balance || slip?.net_payable || 0),
    paidAt: payment?.paid_at || new Date().toISOString().slice(0,10),
    accountType: initialAccountType,
    bankAccountId: payment?.bank_account_id || accounts[0]?.id || '',
    cashboxId: payment?.cashbox_id || cashboxes[0]?.id || '',
    notes: payment?.notes || '',
  });
  const overMaximum = Number(form.paidAmount || 0) > editableMaximum;
  const employeeName = slip?.employee_name || payment?.employee_name || '';
  return <FinanceModal title={`${isEdit ? 'ویرایش' : 'ثبت'} سند پرداخت حقوق ${employeeName}`} onClose={onClose}>
    <div className="finance-form-grid">
      <label className="finance-field"><span>فیش</span><input readOnly value={`${slip?.slip_number || payment?.slip_number || '—'} · ${slip?.payroll_month || payment?.payroll_month || '—'}`} /></label>
      <label className="finance-field"><span>کارمند</span><input readOnly value={employeeName || '—'} /></label>
      <label className="finance-field"><span>{isEdit ? 'حداکثر مبلغ مجاز پس از ویرایش' : 'مانده قابل پرداخت'}</span><input readOnly value={formatMoney(editableMaximum, 'fa')} /></label>
      <label className="finance-field"><span>مبلغ پرداختی ریال</span><MoneyInput value={form.paidAmount} onChange={(value)=>setForm({...form,paidAmount:value})} /></label>
      <label className="finance-field"><span>تاریخ پرداخت</span><JalaliDateInput value={form.paidAt} onChange={(value)=>setForm({...form,paidAt:value})}/></label>
      <label className="finance-field"><span>نوع حساب</span><select value={form.accountType} onChange={(e)=>setForm({...form,accountType:e.target.value})}><option value="bank">بانک / کارت</option><option value="cash">صندوق</option></select></label>
      {form.accountType === 'bank' ? <label className="finance-field full"><span>حساب/کارت پرداخت</span><select value={form.bankAccountId} onChange={(e)=>setForm({...form,bankAccountId:e.target.value})}><option value="">انتخاب حساب/کارت</option>{accounts.map((a)=><option key={a.id} value={a.id}>{a.account_name} · {a.bank_name || '—'}</option>)}</select></label> : <label className="finance-field full"><span>صندوق پرداخت</span><select value={form.cashboxId} onChange={(e)=>setForm({...form,cashboxId:e.target.value})}><option value="">انتخاب صندوق</option>{cashboxes.map((c)=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
      <label className="finance-field full"><span>یادداشت سند پرداخت</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})} placeholder="مثلاً پرداخت حقوق ماهانه از بانک ملی" /></label>
    </div>
    {overMaximum && <div className="finance-note warning">مبلغ واردشده از مانده مجاز این فیش بیشتر است.</div>}
    <div className="finance-note warning">{isEdit ? 'با ذخیره ویرایش، مبلغ، تاریخ و حساب در گردش بانک/صندوق اصلاح و سند حسابداری قبلی با سند هماهنگ جدید جایگزین می‌شود.' : 'بعد از ثبت سند پرداخت، همین مبلغ از مانده فیش کم می‌شود و سند پرداخت در صندوق و گردش حساب ثبت می‌گردد.'}</div>
    <div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || Number(form.paidAmount) <= 0 || overMaximum || !form.paidAt || (form.accountType === 'bank' && !form.bankAccountId) || (form.accountType === 'cash' && !form.cashboxId)} onClick={()=>onSubmit({ id: payment?.id, slipId: slip?.id || payment?.slip_id, paidAmount: form.paidAmount, paidAt: form.paidAt, bankAccountId: form.accountType === 'bank' ? form.bankAccountId : null, cashboxId: form.accountType === 'cash' ? form.cashboxId : null, notes: form.notes })}>{isEdit ? 'ذخیره و همگام‌سازی سند' : 'ثبت سند پرداخت حقوق'}</button></div>
  </FinanceModal>;
}

function PayrollDeleteModal({ item, kind, busy, onClose, onConfirm }) {
  const isPayment = kind === 'payment';
  const [reason, setReason] = useState(kind === 'employee' ? 'حذف/غیرفعال‌سازی کارمند از حقوق و دستمزد' : isPayment ? 'ابطال سند پرداخت حقوق با حفظ سابقه مالی' : 'حذف/بایگانی فیش حقوقی');
  const title = kind === 'employee' ? 'تأیید حذف کارمند' : isPayment ? 'تأیید حذف سند پرداخت حقوق' : 'تأیید حذف فیش حقوقی';
  const itemTitle = isPayment ? `${item?.payment_number || 'سند پرداخت'} به مبلغ ${formatMoney(item?.paid_amount || 0, 'fa')}` : item?.display_name || item?.employee_name || item?.slip_number;
  return <FinanceModal title={title} onClose={onClose}><div className="confirm-finance payroll-delete-confirm"><p>آیا از حذف «{itemTitle}» مطمئن هستید؟</p><p className="muted">{isPayment ? 'سند به‌صورت امن باطل می‌شود؛ رکورد مالی حذف فیزیکی نمی‌شود، اثر آن از گردش بانک/صندوق و سند حسابداری برمی‌گردد و مبلغ به مانده فیش اضافه می‌شود.' : 'این حذف امن است و برای حفظ سوابق، رکورد بایگانی/غیرفعال می‌شود.'}</p><textarea value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="دلیل حذف/ابطال" /><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button className="danger-btn" disabled={busy || !reason.trim()} onClick={()=>onConfirm(reason)}>{isPayment ? 'تأیید حذف امن سند' : 'تأیید حذف'}</button></div></div></FinanceModal>;
}

function FiscalStatus({ closed }) {
  return <span className={closed ? 'fiscal-status closed' : 'fiscal-status open'}>{closed ? 'بسته' : 'باز'}</span>;
}

function FiscalSection({ fiscalYears = [], fiscalPeriods = [], lang, busy, onCreateYear, onClosePeriod, onReopenPeriod, onCloseYear, onReopenYear }) {
  const [selectedYearId, setSelectedYearId] = useState(fiscalYears[0]?.id || '');
  const [addingYear, setAddingYear] = useState(false);
  const years = useMemo(() => sortRows(fiscalYears || [], { key: 'start_date', dir: 'desc' }), [fiscalYears]);
  const selectedYear = years.find((y) => y.id === selectedYearId) || years[0] || null;
  const periods = useMemo(() => sortRows((fiscalPeriods || []).filter((p) => !selectedYear?.id || p.fiscal_year_id === selectedYear.id), { key: 'period_no', dir: 'asc' }), [fiscalPeriods, selectedYear?.id]);
  const closedMonths = periods.filter((p) => p.is_closed).length;
  return <div className="accounting-grid fiscal-layout-grid">
    {addingYear && <FiscalYearModal fiscalYears={years} busy={busy} onClose={() => setAddingYear(false)} onSubmit={async (payload) => { await onCreateYear?.(payload); setAddingYear(false); }} />}
    <section className="finance-card fiscal-years-card">
      <div className="finance-card-header between"><CardHeader icon={CalendarClock} title="سال‌های مالی" bare /><button className="mini-btn primary-soft" disabled={busy} onClick={() => setAddingYear(true)}>＋ افزودن سال مالی</button></div>
      <p className="finance-note">با افزودن سال مالی، ۱۲ ماه همان سال به‌صورت خودکار ساخته می‌شود. بستن سال، همه ماه‌های آن را هم می‌بندد؛ بازگشایی سال هم همه ماه‌های آن را باز می‌کند.</p>
      {years.length === 0 ? <Empty t={{ noData: 'سال مالی تعریف نشده است.' }} /> : <div className="table-scroll limited-list fiscal-years-list"><table className="finance-table compact fiscal-years-table"><thead><tr><th>عنوان</th><th>شروع</th><th>پایان</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{years.map((year) => <tr key={year.id} className={selectedYear?.id === year.id ? 'selected-row clickable-row' : 'clickable-row'} onClick={() => setSelectedYearId(year.id)}><td><b>{year.title}</b></td><td>{formatDate(year.start_date, lang)}</td><td>{formatDate(year.end_date, lang)}</td><td><FiscalStatus closed={year.is_closed} /></td><td className="actions-cell" onClick={(e)=>e.stopPropagation()}><button className="mini-btn" disabled={busy || year.is_closed} onClick={() => onCloseYear(year.id)}>بستن سال</button><button className="mini-btn" disabled={busy || !year.is_closed} onClick={() => onReopenYear(year.id)}>بازگشایی سال</button></td></tr>)}</tbody></table></div>}
    </section>
    <section className="finance-card fiscal-periods-card">
      <div className="finance-card-header between"><CardHeader icon={ListChecks} title={selectedYear ? `ماه‌های مالی ${selectedYear.title}` : 'ماه‌های مالی'} bare />{selectedYear && <div className="actions-cell"><button className="mini-btn" disabled={busy || selectedYear.is_closed} onClick={() => onCloseYear(selectedYear.id)}>بستن کل سال</button><button className="mini-btn primary-soft" disabled={busy || !selectedYear.is_closed} onClick={() => onReopenYear(selectedYear.id)}>بازگشایی کل سال</button></div>}</div>
      {selectedYear && <div className="loan-kpis fiscal-kpis"><Info label="شروع سال" value={formatDate(selectedYear.start_date, lang)} /><Info label="پایان سال" value={formatDate(selectedYear.end_date, lang)} /><Info label="ماه‌های بسته" value={`${formatNumber(closedMonths, lang)} از ${formatNumber(periods.length, lang)}`} highlight={closedMonths > 0} /><Info label="وضعیت سال" value={selectedYear.is_closed ? 'بسته' : 'باز'} highlight={selectedYear.is_closed} /></div>}
      {periods.length === 0 ? <Empty t={{ noData: selectedYear ? 'ماه‌های این سال مالی هنوز ساخته نشده‌اند.' : 'ابتدا یک سال مالی اضافه کنید.' }} /> : <div className="table-scroll limited-list tall"><table className="finance-table fiscal-periods-table"><thead><tr><th>شماره</th><th>ماه</th><th>شروع</th><th>پایان</th><th>وضعیت</th><th>عملیات</th></tr></thead><tbody>{periods.map((p) => <tr key={p.id}><td>{formatNumber(p.period_no, lang)}</td><td>{p.title_fa}</td><td>{formatDate(p.start_date, lang)}</td><td>{formatDate(p.end_date, lang)}</td><td><FiscalStatus closed={p.is_closed} /></td><td className="actions-cell"><button className="mini-btn" disabled={busy || p.is_closed || selectedYear?.is_closed} title={selectedYear?.is_closed ? 'برای تغییر ماه، ابتدا سال مالی را بازگشایی کنید.' : ''} onClick={() => onClosePeriod(p.id)}>بستن ماه</button><button className="mini-btn" disabled={busy || !p.is_closed || selectedYear?.is_closed} title={selectedYear?.is_closed ? 'برای تغییر ماه، ابتدا سال مالی را بازگشایی کنید.' : ''} onClick={() => onReopenPeriod(p.id)}>بازگشایی ماه</button></td></tr>)}</tbody></table></div>}
    </section>
    <BalanceSheetPanel fiscalYear={selectedYear} lang={lang} />
  </div>;
}

function fiscalYearFromIso(value) {
  if (!value) return null;
  const d = new Date(`${String(value).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  return gregorianToJalali(d.getFullYear(), d.getMonth() + 1, d.getDate()).jy;
}
function suggestedFiscalYear(fiscalYears = []) {
  const years = fiscalYears.map((y) => fiscalYearFromIso(y.start_date)).filter(Boolean);
  if (years.length) return Math.max(...years) + 1;
  const now = new Date();
  return gregorianToJalali(now.getFullYear(), now.getMonth() + 1, now.getDate()).jy;
}
function FiscalYearModal({ fiscalYears = [], busy, onClose, onSubmit }) {
  const suggested = suggestedFiscalYear(fiscalYears);
  const [form, setForm] = useState({ jalaliYear: String(suggested), title: `سال مالی ${toPersianDigits(suggested)}` });
  function changeYear(raw) {
    const prevDefault = `سال مالی ${toPersianDigits(form.jalaliYear || '')}`;
    const next = toEnglishDigits(raw).replace(/\D/g, '').slice(0, 4);
    setForm({ ...form, jalaliYear: next, title: !form.title || form.title === prevDefault ? `سال مالی ${toPersianDigits(next)}` : form.title });
  }
  const yearNumber = Number(toEnglishDigits(form.jalaliYear));
  const invalid = !Number.isInteger(yearNumber) || yearNumber < 1300 || yearNumber > 1600;
  return <FinanceModal title="افزودن سال مالی" onClose={onClose}>
    <div className="finance-form-grid fiscal-year-form">
      <label className="finance-field"><span>سال شمسی</span><input dir="ltr" inputMode="numeric" value={toPersianDigits(form.jalaliYear)} onChange={(e)=>changeYear(e.target.value)} placeholder="۱۴۰۶" /></label>
      <label className="finance-field"><span>عنوان سال مالی</span><input value={form.title} onChange={(e)=>setForm({...form,title:e.target.value})} placeholder="سال مالی ۱۴۰۶" /></label>
      <div className="finance-note warning full">با ثبت این فرم، سال مالی از ۱ فروردین همین سال تا پایان اسفند ساخته می‌شود و ۱۲ ماه فروردین تا اسفند به‌صورت خودکار در جدول ماه‌ها اضافه می‌شود.</div>
    </div>
    <div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button type="button" disabled={busy || invalid || !form.title.trim()} onClick={() => onSubmit?.({ jalaliYear: yearNumber, title: form.title })}>ثبت سال و ایجاد ۱۲ ماه</button></div>
  </FinanceModal>;
}

function BalanceSheetPanel({ fiscalYear, lang }) {
  const [report, setReport] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function loadReport() {
    if (!fiscalYear?.id) return;
    setLoading(true);
    setError('');
    try {
      const next = await fetchFinanceBalanceSheet({ fiscalYear });
      setReport(next);
    } catch (e) {
      setError(getFriendlyErrorMessage(e, 'خطا در تهیه ترازنامه'));
    } finally {
      setLoading(false);
    }
  }
  function exportExcel() {
    if (!report) return;
    exportBalanceSheetXlsx(report);
  }
  if (!fiscalYear) {
    return <section className="finance-card balance-sheet-card"><CardHeader icon={BookOpen} title="گزارش ترازنامه" /><Empty t={{ noData: 'برای تهیه ترازنامه ابتدا یک سال مالی انتخاب یا اضافه کنید.' }} /></section>;
  }
  return <section className="finance-card balance-sheet-card">
    <div className="finance-card-header between"><CardHeader icon={BookOpen} title={`گزارش ترازنامه ${fiscalYear.title || ''}`} bare /><div className="actions-cell"><button className="mini-btn primary-soft" disabled={loading} onClick={loadReport}>{loading ? 'در حال تهیه...' : 'ساخت / به‌روزرسانی ترازنامه'}</button><button className="mini-btn" disabled={!report} onClick={() => printBalanceSheet(report, lang)}>خروجی PDF</button><button className="mini-btn" disabled={!report} onClick={exportExcel}>خروجی Excel</button></div></div>
    <p className="finance-note">ترازنامه از اسناد حسابداری ثبت‌شده و قطعی‌شده ساخته می‌شود و ساختار اصلی آن براساس دارایی‌ها، بدهی‌ها و حقوق مالکانه است. برای گزارش پایان سال، سال مالی را انتخاب کن و دکمه ساخت ترازنامه را بزن.</p>
    <div className="balance-sheet-guidance">
      <b>این گزارش چگونه پر می‌شود؟</b>
      <ul>
        <li>هر سندی که در سیستم «سند حسابداری قطعی» داشته باشد، خودکار وارد ترازنامه می‌شود.</li>
        <li>فاکتور فروش، خرید و سند هزینه بعد از زدن دکمه «ثبت سند حسابداری» وارد گزارش می‌شوند.</li>
        <li>دریافت/پرداخت، هزینه/درآمد، پرداخت حقوق و تسویه چک/اقساط وقتی سند حسابداری بسازند خودکار وارد می‌شوند.</li>
        <li>مواردی مثل مانده اول دوره، سرمایه اولیه، دارایی‌های قدیمی، موجودی ابتدای سال، استهلاک، مالیات و اصلاحات پایان سال باید با سند حسابداری/افتتاحیه ثبت شوند تا در ترازنامه بیایند.</li>
      </ul>
    </div>
    {error && <div className="accounting-message error">{error}</div>}
    {!report ? <div className="finance-empty balance-sheet-empty">هنوز ترازنامه ساخته نشده است.</div> : <>
      <div className="loan-kpis balance-sheet-kpis"><Info label="تاریخ گزارش" value={formatDate(report.asOfDate, lang)} /><Info label="جمع دارایی‌ها" value={formatRial(report.totals.assets)} highlight /><Info label="بدهی + حقوق مالکانه" value={formatRial(report.totals.liabilitiesAndEquity)} highlight /><Info label="اختلاف تراز" value={formatRial(report.totals.difference)} highlight={!report.totals.isBalanced} /></div>
      <div className={report.totals.isBalanced ? 'finance-note success' : 'finance-note warning'}>{report.totals.isBalanced ? 'ترازنامه از نظر جمع کل تراز است.' : 'اختلاف تراز وجود دارد؛ احتمالاً بعضی اسناد حسابداری هنوز ثبت قطعی نشده‌اند یا افتتاحیه/اختتامیه کامل نیست.'} تعداد اسناد منبع: {formatNumber(report.sourceEntryCount, lang)} · تعداد ردیف سند: {formatNumber(report.sourceLineCount, lang)}</div>
      <div className="balance-sheet-grid">
        <BalanceSheetSection title="دارایی‌ها" rows={report.sections.assets} total={report.totals.assets} lang={lang} />
        <BalanceSheetSection title="بدهی‌ها" rows={report.sections.liabilities} total={report.totals.liabilities} lang={lang} />
        <BalanceSheetSection title="حقوق مالکانه" rows={report.sections.equity} total={report.totals.equity} lang={lang} />
      </div>
      <div className="balance-sheet-equation"><span>دارایی‌ها</span><b>{formatRial(report.totals.assets)}</b><span>=</span><span>بدهی‌ها + حقوق مالکانه</span><b>{formatRial(report.totals.liabilitiesAndEquity)}</b></div>
    </>}
  </section>;
}

function BalanceSheetSection({ title, rows = [], total = 0 }) {
  return <div className="balance-sheet-section"><h3>{title}</h3>{rows.length === 0 ? <div className="finance-empty small">ردیفی ثبت نشده است.</div> : <table className="finance-table compact"><thead><tr><th>کد</th><th>حساب</th><th>مبلغ</th></tr></thead><tbody>{rows.map((row) => <tr key={row.account_id || row.account_code} className={row.is_result_row ? 'soft-row' : ''}><td dir="ltr">{row.account_code}</td><td>{row.account_name_fa}</td><td className={Number(row.balance) < 0 ? 'negative' : 'positive'}>{formatRial(row.balance)}</td></tr>)}</tbody><tfoot><tr><td colSpan={2}>جمع {title}</td><td>{formatRial(total)}</td></tr></tfoot></table>}</div>;
}

function exportBalanceSheetXlsx(report) {
  const rows = [
    [`ترازنامه ${report.fiscalYear?.title || ''}`],
    [`تاریخ گزارش: ${formatDate(report.asOfDate, 'fa')}`],
    [],
    ['بخش', 'کد حساب', 'عنوان حساب', 'مبلغ ریال'],
    ...balanceSheetExcelRows(report),
  ];
  const ws = XLSX.utils.aoa_to_sheet(rows);
  ws['!cols'] = [{ wch: 24 }, { wch: 14 }, { wch: 34 }, { wch: 20 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Balance Sheet');
  XLSX.writeFile(wb, `balance-sheet-${safeFilePart(report.fiscalYear?.title || 'fiscal-year')}.xlsx`);
}
function balanceSheetExcelRows(report) {
  const rows = [];
  const addSection = (title, list, total) => {
    rows.push([title, '', '', '']);
    list.forEach((row) => rows.push([title, row.account_code, row.account_name_fa, Math.round(Number(row.balance || 0))]));
    rows.push([`جمع ${title}`, '', '', Math.round(Number(total || 0))]);
  };
  addSection('دارایی‌ها', report.sections.assets, report.totals.assets);
  addSection('بدهی‌ها', report.sections.liabilities, report.totals.liabilities);
  addSection('حقوق مالکانه', report.sections.equity, report.totals.equity);
  rows.push(['جمع بدهی‌ها و حقوق مالکانه', '', '', Math.round(Number(report.totals.liabilitiesAndEquity || 0))]);
  rows.push(['اختلاف تراز', '', '', Math.round(Number(report.totals.difference || 0))]);
  return rows;
}
function balanceRowsHtml(title, rows, total) {
  const bodyRows = rows.length ? rows.map((row) => `<tr class="${row.is_result_row ? 'soft-row' : ''}"><td>${htmlSafe(title)}</td><td dir="ltr">${htmlSafe(row.account_code)}</td><td>${htmlSafe(row.account_name_fa)}</td><td class="money">${formatRial(row.balance)}</td></tr>`).join('') : `<tr><td>${htmlSafe(title)}</td><td colspan="3">ردیفی ثبت نشده است.</td></tr>`;
  return `<tr class="soft-row"><td colspan="4"><b>${htmlSafe(title)}</b></td></tr>${bodyRows}<tr><td colspan="3"><b>جمع ${htmlSafe(title)}</b></td><td class="money"><b>${formatRial(total)}</b></td></tr>`;
}
function printBalanceSheet(report, lang = 'fa') {
  if (!report) return;
  const rows = [
    balanceRowsHtml('دارایی‌ها', report.sections.assets, report.totals.assets),
    balanceRowsHtml('بدهی‌ها', report.sections.liabilities, report.totals.liabilities),
    balanceRowsHtml('حقوق مالکانه', report.sections.equity, report.totals.equity),
    `<tr class="soft-row"><td colspan="3"><b>جمع بدهی‌ها و حقوق مالکانه</b></td><td class="money"><b>${formatRial(report.totals.liabilitiesAndEquity)}</b></td></tr>`,
    `<tr><td colspan="3"><b>اختلاف تراز</b></td><td class="money"><b>${formatRial(report.totals.difference)}</b></td></tr>`,
  ].join('');
  const body = `<div class="statement-title"><h1>ترازنامه حسابداری</h1><h2>${htmlSafe(report.fiscalYear?.title || '')} · تاریخ گزارش: ${formatDate(report.asOfDate, lang)}</h2></div><section class="statement-summary"><div><span>جمع دارایی‌ها</span><strong class="money">${formatRial(report.totals.assets)}</strong></div><div><span>جمع بدهی‌ها</span><strong class="money">${formatRial(report.totals.liabilities)}</strong></div><div><span>جمع حقوق مالکانه</span><strong class="money">${formatRial(report.totals.equity)}</strong></div><div><span>اختلاف تراز</span><strong class="money">${formatRial(report.totals.difference)}</strong></div></section><div class="section-label">اقلام ترازنامه</div><table class="official-table compact"><thead><tr><th style="width:22%">بخش</th><th style="width:14%">کد حساب</th><th>عنوان حساب</th><th style="width:24%">مبلغ</th></tr></thead><tbody>${rows}</tbody></table><div class="notes-box"><b>یادداشت گزارش:</b> این ترازنامه از اسناد حسابداری قطعی‌شده تا تاریخ گزارش تهیه شده است. سود یا زیان سال جاری در بخش حقوق مالکانه نمایش داده شده تا معادله ترازنامه کنترل شود.<br><b>وضعیت تراز:</b> ${report.totals.isBalanced ? 'تراز است.' : 'دارای اختلاف تراز است و نیاز به بررسی اسناد، افتتاحیه یا اختتامیه دارد.'}</div><section class="signatures"><span>تهیه‌کننده</span><span>مدیر مالی</span><span>مدیر عامل</span></section>`;
  openOfficialFinancePrint({ title: `ترازنامه ${report.fiscalYear?.title || ''}`, reportLabel: 'ترازنامه حسابداری', subtitle: `تا تاریخ ${formatDate(report.asOfDate, lang)}`, orientation: 'portrait', layout: 'statement', meta: { date: formatDate(report.asOfDate, lang) }, body });
}
function safeFilePart(value) { return String(value || 'report').replace(/[\\/:*?"<>|\s]+/g, '_'); }


function SettingsSection({ numbering, ioDocuments, lang, busy, onUpdateNumbering, onAddIo, currencyDisplay = 'toman', onCurrencyDisplayChange }) {
  const [editing, setEditing] = useState(null);
  const [printSettings, setPrintSettings] = useState(() => getFinancePrintSettings());
  const [printSaved, setPrintSaved] = useState('');
  function saveRule() {
    if (!editing) return;
    onUpdateNumbering(editing.rule_key, { prefix: editing.prefix, padding: Number(editing.padding || 5), separator: editing.separator || '-' });
    setEditing(null);
  }
  function patchPrintSettings(patch) {
    setPrintSettings((current) => ({ ...current, ...patch }));
    setPrintSaved('');
  }
  function savePrintSettings() {
    const saved = saveFinancePrintSettings(printSettings);
    setPrintSettings(saved);
    setPrintSaved('تنظیمات چاپ ذخیره شد. از چاپ بعدی اعمال می‌شود.');
  }
  function resetPrintSettings() {
    const saved = saveFinancePrintSettings(DEFAULT_FINANCE_PRINT_SETTINGS);
    setPrintSettings(saved);
    setPrintSaved('تنظیمات چاپ به حالت پیشنهادی برگشت.');
  }
  return <div className="accounting-grid two settings-layout-grid"><section className="finance-card"><CardHeader icon={Settings} title="تنظیمات و شماره‌گذاری مرکزی" />{numbering.length === 0 ? <Empty t={{ noData: 'قواعد شماره‌گذاری هنوز اجرا نشده‌اند.' }} /> : <div className="table-scroll limited-list"><table className="finance-table"><thead><tr><th>عنوان</th><th>پیشوند</th><th>دوره</th><th>آخرین شماره</th><th>شماره بعدی</th><th>عملیات</th></tr></thead><tbody>{numbering.map((r) => <tr key={r.rule_key}><td>{lang === 'fa' ? r.label_fa : r.label_en}</td><td dir="ltr">{r.prefix}</td><td>{r.reset_scope}</td><td>{r.current_counter}</td><td dir="ltr"><b>{r.next_number_preview}</b></td><td><button className="mini-btn" disabled={busy} onClick={() => setEditing({ ...r })}>تنظیم</button></td></tr>)}</tbody></table></div>}{editing && <div className="numbering-editor"><h3>ویرایش شماره‌گذاری</h3><label><span>پیشوند</span><input value={editing.prefix} onChange={(e)=>setEditing({...editing,prefix:e.target.value})}/></label><label><span>تعداد رقم</span><input type="number" value={editing.padding} onChange={(e)=>setEditing({...editing,padding:e.target.value})}/></label><label><span>جداکننده</span><input value={editing.separator} onChange={(e)=>setEditing({...editing,separator:e.target.value})}/></label><div><button onClick={()=>setEditing(null)}>انصراف</button><button disabled={busy} onClick={saveRule}>ذخیره</button></div></div>}</section><section className="finance-card print-settings-card"><CardHeader icon={Printer} title="تنظیمات چاپ فاکتور و صورت‌حساب" /><p className="finance-note">تنظیمات چیدمان روی همین مرورگر ذخیره می‌شود. انتخاب واحد فقط برای نمایش و خروجی صورت‌حساب اشخاص است؛ فاکتور و پیش‌فاکتور همیشه بر پایه ریال خروجی می‌گیرند.</p><div className="print-settings-grid"><label className="finance-field"><span>واحد نمایش و خروجی صورت‌حساب اشخاص</span><select value={currencyDisplay} onChange={(e) => onCurrencyDisplayChange?.(e.target.value)}><option value="toman">تومان</option><option value="rial">ریال</option></select><small>در PDF و Excel فقط یک‌بار در انتهای خروجی نوشته می‌شود؛ این انتخاب روی فاکتورها اثر ندارد.</small></label><label className="finance-field"><span>حاشیه کاغذ A4 میلی‌متر</span><input type="number" min="5" max="20" value={printSettings.marginMm} onChange={(e)=>patchPrintSettings({ marginMm: Number(e.target.value) })}/></label><label className="finance-field"><span>بزرگی نوشته‌ها</span><select value={printSettings.fontScale} onChange={(e)=>patchPrintSettings({ fontScale: Number(e.target.value) })}><option value={0.9}>کوچک</option><option value={1}>معمولی</option><option value={1.15}>بزرگ</option><option value={1.3}>خیلی بزرگ</option><option value={1.45}>حداکثر</option></select></label><label className="finance-field"><span>بزرگی اعداد و مبالغ</span><select value={printSettings.numberScale} onChange={(e)=>patchPrintSettings({ numberScale: Number(e.target.value) })}><option value={0.9}>کوچک</option><option value={1}>معمولی</option><option value={1.15}>بزرگ</option><option value={1.3}>خیلی بزرگ</option><option value={1.5}>حداکثر</option></select></label><label className="finance-field"><span>جهت فاکتور/پیش‌فاکتور</span><select value={printSettings.invoiceOrientation} onChange={(e)=>patchPrintSettings({ invoiceOrientation: e.target.value })}><option value="landscape">افقی</option><option value="portrait">عمودی</option></select></label><label className="finance-field"><span>جهت صورت‌حساب</span><select value={printSettings.statementOrientation} onChange={(e)=>patchPrintSettings({ statementOrientation: e.target.value })}><option value="portrait">عمودی</option><option value="landscape">افقی</option></select></label><label className="finance-field print-check-field"><span>پاورقی اتوماسیون</span><label><input type="checkbox" checked={printSettings.showFooter !== false} onChange={(e)=>patchPrintSettings({ showFooter: e.target.checked })}/> نمایش داده شود</label></label></div><div className="print-settings-preview"><span>پیشنهاد فعلی:</span><b>حاشیه {printSettings.marginMm}mm · متن ×{printSettings.fontScale} · اعداد ×{printSettings.numberScale}</b></div>{printSaved && <div className="finance-note success">{printSaved}</div>}<div className="finance-form-actions"><button type="button" onClick={resetPrintSettings}>بازگشت به حالت پیشنهادی</button><button type="button" onClick={savePrintSettings}>ذخیره تنظیمات چاپ</button></div></section><section className="finance-card"><div className="finance-card-header between"><CardHeader icon={FileText} title="اسناد ورودی / خروجی" bare /><div className="actions-cell"><button disabled={busy} onClick={() => onAddIo('incoming')}>＋ ورودی</button><button disabled={busy} onClick={() => onAddIo('outgoing')}>＋ خروجی</button></div></div>{ioDocuments.length === 0 ? <Empty t={{ noData: 'سند ورودی/خروجی ثبت نشده است.' }} /> : <div className="table-scroll limited-list"><table className="finance-table"><thead><tr><th>شماره</th><th>نوع</th><th>عنوان</th><th>تاریخ</th></tr></thead><tbody>{ioDocuments.map((d) => <tr key={d.id}><td dir="ltr">{d.io_number}</td><td>{d.io_type === 'incoming' ? 'ورودی' : 'خروجی'}</td><td>{d.title_fa}</td><td>{formatDate(d.registered_at, lang)}</td></tr>)}</tbody></table></div>}</section></div>;
}


function ProfitCard({ rows, lang, t, full, onAddCost, orderCosts = [] }) {
  const [detailOrder, setDetailOrder] = useState(null);
  const costsByOrder = useMemo(() => orderCosts.reduce((map, cost) => {
    const id = cost.order_id || cost.related_order_id;
    if (!id) return map;
    if (!map[id]) map[id] = [];
    map[id].push(cost);
    return map;
  }, {}), [orderCosts]);
  const selectedCosts = detailOrder ? (costsByOrder[detailOrder.order_id] || []) : [];
  return <section className="finance-card"><div className="finance-card-header between"><CardHeader icon={BarChart3} title="سود و زیان سفارش‌ها" bare />{full && <span className="finance-note">برای دیدن ریز هزینه‌ها روی ردیف سفارش یا مبلغ هزینه کلیک کنید.</span>}</div>{rows.length === 0 ? <Empty t={t} /> : <div className="table-scroll limited-list tall"><table className="finance-table profitability-table"><thead><tr><th>سفارش</th><th>مشتری</th><th>درآمد</th><th>هزینه</th><th>سود</th><th>حاشیه</th>{full && <th>هزینه دستی</th>}</tr></thead><tbody>{rows.map((r) => { const costCount = (costsByOrder[r.order_id] || []).length; return <tr key={r.order_id} className="clickable-row profitability-clickable-row" onClick={() => setDetailOrder(r)} title="مشاهده ریز هزینه‌های این سفارش"><td dir="ltr">{r.order_code}</td><td>{r.company_name || r.title_fa}</td><td>{formatMoney(r.revenue_before_tax, lang)}</td><td><button type="button" className="cost-detail-link" onClick={(e)=>{e.stopPropagation();setDetailOrder(r);}}>{formatMoney(r.cost_before_tax, lang)}<small>{costCount ? `${formatNumber(costCount, lang)} ردیف` : 'بدون ریز'}</small></button></td><td className={Number(r.gross_profit) >= 0 ? 'positive' : 'negative'}>{formatMoney(r.gross_profit, lang)}</td><td>{r.gross_margin_pct == null ? '—' : `${formatNumber(r.gross_margin_pct, lang)}٪`}</td>{full && <td onClick={(e)=>e.stopPropagation()}><button className="mini-btn" onClick={() => onAddCost?.(r)}>ثبت هزینه</button></td>}</tr>; })}</tbody></table>{full && <p className="finance-note">هزینه‌ها از خرید/هزینه، تولید، R&D، ردیف‌های هزینه حواله مستقیم و هزینه دستی سفارش جمع می‌شوند. برای مشاهده ریز، روی ردیف کلیک کنید.</p>}</div>}{detailOrder && <OrderCostDetailsModal order={detailOrder} costs={selectedCosts} lang={lang} onClose={() => setDetailOrder(null)} />}</section>;
}

function OrderCostDetailsModal({ order, costs = [], lang, onClose }) {
  const total = costs.reduce((sum, cost) => sum + Number(cost.amount || 0), 0);
  const sortedCosts = useMemo(() => [...costs].sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0)), [costs]);
  return <div className="finance-detail-modal-backdrop cost-detail-backdrop" onMouseDown={(e)=>e.target===e.currentTarget&&onClose()}><div className="finance-detail-modal cost-detail-modal"><section className="finance-card document-detail-card"><header className="detail-header"><div><span className="detail-eyebrow">ریز هزینه‌های سفارش</span><h2 dir="ltr">{order.order_code || '—'}</h2><p>{order.company_name || order.title_fa || '—'}</p></div><div className="detail-header-actions"><Info label="جمع ریز هزینه‌ها" value={formatMoney(total, lang)} highlight /><button type="button" className="detail-close-btn" onClick={onClose}>×</button></div></header>{sortedCosts.length === 0 ? <Empty t={{ noData: 'برای این سفارش هنوز ریز هزینه‌ای ثبت نشده یا هزینه فقط از اسناد تجمیعی قدیمی آمده است.' }} /> : <div className="table-scroll limited-list tall"><table className="finance-table compact cost-detail-table"><thead><tr><th>تاریخ</th><th>منبع</th><th>نوع هزینه</th><th>شرح</th><th>مبلغ</th></tr></thead><tbody>{sortedCosts.map((cost, index) => <tr key={`${cost.source_type}-${cost.source_id}-${index}`}><td>{formatDate(cost.created_at, lang)}</td><td>{sourceTypeLabel(cost.source_type)}</td><td>{costTypeLabel(cost.cost_type)}</td><td>{cost.notes || '—'}</td><td className="payment-text">{formatMoney(cost.amount, lang)}</td></tr>)}</tbody><tfoot><tr><td colSpan={4}><b>جمع کل ریز هزینه‌ها</b></td><td className="payment-text"><b>{formatMoney(total, lang)}</b></td></tr></tfoot></table></div>}<div className="finance-note">اگر جمع ریز هزینه‌ها با ستون هزینه تفاوت داشت، بخشی از هزینه از فاکتورهای خرید/هزینه یا اسناد قدیمی تجمیعی آمده است. بعد از اجرای SQL 055، هزینه‌های اسنادی هم در همین جدول دیده می‌شوند.</div></section></div></div>;
}

function costTypeLabel(type) {
  return ({ material: 'متریال', labor: 'دستمزد', overhead: 'سربار', purchase: 'خرید', rnd: 'R&D', warehouse: 'انبار', shipping: 'حمل', production: 'تولید', document: 'سند خرید/هزینه', other: 'سایر' }[type] || type || '—');
}
function sourceTypeLabel(type) {
  return ({ manual_finance_cost: 'هزینه دستی مالی', production_bom: 'فرمول/تولید', rnd_cost: 'هزینه R&D', finance_document_cost: 'فاکتور خرید/هزینه', direct_expense_offset: 'هزینه حواله مستقیم', finance_document: 'سند مالی', manual: 'دستی' }[type] || type || '—');
}


function ReferralsCard({ rows, lang, t }) {
  return <section className="finance-card"><CardHeader icon={Link2} title="ارجاع و اسناد مالی" />{rows.length === 0 ? <Empty t={t} /> : <div className="referral-list">{rows.map((r) => <article key={r.id} className={`referral-card p${r.priority}`}><div><strong>{r.title_fa}</strong><small>{r.referral_number} · {moduleLabel(r.source_module, lang)} → {moduleLabel(r.target_module, lang)}</small></div><div className="referral-meta"><StatusBadge status={r.status} lang={lang} /><span>{r.due_date ? formatDate(r.due_date, lang) : '—'}</span></div></article>)}</div>}</section>;
}

function CardHeader({ icon: Icon, title, bare }) {
  const content = <><Icon size={18} /><h2>{title}</h2></>;
  return bare ? <div className="finance-card-header inline-title">{content}</div> : <header className="finance-card-header">{content}</header>;
}
function Info({ label, value, highlight }) { return <div className={highlight ? 'detail-info highlight' : 'detail-info'}><span>{label}</span><strong>{value || '—'}</strong></div>; }
function Empty({ t }) { return <div className="finance-empty">{t.noData}</div>; }
function StatusBadge({ status, lang }) { return <span className={`status-badge ${status}`}>{STATUS_LABELS[status]?.[lang] || status}</span>; }

function docLabel(type, lang) { return DOC_LABELS[type]?.[lang] || type; }
function entryTypeLabel(type, lang) { return DOC_LABELS[type]?.[lang] || STATUS_LABELS[type]?.[lang] || type; }
function partyTypeLabel(type, lang) { return ({ customer: { fa: 'مشتری', en: 'Customer' }, supplier: { fa: 'تأمین‌کننده', en: 'Supplier' }, employee: { fa: 'کارمند', en: 'Employee' }, shareholder: { fa: 'سهامدار', en: 'Shareholder' }, other: { fa: 'سایر', en: 'Other' } }[type]?.[lang] || type); }
function eventLabel(type, lang) { return ({ created: { fa: 'ایجاد', en: 'Created' }, status_changed: { fa: 'تغییر وضعیت', en: 'Status changed' }, converted_to_invoice: { fa: 'تبدیل به فاکتور', en: 'Converted' }, voided: { fa: 'ابطال', en: 'Voided' }, return_created: { fa: 'برگشتی', en: 'Return' } }[type]?.[lang] || type); }
function moduleLabel(module, lang) { return ({ orders: { fa: 'سفارش', en: 'Orders' }, sales: { fa: 'فروش', en: 'Sales' }, rnd: { fa: 'R&D', en: 'R&D' }, production: { fa: 'تولید', en: 'Production' }, warehouse: { fa: 'انبار', en: 'Warehouse' }, accounting: { fa: 'مالی', en: 'Finance' }, direct_expense_offset: { fa: 'حواله مستقیم', en: 'Direct transfer' }, admin: { fa: 'مدیریت', en: 'Admin' }, manual: { fa: 'دستی', en: 'Manual' } }[module]?.[lang] || module); }
function nextSort(current, key) { return { key, dir: current.key === key && current.dir === 'asc' ? 'desc' : 'asc' }; }
function sortRows(rows, sort) {
  const dir = sort.dir === 'desc' ? -1 : 1;
  return [...rows].sort((a,b)=>{
    // در گردش حساب: تاریخ، سپس زمان ثبت، سپس شماره/شناسه؛
    // به‌این‌ترتیب آخرین مانده هر روز آخرین ردیف همان روز است.
    if (sort.key === 'payment_date') {
      const dateCmp = String(a?.payment_date || '').localeCompare(String(b?.payment_date || ''));
      if (dateCmp) return dateCmp * dir;
      const timeCmp = String(a?.created_at || '').localeCompare(String(b?.created_at || ''));
      if (timeCmp) return timeCmp * dir;
      const numberCmp = String(a?.payment_number || '').localeCompare(String(b?.payment_number || ''), 'fa');
      if (numberCmp) return numberCmp * dir;
      return String(a?.id || '').localeCompare(String(b?.id || '')) * dir;
    }
    const av = a?.[sort.key] ?? '';
    const bv = b?.[sort.key] ?? '';
    const an = Number(av); const bn = Number(bv);
    if (av !== '' && bv !== '' && !Number.isNaN(an) && !Number.isNaN(bn)) return (an-bn)*dir;
    return String(av).localeCompare(String(bv), 'fa') * dir;
  });
}
function fixedAssetCategory(type) { return ({ machinery: 'ماشین‌آلات و تجهیزات', vehicle: 'وسیله نقلیه', office: 'اثاثه و فضا اداری', other: 'سایر' }[type] || type); }

function FixedAssetModal({ initial, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account) => account.is_active !== false);
  const firstAccount = activeAccounts[0];
  const [form, setForm] = useState({
    acquisition_mode: initial?.acquisition_mode || 'paid_purchase',
    category: initial?.category || 'machinery',
    title_fa: initial?.title_fa || '',
    acquisition_date: initial?.acquisition_date || new Date().toISOString().slice(0, 10),
    in_service_date: initial?.in_service_date || initial?.acquisition_date || new Date().toISOString().slice(0, 10),
    cost_rial: initial?.cost_rial || 0,
    useful_life_months: initial?.useful_life_months || 60,
    salvage_rial: initial?.salvage_rial || 0,
    accumulated_opening_rial: initial?.accumulated_opening_rial || 0,
    location: initial?.location || '',
    notes: initial?.notes || '',
    accountKey: firstAccount ? `${firstAccount.account_kind}:${firstAccount.account_id}` : '',
  });
  const selectedAccount = activeAccounts.find((account) => `${account.account_kind}:${account.account_id}` === form.accountKey);
  const isExisting = form.acquisition_mode === 'existing_asset';
  const monthlyPreview = Number(form.useful_life_months) > 0
    ? Math.max(0, (Number(form.cost_rial) - Number(form.salvage_rial)) / Number(form.useful_life_months))
    : 0;
  function submit() {
    onSubmit({
      ...form,
      account: isExisting ? null : selectedAccount,
      accumulated_opening_rial: isExisting ? form.accumulated_opening_rial : 0,
    });
  }
  return <FinanceModal title="ثبت دارایی ثابت (خرید یا دارایی از قبل موجود)" onClose={onClose}>
    <div className="investment-mode-picker">
      <button type="button" className={!isExisting ? 'active' : ''} onClick={() => setForm({ ...form, acquisition_mode: 'paid_purchase' })}><Banknote size={18}/><b>خرید با پرداخت</b><small>وجه از بانک/صندوق انتخابی کسر و سند حسابداری ثبت می‌شود</small></button>
      <button type="button" className={isExisting ? 'active' : ''} onClick={() => setForm({ ...form, acquisition_mode: 'existing_asset' })}><ShieldCheck size={18}/><b>دارایی از قبل موجود</b><small>سند افتتاحیه؛ بدون برداشت از بانک یا صندوق</small></button>
    </div>
    <div className={`investment-mode-note ${isExisting ? 'existing' : ''}`}>{isExisting ? 'دارایی موجود با سند افتتاحیه (بدهکار حساب دارایی / بستانکار 3000 سرمایه ثابت) ثبت می‌شود و هیچ ردیف دریافت/پرداختی ساخته نمی‌شود. اگر استهلاک انباشتهٔ افتتاحیه دارید، آن را وارد کنید تا ارزش دفتری درست محاسبه شود.' : 'خرید و برداشت وجه در یک تراکنش اتمیک ثبت می‌شوند.'}</div>
    <div className="finance-form-grid">
      <label className="finance-field"><span>دستهٔ دارایی</span><select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}><option value="machinery">ماشین‌آلات و تجهیزات</option><option value="vehicle">وسیله نقلیه</option><option value="office">اثاثه و فضا اداری</option><option value="other">سایر</option></select></label>
      <label className="finance-field"><span>عنوان دارایی</span><input value={form.title_fa} onChange={(e) => setForm({ ...form, title_fa: e.target.value })} placeholder="مثال: دستگاه سیم‌پیچی اتوماتیک"/></label>
      <label className="finance-field"><span>تاریخ خرید/تحصیل</span><JalaliDateInput value={form.acquisition_date} onChange={(value) => setForm({ ...form, acquisition_date: value, in_service_date: form.in_service_date || value })}/></label>
      <label className="finance-field"><span>تاریخ بهره‌برداری (شروع استهلاک)</span><JalaliDateInput value={form.in_service_date} onChange={(value) => setForm({ ...form, in_service_date: value })}/></label>
      <label className="finance-field"><span>{isExisting ? 'ارزش مبنای دارایی ریال' : 'بهای خرید ریال'}</span><MoneyInput value={form.cost_rial} onChange={(value) => setForm({ ...form, cost_rial: value })}/></label>
      <label className="finance-field"><span>عمر مفید (ماه)</span><input type="number" min="0" step="1" value={form.useful_life_months} onChange={(e) => setForm({ ...form, useful_life_months: e.target.value })}/></label>
      <label className="finance-field"><span>ارزش اسقاط ریال</span><MoneyInput value={form.salvage_rial} onChange={(value) => setForm({ ...form, salvage_rial: value })}/></label>
      {isExisting && <label className="finance-field"><span>استهلاک انباشتهٔ افتتاحیه ریال</span><MoneyInput value={form.accumulated_opening_rial} onChange={(value) => setForm({ ...form, accumulated_opening_rial: value })}/></label>}
      {!isExisting && <label className="finance-field"><span>برداشت از حساب</span><select value={form.accountKey} onChange={(e) => setForm({ ...form, accountKey: e.target.value })}><option value="">انتخاب بانک/صندوق</option>{activeAccounts.map((account) => <option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind === 'cashbox' ? 'صندوق' : 'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance, 'fa')}</option>)}</select></label>}
      <label className="finance-field"><span>محل استقرار</span><input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="مثال: سالن تولید"/></label>
      <label className="finance-field"><span>استهلاک ماهانهٔ تقریبی</span><input value={`${formatMoney(monthlyPreview, 'fa')} ریال`} readOnly disabled/></label>
      <label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}/></label>
    </div>
    <div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || !form.title_fa.trim() || Number(form.cost_rial) <= 0 || (!isExisting && (!selectedAccount || Number(form.cost_rial) <= 0))} onClick={submit}>{busy ? 'در حال ثبت...' : isExisting ? 'ثبت دارایی با سند افتتاحیه' : 'ثبت خرید و برداشت وجه'}</button></div>
  </FinanceModal>;
}

function FixedAssetCapexModal({ asset, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account) => account.is_active !== false);
  const firstAccount = activeAccounts[0];
  const [form, setForm] = useState({
    amount_rial: 0,
    spent_date: new Date().toISOString().slice(0, 10),
    accountKey: firstAccount ? `${firstAccount.account_kind}:${firstAccount.account_id}` : '',
    notes: '',
  });
  const selectedAccount = activeAccounts.find((account) => `${account.account_kind}:${account.account_id}` === form.accountKey);
  const newCost = Number(asset.cost_rial) + Number(form.amount_rial || 0);
  const newMonthly = Number(asset.useful_life_months) > 0 ? Math.max(0, (newCost - Number(asset.salvage_rial)) / Number(asset.useful_life_months)) : 0;
  return <FinanceModal title={`اصلاح کلی (capex) «${asset.title_fa}»`} onClose={onClose}>
    <div className="investment-immutable-note"><ShieldCheck size={19}/><span>مبلغ اصلاح کلی به بهای تمام‌شدهٔ دارایی افزوده و از حساب انتخابی پرداخت می‌شود؛ استهلاک ماهانهٔ دوره‌های بعد بر مبنای بهای جدید محاسبه می‌شود.</span></div>
    <div className="investment-sale-summary"><span>بهای فعلی<b>{formatMoney(asset.cost_rial, 'fa')}</b></span><span>بهای پس از اصلاح<b>{formatMoney(newCost, 'fa')}</b></span><span>استهلاک ماهانهٔ جدید<b>{formatMoney(newMonthly, 'fa')}</b></span><span>عمر مفید باقی‌مانده<b>{Number(asset.useful_life_months)} ماه</b></span></div>
    <div className="finance-form-grid">
      <label className="finance-field"><span>مبلغ اصلاح ریال</span><MoneyInput value={form.amount_rial} onChange={(value) => setForm({ ...form, amount_rial: value })}/></label>
      <label className="finance-field"><span>تاریخ هزینه</span><JalaliDateInput value={form.spent_date} onChange={(value) => setForm({ ...form, spent_date: value })}/></label>
      <label className="finance-field"><span>پرداخت از حساب</span><select value={form.accountKey} onChange={(e) => setForm({ ...form, accountKey: e.target.value })}><option value="">انتخاب بانک/صندوق</option>{activeAccounts.map((account) => <option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind === 'cashbox' ? 'صندوق' : 'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance, 'fa')}</option>)}</select></label>
      <label className="finance-field full"><span>شرح اصلاح</span><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} placeholder="مثال: تعویض اسپیندل و بازسازی"/></label>
    </div>
    <div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || Number(form.amount_rial) <= 0 || !selectedAccount} onClick={() => onSubmit({ ...form, account: selectedAccount })}>{busy ? 'در حال ثبت...' : 'ثبت اصلاح کلی'}</button></div>
  </FinanceModal>;
}

function FixedAssetSaleModal({ asset, accounts = [], busy, onClose, onSubmit }) {
  const activeAccounts = accounts.filter((account) => account.is_active !== false);
  const firstAccount = activeAccounts[0];
  const accumulated = Number(asset.accumulated_opening_rial || 0) + Number(asset.accumulated_run_rial || 0);
  const bookValue = Number(asset.book_value_rial || 0);
  const [form, setForm] = useState({
    sale_date: new Date().toISOString().slice(0, 10),
    sale_amount_rial: bookValue > 0 ? bookValue : 0,
    accountKey: firstAccount ? `${firstAccount.account_kind}:${firstAccount.account_id}` : '',
    notes: '',
  });
  const selectedAccount = activeAccounts.find((account) => `${account.account_kind}:${account.account_id}` === form.accountKey);
  const gainLoss = Math.round((Number(form.sale_amount_rial || 0) - bookValue) * 100) / 100;
  return <FinanceModal title={`فروش دارایی ثابت «${asset.title_fa}»`} onClose={onClose}>
    <div className="investment-immutable-note sale"><ShieldCheck size={19}/><span>با ثبت فروش، بهای تمام‌شده و استهلاک انباشته از دفاتر حذف، وجه به حساب مقصد واریز و سود/زیان در سند ثبت می‌شود. استهلاک دوره‌های بعد برای این دارایی متوقف می‌ماند.</span></div>
    <div className="investment-sale-summary"><span>بهای تمام‌شده<b>{formatMoney(asset.cost_rial, 'fa')}</b></span><span>استهلاک انباشته<b>{formatMoney(accumulated, 'fa')}</b></span><span>ارزش دفتری<b>{formatMoney(bookValue, 'fa')}</b></span><span className={gainLoss >= 0 ? 'positive' : 'negative'}>سود/زیان فروش<b>{formatMoney(gainLoss, 'fa')}</b></span></div>
    <div className="finance-form-grid">
      <label className="finance-field"><span>تاریخ فروش</span><JalaliDateInput value={form.sale_date} onChange={(value) => setForm({ ...form, sale_date: value })}/></label>
      <label className="finance-field"><span>مبلغ فروش ریال</span><MoneyInput value={form.sale_amount_rial} onChange={(value) => setForm({ ...form, sale_amount_rial: value })}/></label>
      <label className="finance-field"><span>واریز به حساب</span><select value={form.accountKey} onChange={(e) => setForm({ ...form, accountKey: e.target.value })}><option value="">انتخاب بانک/صندوق مقصد</option>{activeAccounts.map((account) => <option key={`${account.account_kind}:${account.account_id}`} value={`${account.account_kind}:${account.account_id}`}>{account.account_kind === 'cashbox' ? 'صندوق' : 'بانک'} · {account.account_name} · مانده {formatMoney(account.current_balance, 'fa')}</option>)}</select></label>
      <label className="finance-field full"><span>یادداشت فروش</span><textarea value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })}/></label>
    </div>
    <div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || !selectedAccount || Number(form.sale_amount_rial) < 0} onClick={() => onSubmit({ ...form, account: selectedAccount })}>{busy ? 'در حال ثبت...' : 'تأیید فروش دارایی'}</button></div>
  </FinanceModal>;
}

function DepreciationRunModal({ assets = [], busy, onClose, onSubmit }) {
  const firstOfPrevMonth = (() => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - 1, 1)).toISOString().slice(0, 10); })();
  const [period, setPeriod] = useState(firstOfPrevMonth);
  const monthStart = `${period.slice(0, 7)}-01`;
  const monthEnd = (() => { const [y, m] = period.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); })();
  const preview = assets.map((a) => {
    const accTotal = Number(a.accumulated_opening_rial || 0) + Number(a.accumulated_run_rial || 0);
    const cap = Number(a.cost_rial) - Number(a.salvage_rial) - accTotal;
    const monthly = Math.min(Number(a.monthly_depreciation_rial || 0), Math.max(0, cap));
    const due = a.status === 'active'
      && Number(a.cost_rial) > Number(a.salvage_rial)
      && Number(a.useful_life_months) > 0
      && (!a.last_depreciation_period || a.last_depreciation_period < monthStart)
      && a.in_service_date <= monthEnd
      && monthly > 0;
    return { ...a, accTotal, cap, due, amount: due ? Math.round(monthly * 100) / 100 : 0 };
  });
  const dueList = preview.filter((a) => a.due);
  const total = Math.round(dueList.reduce((sum, a) => sum + a.amount, 0) * 100) / 100;
  return <FinanceModal title="اجرای استهلاک ماهانهٔ دارایی‌های ثابت" onClose={onClose}>
    <div className="investment-immutable-note"><ShieldCheck size={19}/><span>استهلاک هر دارایی تا سقف (بهای تمام‌شده − اسقاط − استهلاک انباشته) محاسبه و یک سند جمعی برای کل ماه ثبت می‌شود: بدهکار هزینهٔ استهلاک (6400) / بستانکار استهلاک انباشته (1550). دوره‌های تکراری خودکار رد می‌شوند.</span></div>
    <div className="finance-form-grid">
      <label className="finance-field"><span>دورهٔ استهلاک (هر تاریخ از ماه موردنظر)</span><JalaliDateInput value={period} onChange={(value) => setPeriod(value)}/></label>
      <label className="finance-field"><span>تعداد دارایی مشمول</span><input value={`${dueList.length} دارایی`} readOnly disabled/></label>
      <label className="finance-field"><span>جمع استهلاک دوره</span><input value={`${formatMoney(total, 'fa')} ریال`} readOnly disabled/></label>
    </div>
    {dueList.length > 0 && <div className="investment-list investment-ledger-list">{dueList.map((a) => <article key={a.id}><div className="investment-main"><b>{a.asset_code} · {a.title_fa}</b><small>سقف باقیمانده: {formatMoney(a.cap, 'fa')} ریال</small></div><div className="investment-values"><span>استهلاک این دوره <b>{formatMoney(a.amount, 'fa')}</b></span></div></article>)}</div>}
    {dueList.length === 0 && <Empty t={{ noData: 'هیچ دارایی برای این دوره مشمول استهلاک نیست (همه ثبت شده‌اند یا دورهٔ بهره‌برداری نرسیده است).' }}/>}
    <div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || dueList.length === 0} onClick={() => onSubmit({ period })}>{busy ? 'در حال ثبت...' : 'تأیید و ثبت سند استهلاک'}</button></div>
  </FinanceModal>;
}

function investmentType(type) { return ({ gold: 'طلا', silver: 'نقره', land: 'زمین', currency: 'ارز', equipment: 'تجهیزات', stock: 'سهام', other: 'سایر' }[type] || type); }
function productionItemLabel(item) { return (item.category === 'Finished' || item.item_group === 'Finished') ? 'تولید شده‌ها' : (item.item_group || item.category || 'کالا'); }
function formatNumber(value, lang) { return new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : 'en-US', { maximumFractionDigits: 2 }).format(Number(value || 0)); }
function formatMoney(value, lang) { return formatToman(value, lang); }
function formatDate(value) { return formatJalaliDate(value); }

const PARTY_IMPORT_HEADERS = ['نوع شخص', 'نام', 'تلفن', 'کد اقتصادی', 'شماره ثبت', 'شناسه ملی', 'کد پستی', 'آدرس', 'مانده اول دوره', 'یادداشت'];
const PARTY_TYPE_IMPORT_MAP = {
  'مشتری': 'customer', customer: 'customer',
  'تأمین‌کننده': 'supplier', 'تامین‌کننده': 'supplier', 'تامین کننده': 'supplier', supplier: 'supplier',
  'کارمند': 'employee', employee: 'employee',
  'سهامدار': 'shareholder', shareholder: 'shareholder',
  'سایر': 'other', other: 'other',
};
function firstValue(row, keys) {
  for (const key of keys) {
    if (row[key] !== undefined && row[key] !== null && String(row[key]).trim() !== '') return row[key];
  }
  return '';
}
function normalizePartyType(value) {
  const text = String(value || '').trim();
  return PARTY_TYPE_IMPORT_MAP[text] || PARTY_TYPE_IMPORT_MAP[text.toLowerCase()] || 'customer';
}
function normalizePartyImportRows(rows = []) {
  return rows.map((row) => ({
    party_type: normalizePartyType(firstValue(row, ['نوع شخص', 'party_type', 'type'])),
    display_name: String(firstValue(row, ['نام', 'نام شخص', 'display_name', 'name', 'customer_name']) || '').trim(),
    phone: String(firstValue(row, ['تلفن', 'موبایل', 'phone', 'mobile']) || '').trim(),
    economic_code: String(firstValue(row, ['کد اقتصادی', 'کد اقتصادي', 'economic_code', 'economicCode']) || '').trim(),
    registration_number: String(firstValue(row, ['شماره ثبت', 'registration_number', 'registrationNumber', 'register_no']) || '').trim(),
    national_id: String(firstValue(row, ['شناسه ملی', 'شناسه ملي', 'national_id', 'nationalId']) || '').trim(),
    postal_code: String(firstValue(row, ['کد پستی', 'کد پستي', 'postal_code', 'postalCode', 'zip']) || '').trim(),
    address: String(firstValue(row, ['آدرس', 'address']) || '').trim(),
    opening_balance: Number(firstValue(row, ['مانده اول دوره', 'opening_balance', 'balance']) || 0),
    notes: String(firstValue(row, ['یادداشت', 'توضیحات', 'notes']) || '').trim(),
  })).filter((row) => row.display_name);
}
function downloadPartyImportTemplate() {
  const sampleRows = [
    ['مشتری', 'شرکت نمونه پارسیان', '09120000000', '14009489849', '13452', '14009467259', '75169-13817', 'تهران، خیابان نمونه', 0, 'مشتری انتقالی از سیستم قبلی'],
    ['تأمین‌کننده', 'تأمین قطعات آریا', '02100000000', '11000000000', '2451', '10100000000', '81500-00000', 'اصفهان', 15000000, 'مانده اول دوره بستانکاری/بدهکاری با علامت عددی ثبت شود'],
  ];
  const ws = XLSX.utils.aoa_to_sheet([PARTY_IMPORT_HEADERS, ...sampleRows]);
  ws['!cols'] = [{ wch: 16 }, { wch: 28 }, { wch: 18 }, { wch: 18 }, { wch: 16 }, { wch: 18 }, { wch: 16 }, { wch: 42 }, { wch: 18 }, { wch: 42 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'parties');
  XLSX.writeFile(wb, 'finance_parties_import_template.xlsx');
}

function PartyImportModal({ busy, onClose, onSubmit }) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState('');
  function handleFile(event) {
    const file = event.target.files?.[0];
    if (!file) return;
    setError('');
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target.result);
        const wb = XLSX.read(data, { type: 'array' });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const jsonRows = XLSX.utils.sheet_to_json(sheet, { defval: '' });
        const normalized = normalizePartyImportRows(jsonRows);
        if (normalized.length === 0) throw new Error('هیچ ردیف معتبری در فایل پیدا نشد. ستون «نام» الزامی است.');
        setRows(normalized);
      } catch (err) {
        setRows([]);
        setError(getFriendlyErrorMessage(err, 'خطا در خواندن فایل اکسل'));
      }
    };
    reader.readAsArrayBuffer(file);
  }
  return <FinanceModal title="ورود گروهی اشخاص از Excel" onClose={onClose}>
    <div className="party-import-modal">
      <div className="finance-note">برای انتقال مشتریان از سیستم دیگر، فایل Excel را با قالب نمونه پر کنید. ستون‌های ضروری: نوع شخص، نام، تلفن؛ برای فاکتور رسمی ستون‌های کد اقتصادی، شماره ثبت، شناسه ملی و کد پستی را هم کامل کنید.</div>
      <div className="import-tools party-import-tools"><button type="button" onClick={downloadPartyImportTemplate}>دانلود قالب Excel نمونه</button><a className="template-link" href="/templates/finance_parties_import_template.xlsx" download>دانلود فایل نمونه آماده</a><input type="file" accept=".xlsx,.xls,.csv" onChange={handleFile} /></div>
      {error && <div className="accounting-message error">{error}</div>}
      {rows.length > 0 && <><div className="finance-note success">{rows.length} ردیف معتبر آماده ثبت است.</div><div className="table-scroll limited-list"><table className="finance-table compact"><thead><tr><th>نوع</th><th>نام</th><th>تلفن</th><th>کد اقتصادی</th><th>شماره ثبت</th><th>شناسه ملی</th><th>کد پستی</th><th>مانده اول دوره</th><th>یادداشت</th></tr></thead><tbody>{rows.slice(0, 30).map((row, i) => <tr key={i}><td>{partyTypeLabel(row.party_type, 'fa')}</td><td>{row.display_name}</td><td dir="ltr">{row.phone || '—'}</td><td dir="ltr">{row.economic_code || '—'}</td><td dir="ltr">{row.registration_number || '—'}</td><td dir="ltr">{row.national_id || '—'}</td><td dir="ltr">{row.postal_code || '—'}</td><td>{formatMoney(row.opening_balance, 'fa')}</td><td>{row.notes || '—'}</td></tr>)}</tbody></table></div></>}
      <div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button disabled={busy || rows.length === 0} onClick={() => onSubmit(rows)}>{busy ? 'در حال ثبت...' : `ثبت ${rows.length} شخص`}</button></div>
    </div>
  </FinanceModal>;
}

function PartyModal({ initial, busy, onClose, onSubmit, onDelete }) {
  const [form, setForm] = useState({ party_type: initial?.party_type || 'customer', display_name: initial?.display_name || '', phone: initial?.phone || '', economic_code: initial?.economic_code || '', registration_number: initial?.registration_number || '', national_id: initial?.national_id || '', postal_code: initial?.postal_code || '', address: initial?.address || '', opening_balance: initial?.opening_balance || 0, notes: initial?.notes || '' });
  return <FinanceModal title={initial ? `ویرایش شخص: ${initial.display_name}` : 'ثبت شخص جدید'} onClose={onClose}><div className="finance-form-grid"><label className="finance-field"><span>نوع شخص</span><select value={form.party_type} onChange={(e)=>setForm({...form,party_type:e.target.value})}><option value="customer">مشتری</option><option value="supplier">تأمین‌کننده</option><option value="employee">کارمند</option><option value="shareholder">سهامدار</option><option value="other">سایر</option></select></label><label className="finance-field"><span>نام</span><input value={form.display_name} onChange={(e)=>setForm({...form,display_name:e.target.value})} required/></label><label className="finance-field"><span>تلفن</span><input value={form.phone} onChange={(e)=>setForm({...form,phone:e.target.value})}/></label><label className="finance-field"><span>کد اقتصادی</span><input dir="ltr" value={form.economic_code} onChange={(e)=>setForm({...form,economic_code:e.target.value})}/></label><label className="finance-field"><span>شماره ثبت</span><input dir="ltr" value={form.registration_number} onChange={(e)=>setForm({...form,registration_number:e.target.value})}/></label><label className="finance-field"><span>شناسه ملی</span><input dir="ltr" value={form.national_id} onChange={(e)=>setForm({...form,national_id:e.target.value})}/></label><label className="finance-field"><span>کد پستی</span><input dir="ltr" value={form.postal_code} onChange={(e)=>setForm({...form,postal_code:e.target.value})}/></label><label className="finance-field"><span>مانده اول دوره</span><input type="number" value={form.opening_balance} onChange={(e)=>setForm({...form,opening_balance:e.target.value})}/></label><label className="finance-field full"><span>آدرس</span><textarea value={form.address} onChange={(e)=>setForm({...form,address:e.target.value})}/></label><label className="finance-field full"><span>یادداشت</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-note warning">حذف شخص به صورت امن انجام می‌شود و برای حفظ سوابق مالی، رکورد غیرفعال/مخفی می‌شود.</div><div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button>{initial && <button type="button" className="danger-btn" disabled={busy} onClick={()=>onDelete?.(initial)}>حذف شخص</button>}<button disabled={busy || !form.display_name.trim()} onClick={()=>onSubmit(form)}>{initial ? 'ذخیره ویرایش' : 'ثبت شخص'}</button></div></FinanceModal>;
}

function PartyDeleteModal({ party, busy, onClose, onConfirm }) {
  const [reason, setReason] = useState('حذف/غیرفعال‌سازی شخص از لیست اشخاص مالی');
  return <FinanceModal title="تأیید حذف شخص مالی" onClose={onClose}><div className="confirm-finance party-delete-confirm"><p>آیا مطمئن هستید شخص «{party?.display_name}» از لیست اشخاص مالی حذف/غیرفعال شود؟</p><p className="muted">برای حفظ سوابق فاکتور، پرداخت و صورت‌حساب، حذف به صورت امن انجام می‌شود و اطلاعات از لیست فعال مخفی می‌شود.</p><textarea value={reason} onChange={(e)=>setReason(e.target.value)} placeholder="دلیل حذف..." autoFocus /><div className="finance-form-actions"><button type="button" onClick={onClose}>انصراف</button><button className="danger-btn" disabled={busy || !reason.trim()} onClick={()=>onConfirm(reason)}>بله، حذف/غیرفعال شود</button></div></div></FinanceModal>;
}


function OrderCostModal({ order, busy, onClose, onSubmit }) {
  const [form, setForm] = useState({ related_order_id: order?.order_id || order?.id || '', cost_type: 'other', amount: 0, notes: '' });
  return <FinanceModal title={`ثبت هزینه سفارش ${order?.order_code || ''}`} onClose={onClose}><div className="finance-form-grid"><label className="finance-field"><span>سفارش</span><input readOnly value={`${order?.order_code || '—'} · ${order?.company_name || order?.title_fa || ''}`}/></label><label className="finance-field"><span>نوع هزینه</span><select value={form.cost_type} onChange={(e)=>setForm({...form,cost_type:e.target.value})}><option value="material">متریال</option><option value="labor">دستمزد</option><option value="overhead">سربار</option><option value="purchase">خرید</option><option value="rnd">R&D</option><option value="warehouse">انبار</option><option value="shipping">حمل</option><option value="other">سایر</option></select></label><label className="finance-field"><span>مبلغ ریال</span><MoneyInput value={form.amount} onChange={(value)=>setForm({...form,amount:value})}/></label><label className="finance-field full"><span>شرح</span><textarea value={form.notes} onChange={(e)=>setForm({...form,notes:e.target.value})}/></label></div><div className="finance-form-actions"><button onClick={onClose}>انصراف</button><button disabled={busy || Number(form.amount)<=0} onClick={()=>onSubmit(form)}>ثبت هزینه سفارش</button></div></FinanceModal>;
}

function modalTitle(type) {
  return ({ document: 'فاکتور / سند مالی جدید', orderInvoice: 'ساخت فاکتور از سفارش', payment: 'ثبت دریافت / پرداخت', check: 'ثبت چک', referral: 'ارجاع مالی' }[type] || 'فرم مالی');
}

function exportDocuments(docs, lang) {
  const headers = ['شماره', 'تاریخ', 'نوع', 'وضعیت', 'شخص', 'سفارش', 'مبلغ', 'پرداخت', 'مانده'];
  const rows = docs.map((d) => [d.doc_number, formatDate(d.issue_date, lang), docLabel(d.document_type, lang), STATUS_LABELS[d.status]?.[lang] || d.status, d.party_name, d.order_code, d.total_amount, d.paid_amount, d.balance_amount]);
  downloadExcelHtml(`finance-documents-${new Date().toISOString().slice(0, 10)}.xls`, headers, rows, 'گزارش اسناد مالی');
}
function exportBalances(parties, filter, lang) {
  const rows = parties.filter((p) => filter === 'all' || (filter === 'debtors' && Number(p.balance) > 0) || (filter === 'creditors' && Number(p.balance) < 0) || (filter === 'settled' && Number(p.balance) === 0));
  downloadExcelHtml(`party-balances-${new Date().toISOString().slice(0, 10)}.xls`, ['شخص', 'نوع', 'مانده'], rows.map((p) => [p.display_name, partyTypeLabel(p.party_type, lang), p.balance]), 'گزارش بدهکاران و بستانکاران');
}
function printSimpleDocument(d, lang) {
  openOfficialFinancePrint({
    title: `${docLabel(d.document_type, lang)} ${d.doc_number}`,
    reportLabel: docLabel(d.document_type, lang),
    subtitle: 'بوشهر، بهمنی، خلیج فارس، پردیس فناوری',
    orientation: 'landscape',
    layout: 'invoice',
    meta: { number: d.doc_number, date: formatDate(d.issue_date, lang) },
    body: `<div class="section-label">خلاصه سند</div><section class="box-row"><div class="box-grid four"><div class="field"><b>شماره:</b><br><span dir="ltr">${htmlSafe(d.doc_number)}</span></div><div class="field"><b>شخص:</b> ${htmlSafe(d.party_name || '—')}</div><div class="field"><b>سفارش:</b> ${htmlSafe(d.order_code || '—')}</div><div class="field"><b>وضعیت:</b> ${STATUS_LABELS[d.status]?.[lang] || d.status}</div></div></section><section class="statement-summary"><div><span>جمع فاکتور</span><strong class="money">${formatInvoiceRialNumber(d.total_amount, true)}</strong></div><div><span>پرداخت‌شده</span><strong class="money">${formatInvoiceRialNumber(d.paid_amount, true)}</strong></div><div><span>مانده</span><strong class="money">${formatInvoiceRialNumber(d.balance_amount, true)}</strong></div><div><span>قابل پرداخت</span><strong class="money">${formatInvoiceRialNumber(d.total_amount, true)}</strong></div></section><section class="signatures"><span>امضاء فروشنده</span><span>امضاء مالی</span><span>مهر شرکت</span></section>`,
  });
}
function htmlSafe(value) {
  return String(value ?? '').replace(/[&<>\"]/g, (ch) => {
    if (ch === '&') return '&amp;';
    if (ch === '<') return '&lt;';
    if (ch === '>') return '&gt;';
    return '&quot;';
  });
}

function statementMoneyHtml(value, currencyDisplay, { strong = false, withUnit = false } = {}) {
  const amount = formatStatementNumber(value, currencyDisplay, 'fa');
  const length = [...amount].length;
  const fitClass = length >= 18 ? 'fit-xxs' : length >= 14 ? 'fit-xs' : length >= 11 ? 'fit-sm' : 'fit-md';
  const valueTag = strong ? 'b' : 'span';
  const safeAmount = htmlSafe(amount).replaceAll('٬', '٬<wbr>');
  const unitHtml = withUnit ? `<small class="statement-money-unit">${statementCurrencyUnit(currencyDisplay)}</small>` : '';
  return `<span class="statement-money ${fitClass}"><${valueTag} class="statement-money-value" dir="ltr">${safeAmount}</${valueTag}>${unitHtml}</span>`;
}

function exportStatement(party, rows, lang, currencyDisplay = 'toman') {
  const headers = ['تاریخ', 'شماره', 'نوع', 'شرح', 'بدهکار', 'بستانکار', 'تشخیص', 'مانده'];
  const body = (rows || []).map((r) => [
    formatDate(r.entry_date, lang),
    r.ref_number || '—',
    entryTypeLabel(r.entry_type, lang),
    r.description || '—',
    Number(r.debit_amount || 0) ? formatStatementNumber(r.debit_amount, currencyDisplay, lang) : '0',
    Number(r.credit_amount || 0) ? formatStatementNumber(r.credit_amount, currencyDisplay, lang) : '0',
    Number(r.running_balance || 0) >= 0 ? 'بدهکار' : 'بستانکار',
    formatStatementNumber(Math.abs(Number(r.running_balance || 0)), currencyDisplay, lang),
  ]);
  body.push(['', '', '', '', '', '', 'واحد تمام مبالغ', statementCurrencyUnit(currencyDisplay)]);
  downloadExcelHtml(`party-statement-${new Date().toISOString().slice(0, 10)}.xls`, headers, body, `صورت‌حساب ${party?.display_name || ''}`);
}

function printStatement(party, rows, lang, currencyDisplay = 'toman') {
  const totalDebit = rows.reduce((sum, r) => sum + Number(r.debit_amount || 0), 0);
  const totalCredit = rows.reduce((sum, r) => sum + Number(r.credit_amount || 0), 0);
  const lastBalance = rows.length ? Number(rows[rows.length - 1].running_balance || 0) : Number(party.balance || 0);
  const unit = statementCurrencyUnit(currencyDisplay);
  const bodyRows = rows.map((r, index) => {
    const balance = Number(r.running_balance || 0);
    const desc = `${htmlSafe(r.description || entryTypeLabel(r.entry_type, lang))}${r.ref_number ? `<br><small>شماره سند: ${htmlSafe(r.ref_number)}</small>` : ''}`;
    return `<tr class="${index % 2 === 1 ? 'alt' : ''}"><td>${index + 1}</td><td class="statement-date">${formatDate(r.entry_date, lang)}</td><td class="desc">${desc}</td><td class="statement-money-cell">${statementMoneyHtml(r.debit_amount, currencyDisplay)}</td><td class="statement-money-cell">${statementMoneyHtml(r.credit_amount, currencyDisplay)}</td><td class="status-cell">${balance >= 0 ? 'بدهکار' : 'بستانکار'}</td><td class="statement-money-cell">${statementMoneyHtml(Math.abs(balance), currencyDisplay)}</td></tr>`;
  }).join('');

  openOfficialFinancePrint({
    title: `صورت‌حساب ${party.display_name}`,
    reportLabel: `گردش حساب شخص`,
    subtitle: 'بوشهر، بهمنی، خلیج فارس، پردیس فناوری',
    orientation: 'portrait',
    layout: 'statement',
    meta: { number: party.customer_code || party.party_id || '—', date: formatDate(new Date().toISOString().slice(0, 10), lang) },
    body: `
      <section class="box-row">
        <div class="box-grid four">
          <div class="field"><b>کد مشتری:</b> ${htmlSafe(party.customer_code || '—')}</div>
          <div class="field"><b>نام شخص:</b> ${htmlSafe(party.display_name || '—')}</div>
          <div class="field"><b>نوع شخص:</b> ${partyTypeLabel(party.party_type, lang)}</div>
          <div class="field"><b>تلفن:</b> ${htmlSafe(party.phone || '—')}</div>
          <div class="field"><b>شناسه ملی:</b> ${htmlSafe(party.national_id || '—')}</div>
          <div class="field"><b>کد اقتصادی:</b> ${htmlSafe(party.economic_code || '—')}</div>
          <div class="field"><b>شماره ثبت:</b> ${htmlSafe(party.registration_number || '—')}</div>
          <div class="field"><b>کد پستی:</b> ${htmlSafe(party.postal_code || '—')}</div>
        </div>
      </section>
      <table class="official-table statement-table">
        <colgroup><col class="col-row"><col class="col-date"><col class="col-description"><col class="col-debit"><col class="col-credit"><col class="col-status"><col class="col-balance"></colgroup>
        <thead><tr><th>ردیف</th><th>تاریخ</th><th>شرح / شماره سند</th><th>بدهکار</th><th>بستانکار</th><th>تشخیص</th><th>مانده</th></tr></thead>
        <tbody>${bodyRows || '<tr><td colspan="7">گردشی برای این شخص ثبت نشده است.</td></tr>'}</tbody>
        <tfoot><tr class="alt"><td colspan="3"><b>جمع و مانده نهایی</b></td><td class="statement-money-cell">${statementMoneyHtml(totalDebit, currencyDisplay, { strong: true, withUnit: true })}</td><td class="statement-money-cell">${statementMoneyHtml(totalCredit, currencyDisplay, { strong: true, withUnit: true })}</td><td><b>${lastBalance >= 0 ? 'بدهکار' : 'بستانکار'}</b></td><td class="statement-money-cell">${statementMoneyHtml(Math.abs(lastBalance), currencyDisplay, { strong: true, withUnit: true })}</td></tr></tfoot>
      </table>
      <div class="continued">${rows.length > 18 ? 'ادامه دارد ...' : ''}</div>
      <div class="notes-box"><b>مانده اول دوره:</b> ${formatStatementNumber(party.opening_balance || 0, currencyDisplay, lang)} ${unit}<br><b>جمع بدهکار:</b> ${formatStatementNumber(totalDebit, currencyDisplay, lang)} ${unit}<br><b>جمع بستانکار:</b> ${formatStatementNumber(totalCredit, currencyDisplay, lang)} ${unit}<br><b>مانده نهایی حساب:</b> ${formatStatementNumber(Math.abs(lastBalance), currencyDisplay, lang)} ${unit} ${lastBalance >= 0 ? 'بدهکار' : 'بستانکار'} است.<br><b>مانده به حروف:</b> ${numberToPersianWords(statementDisplayValue(Math.abs(lastBalance), currencyDisplay))} ${unit} ${lastBalance >= 0 ? 'بدهکار می‌باشد.' : 'بستانکار می‌باشد.'}</div>
      <section class="signatures"><span>امضاء حسابداری</span><span>امضاء تأییدکننده</span><span>مهر شرکت</span></section>
      <div class="statement-unit-final">واحد تمام مبالغ این صورت‌حساب: <b>${unit}</b></div>
    `,
  });
}
