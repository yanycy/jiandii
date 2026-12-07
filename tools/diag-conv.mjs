// 只读诊断：读当前打开会话的最后几条消息，确认「最后一条是谁说的」判定是否正确。
// 注意：READ_CONV_JS 会把消息区滚到底（顺带触发 BOSS 已读），是值守本身也会做的事。
import fs from 'node:fs';
import { CDP } from '../lib/cdp.mjs';

const src = fs.readFileSync(new URL('../lib/agent.mjs', import.meta.url), 'utf8');
const grab = name => {
  const m = src.match(new RegExp('const ' + name + ' = `([\\s\\S]*?)`;'));
  if (!m) throw new Error('not found: ' + name);
  return m[1];
};
const helpers = new Function('return `' + grab('PAGE_HELPERS') + '`;')();
const convJs = new Function('PAGE_HELPERS', 'return `' + grab('READ_CONV_JS') + '`;')(helpers);

const list = await (await fetch('http://127.0.0.1:9222/json/list')).json();
const page = list.filter(t => t.type === 'page' && /zhipin\.com\/web\/geek\/chat/.test(t.url))[0];
if (!page) { console.log('没找到 BOSS 聊天页'); process.exit(1); }

const cdp = new CDP(page.webSocketDebuggerUrl);
await cdp.connect(15000);
const r = await cdp.send('Runtime.evaluate', { expression: convJs, returnByValue: true, awaitPromise: true });
const txt = r && r.result && r.result.value;
const d = JSON.parse(txt);
console.log('selectedName', d.selectedName || '(空)');
console.log('topName     ', d.topName || '(空)');
console.log('msgTotal    ', d.diag && d.diag.msgTotal);
console.log('resumeAsk   ', JSON.stringify(d.resumeAsk || null).slice(0, 200));
console.log('job         ', JSON.stringify(d.job || {}).slice(0, 160));
console.log('--- 最后 8 条消息 ---');
for (const m of (d.msgs || []).slice(-8)) {
  console.log(String(m.role || '?').padEnd(5), String(m.kind).padEnd(6), 'mid=' + (m.mid || '-').slice(0, 24).padEnd(24), (m.text || '').slice(0, 50));
}
cdp.close();
