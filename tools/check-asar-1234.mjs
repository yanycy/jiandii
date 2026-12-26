// 1.2.34 打包自检：需要你确认 —— 本人写回复思路，AI 生成具体回复并发送
import * as asar from '@electron/asar';
import fs from 'node:fs';

const p = 'dist/installer/win-unpacked/resources/app.asar';
const ver = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const dec = raw => raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const get = n => dec(asar.extractFile(p, n).toString('utf8'));
const core = get('core.cjs');
const mainJs = get('main.js');
const preload = get('preload.js');
const html = get('renderer/index.html');
const appJs = get('renderer/app.js');
const css = get('renderer/style.css');
const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString());

const checks = [
  [`版本 ${ver}`, pkg.version === ver],
  ['core: composeReplyFromIdea（严格照本人思路组织语言）', core.includes('async function composeReplyFromIdea') && core.includes('本人的回复思路') && core.includes('不改条件、不加本人没说的承诺')],
  ['core: agentPendingReply（先生成再发送）', core.includes('async function agentPendingReply') && core.includes('composeReplyFromIdea({') && core.includes('sendByInput(cdp, body)')],
  ['core: 生成后走发送校验/记录/学习', core.includes('reply: body, custom: true') && core.includes('maybeLearnSoon()') && core.includes('pendingSave(pendingLoad().filter((x) => x.id !== id))')],
  ['core: 旧 pendingSend 保留兼容', core.includes('agentPendingSend')],
  ['main/preload: pendingReply IPC', mainJs.includes("ipcMain.handle('agent:pendingReply'") && preload.includes('agentPendingReply') && core.includes('pendingReply: agentPendingReply')],
  ['renderer: 思路输入框 + AI 参考 + 按钮', appJs.includes('class="pendidea"') && appJs.includes('class="penddraft"') && appJs.includes('AI 参考：') && appJs.includes('按思路生成并发送')],
  ['renderer: 点击调用 agentPendingReply 并提示生成的回复', appJs.includes('bridge.agentPendingReply(id, idea)') && appJs.includes('先写下你的回复思路') && appJs.includes('已发送给「')],
  ['html: 待确认卡片容器仍在', html.includes('id="aiPendingCard"') && html.includes('id="aiPendingList"')],
  ['css: 思路框与 AI 参考样式', css.includes('.pendidea{') && css.includes('.penddraft{')],
  // 回归
  ['core: 反问确认/解析仍在', core.includes('parseConfirmReply') && core.includes('composeReplyEx') && core.includes('pendingSave')],
  ['core: 对话学习仍在', core.includes('summarizeDialogues') && core.includes('learned.md')],
  ['core: 选简历弹窗修复仍在', core.includes('async function waitChooser') && core.includes('async function countResumeSent') && core.includes('pickResumeForJob')],
  ['core: 岗位池与四平台仍在', core.includes('applyPoolJobs') && core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities')],
  ['core: 无博查 Key 明文', !core.includes('sk-fefc5947')],
];

let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? 'OK   ' : 'MISS ') + name); if (!ok) fail++; }
console.log(`\n${checks.length - fail}/${checks.length} 通过`);
process.exit(fail ? 1 : 0);
