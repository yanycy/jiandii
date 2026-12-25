// 1.2.32 打包自检：待确认反问 / 删除试运行 / 对话学习更像人 / 未读·新招呼·简历卡片检测修复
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
  // 1) 需要你确认（反问）
  ['core: 需确认解析 + 队列', core.includes('parseConfirmReply') && core.includes('composeReplyEx') && core.includes('#确认') && core.includes('pendingLoad') && core.includes('pendingSave')],
  ['core: 待确认发送/忽略', core.includes('agentPendingSend') && core.includes('agentPendingDismiss') && core.includes('已按你的确认回复')],
  ['core: 值守遇到确认就入队不发', core.includes('需要你确认（') && core.includes('已放到「智能体 → 值守与设置 → 需要你确认」')],
  ['main/preload: 待确认 IPC', mainJs.includes("ipcMain.handle('agent:pendingSend'") && mainJs.includes("ipcMain.handle('agent:pendingDismiss'") && preload.includes('agentPendingSend') && preload.includes('agentPendingDismiss')],
  ['html: 需要你确认卡片', html.includes('id="aiPendingCard"') && html.includes('id="aiPendingList"') && html.includes('id="aiTabBadge"')],
  ['renderer: 待确认渲染与发送/忽略', appJs.includes('function renderAiPending') && appJs.includes('renderAiPending(st.pending') && appJs.includes('agentPendingSend(id, text)') && appJs.includes('pend-skip')],
  // 2) 删除试运行
  ['html: 试运行页签与区块已删除', !html.includes('aiTestSec') && !html.includes('aiTestInput') && !html.includes('aiBatchSend') && !html.includes('>试运行<')],
  ['renderer: 试运行相关代码已删除', !appJs.includes('aiTestSec') && !appJs.includes('agentBatchSend(') && !appJs.includes('aiTestRun')],
  // 3) 对话学习 + 更像人
  ['core: 对话样本与经验卡', core.includes('dialoguesLoad') && core.includes('recordDialogue') && core.includes('agentLearnNow') && core.includes('summarizeDialogues') && core.includes('learned.md')],
  ['core: 聊天后自动积累并触发总结', core.includes('recordDialogue({ t: Date.now(), name, job: jobLine(job), hr: last.text, reply })') && core.includes('maybeLearnSoon()')],
  ['core: 提示词加入像真人口吻与经验卡', core.includes('像真人说话') && core.includes('对话经验卡') && core.includes('要避免的 AI 腔')],
  ['main/preload: 学习 IPC', mainJs.includes("ipcMain.handle('agent:learnNow'") && preload.includes('agentLearnNow')],
  ['html/renderer: 对话学习卡片', html.includes('id="aiLearnCard"') && html.includes('id="aiLearnNow"') && appJs.includes('function renderAiLearn') && appJs.includes('agentLearnNow(true)')],
  ['css: 待确认/学习/角标样式', css.includes('.penditem') && css.includes('.ailearn') && css.includes('.tabbadge')],
  // 4) 未读 / 新招呼 / 简历卡片检测修复
  ['core: 页签识别读 .label-list 且带红点', core.includes('.label-list li') && core.includes('greetAlert') && core.includes('unreadAlert') && core.includes('tabBase')],
  ['core: 新招呼红点单独扫一轮并切回', core.includes('async function sweepNewGreets') && core.includes('「新招呼」页签有红点') && core.includes('greetNextAt')],
  ['core: 简历请求卡片按预览兜底识别', core.includes('CARD_PREVIEW_RE') && core.includes('我想要一份您的附件简历')],
  ['core: 同名会话按预览/时间对号', core.includes('preview:clean(((li.querySelector') && core.includes('同名会话（例如列表里有两个「李女士」）') && core.includes('openConv(cdp, name, conv)')],
  ['core: 卡片同意后即使判定失败也接选简历弹窗', core.includes('if (byCard) {') && core.includes('by: "card", picked: r2.picked')],
  ['core: 新招呼只回近两天的', core.includes('刚刚|今天|昨天|') && core.includes('.test(String(c.time || "").trim())')],
  // 回归
  ['core: 发简历弹窗智能选简历', core.includes('sendResumeWithPick') && core.includes('readChooser') && core.includes('choose-resume-dialog') && core.includes('pickResumeForJob')],
  ['core: 四平台采集/投递', core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities') && core.includes('applyPoolJobs')],
  ['core: 评估/舆情/开场白/智联选简历', core.includes('evalJob') && core.includes('checkCompanyReputation') && core.includes('composeGreeting') && core.includes('zhPickResumeIfNeeded')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [name, ok] of checks) {
  console.log((ok ? 'OK  ' : 'MISS'), name);
  if (!ok) bad++;
}
console.log(`\n${checks.length - bad}/${checks.length} 通过`);
process.exit(bad ? 1 : 0);
