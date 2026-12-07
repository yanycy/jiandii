// 离线校验：把 lib/agent.mjs 里的页面脚本模板（插值 PAGE_HELPERS 后）编译一遍，
// 确认没有语法错误再打包。只编译、不执行，不需要浏览器。
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../lib/agent.mjs', import.meta.url), 'utf8');

const grab = name => {
  const re = new RegExp('const ' + name + ' = `([\\s\\S]*?)`;');
  const m = src.match(re);
  if (!m) throw new Error('not found: ' + name);
  return m[1];
};

const helpers = grab('PAGE_HELPERS');
const targets = [
  'SCAN_JS', 'READ_CONV_JS',
  'BATCH_RESET_JS', 'BATCH_STEP_JS', 'BATCH_RESULT_JS',
  'INPUT_INFO_JS', 'RESUME_BTN_JS', 'RESUME_STATE_JS', 'DIAG_JS',
];
let bad = 0;
for (const name of targets) {
  let raw;
  try { raw = grab(name); } catch (e) { console.log('skip', name, e.message); continue; }
  let code;
  try {
    // 用模板字符串求值，才能正确处理源码里的 \\s、\\( 等转义
    code = new Function('PAGE_HELPERS', 'return `' + raw + '`;')(helpers);
  } catch (e) {
    bad++;
    console.log('ERR ' + name + ' (template) :: ' + e.message);
    continue;
  }
  try {
    new Function(code);              // 语法编译
    console.log('OK  ' + name);
  } catch (e) {
    bad++;
    console.log('ERR ' + name + ' :: ' + e.message);
  }
}
process.exit(bad ? 1 : 0);
