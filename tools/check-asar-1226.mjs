// 1.2.23 打包自检：确认 dist 里的 app.asar 真的带上了这批改动（版本号从 package.json 读，不会再写死）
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
  ['core: 岗位池/collectBossCities', core.includes('collectBossCities') && core.includes('ingestBatch')],
  ['core: 评估 evalJob/EVAL_SKILL', core.includes('evalJob') && core.includes('EVAL_SKILL')],
  ['core: 舆情 checkCompanyReputation/bochaSearch', core.includes('checkCompanyReputation') && core.includes('bochaSearch')],
  ['core: 时间窗 buildFreshnessRange', core.includes('buildFreshnessRange')],
  ['core: 投递 applyPoolJobs', core.includes('applyPoolJobs')],
  ['core: poolApi', core.includes('poolApi')],
  ['core 1.2.23: 公司名取 .boss-name（卡片 DOM）', core.includes('boss-name') && core.includes('company-location')],
  ['core 1.2.23: 补全 fillPoolInfo（needCo）', core.includes('fillPoolInfo') && core.includes('needCo')],
  ['core 1.2.23: 实发开场白落库', core.includes('saveGreeting(job.id, text')],
  ['main 1.2.23: pool:job / pool:fill / filling 互斥', mainJs.includes('pool:job') && mainJs.includes('pool:fill') && mainJs.includes('filling')],
  ['preload 1.2.23: poolJob / poolFill', preload.includes('poolJob') && preload.includes('poolFill')],
  ['main: pool 通道', mainJs.includes('pool:collect') && mainJs.includes('pool:eval') && mainJs.includes('pool:rep') && mainJs.includes('pool:apply')],
  ['preload: pool 接口', preload.includes('poolList') && preload.includes('poolApply') && preload.includes('poolRep')],
  ['html: 岗位池页签/按钮', html.includes('data-tab="pool"') && html.includes('id="poolRepBtn"') && html.includes('id="poolApplyBtn"') && html.includes('id="aiBochaKey"')],
  ['html 1.2.23: 直接投递 / 岗位快照弹窗', html.includes('id="pdApplyBtn"') && html.includes('id="jobModal"')],
  ['html 1.2.26: 去掉补全信息按钮与所有 title 悬停小字', !html.includes('poolFillBtn') && !/\stitle=/.test(html) && !appJs.includes('poolFillBtn')],
  ['html 1.2.26: 静态说明性 note 已清（只留 warn 与动态 aiKwNote）', !/<p class="note"[^>]*>/.test(html.replace(/<p class="note" id="aiKwNote"[\s\S]*?<\/p>/, ''))],
  ['html 1.2.24: 左侧栏整栏收起按钮', html.includes('id="sideFoldBtn"') && html.includes('class="sidefold"')],
  ['html 1.2.25: 删除选中 / 详情删除', html.includes('id="poolRemoveBtn"') && html.includes('id="pdDelBtn"')],
  ['renderer: 舆情/投递函数', appJs.includes('runRep') && appJs.includes('runPoolApply') && appJs.includes('renderPdRep')],
  ['renderer 1.2.23: 单投/任务类型/快照（补全入口已去掉）', appJs.includes('applyCurrentJob') && !appJs.includes('runFill') && appJs.includes('TASK_MODES') && appJs.includes('renderJobModal')],
  ['renderer 1.2.24: 左侧栏整栏收起', appJs.includes('initSideCollapse') && appJs.includes('jd_side_collapsed') && appJs.includes('side-collapsed')],
  ['renderer 1.2.25: 删除逻辑 + 温和提示', appJs.includes('runRemove') && appJs.includes('poolRemove') && appJs.includes('pool:notice')],
  ['main 1.2.25: pool:remove 通道', mainJs.includes('pool:remove') && mainJs.includes("emit('pool:notice'")],
  ['preload 1.2.25: poolRemove + notice 事件', preload.includes('poolRemove') && preload.includes('pool:notice')],
  ['core 里没有博查 Key 明文', !core.includes('sk-fefc5947')],
];
let bad = 0;
for (const [k, v] of checks) { if (!v) bad++; console.log((v ? 'OK   ' : 'MISS ') + k); }
console.log(bad ? `\n有 ${bad} 项未通过` : '\n全部通过');
process.exit(bad ? 1 : 0);
