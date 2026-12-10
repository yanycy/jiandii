import * as asar from '@electron/asar';

const p = 'dist/installer/win-unpacked/resources/app.asar';
const get = (n) => {
  const raw = asar.extractFile(p, n).toString('utf8');
  // esbuild 会把部分中文写成 \uXXXX，还原后再做关键词判断
  return raw.replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
};

const css = get('renderer/style.css');
const js = get('renderer/app.js');
const html = get('renderer/index.html');
const core = get('core.cjs');

const checks = [
  ['css 保存按钮吸底', css.includes('#aiKb .aiact{position:sticky')],
  ['css 底部留白 62', css.includes('padding-bottom:62px')],
  ['css 收起的卡片压缩内边距', /aicard\.collapsed\{padding-top:7px/.test(css)],
  ['html 默认明亮', /<html[^>]*data-theme="light"/.test(html)],
  ['html 首帧定主题脚本', html.includes('theme-init.js')],
  ['html 已删啰嗦提示', !html.includes('四个平台通用')],
  ['js 日志高度 key', js.includes('jd.logh2')],
  ['js 默认主题 light', /savedTheme\s*=\s*'light'/.test(js)],
  ['js 城市队列', js.includes('cityQueue')],
  ['js kwTip', js.includes('kwTip')],
  ['core 多城市', core.includes('runBossCities')],
  ['core 开场白技能卡', core.includes('【JD拆解】')],
  ['core 不限补采', core.includes('补采同关键词')],
];

let bad = 0;
for (const [k, v] of checks) {
  if (!v) bad++;
  console.log((v ? 'OK   ' : 'MISS ') + k);
}
console.log(bad ? `\n有 ${bad} 项未通过` : '\n全部通过');
