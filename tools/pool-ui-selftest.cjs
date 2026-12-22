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

  // 9) 勾选 + 全选
  await js(`$('poolShowApplied').checked = false; $('poolShowApplied').dispatchEvent(new Event('change')); await new Promise(x=>setTimeout(x,300));`);
  r = await js(`const cb = document.querySelector('#poolList .prow-cb[data-id="j1"]'); cb.click(); await new Promise(x=>setTimeout(x,80));
    return { sel: [...P.sel], ev: $('poolEvalBtn').textContent, dis: $('poolEvalBtn').disabled, open: !$('poolDetail').classList.contains('hide') };`);
  ck('勾选 j1：按钮变 AI 评估 (1) 且不打开详情', r.sel.length === 1 && r.sel[0] === 'j1' && r.ev === 'AI 评估 (1)' && !r.dis && !r.open, r);
  r = await js(`$('poolSelAll').checked = true; $('poolSelAll').dispatchEvent(new Event('change')); await new Promise(x=>setTimeout(x,80));
    return { n: P.sel.size, ev: $('poolEvalBtn').textContent, gr: $('poolGreetBtn').textContent, cbs: [...document.querySelectorAll('#poolList .prow-cb')].filter(x=>x.checked).length };`);
  ck('全选未投递岗位（3 个）', r.n === 3 && r.ev === 'AI 评估 (3)' && r.gr === '生成开场白 (3)' && r.cbs === 3, r);
  await js(`$('poolSelAll').checked=false; $('poolSelAll').dispatchEvent(new Event('change')); document.querySelector('#poolList .prow-cb[data-id="j1"]').click(); document.querySelector('#poolList .prow-cb[data-id="j2"]').click(); await new Promise(x=>setTimeout(x,80));`);

  // 10) AI 评估
  r = await js(`$('poolEvalBtn').click(); await new Promise(x=>setTimeout(x,600));
    const j1 = P.jobs.find(x=>x.id==='j1'), j2 = P.jobs.find(x=>x.id==='j2');
    return { calls: window.__poolCalls.eval, j1v: j1.eval && j1.eval.verdict, j2v: j2.eval && j2.eval.verdict,
      badge: document.querySelector('#poolList .prow[data-id="j1"] .pverdict')?.textContent, busy: P.busy, sel: P.sel.size };`);
  ck('AI 评估调用并写回列表徽标', r.j1v === '推荐' && r.j2v === '可投' && r.badge === '推荐' && !r.busy, r);
  ck('评估后勾选保留', r.sel === 2, r);

  // 11) 详情里的评估卡
  r = await js(`document.querySelector('#poolList .prow[data-id="j1"]').click(); await new Promise(x=>setTimeout(x,150));
    return { box: $('pdEvalBox').textContent, btn: $('pdEvalBtn').textContent, hasPts: document.querySelectorAll('#pdEvalBox .pdpts li').length };`);
  ck('详情显示评估卡（要点/建议/重新评估）', r.box.includes('推荐') && r.box.includes('双端交付') && r.btn === '重新评估' && r.hasPts === 2, r);

  // 12) 生成开场白 → 可编辑 → 保存
  r = await js(`$('pdGreetGenBtn').click(); await new Promise(x=>setTimeout(x,500));
    return { val: $('pdGreetText').value.slice(0, 16), state: $('pdGreetState').textContent, len: $('pdGreetLen').textContent, saveDis: $('pdGreetSaveBtn').disabled };`);
  ck('生成开场白填入文本框', r.val.startsWith('2027 届') && r.state.includes('已生成') && !r.saveDis, r);
  r = await js(`$('pdGreetText').value = $('pdGreetText').value + '（改过）'; $('pdGreetText').dispatchEvent(new Event('input')); await new Promise(x=>setTimeout(x,80));
    const st1 = $('pdGreetState').textContent;
    $('pdGreetSaveBtn').click(); await new Promise(x=>setTimeout(x,500));
    const j1 = P.jobs.find(x=>x.id==='j1');
    return { st1, saved: j1.greeting && j1.greeting.text.endsWith('（改过）'), ed: j1.greeting && j1.greeting.edited, st2: $('pdGreetState').textContent };`);
  ck('编辑后保存：标记已编辑', r.st1.includes('有改动') && r.saved && r.ed && r.st2.includes('已编辑'), r);

  // 13) 公司舆情：勾选 j1/j2 底部按钮 → 徽标 + 详情卡片
  r = await js(`return { btn: $('poolRepBtn').textContent, dis: $('poolRepBtn').disabled, apply: $('poolApplyBtn').textContent, applyDis: $('poolApplyBtn').disabled };`);
  ck('工具栏出现核查舆情 / 投递选中按钮并随勾选启用', r.btn === '核查舆情 (2)' && !r.dis && r.apply === '投递选中 (2)' && !r.applyDis, r);
  r = await js(`$('poolRepBtn').click(); await new Promise(x=>setTimeout(x,500));
    return { calls: window.__poolCalls.rep, neg: document.querySelector('#poolList .prow[data-id="j1"] .prep.neg')?.textContent,
      none: document.querySelector('#poolList .prow[data-id="j2"] .prep.none')?.textContent, busy: P.busy };`);
  ck('舆情核查调用并写回徽标（负面/未查到）', Array.isArray(r.calls) && r.neg === '负面 1' && r.none === '未查到' && !r.busy, r);
  r = await js(`document.querySelector('#poolList .prow[data-id="j1"]').click(); await new Promise(x=>setTimeout(x,150));
    return { box: $('pdRepBox').textContent, platform: document.querySelector('#pdRepBox .reptag')?.textContent,
      link: document.querySelector('#pdRepBox .replink')?.getAttribute('href'), btn: $('pdRepBtn').textContent };`);
  ck('详情显示公司舆情（平台/链接/重新核查）', r.platform === '小红书' && /xiaohongshu/.test(r.link || '') && r.box.includes('公开负面') && r.btn === '重新核查', r);

  // 14) 投递选中：取消不发、确认才发
  r = await js(`window.confirm = () => false; $('poolApplyBtn').click(); await new Promise(x=>setTimeout(x,100));
    return { apply: window.__poolCalls.apply || null, running: S.running };`);
  ck('投递选中：取消确认不发起', !r.apply && r.running === false, r);
  r = await js(`window.confirm = () => true; $('poolApplyBtn').click(); await new Promise(x=>setTimeout(x,120));
    const out = { apply: (window.__poolCalls.apply || []).slice(-1)[0], running: S.running, btn: $('btnStart').querySelector('span').textContent };
    setRunning(false); return out;`);
  ck('投递选中：确认后带勾选 ids 调用 poolApply', Array.isArray(r.apply) && r.apply.length === 2 && r.apply.includes('j1') && r.apply.includes('j2') && r.running === true && r.btn === '投递中…', r);

  // 9) 空池态
  r = await js(`window.__setJobs([]); await poolRefresh(false); await new Promise(x=>setTimeout(x,150));
    return { empty: !$('poolEmpty').classList.contains('hide'), txt: $('poolEmpty').textContent.trim().slice(0, 20) };`);
  ck('空池显示引导文案', r.empty, r);

  // 截图（有数据状态）
  await js(`setRunning(false); badge('idle','待命中'); $('footMsg').textContent=''; $('kbd'); document.querySelectorAll('.tabs button').forEach(x=>x.classList.toggle('on', x.dataset.tab==='pool'));`);
  await js(`window.__setJobs(${JSON.stringify([
    { id: 'j1', title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'new', addedAt: 3, jd: '岗位职责：\n1、负责 AI 产品现场部署、环境搭建与调试；\n2、对接客户需求，完成数据接入与联调。\n任职要求：\n1、本科及以上，每周到岗 5 天，可实习 3 个月以上；\n2、熟悉 Linux 常用命令。',
      eval: { verdict: '推荐', points: ['独立交付 3 个客户项目，能驻场出差', '阿里云 OSS/DNS 部署上线，有交付经验', '能对接业务方拆需求、写文档做培训'], risks: [], advice: '匹配度高，优先投，重点讲客户交付', at: 1797900000000, model: 'deepseek-v4-flash' },
      greeting: { text: '2027 届计算机专业，实习 7 个月。看到 JD 里写现场部署与客户对接，我在牛码跟过三个客户项目，从需求到上线都是我对接。可即时到岗、接受驻场出差，方便的话想和您聊两句。', edited: true, at: 1797900000000 },
      rep: { verdict: 'negative', name: '云汐科技', city: '广州', checkedAt: 1797900000000, queries: 6, fromCache: false, note: '近 2 年检索到 1 条公开负面（共查 6 组关键词）', items: [{ platform: '小红书', date: '2026-03-02', dateKnown: true, title: '云汐科技入职体验分享', snippet: '有员工提到绩效延迟发放', url: 'https://www.xiaohongshu.com/explore/abc', reason: '欠薪' }] } },
    { id: 'j2', title: '前端开发实习生', co: '北极星网络', sal: '150-200元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'new', addedAt: 2, jd: '岗位职责：参与 ToB SaaS 前端开发，Vue3 + TypeScript。',
      eval: { verdict: '可投', points: ['Vue3 + TS 双端项目经验', '实习 7 个月，可即时到岗'], risks: ['简历未提及管理后台组件库经验'], advice: '可投，重点讲双端交付', at: 1797900000000, model: 'deepseek-v4-flash' } },
    { id: 'j3', title: '某没抓到 JD 的岗位', co: '某某公司', sal: '100元/天', city: '南宁', isIntern: true, kw: '前端开发', exp: '实习', edu: '大专', status: 'new', addedAt: 1, jd: '' },
  ])}); await poolRefresh(false); await new Promise(x=>setTimeout(x,150));
  document.querySelector('#poolList .prow[data-id="j1"]').click(); await new Promise(x=>setTimeout(x,300)); return { detail: !$('poolDetail').classList.contains('hide'), rows: P.jobs.length, w: $('poolDetail').getBoundingClientRect().width };`).then(r => console.log('截图前状态', JSON.stringify(r)));
  await wait(900);
  await win.webContents.capturePage();
  const img = await win.webContents.capturePage();
  fs.writeFileSync(path.join(ROOT, '_pool-ui.png'), img.toPNG());
  console.log('截图 _pool-ui.png');
  if (errs.length) console.log('控制台错误:', errs.slice(0, 5));
  console.log(`\n结果：通过 ${pass}，失败 ${fail}${errs.length ? '，控制台错误 ' + errs.length : ''}`);
  app.exit(fail || errs.length ? 1 : 0);
});
