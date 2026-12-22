// 岗位池界面离屏自测：默认 tab、列表、点开看 JD、搜索、显示已投递、采集入口
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'jd-pool-ui-')));

const ROOT = path.dirname(__dirname);
app.disableHardwareAcceleration();
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1180, height: 900,
    webPreferences: {
      preload: path.join(ROOT, 'tools', 'pool-ui-preload.js'),
      contextIsolation: false, sandbox: false, nodeIntegration: false, zoomFactor: 1,
    },
  });
  const errs = [];
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 2) errs.push(msg); });
  await win.loadFile(path.join(ROOT, 'app', 'renderer', 'index.html'));
  await wait(900);
  const js = expr => win.webContents.executeJavaScript(`(async()=>{${expr}})()`);
  let pass = 0, fail = 0;
  const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + JSON.stringify(extra).slice(0, 200) : '')); } };

  // 1) 默认页签是岗位池
  let r = await js(`return {
    poolVisible: !$('panePool').classList.contains('hide'),
    aiHidden: $('paneAi').classList.contains('hide'),
    tabOn: document.querySelector('.tabs button.on')?.dataset.tab,
    rows: document.querySelectorAll('#poolList .prow').length,
    count: $('poolCount').textContent,
    startLabel: $('btnStart').querySelector('span').textContent,
    hasSea: !!$('btnSea'),
  };`);
  ck('默认 tab = 岗位池', r.poolVisible && r.aiHidden && r.tabOn === 'pool', r);
  ck('列表显示 3 条（已投递默认隐藏）', r.rows === 3, r);
  ck('计数文案', /当前显示 3 个/.test(r.count) && /已投递 1/.test(r.count), r.count);
  ck('主按钮文案 = 开始采集', r.startLabel === '开始采集', r.startLabel);
  ck('海投模式入口存在', r.hasSea);

  // 2) 点开看 JD
  r = await js(`document.querySelector('#poolList .prow[data-id="j1"]').click(); await new Promise(x=>setTimeout(x,120));
    return { show: !$('poolDetail').classList.contains('hide'), title: $('pdTitle').textContent,
      meta: $('pdMeta').textContent, jd: $('pdJd').textContent, len: $('pdJdLen').textContent, on: document.querySelector('#poolList .prow.on')?.dataset.id };`);
  ck('点一行打开详情', r.show && r.title.includes('FDE'), r);
  ck('JD 全文显示 + 字数', r.jd.includes('现场部署') && r.len.includes('字'), r.len);
  ck('行高亮', r.on === 'j1', r.on);

  // 3) 无 JD 的显示占位提示
  r = await js(`document.querySelector('#poolList .prow[data-id="j3"]').click(); await new Promise(x=>setTimeout(x,120));
    return { jd: $('pdJd').textContent, empty: $('pdJd').classList.contains('empty') };`);
  ck('无 JD 显示占位提示', r.empty && r.jd.includes('没抓到'), r);

  // 4) 搜索过滤
  r = await js(`$('poolSearch').value = '北极星'; $('poolSearch').dispatchEvent(new Event('input')); await new Promise(x=>setTimeout(x,500));
    return { rows: document.querySelectorAll('#poolList .prow').length, ids: [...document.querySelectorAll('#poolList .prow')].map(x=>x.dataset.id) };`);
  ck('搜索公司名过滤', r.rows === 1 && r.ids[0] === 'j2', r);

  // 5) 显示已投递开关
  r = await js(`$('poolSearch').value = ''; $('poolSearch').dispatchEvent(new Event('input')); await new Promise(x=>setTimeout(x,400));
    $('poolShowApplied').checked = true; $('poolShowApplied').dispatchEvent(new Event('change')); await new Promise(x=>setTimeout(x,300));
    return { rows: document.querySelectorAll('#poolList .prow').length, applied: !!document.querySelector('#poolList .prow.applied'), stat: document.querySelector('#poolList .prow.applied .pstat')?.textContent };`);
  ck('勾选「显示已投递」后出现且带已投递标', r.rows === 4 && r.applied && r.stat === '已投递', r);

  // 6) 只看有 JD
  r = await js(`$('poolOnlyJd').checked = true; $('poolOnlyJd').dispatchEvent(new Event('change')); await new Promise(x=>setTimeout(x,300));
    return { rows: document.querySelectorAll('#poolList .prow').length, nojd: [...document.querySelectorAll('#poolList .prow')].some(x=>x.dataset.id==='j3') };`);
  ck('只看有 JD 过滤掉无 JD 岗位', r.rows === 3 && !r.nojd, r);

  // 7) 开始采集：带参数调用 poolCollect
  r = await js(`$('poolOnlyJd').checked = false; $('poolOnlyJd').dispatchEvent(new Event('change')); await new Promise(x=>setTimeout(x,200));
    $('maxInput').value = '5'; $('btnStart').click(); await new Promise(x=>setTimeout(x,150));
    return { calls: window.__poolCalls.collect, btn: $('btnStart').querySelector('span').textContent };`);
  ck('点开始采集调用 poolCollect', r.calls.length === 1 && r.calls[0].keywords[0] === '前端开发' && r.calls[0].max === 5 && r.calls[0].cities[0] === '广州', r.calls);

  // 8) 海投模式：取消确认不触发 start
  r = await js(`setRunning(false); window.__confirmBackup = window.confirm; window.confirm = () => false; $('btnSea').click(); await new Promise(x=>setTimeout(x,100)); return { running: S.running };`);
  ck('海投模式点取消不启动', r.running === false, r);

  // 9) 空池态
  r = await js(`window.__setJobs([]); await poolRefresh(false); await new Promise(x=>setTimeout(x,150));
    return { empty: !$('poolEmpty').classList.contains('hide'), txt: $('poolEmpty').textContent.trim().slice(0, 20) };`);
  ck('空池显示引导文案', r.empty, r);

  // 截图（有数据状态）
  await js(`window.__setJobs(${JSON.stringify([
    { id: 'j1', title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'new', addedAt: 3, jd: '岗位职责：\n1、负责 AI 产品现场部署、环境搭建与调试；\n2、对接客户需求，完成数据接入与联调。\n任职要求：\n1、本科及以上，每周到岗 5 天，可实习 3 个月以上；\n2、熟悉 Linux 常用命令。' },
    { id: 'j2', title: '前端开发实习生', co: '北极星网络', sal: '150-200元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'new', addedAt: 2, jd: '岗位职责：参与 ToB SaaS 前端开发，Vue3 + TypeScript。' },
    { id: 'j3', title: '某没抓到 JD 的岗位', co: '某某公司', sal: '100元/天', city: '南宁', isIntern: true, kw: '前端开发', exp: '实习', edu: '大专', status: 'new', addedAt: 1, jd: '' },
  ])}); await poolRefresh(false); await new Promise(x=>setTimeout(x,150));
  document.querySelector('#poolList .prow[data-id="j1"]').click(); await new Promise(x=>setTimeout(x,300)); return { detail: !$('poolDetail').classList.contains('hide'), rows: P.jobs.length, w: $('poolDetail').getBoundingClientRect().width };`).then(r => console.log('截图前状态', JSON.stringify(r)));
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(ROOT, '_pool-ui.png'), img.toPNG());
  console.log('截图 _pool-ui.png');
  if (errs.length) console.log('控制台错误:', errs.slice(0, 5));
  console.log(`\n结果：通过 ${pass}，失败 ${fail}${errs.length ? '，控制台错误 ' + errs.length : ''}`);
  app.exit(fail || errs.length ? 1 : 0);
});
