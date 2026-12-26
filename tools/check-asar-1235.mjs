// 1.2.35 打包自检：长期记忆 + 最近回复纠正入口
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
  ['core: 记忆/纠正数据文件路径', core.includes('memory.json') && core.includes('corrections.json')],
  ['core: 记忆读写与去重', core.includes('function memoryLoad') && core.includes('function memoryAdd') && core.includes('function memoryRemove')],
  ['core: 自动提炼长期记忆', core.includes('async function summarizeMemories') && core.includes(', "learned", "dialogue")')],
  ['core: 学习总结顺带提炼记忆', core.includes('summarizeMemories(fresh, all)') && core.includes('长期记忆：从对话新增')],
  ['core: 系统提示词注入长期记忆与纠正', core.includes('【长期记忆') && core.includes('【回复纠正') && core.includes('错误回法') && core.includes('正确回法')],
  ['core: 纠正保存（记录+记忆+可选补发）', core.includes('async function agentCorrectReply') && core.includes('memoryAdd(rec.note') && core.includes('recordDialogue({ t: Date.now(), name: rec.name')],
  ['core: 最近回复/记忆接口', core.includes('function agentRecentReplies') && core.includes('function agentMemoryList') && core.includes('function agentMemoryAdd') && core.includes('function agentMemoryDel')],
  ['core: agentState 带 memory/corrections', core.includes('memory: memoryLoad()') && core.includes('corrections: correctionsLoad()')],
  ['main/preload: 记忆与纠正 IPC', mainJs.includes("ipcMain.handle('agent:memoryList'") && mainJs.includes("ipcMain.handle('agent:memoryAdd'") && mainJs.includes("ipcMain.handle('agent:memoryDel'") && mainJs.includes("ipcMain.handle('agent:recentReplies'") && mainJs.includes("ipcMain.handle('agent:correctReply'") && preload.includes('agentCorrectReply') && preload.includes('agentRecentReplies')],
  ['auto-apply: agentApi 透传', core.includes('correctReply: agentCorrectReply') && core.includes('recentReplies: agentRecentReplies')],
  ['html: 长期记忆与最近回复卡片', html.includes('id="aiMemoryCard"') && html.includes('id="aiMemoryList"') && html.includes('id="aiRecentCard"') && html.includes('id="aiRecentList"')],
  ['renderer: 记忆渲染/添加/删除', appJs.includes('function renderAiMemory') && appJs.includes('bridge.agentMemoryAdd(t)') && appJs.includes('bridge.agentMemoryDel(id)')],
  ['renderer: 最近回复渲染与纠正保存', appJs.includes('function renderAiRecent') && appJs.includes('bridge.agentCorrectReply({ name: it.name') && appJs.includes('同时把更正后的回复发给 HR')],
  ['css: 记忆与纠正样式', css.includes('.memitem{') && css.includes('.recitem{') && css.includes('.recedit{')],
  // 回归
  ['core: 待确认按思路生成仍在', core.includes('composeReplyFromIdea') && core.includes('async function agentPendingReply')],
  ['core: 选简历弹窗修复仍在', core.includes('async function waitChooser') && core.includes('async function countResumeSent') && core.includes('pickResumeForJob')],
  ['core: 岗位池与四平台仍在', core.includes('applyPoolJobs') && core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities')],
  ['core: 无博查 Key 明文', !core.includes('sk-fefc5947')],
];

let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? 'OK   ' : 'MISS ') + name); if (!ok) fail++; }
console.log(`\n${checks.length - fail}/${checks.length} 通过`);
process.exit(fail ? 1 : 0);
