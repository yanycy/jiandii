// 1.2.29 打包自检：智联投递按岗位智能选简历（动态选项）+ 既有能力回归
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
  ['core: 智能选简历 pickResumeForJob', core.includes('pickResumeForJob') && core.includes('RESUME_GENERIC_RE')],
  ['core: 简历选择弹窗处理 zhPickResumeIfNeeded', core.includes('zhPickResumeIfNeeded') && core.includes('a-attachment-select__item') && core.includes('a-attachment-select__action-btn__delivery')],
  ['core: 两处投递入口都接入选简历', (core.match(/zhPickResumeIfNeeded\(/g) || []).length >= 3],
  ['core: 简历选项动态读取（非写死名称）', core.includes('.a-attachment-select') && !core.includes('简历-黄选权-AI应用开发工程师.pdf')],
  ['core: 智联抓 JD / 会话开场白', core.includes('captureZhJds') && core.includes('sendZhGreeting')],
  ['core: 四平台投递分流', /job\.platform\s*===\s*["']zh["']/.test(core) && /job\.platform\s*===\s*["']nk["']/.test(core) && /job\.platform\s*===\s*["']lp["']/.test(core)],
  ['core: 四平台采集', core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('collectNowcoderCities') && core.includes('collectLiepinCities')],
  ['core: 评估/舆情/补全/开场白', core.includes('evalJob') && core.includes('checkCompanyReputation') && core.includes('fillPoolInfo') && core.includes('composeGreeting')],
  ['core: 猎聘新版卡片/面板', core.includes('job-card-pc-container') && core.includes('search-job-detail-card') && core.includes('sendLpGreeting')],
  ['main: pool:collect 四平台分发', mainJs.includes('collectNowcoderCities') && mainJs.includes('collectLiepinCities') && mainJs.includes('collectZhilianCities')],
  ['main: pool:apply 平台标签', mainJs.includes('PLAT_LABEL')],
  ['preload: pool 接口齐全', preload.includes('poolList') && preload.includes('poolCollect') && preload.includes('poolApply') && preload.includes('poolRemove')],
  ['html: 自定义确认弹窗 + 四平台筛选', html.includes('id="confirmModal"') && html.includes('id="poolPlat"') && /<option value="nk">/.test(html) && /<option value="lp">/.test(html)],
  ['renderer: uiConfirm / 确认弹窗内容', appJs.includes('function uiConfirm') && appJs.includes('function applyConfirmHtml') && appJs.includes('ac-list')],
  ['renderer: 平台标签四平台', appJs.includes('PLAT_SHORT') && appJs.includes('nkType') && appJs.includes('lpType')],
  ['css: 确认弹窗样式', css.includes('.cmbox') && css.includes('.ac-list') && css.includes('.ac-note')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [name, ok] of checks) {
  console.log((ok ? 'OK  ' : 'MISS'), name);
  if (!ok) bad++;
}
console.log(`\n${checks.length - bad}/${checks.length} 通过`);
process.exit(bad ? 1 : 0);
