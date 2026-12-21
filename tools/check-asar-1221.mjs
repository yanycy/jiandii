import * as asar from '@electron/asar';
import fs from 'node:fs';

const p = 'dist/installer/win-unpacked/resources/app.asar';
const dec = (raw) => raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const get = (n) => dec(asar.extractFile(p, n).toString('utf8'));

const core = get('core.cjs');
const html = get('renderer/index.html');
const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString());

const checks = [
  ['版本 1.2.21', pkg.version === '1.2.21'],
  ['技能卡：JD 分析 × 简历匹配', core.includes('开场白技能：JD 分析')],
  ['技能卡：resume-match-analyzer 方法', core.includes('简历岗位匹配（resume-match-analyzer）')],
  ['技能卡：匹配评分段', core.includes('匹配评分')],
  ['采集 JD：captureJds', core.includes('captureJds')],
  ['采集 JD：日志已抓', core.includes('已抓 ' )],
  ['配置项 collectJd', core.includes('collectJd')],
  ['旧卡自动升级', core.includes('LEGACY_GREET_SHAS') || core.includes('upgradeGreetSkill')],
  ['界面文案已更新', html.includes('JD 分析 × 简历匹配')],
];
let bad = 0;
for (const [k, v] of checks) { if (!v) bad++; console.log((v ? 'OK   ' : 'MISS ') + k); }
console.log(bad ? `\n有 ${bad} 项未通过` : '\n全部通过');
console.log('安装包:', fs.readdirSync('dist/installer').filter(f => /1\.2\.21/.test(f)).join(', '));
