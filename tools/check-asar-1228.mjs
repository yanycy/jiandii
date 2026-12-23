// 1.2.28 打包自检：确认弹窗应用内化 + 牛客/猎聘接入岗位池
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
  ['core: 牛客采集/投递', core.includes('collectNowcoderCities') && core.includes('captureNkJds') && core.includes('nkApplyOne')],
  ['core: 猎聘采集/投递', core.includes('collectLiepinCities') && core.includes('captureLpJds') && core.includes('lpApplyOne')],
  ['core: 猎聘新版卡片解析 + 面板 JD', core.includes('job-card-pc-container') && core.includes('data-tlg-ext') && core.includes('search-job-detail-card')],
  ['core: 猎聘聊天窗发开场白 sendLpGreeting', core.includes('sendLpGreeting') && core.includes('im-ui-basic-send-btn')],
  ['core: 智联抓 JD / 会话开场白', core.includes('captureZhJds') && core.includes('sendZhGreeting')],
  ['core: 投递按平台分流（4 平台）', /job\.platform\s*===\s*["']zh["']/.test(core) && /job\.platform\s*===\s*["']nk["']/.test(core) && /job\.platform\s*===\s*["']lp["']/.test(core)],
  ['core: 已投历史早跳', core.includes('seenSet.has(job.id)')],
  ['core: 池平台字段/筛选', core.includes('byPlatform') && core.includes('filter.platform')],
  ['core: 评估/舆情/补全', core.includes('evalJob') && core.includes('checkCompanyReputation') && core.includes('fillPoolInfo')],
  ['main: pool:collect 四平台分发', mainJs.includes('collectNowcoderCities') && mainJs.includes('collectLiepinCities') && mainJs.includes('collectZhilianCities')],
  ['main: pool:apply 平台标签/浏览器', mainJs.includes('nk') && mainJs.includes('lp') && mainJs.includes("PLAT_LABEL")],
  ['preload: pool 接口齐全', preload.includes('poolList') && preload.includes('poolCollect') && preload.includes('poolApply') && preload.includes('poolRemove')],
  ['html: 自定义确认弹窗', html.includes('id="confirmModal"') && html.includes('id="cmOk"') && html.includes('id="cmCancel"')],
  ['html: 平台筛选四选项', html.includes('id="poolPlat"') && /<option value="nk">/.test(html) && /<option value="lp">/.test(html)],
  ['renderer: uiConfirm / 确认弹窗内容', appJs.includes('function uiConfirm') && appJs.includes('function applyConfirmHtml') && appJs.includes('ac-list')],
  ['renderer: 不再用 window.confirm 做投递/删除/海投确认', !appJs.includes('window.confirm(poolApplyPrompt') && !appJs.includes("window.confirm('开场白") && !/window\.confirm\(`确认从岗位池删除/.test(appJs)],
  ['renderer: 四平台采集与平台标签', appJs.includes('PLAT_SHORT') && appJs.includes('nkType') && appJs.includes('lpType') && appJs.includes('poolPlat')],
  ['renderer: 牛客/猎聘开场白说明', appJs.includes('猎聘：点「聊一聊」后会在聊天窗补发开场白') && appJs.includes('牛客：暂按平台默认招呼投递')],
  ['css: 确认弹窗样式', css.includes('.cmbox') && css.includes('.ac-list') && css.includes('.ac-note')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [k, v] of checks) { if (!v) bad++; console.log((v ? 'OK   ' : 'MISS ') + k); }
console.log(bad ? `\n有 ${bad} 项未通过` : '\n全部通过');
process.exit(bad ? 1 : 0);
