// 只读诊断：连上已开着的 Chrome，对 BOSS 消息页跑一遍 SCAN_JS，
// 打印页签识别结果和会话未读情况。不点击、不发送、不改页面状态。
import fs from 'node:fs';
import { CDP } from '../lib/cdp.mjs';

const src = fs.readFileSync(new URL('../lib/agent.mjs', import.meta.url), 'utf8');
const grab = name => {
  const m = src.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`;'));
  if (!m) throw new Error('not found: ' + name);
  return m[1];
};
const helpers = new Function('return `' + grab('PAGE_HELPERS') + '`;')();
const scanJs = new Function('PAGE_HELPERS', 'return `' + grab('SCAN_JS') + '`;')(helpers);

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.filter(t => t.type === 'page' && /zhipin\.com\/web\/geek\/chat/.test(t.url))[0];
if (!page) { console.log('没找到 BOSS 聊天页'); process.exit(1); }

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.connect(15000);
const r = await cdp.send('Runtime.evaluate', { expression: scanJs, returnByValue: true, awaitPromise: true });
const txt = r && r.result && r.result.value;
const data = JSON.parse(txt);
console.log('URL       ', data.url);
console.log('itemCount ', data.diag.itemCount);
console.log('tabName   ', data.diag.tabName || '(未识别)');
console.log('unreadTab ', data.diag.unreadTab);
console.log('未读会话数', data.convs.filter(c => c.unread > 0).length);
console.log('--- 前 8 条 ---');
for (const c of data.convs.slice(0, 8)) {
  console.log(
    String(c.unread).padStart(2),
    (c.name || '').padEnd(10),
    (c.time || '').padEnd(8),
    'badge=' + JSON.stringify(c.badge || ''),
    (c.preview || '').slice(0, 40)
  );
}
console.log('--- 当前打开的会话 ---');
const sel = data.convs.filter(c => /selected/.test(JSON.stringify(c))).map(c => c.name);
console.log(sel.length ? sel.join('、') : '(SCAN 不返回选中态，下面用 READ_CONV 复核)');
cdp.close();
