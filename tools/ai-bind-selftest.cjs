// 自测：值守页按钮绑定 + 试运行已移除 + 需要你确认 / 对话学习 卡片
const { app, BrowserWindow } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const ROOT = path.dirname(__dirname);
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'jd-aibind-')));
app.disableHardwareAcceleration();
const wait = ms => new Promise(r => setTimeout(r, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    show: false, width: 1180, height: 900,
    webPreferences: { preload: path.join(ROOT, 'tools', 'ai-bind-preload.js'), contextIsolation: false, sandbox: false, nodeIntegration: false, zoomFactor: 1 },
  });
  const errors = [];
  win.webContents.on('console-message', (e, level, msg) => { if (level >= 2) errors.push(msg); });
  await win.loadFile(path.join(ROOT, 'app', 'renderer', 'index.html'));
  await wait(1200);

  const js = expr => win.webContents.executeJavaScript(expr).catch(e => { console.log('JS-ERR:', e.message); return null; });
  let pass = 0, fail = 0;
  const ck = (name, ok, extra) => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 240) : '')); } };

  // 试运行入口已删除
  const gone = await js(`({
    subBtn: [...document.querySelectorAll('.aisub button')].map(b=>b.textContent.trim()),
    hasSec: !!$('aiTestSec'), hasBatch: !!$('aiBatchSend'),
  })`);
  ck('试运行子页签与区块已删除', gone && !gone.subBtn.includes('试运行') && gone.subBtn.length === 2 && !gone.hasSec && !gone.hasBatch, gone);

  // 切到智能体 → 值守与设置
  await js(`(async () => {
    document.querySelector('.tabs button[data-tab="ai"]').click();
    document.querySelector('.aisub button[data-ai="run"]').click();
    await new Promise(r => setTimeout(r, 400));
  })()`);

  // 原有按钮绑定
  const h = await js(`typeof $('aiStart').onclick === 'function' && typeof $('aiScan').onclick === 'function'`);
  ck('开启值守 / 扫描 按钮已绑定', h === true, h);

  const r = await js(`(async () => {
    $('aiStart').click();
    await new Promise(r => setTimeout(r, 250));
    return { calls: window.__aiCalls.start, toast: $('toast').textContent };
  })()`);
  ck('点击开启值守触发 agentStart 并有提示', r && r.calls === 1 && /值守已开启/.test(r.toast), r);

  // 需要你确认：渲染 + 发送 + 忽略
  const p = await js(`({
    card: !!$('aiPendingCard'),
    items: document.querySelectorAll('#aiPendingList .penditem').length,
    name: document.querySelector('#aiPendingList .pendhead b')?.textContent,
    q: document.querySelector('#aiPendingList .pendq')?.textContent,
    draft: document.querySelector('#aiPendingList .penddraft')?.textContent,
    idea: document.querySelector('#aiPendingList .pendidea')?.value,
    badge: $('aiTabBadge')?.textContent, badgeHidden: $('aiTabBadge')?.classList.contains('hide'),
    hint: $('aiPendingHint')?.textContent,
  })`);
  ck('需要你确认卡片渲染（HR/问题/AI参考/思路输入框/角标）',
    p && p.card && p.items === 1 && p.name === '陈女士' && p.q.includes('面试') && String(p.draft).includes('明天下午')
      && p.idea === '' && p.badge === '1' && p.badgeHidden === false && /1 条待确认/.test(p.hint) && /AI 生成/.test(p.hint), p);

  const ps = await js(`(async () => {
    const ta = document.querySelector('#aiPendingList .pendidea');
    ta.value = '明天下午 3 点可以，让他发地址';
    document.querySelector('#aiPendingList .pend-send').click();
    await new Promise(r => setTimeout(r, 600));
    return { calls: window.__aiCalls.pendingReply, toast: $('toast').textContent,
      items: document.querySelectorAll('#aiPendingList .penditem').length, badgeHidden: $('aiTabBadge').classList.contains('hide') };
  })()`);
  ck('写思路后点发送：调用 agentPendingReply（带 id 与思路），发完列表清空并提示生成的回复',
    ps && ps.calls.length === 1 && ps.calls[0].id === 'p1' && ps.calls[0].idea === '明天下午 3 点可以，让他发地址'
      && ps.items === 0 && ps.badgeHidden === true && /明天下午三点可以/.test(ps.toast), ps);

  // 发送失败的提示 + 忽略
  const pd = await js(`(async () => {
    window.__setPending([{ id: 'p-fail', name: '李先生', job: '前端实习', msg: '能来面试吗', question: '面试时间确认', draft: '可以的' }]);
    await aiRefresh(true);
    await new Promise(r => setTimeout(r, 300));
    document.querySelector('#aiPendingList .pendidea').value = '可以';
    const failText = document.querySelector('#aiPendingList .pendidea').value;
    document.querySelector('#aiPendingList .pend-send').click();
    await new Promise(r => setTimeout(r, 500));
    const tip = document.querySelector('#aiPendingList .pendtip')?.textContent || '';
    const stillThere = document.querySelectorAll('#aiPendingList .penditem').length;
    document.querySelector('#aiPendingList .pend-skip').click();
    await new Promise(r => setTimeout(r, 500));
    return { failText, tip, stillThere, dismiss: window.__aiCalls.pendingDismiss, items: document.querySelectorAll('#aiPendingList .penditem').length };
  })()`);
  ck('发送失败保留该项并显示原因；点忽略调用 agentPendingDismiss 并移除',
    pd && pd.failText === '可以' && /打开会话失败/.test(pd.tip) && pd.stillThere === 1
      && pd.dismiss.includes('p-fail') && pd.items === 0, pd);

  // 长期记忆：渲染 + 手动添加 + 删除
  const mem = await js(`(async () => {
    const before = { n: document.querySelectorAll('#aiMemoryList .memitem').length, text: document.querySelector('#aiMemoryList .memitem .memtext')?.textContent || '', kind: document.querySelector('#aiMemoryList .memkind')?.textContent || '' };
    $('aiMemoryInput').value = '可以接受深圳坐班';
    $('aiMemoryAddBtn').click();
    await new Promise(r => setTimeout(r, 500));
    const afterAdd = { calls: window.__aiCalls.memAdd, n: document.querySelectorAll('#aiMemoryList .memitem').length, toast: $('toast').textContent };
    document.querySelector('#aiMemoryList .memitem .mem-del').click();
    await new Promise(r => setTimeout(r, 500));
    const afterDel = { calls: window.__aiCalls.memDel, n: document.querySelectorAll('#aiMemoryList .memitem').length };
    return { before, afterAdd, afterDel };
  })()`);
  ck('长期记忆卡片：渲染已有记忆，手动添加/删除调用接口并刷新列表',
    mem && mem.before.n === 1 && mem.before.text.includes('三班倒') && mem.before.kind === '自动'
      && mem.afterAdd.calls.includes('可以接受深圳坐班') && mem.afterAdd.n === 2 && /已记住/.test(mem.afterAdd.toast)
      && mem.afterDel.calls.length === 1 && mem.afterDel.n === 1, mem);

  // 最近回复 + 纠正入口
  const rec = await js(`(async () => {
    const rows = [...document.querySelectorAll('#aiRecentList .recitem')];
    const first = { n: rows.length, head: rows[0]?.querySelector('.rechead b')?.textContent, hr: rows[0]?.querySelector('.rechr')?.textContent, me: rows[0]?.querySelector('.recme')?.textContent, editHidden: rows[0]?.querySelector('.recedit')?.classList.contains('hide') };
    rows[0].querySelector('.rec-edit').click();
    await new Promise(r => setTimeout(r, 100));
    const opened = !rows[0].querySelector('.recedit').classList.contains('hide');
    const ta = rows[0].querySelector('.recright');
    const prefill = ta.value;
    ta.value = '三班倒和夜班我这边可以接受，想确认下是必须在深圳办公室坐班吗？';
    rows[0].querySelector('.recnote').value = '直接答复，不要把思路发给 HR';
    rows[0].querySelector('.recresend').checked = true;
    rows[0].querySelector('.rec-save').click();
    await new Promise(r => setTimeout(r, 700));
    return { first, opened, prefill, calls: window.__aiCalls.correct, toast: $('toast').textContent };
  })()`);
  ck('最近回复列表 + 纠正：展开编辑、保存纠正调用 agentCorrectReply（带原回复/正确回复/原因/重发）',
    rec && rec.first.n === 2 && rec.first.head === '刘女士' && /三班倒/.test(rec.first.hr) && /先问清/.test(rec.first.me)
      && rec.first.editHidden === true && rec.opened === true && /先问清/.test(rec.prefill)
      && rec.calls.length === 1 && rec.calls[0].name === '刘女士' && rec.calls[0].right.includes('三班倒和夜班我这边可以接受')
      && rec.calls[0].note.includes('不要把思路') && rec.calls[0].resend === true && /已记住纠正/.test(rec.toast), rec);

  // 定时刷新不打断输入（回归：文本框自动收起 / 清空）
  const keep = await js(`(async () => {
    window.__setPending([{ id: 'p-keep', name: '王先生', job: '实施实习', msg: '能来面试吗', question: '面试时间确认', draft: '可以的' }]);
    await aiRefresh(true);
    await new Promise(r => setTimeout(r, 300));
    const ta = document.querySelector('#aiPendingList .pendidea');
    ta.focus(); ta.value = '这周可以，优先周三'; ta.dispatchEvent(new Event('input', { bubbles: true }));
    await aiRefresh(false);
    await new Promise(r => setTimeout(r, 250));
    const ta2 = document.querySelector('#aiPendingList .pendidea');
    const pKeep = { val: ta2 ? ta2.value : null, focused: document.activeElement === ta2 };
    const card = document.querySelector('#aiRecentList .recitem');
    card.querySelector('.rec-edit').click();
    const rt = card.querySelector('.recright');
    rt.focus(); rt.value = '更正后的回复'; rt.dispatchEvent(new Event('input', { bubbles: true }));
    await aiRefresh(false);
    await new Promise(r => setTimeout(r, 250));
    const card2 = document.querySelector('#aiRecentList .recitem');
    const pEdit = { open: !card2.querySelector('.recedit').classList.contains('hide'), val: card2.querySelector('.recright').value, focused: document.activeElement === card2.querySelector('.recright') };
    return { pKeep, pEdit };
  })()`);
  ck('定时刷新不打断输入：待确认思路与最近回复编辑框保持内容/焦点/展开状态',
    keep && keep.pKeep.val === '这周可以，优先周三' && keep.pKeep.focused === true
      && keep.pEdit.open === true && keep.pEdit.val === '更正后的回复' && keep.pEdit.focused === true, keep);

  // 对话学习卡片
  const l = await js(`({
    hint: $('aiLearnHint')?.textContent,
    text: $('aiLearnOut')?.textContent,
    btn: !!$('aiLearnNow'),
  })`);
  ck('对话学习卡片展示经验卡与统计', l && /已从 6 段对话自动总结/.test(l.hint) && l.text.includes('我的口吻') && l.btn, l);
  const lr = await js(`(async () => {
    $('aiLearnNow').click();
    await new Promise(r => setTimeout(r, 600));
    return { calls: window.__aiCalls.learnNow, toast: $('toast').textContent, label: $('aiLearnNow').textContent };
  })()`);
  ck('点立即总结调用 agentLearnNow 并提示', lr && lr.calls === 1 && /经验卡/.test(lr.toast) && lr.label === '立即总结', lr);

  const r2 = await js(`(async () => {
    $('aiScan').click(); $('aiDiag').click();
    await new Promise(r => setTimeout(r, 300));
    return { scan: window.__aiCalls.scan, diag: window.__aiCalls.diag };
  })()`);
  ck('立即扫描 / 抓取页面结构仍可触发', r2 && r2.scan === 1 && r2.diag === 1, r2);

  ck('加载与点击过程无控制台报错', errors.length === 0, errors.slice(0, 3));

  console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
  app.exit(fail ? 1 : 0);
});
