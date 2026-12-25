// 1.2.30 打包自检：岗位池批量选择下拉 + 值守发简历按岗位智能选简历 / 修复弹窗阻塞输入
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
  ['core: 值守选简历弹窗 pick/send', core.includes('sendResumeWithPick') && core.includes('readChooser') && core.includes('choose-resume-dialog') && core.includes('resume-list li.list-item')],
  ['core: 复用智能选简历 pickResumeForJob', core.includes('pickResumeForJob') && core.includes('简历 已选「')],
  ['core: 发简历失败会关弹窗 closeChooser', core.includes('closeChooser') && core.includes('NO_RESUME_ITEM')],
  ['core: sendByInput 聚焦/输入重试兜底', core.includes('focusInput')],
  ['core: 简历发送确认含「点击查看附件」', core.includes('点击查看附件')],
  ['core: 卡片同意后若弹选简历窗也走选择', core.includes('选简历弹窗自动选择没成功')],
  ['core: 智联智能选简历仍在', core.includes('zhPickResumeIfNeeded') && core.includes('a-attachment-select__item')],
  ['core: 四平台采集/投递', core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities') && core.includes('applyPoolJobs')],
  ['core: 评估/舆情/开场白', core.includes('evalJob') && core.includes('checkCompanyReputation') && core.includes('composeGreeting')],
  ['main: pool:collect 四平台分发', mainJs.includes('collectNowcoderCities') && mainJs.includes('collectLiepinCities') && mainJs.includes('collectZhilianCities')],
  ['preload: pool 接口齐全', preload.includes('poolList') && preload.includes('poolCollect') && preload.includes('poolApply') && preload.includes('poolRemove')],
  ['html: 批量选择下拉 + 菜单项', html.includes('id="poolSelBtn"') && html.includes('id="poolSelMenu"') && html.includes('data-act="greet"') && html.includes('选择已生成开场白')],
  ['html: 批量行布局（筛选行/操作行）', html.includes('pbrow pbfilter') && html.includes('pbrow pbact')],
  ['html: 不再有旧的 poolSelAll 全选框', !html.includes('id="poolSelAll"')],
  ['renderer: 批量选择逻辑齐全', appJs.includes('applySelAction') && appJs.includes('updateSelMenu') && appJs.includes('hasGreeting') && appJs.includes('closeSelMenu')],
  ['renderer: 选择已生成开场白行为', appJs.includes("act === 'greet'") && appJs.includes('当前列表里还没有已生成开场白的岗位')],
  ['renderer: 列表行「开场白」标记', appJs.includes('ptag greet')],
  ['css: 批量选择下拉与工具栏样式', css.includes('.pselmenu') && css.includes('.pbrow') && css.includes('.psearch')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [name, ok] of checks) {
  console.log((ok ? 'OK  ' : 'MISS'), name);
  if (!ok) bad++;
}
console.log(`\n${checks.length - bad}/${checks.length} 通过`);
process.exit(bad ? 1 : 0);
