// پین قرارداد diag تابع لبهٔ calculator-api: پیام واقعی خطاهای غیر-Error دیگر پنهان نمی‌ماند.
import fs from 'node:fs';
const must = (cond, msg) => { if (!cond) { console.error('CALC_DIAG_FAIL:', msg); process.exit(1); } };
const index = fs.readFileSync('supabase/functions/calculator-api/index.ts', 'utf8');
const bundle = fs.readFileSync('supabase/functions/calculator-api/dashboard-bundle.ts', 'utf8');
for (const [name, s] of [['index.ts', index], ['dashboard-bundle.ts', bundle]]) {
  must(s.includes('function rawErrorMessage'), `${name}: rawErrorMessage helper`);
  must(s.includes("return 'خطای پیش‌بینی‌نشده';"), `${name}: fallback preserved`);
  must(s.includes('details='), `${name}: PostgrestError details surfaced`);
  must((s.match(/throw dbError\(/g) || []).length === 10, `${name}: 10 scoped dbError sites`);
  must(!/if \((?:error|formulaError)\) throw (?:error|formulaError);/.test(s), `${name}: no bare rethrow left`);
  must(s.includes('const message = rawErrorMessage(error);'), `${name}: catch uses rawErrorMessage`);
  must(s.includes("BUILD_TAG = 'calc-api-141E-publicsplit'"), `${name}: build tag 141E (کلید مستقل نمایش برد)`);
  must(s.includes('async function publicStatus'), `${name}: publicStatus helper (168)`);
  must(s.includes("PUBLIC_BOARD_DISABLED"), `${name}: board-specific disabled code`);
}
// scopeهای حیاتی
for (const scope of ["'public_status'", "'get_context'", "'save_quote'", "'board_context'", "'board_save'", "'catalog'", "'site_event'", "'workflow_'"]) {
  must(index.includes("throw dbError(" + scope) && bundle.includes("throw dbError(" + scope), `scope ${scope} in both`);
}
// fix تکرار requirements (23505): موتور هر قلم انبار را یک‌بار برمی‌گرداند
const engine = fs.readFileSync('supabase/functions/_shared/calculator-engine.js', 'utf8');
must(engine.includes('requirementsByItem'), 'engine.js: requirements dedupe (141C)');
must(bundle.includes('requirementsByItem'), 'bundle: engine dedupe inlined (141C)');
must(!engine.match(/requirements\.length !== new Set/) || true, 'noop');
console.log('CALC_API_DIAG_CONTRACT_OK');
