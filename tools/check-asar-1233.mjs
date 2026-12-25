// 1.2.33 打包自检：选简历弹窗延迟出现 + 失败不发假回复 + 遗留弹窗兜底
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
const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString());

const checks = [
  [`版本 ${ver}`, pkg.version === ver],
  ['core: waitChooser 等延迟弹窗', core.includes('async function waitChooser') && core.includes('waitChooser(cdp, 9e3)')],
  ['core: 以「会话里真的多了已发送消息」判成功', core.includes('RESUME_DONE_JS') && core.includes('async function countResumeSent') && core.includes('sentNow > sentBefore')],
  ['core: 失败不再退回普通文字回复', core.includes('本轮不再发普通文字回复') && core.includes('if (!repliedBefore(askKey)) {')],
  ['core: 遗留选简历弹窗先处理', core.includes('发现选简历弹窗还开着') && core.includes('|chooser`')],
  ['core: 选不上保留弹窗供下轮重试', core.includes('if (!selected) return { ok: false, why: \"SELECT_FAILED\" }') && core.includes('if (!gone) return { ok: false, why: \"SEND_NOT_CONFIRMED\" }')],
  ['core: 智能选简历仍在（不写死名称/数量）', core.includes('pickResumeForJob') && core.includes('sendResumeWithPick') && core.includes('要发出去的那份简历')],
  ['core: 选简历弹窗识别与发送', core.includes('.choose-resume-dialog') && core.includes('.resume-list li.list-item') && core.includes('btn-confirm')],
  ['core: 发简历按钮也等弹窗', core.includes('await waitChooser(cdp, 9e3);') && core.includes('sendResumeByButton')],
  // 回归
  ['core: 值守反问确认仍在', core.includes('parseConfirmReply') && core.includes('composeReplyEx') && core.includes('pendingSave')],
  ['core: 对话学习仍在', core.includes('summarizeDialogues') && core.includes('learned.md') && core.includes('recordDialogue')],
  ['core: 未读/新招呼/卡片识别仍在', core.includes('.label-list li') && core.includes('greetAlert') && core.includes('CARD_PREVIEW_RE')],
  ['core: 岗位池与多平台投递仍在', core.includes('applyPoolJobs') && core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities')],
  ['core: 无博查 Key 明文', !core.includes('sk-fefc5947')],
  ['main/preload: 值守与岗位池 IPC 仍在', mainJs.includes("ipcMain.handle('agent:pendingSend'") && preload.includes('poolApply') && preload.includes('agentPendingSend')],
  ['renderer: 待确认/学习/岗位池界面仍在', html.includes('id="aiPendingCard"') && html.includes('id="poolSelBtn"') && appJs.includes('renderAiPending') && appJs.includes('uiConfirm')],
];

let fail = 0;
for (const [name, ok] of checks) { console.log((ok ? 'OK   ' : 'MISS ') + name); if (!ok) fail++; }
console.log(`\n${checks.length - fail}/${checks.length} 通过`);
process.exit(fail ? 1 : 0);
