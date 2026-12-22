// 1.2.27 打包自检：智联接入岗位池 + 1.2.26 既有能力都在包里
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
  ['core: 岗位池/collectBossCities/collectZhilianCities', core.includes('collectBossCities') && core.includes('collectZhilianCities') && core.includes('ingestBatch')],
  ['core: 智联抓 JD captureZhJds / ZH_JD_JS', core.includes('captureZhJds') && core.includes('describtion-card__detail-content')],
  ['core: 智联会话发开场白 sendZhGreeting', core.includes('sendZhGreeting') && core.includes('im-sender__send-btn') && core.includes('im-sender__input')],
  ['core: 投递按平台分流 platform===zh', /job\.platform\s*===\s*["']zh["']/.test(core) && core.includes('appliedZh')],
  ['core: 池平台字段/筛选 byPlatform', core.includes('byPlatform') && core.includes('filter.platform')],
  ['core: 评估 evalJob/EVAL_SKILL', core.includes('evalJob') && core.includes('EVAL_SKILL')],
  ['core: 舆情 checkCompanyReputation/bochaSearch', core.includes('checkCompanyReputation') && core.includes('bochaSearch') && core.includes('buildFreshnessRange')],
  ['core: poolApi', core.includes('poolApi')],
  ['core: 补全 fillPoolInfo 分流智联', core.includes('fillPoolInfo') && core.includes('zhList')],
  ['main: pool:collect 按平台分发', mainJs.includes('collectZhilianCities') && mainJs.includes("opts.platform === 'zh'")],
  ['main: pool:apply 混合平台', mainJs.includes("j.platform === 'zh'") && mainJs.includes('BOSS+智联')],
  ['main: pool 通道齐全', mainJs.includes('pool:collect') && mainJs.includes('pool:eval') && mainJs.includes('pool:rep') && mainJs.includes('pool:apply') && mainJs.includes('pool:remove')],
  ['preload: pool 接口', preload.includes('poolList') && preload.includes('poolApply') && preload.includes('poolRep') && preload.includes('poolRemove')],
  ['html: 岗位池页签/平台筛选', html.includes('data-tab="pool"') && html.includes('id="poolPlat"') && html.includes('id="poolApplyBtn"') && html.includes('id="pdApplyBtn"')],
  ['html: 左侧栏收起/删除选中', html.includes('id="sideFoldBtn"') && html.includes('id="poolRemoveBtn"') && html.includes('id="pdDelBtn"')],
  ['html: 无 title 悬停小字、无补全按钮', !html.includes('poolFillBtn') && !/\stitle=/.test(html) && !appJs.includes('poolFillBtn')],
  ['renderer: 智联采集/平台筛选/平台标签', appJs.includes("platform: plat") && appJs.includes("P.filter.platform") && appJs.includes('ptag plat')],
  ['renderer: 投递/评估/舆情/开场白', appJs.includes('runPoolApply') && appJs.includes('runEval') && appJs.includes('runRep') && appJs.includes('runGreetBatch')],
  ['renderer: 确认文案含智联说明', appJs.includes('智联投递后会进入会话补发开场白')],
  ['css: 平台标签样式', css.includes('.ptag.plat')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [k, v] of checks) { if (!v) bad++; console.log((v ? 'OK   ' : 'MISS ') + k); }
console.log(bad ? `\n有 ${bad} 项未通过` : '\n全部通过');
process.exit(bad ? 1 : 0);
