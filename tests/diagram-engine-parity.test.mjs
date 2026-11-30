import { readFileSync } from 'fs';
import assert from 'assert';

/* دو کپی موتور نقشه (اتوماسیون + افزونهٔ وردپرس) باید بایت‌به‌بایت یکسان باشند.
   فقط از src/modules/calculator/transformerDiagramEngine.js تغییر بده و بلوک را در افزونه sync کن. */
const auto = readFileSync(new URL('../src/modules/calculator/transformerDiagramEngine.js', import.meta.url), 'utf8');
const wp = readFileSync(new URL('../wordpress/aryaman-calculator-connector/assets/aryaman-report.js', import.meta.url), 'utf8');

function engineBlock(src) {
  const i = src.indexOf('const TransformerDiagram');
  assert.notEqual(i, -1, 'بلوک موتور نقشه پیدا نشد');
  const j = src.indexOf('})();', i);
  assert.notEqual(j, -1, 'انتهای بلوک موتور پیدا نشد');
  return src.slice(i, j + '})();'.length);
}

assert.equal(engineBlock(wp), engineBlock(auto), 'کپی موتور نقشهٔ افزونه با اتوماسیون هم‌خوان نیست — بلوک را sync کن');
console.log('OK diagram-engine-parity');
