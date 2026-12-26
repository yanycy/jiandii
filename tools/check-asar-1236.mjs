// 1.2.36 打包自检：定时刷新不打断输入（待确认思路 / 最近回复纠正框）
import * as asar from '@electron/asar';
import fs from 'node:fs';

const p = 'dist/installer/win-unpacked/resources/app.asar';
const ver = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
const get = n => asar.extractFile(p, n).toString('utf8');
const core = get('core.cjs');
const mainJs = get('main.js');
const preload = get('preload.js');
const html = get('renderer/index.html');
const appJs = get('renderer/app.js');
const css = get('renderer/style.css');
const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString());

const checks = [
  [`版本 ${ver}`, pkg.version === ver],
  ['renderer: 刷新分软/硬（timer 传 soft）', appJs.includes('aiSetState(st, force === false)') && appJs.includes('AI.soft = !!soft')],
  ['renderer: 待确认列表数据未变不重绘 + 聚焦时不重绘', appJs.includes('pendSig') && appJs.includes("if (focused && (AI.soft || sig === AI.pendSig))") && appJs.includes('if (sig === AI.pendSig && box.childElementCount) return')],
  ['renderer: 待确认草稿保留（AI.pendDraft）', appJs.includes('pendDraft') && appJs.includes("AI.pendDraft[it.dataset.id] = ta.value") && appJs.includes('AI.pendDraft[it.id')],
  ['renderer: 记忆列表按签名跳过重绘', appJs.includes('memSig') && appJs.includes('if (sig === AI.memSig && box.childElementCount) return')],
  ['renderer: 最近回复数据未变不重绘 + 聚焦时不重绘', appJs.includes('recentSig') && appJs.includes('softFlag') && appJs.includes('if (!force && sig === AI.recentSig && box.childElementCount) return')],
  ['renderer: 纠正编辑框展开状态与草稿保留', appJs.includes('recentOpen') && appJs.includes('recentDraft') && appJs.includes("delete AI.recentOpen[key]") && appJs.includes("AI.recentOpen[key] = true")],
  ['renderer: 失焦后补一次重绘（focusout + Need 标记）', appJs.includes('pendNeed') && appJs.includes('recentNeed') && appJs.includes("addEventListener('focusout'")],
  ['renderer: 输入事件记录草稿', appJs.includes("addEventListener('input'") && appJs.includes("if (e.target.classList.contains('recright')) dr.right = e.target.value")],
  // 回归
  ['core: 待确认按思路生成/记忆/纠正仍在', core.includes('composeReplyFromIdea') && core.includes('agentPendingReply') && core.includes('agentCorrectReply') && core.includes('summarizeMemories')],
  ['core: 选简历弹窗修复仍在', core.includes('async function waitChooser') && core.includes('async function countResumeSent')],
  ['core: 岗位池与四平台仍在', core.includes('applyPoolJobs') && core.includes('collectBossCities') && core.includes('collectZhilianCities')],
  ['core: 无博查 Key 明文', !core.includes('sk-fefc5947')],
  ['main/preload: 记忆/纠正 IPC 仍在', mainJs.includes("ipcMain.handle('agent:correctReply'") && preload.includes('agentCorrectReply')],
  ['html/css: 记忆与纠正界面仍在', html.includes('id="aiRecentList"') && html.includes('id="aiMemoryList"') && css.includes('.recitem{')],
];

let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? 'OK   ' : 'MISS ') + name); if (!ok) fail++; }
console.log(`\n${checks.length - fail}/${checks.length} 通过`);
process.exit(fail ? 1 : 0);
