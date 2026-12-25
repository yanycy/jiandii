// 1.2.31 打包自检：修复值守按钮未绑定（aiGreetChars 缺失导致 aiBind 抛错）+ 既有能力回归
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
  ['renderer: aiGreetChars 绑定已加保护', appJs.includes("if ($('aiGreetChars')) {") && !appJs.includes("\n  $('aiGreetChars').onchange")],
  ['renderer: 保存设置不再直接取 aiGreetChars.value', appJs.includes("$('aiGreetChars') ? (Number($('aiGreetChars').value) || 110) : undefined")],
  ['renderer: aiInit 出错不再静默吞掉', appJs.includes('界面绑定出错') && appJs.includes('try { aiBind(); } catch (e)')],
  ['renderer: aiStart 绑定在页面中存在且不再被前置异常阻断', appJs.includes("$('aiStart').onclick = async () => {") && appJs.includes("$('aiScan').onclick = async () => {")],
  ['renderer: 历史任务城市失效提示改为安全写法', appJs.includes("setNote('cityNote', `城市「${bad || t.city}」不可用，请重选`, true)")],
  ['html: 页面确实没有 aiGreetChars 元素（保护逻辑生效的原因）', !html.includes('id="aiGreetChars"')],
  ['core: 值守选简历弹窗逻辑仍在', core.includes('sendResumeWithPick') && core.includes('readChooser') && core.includes('choose-resume-dialog')],
  ['core: 智能选简历 pickResumeForJob', core.includes('pickResumeForJob')],
  ['core: sendByInput 聚焦/输入重试', core.includes('focusInput')],
  ['core: 智联智能选简历仍在', core.includes('zhPickResumeIfNeeded')],
  ['core: 四平台采集/投递', core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities') && core.includes('applyPoolJobs')],
  ['main: pool:collect 四平台分发', mainJs.includes('collectNowcoderCities') && mainJs.includes('collectLiepinCities') && mainJs.includes('collectZhilianCities')],
  ['preload: agentStart / pool 接口齐全', preload.includes("ipcRenderer.invoke('agent:start')") && preload.includes('poolApply')],
  ['html: 批量选择下拉 + 菜单项', html.includes('id="poolSelBtn"') && html.includes('data-act="greet"') && html.includes('选择已生成开场白')],
  ['renderer: 批量选择逻辑', appJs.includes('applySelAction') && appJs.includes('hasGreeting')],
  ['css: 批量选择下拉与工具栏样式', css.includes('.pselmenu') && css.includes('.pbrow')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [name, ok] of checks) {
  console.log((ok ? 'OK  ' : 'MISS'), name);
  if (!ok) bad++;
}
console.log(`\n${checks.length - bad}/${checks.length} 通过`);
process.exit(bad ? 1 : 0);
