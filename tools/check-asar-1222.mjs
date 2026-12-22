import * as asar from '@electron/asar';

const p = 'dist/installer/win-unpacked/resources/app.asar';
const dec = raw => raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const get = n => dec(asar.extractFile(p, n).toString('utf8'));
const core = get('core.cjs');
const mainJs = get('main.js');
const preload = get('preload.js');
const html = get('renderer/index.html');
const appJs = get('renderer/app.js');
const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString());

const checks = [
  ['版本 1.2.22', pkg.version === '1.2.22'],
  ['core: 岗位池/collectBossCities', core.includes('collectBossCities') && core.includes('ingestBatch')],
  ['core: 评估 evalJob/EVAL_SKILL', core.includes('evalJob') && core.includes('EVAL_SKILL')],
  ['core: 舆情 checkCompanyReputation/bochaSearch', core.includes('checkCompanyReputation') && core.includes('bochaSearch')],
  ['core: 时间窗 buildFreshnessRange', core.includes('buildFreshnessRange')],
  ['core: 投递 applyPoolJobs', core.includes('applyPoolJobs')],
  ['core: poolApi', core.includes('poolApi')],
  ['main: pool 通道', mainJs.includes('pool:collect') && mainJs.includes('pool:eval') && mainJs.includes('pool:rep') && mainJs.includes('pool:apply')],
  ['preload: pool 接口', preload.includes('poolList') && preload.includes('poolApply') && preload.includes('poolRep')],
  ['html: 岗位池页签/按钮', html.includes('data-tab="pool"') && html.includes('id="poolRepBtn"') && html.includes('id="poolApplyBtn"') && html.includes('id="aiBochaKey"')],
  ['renderer: 舆情/投递函数', appJs.includes('runRep') && appJs.includes('runPoolApply') && appJs.includes('renderPdRep')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [k, v] of checks) { if (!v) bad++; console.log((v ? 'OK   ' : 'MISS ') + k); }
console.log(bad ? `\n有 ${bad} 项未通过` : '\n全部通过');
process.exit(bad ? 1 : 0);
