/* 一键投递助手 · 界面逻辑 */
const bridge = window.api;

// 防止文件被拖到窗口空白处时 Chromium 直接导航去打开它（会把整个界面顶掉）
window.addEventListener('dragover', e => e.preventDefault());
window.addEventListener('drop', e => e.preventDefault());
const $ = id => document.getElementById(id);

const S = {
  cfg: null,
  cities: [],
  allCities: [],
  favCities: [],
  platform: 'boss',
  city: '南宁',
  cityQueue: [],        // 本轮要投的城市（可多选，按点击顺序依次跑）
  bossType: 'intern',
  aiFilter: false,
  nkType: 'intern',
  nkEdu: '不限',
  zhType: 'intern',
  zhEdu: '不限',
  lpType: 'intern',
  lpEdu: '不限',
  lpCity: '',
  lpFavs: [],
  lpCities: [],
  running: false,
  stopping: false,
  sent: 0, fail: 0, skip: 0, seen: 0,
  prog: 0,
  lastLine: null,
  tasks: [],
  curTask: null,
  taskView: 'list',
  version: '',
};

/* 提示行：没有内容就整行收起来，不占版面 */
function setNote(id, text, warn) {
  const el = $(id);
  if (!el) return;
  const t = String(text || '').trim();
  el.textContent = t;
  el.classList.toggle('hide', !t);
  el.classList.toggle('warn', !!warn && !!t);
}

/* ---------------- 城市 ---------------- */
// 多城市上限：每个城市都要把关键词重搜一遍，城市太多一轮会跑很久
const MAX_CITIES = 6;

function cityLabel() {
  const a = S.cityQueue || [];
  if (!a.length) return '未选择';
  return a.length === 1 ? a[0] : `${a[0]} 等 ${a.length} 城`;
}

function persistCities() {
  if (!S.cfg) return;
  S.cfg.city = S.city;
  S.cfg.cities = (S.cityQueue || []).slice(0, MAX_CITIES);
  S.cfg.lpCity = S.lpCity;
  S.cfg.favCities = S.favCities.slice(0, 16);
  S.cfg.lpFavs = (S.lpFavs || []).slice(0, 16);
  bridge.saveCfg(S.cfg);
}

/* 猎聘：城市是它自己一套编码（400 个），空 = 全国；清单由主进程给 */
function lpCityList() { return S.lpCities || []; }

/* 猎聘的常用城市：只放选过的 */
function lpFavs() {
  return (S.lpFavs || []).filter(n => lpCityList().includes(n));
}

function setLpCity(name) {
  S.lpCity = name || '';
  if (name && lpCityList().includes(name)) {
    S.lpFavs = [name, ...lpFavs().filter(x => x !== name)].slice(0, 16);
  }
  $('cityCur').textContent = name || '全国';
  setNote('cityNote', name ? '只投该市岗位' : '');
  persistCities();
  renderCityList('');
}

// 点城市 = 加入 / 移出「本轮要投的城市」，按点击顺序依次跑；BOSS 内部仍然一次只搜一个城市
function setCity(name) {
  if (S.platform === 'lp') { setLpCity(name); return true; }
  const c = (S.allCities || []).find(x => x.name === name);
  if (!c) return false;
  const q = (S.cityQueue || []).slice();
  const at = q.indexOf(c.name);
  if (at >= 0) {
    if (q.length <= 1) {   // 只剩一个就别删空了
      setNote('cityNote', '至少要留一个城市（再点一次可加别的城市）');
      renderCityList($('cityInput').value);
      return true;
    }
    q.splice(at, 1);
  } else {
    if (q.length >= MAX_CITIES) {
      toast(`最多 ${MAX_CITIES} 个城市，先点掉一个再加`);
      return false;
    }
    q.push(c.name);
  }
  S.cityQueue = q;
  S.city = q[0] || '';
  // 选过的城市才进入常用列表
  S.favCities = [...new Set([...q, ...S.favCities])].slice(0, 16);
  $('cityCur').textContent = cityLabel();
  $('cityInput').value = '';
  setNote('cityNote', q.length > 1 ? `依次投 ${q.length} 个城市；BOSS 每个城市单独搜一轮，全投完才结束` : '');
  persistCities();
  renderCityList('');
  return true;
}

function removeFav(name, ev) {
  if (ev) { ev.stopPropagation(); ev.preventDefault(); }
  S.favCities = S.favCities.filter(x => x !== name);
  // 从常用里删掉的同时，也把它从「本轮要投」里摘出来
  if ((S.cityQueue || []).includes(name)) {
    S.cityQueue = S.cityQueue.filter(x => x !== name);
    S.city = S.cityQueue[0] || '';
  }
  if (S.city === name || !S.city) {
    S.city = S.cityQueue[0] || '';
    $('cityCur').textContent = S.city ? cityLabel() : '未选择';
    setNote('cityNote', S.city ? '' : '请重新选择城市', !S.city);
  }
  persistCities();
  renderCityList($('cityInput').value);
}

function removeLpFav(name, ev) {
  if (ev) { ev.stopPropagation(); ev.preventDefault(); }
  S.lpFavs = lpFavs().filter(x => x !== name);
  if (S.lpCity === name) {
    S.lpCity = '';
    $('cityCur').textContent = '全国';
  }
  persistCities();
  renderCityList($('cityInput').value);
}

/* 默认空；只有选择过的城市才出现在常用列表里 */
function renderCityList(kw) {
  const wrap = $('cityList');
  const q = String(kw || '').trim();

  // 猎聘：自己一套城市清单，空 = 全国；平时只显示选过的，搜了才列出来
  if (S.platform === 'lp') {
    if (q) {
      const hit = lpCityList().filter(n => n.includes(q)).slice(0, 60);
      const withAll = /全国|不限|全部/.test(q);
      wrap.innerHTML =
        `<div class="cgroup">搜索「${esc(q)}」· ${hit.length} 个市</div>` +
        '<div class="cchips gxcity">' +
        (withAll ? `<button data-c=""${!S.lpCity ? ' class="on"' : ''}>全国</button>` : '') +
        hit.map(n => `<button data-c="${n}"${S.lpCity === n ? ' class="on"' : ''}>${n}</button>`).join('') +
        '</div>' +
        (hit.length || withAll ? '' : '<div class="citynone">猎聘没有收录这个城市</div>');
    } else {
      const favs = lpFavs();
      if (!favs.length) {
        wrap.innerHTML = '<div class="citynone">搜索城市名，选中后显示在这里（不选 = 全国）</div>';
        return;
      }
      wrap.innerHTML =
        '<div class="cgroup">常用城市</div><div class="cchips">' +
        favs.map(n =>
          `<div class="cc"><button data-c="${n}"${S.lpCity === n ? ' class="on"' : ''}>${n}</button><i class="del" data-del="${n}">×</i></div>`
        ).join('') + '</div>' +
        (S.lpCity ? '<button class="gxbackbtn" data-c="">切回全国</button>' : '');
    }
    wrap.querySelectorAll('button[data-c]').forEach(b => {
      b.onclick = () => { if (!S.running) setLpCity(b.dataset.c || ''); };
    });
    wrap.querySelectorAll('.del').forEach(d => {
      d.onclick = ev => removeLpFav(d.dataset.del, ev);
    });
    return;
  }

  if (q) {
    const hit = S.allCities
      .filter(c => c.name.includes(q) || (c.prov || '').includes(q))
      .slice(0, 60);
    if (!hit.length) {
      wrap.innerHTML = `<div class="citynone">没找到「${esc(q)}」，换个关键字试试</div>`;
      return;
    }
    wrap.innerHTML =
      `<div class="cgroup">搜索「${esc(q)}」· ${hit.length} 个结果</div>` +
      '<div class="cchips wide">' +
      hit.map(c => `<button data-c="${esc(c.name)}"${(S.cityQueue || []).includes(c.name) ? ' class="on"' : ''}>${esc(c.name)}</button>`).join('') +
      '</div>';
    wrap.querySelectorAll('button[data-c]').forEach(b => {
      b.onclick = () => { if (!S.running) setCity(b.dataset.c); };
    });
    return;
  }

  const favs = S.favCities
    .map(n => S.allCities.find(c => c.name === n))
    .filter(Boolean);

  if (!favs.length) {
    wrap.innerHTML = '<div class="citynone">搜索城市名，选中后显示在这里</div>';
    return;
  }

  wrap.innerHTML =
    '<div class="cgroup">常用城市</div><div class="cchips">' +
    favs.map(c =>
      `<div class="cc"><button data-c="${esc(c.name)}"${(S.cityQueue || []).includes(c.name) ? ' class="on"' : ''}>${esc(c.name)}</button><i class="del" data-del="${esc(c.name)}">×</i></div>`
    ).join('') + '</div>';

  wrap.querySelectorAll('button[data-c]').forEach(b => {
    b.onclick = () => { if (!S.running) setCity(b.dataset.c); };
  });
  wrap.querySelectorAll('.del').forEach(d => {
    d.onclick = ev => removeFav(d.dataset.del, ev);
  });
}

/* ---------------- 主题 ---------------- */
const THEME_KEY = 'aab-theme';

function applyTheme(t, persist = true) {
  const theme = t === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = theme;
  if (persist) { try { localStorage.setItem(THEME_KEY, theme); } catch {} }
  bridge.setTheme(theme);
}

/* ---------------- 颜色 ---------------- */
const ANSI = { '31': 'a-err', '32': 'a-ok', '33': 'a-warn', '36': 'a-info', '90': 'a-dim', '1': 'a-bold' };

function esc(s) {
  return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
}

function fmt(raw) {
  const s = esc(raw);
  const out = [];
  const re = /\x1b\[(\d+)m/g;
  let last = 0, cur = null, m;
  while ((m = re.exec(s))) {
    const t = s.slice(last, m.index);
    if (t) out.push(cur ? `<span class="${cur}">${t}</span>` : t);
    last = re.lastIndex;
    if (m[1] === '0') cur = null;
    else if (ANSI[m[1]]) cur = ANSI[m[1]];
  }
  const rest = s.slice(last);
  if (rest) out.push(cur ? `<span class="${cur}">${rest}</span>` : rest);
  return out.join('');
}

/* ---------------- 日志 ---------------- */
const box = $('logbox');
const MAX_LINES = 1500;
let logN = 0;

function clearEmpty() {
  const e = box.querySelector('.empty');
  if (e) box.removeChild(e);
}

function newLine(raw) {
  clearEmpty();
  logN++;
  hintLog();
  const d = document.createElement('div');
  d.className = 'ln';
  // 智能体动作统一走运行日志：带 [AI] 前缀且没有自带着色的行，给个青色以便和主流程区分
  const r0 = String(raw == null ? '' : raw);
  const paint = r0.includes('[AI]') && !/\x1b\[/.test(r0);
  d.dataset.raw = paint ? `\x1b[36m${r0}\x1b[0m` : r0;
  d.innerHTML = fmt(d.dataset.raw);
  box.appendChild(d);
  S.lastLine = d;
  while (box.childElementCount > MAX_LINES) box.removeChild(box.firstElementChild);
  scrollDown();
}

function appendLine(txt) {
  if (!S.lastLine) return newLine(txt);
  S.lastLine.dataset.raw = (S.lastLine.dataset.raw || '') + txt;
  S.lastLine.innerHTML = fmt(S.lastLine.dataset.raw);
  scrollDown();
}

function replaceLine(txt) {
  if (!S.lastLine) return newLine(txt);
  S.lastLine.dataset.raw = txt;
  S.lastLine.innerHTML = fmt(txt);
  scrollDown();
}

let autoScroll = true;
box.addEventListener('scroll', () => {
  autoScroll = box.scrollHeight - box.scrollTop - box.clientHeight < 60;
});
function scrollDown() {
  if (autoScroll) box.scrollTop = box.scrollHeight;
}

/* ---------------- 底部日志面板：拖高度 / 收起 / 复制 / 清空 ---------------- */
// 默认高度按视口给（约 40%），知识库卡片收起后下面这块正好够看日志
const LOGD = { min: 92, def: Math.max(320, Math.round((window.innerHeight || 820) * 0.5)), h: 0 };
LOGD.h = LOGD.def;
// file:// 下个别环境会禁用 localStorage，读写都要兜底
const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
const dock = $('logDock');
const grip = $('logGrip');

function hintLog() {
  const el = $('logHint');
  if (!el) return;
  el.textContent = logN ? `共 ${logN} 行` : '';
}

function logEmpty() {
  box.innerHTML = '<div class="empty"><div class="etitle">准备就绪</div></div>';
}

// 上限：给上方工作区至少留 ~150px，同时不超过窗口 72%
function logMax() {
  const main = document.querySelector('.main');
  const h = main ? main.getBoundingClientRect().height : window.innerHeight;
  const room = h - 52 - 40 - 150;
  return Math.max(LOGD.min + 40, Math.min(room, Math.round(window.innerHeight * 0.72)));
}

function setLogH(h, persist) {
  LOGD.h = Math.max(LOGD.min, Math.min(logMax(), Math.round(h)));
  dock.classList.remove('folded');
  dock.style.setProperty('--logh', LOGD.h + 'px');
  if (persist) lsSet('jd.logh2', String(LOGD.h));
}

function logExpand() {
  dock.classList.remove('folded');
  lsSet('jd.logfold', '0');
}

(function logPanelInit() {
  if (!dock || !grip) return;
  const savedH = Number(lsGet('jd.logh2'));
  dock.style.setProperty('--logh', (savedH > 0 ? Math.min(savedH, 900) : LOGD.def) + 'px');
  LOGD.h = savedH > 0 ? savedH : LOGD.def;
  if (lsGet('jd.logfold') === '1') dock.classList.add('folded');
  setLogH(LOGD.h, false);
  logEmpty();
  hintLog();

  let drag = null;
  grip.addEventListener('pointerdown', e => {
    if (e.button !== 0) return;
    drag = { y: e.clientY, h: dock.offsetHeight || LOGD.h };
    dock.classList.add('dragging');
    document.body.classList.add('logdrag');
    try { grip.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
  });
  window.addEventListener('pointermove', e => {
    if (!drag) return;
    setLogH(drag.h - (e.clientY - drag.y), false);
  });
  const endDrag = () => {
    if (!drag) return;
    drag = null;
    dock.classList.remove('dragging');
    document.body.classList.remove('logdrag');
    lsSet('jd.logh2', String(LOGD.h));
  };
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  grip.addEventListener('dblclick', () => setLogH(LOGD.def, true));
  window.addEventListener('resize', () => {
    if (dock.classList.contains('folded')) return;
    if (LOGD.h > logMax()) setLogH(logMax(), true);
  });

  $('logFold').onclick = () => {
    const f = dock.classList.toggle('folded');
    lsSet('jd.logfold', f ? '1' : '0');
  };
  $('logClear').onclick = () => {
    box.innerHTML = '';
    S.lastLine = null;
    logN = 0;
    logEmpty();
    hintLog();
  };
  $('logCopy').onclick = async () => {
    // 复制时去掉 ANSI 颜色码，粘到聊天/文档里不带乱码
    const txt = [...box.querySelectorAll('.ln')]
      .map(d => String(d.dataset.raw || d.textContent).replace(/\x1b\[[0-9;]*m/g, ''))
      .join('\n');
    if (!txt.trim()) { toast('日志还是空的'); return; }
    try {
      await navigator.clipboard.writeText(txt);
      toast('日志已复制到剪贴板');
    } catch {
      toast('复制失败，可以拖动鼠标选中后 Ctrl+C');
    }
  };
})();

/* ---------------- 统计 ---------------- */
function paint() {
  $('stSent').textContent = S.sent;
  $('stFail').textContent = S.fail;
  $('stSkip').textContent = S.skip;
  $('stSeen').textContent = S.seen;
  $('progBar').style.width = Math.min(100, S.prog) + '%';
  $('stSent').parentElement.classList.toggle('hit', S.sent > 0);
  $('stFail').parentElement.classList.toggle('err', S.fail > 0);
}

function parseLine(raw) {
  const t = raw.replace(/\x1b\[\d+m/g, '');
  // 单条结果：[3/40] ✔ 岗位
  const one = t.match(/\[(\d+)\/(\d+)\]\s*([✔✘])/);
  if (one) {
    const [, i, n, mark] = one;
    S.prog = (Number(i) / Math.max(1, Number(n))) * 100;
    if (mark === '✔') S.sent++;
    else S.fail++;
    paint();
    return;
  }
  // 采集进度：[3/18] 采集「前端」
  const scan = t.match(/\[(\d+)\/(\d+)\]\s*采集/);
  if (scan) {
    S.prog = (Number(scan[1]) / Math.max(1, Number(scan[2]))) * 100 * 0.35;
    paint();
    return;
  }
  const pool = t.match(/池\s*(\d+)\s*→\s*符合条件\s*(\d+)/);
  if (pool) {
    S.seen = Number(pool[1]);
    S.prog = 40;
    paint();
    return;
  }
  if (/跳过/.test(t) && /\[/.test(t)) {
    S.skip++;
    paint();
  }
}

/* ---------------- 徽章 ---------------- */
function badge(cls, text) {
  const b = $('badge');
  b.className = 'badge ' + cls;
  b.innerHTML = '<span></span>' + esc(text);
}

/* ---------------- 平台切换 ---------------- */
function setPlatform(p) {
  if (S.running) return;
  flushKeywords();            // 先把刚敲进去的关键词落盘（四个平台共用一份）
  S.platform = p;
  document.querySelectorAll('#platSeg button').forEach(b => {
    b.classList.toggle('on', b.dataset.plat === p);
  });
  $('bossOpts') && $('bossOpts').classList.toggle('hide', p !== 'boss');
  $('nkOpts') && $('nkOpts').classList.toggle('hide', p !== 'nk');
  $('zhOpts') && $('zhOpts').classList.toggle('hide', p !== 'zh');
  $('lpOpts') && $('lpOpts').classList.toggle('hide', p !== 'lp');
  // BOSS 每日 150 位额度是硬上限，直接写在右上的小字里，不额外占一行
  const mh = $('maxHint');
  if (mh) mh.textContent = p === 'boss' ? '留空 = 不限 · 每日上限 150' : '留空 = 不限';
  const cur = S.city || '';
  const lcur = S.lpCity || '';
  if (p === 'lp') setNote('cityNote', lcur ? '只投该市岗位' : '');
  else if (p === 'zh') setNote('cityNote', cur ? (S.cityQueue.length > 1 ? `依次投 ${S.cityQueue.length} 个城市` : '') : '不选会默认搜北京', !cur);
  else if (p === 'nk') setNote('cityNote', cur ? '' : '不选＝全国');
  else setNote('cityNote', cur ? (S.cityQueue.length > 1 ? `依次投 ${S.cityQueue.length} 个城市` : '') : '请先选择城市', !cur);
  fillKeywords();
  fillEdu();
  fillMax(S.cfg ? (p === 'boss' ? S.cfg.bossMax : p === 'zh' ? S.cfg.zhMax : p === 'lp' ? S.cfg.lpMax : S.cfg.nkMax) : 40);
  if (p === 'lp') {
    $('cityCur').textContent = S.lpCity || '全国';
    $('cityInput').placeholder = '搜索城市（不选 = 全国）…';
    renderCityList('');
  } else {
    $('cityCur').textContent = cityLabel();
    $('cityInput').placeholder = '搜索全国 373 个城市…';
    renderCityList('');
  }
}

function fillEdu() {
  const nk = S.nkEdu || '不限';
  const el = $('eduChips');
  if (el) el.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.edu === nk));
  const zh = S.zhEdu || '不限';
  const zl = $('zhEduChips');
  if (zl) zl.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.edu === zh));
  const zt = ['all', 'fulltime', 'parttime', 'intern', 'campus'].includes(S.zhType) ? S.zhType : 'intern';
  const zc = $('zhTypeChips');
  if (zc) zc.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.ztype === zt));
  const bt = ['all', 'fulltime', 'parttime', 'intern'].includes(S.bossType) ? S.bossType : 'intern';
  const bc = $('bossTypeChips');
  if (bc) bc.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.btype === bt));
  document.querySelectorAll('.aiChips').forEach(box =>
    box.querySelectorAll('button').forEach(b => b.classList.toggle('on', (b.dataset.ai === '1') === !!S.aiFilter)));

  const lt = ['all', 'fulltime', 'parttime', 'intern'].includes(S.lpType) ? S.lpType : 'intern';
  const lc = $('lpTypeChips');
  if (lc) lc.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.lptype === lt));
  const le = S.lpEdu || '不限';
  const ll = $('lpEduChips');
  if (ll) ll.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.edu === le));
}

/* 关键词四个平台共用一份，切平台不改内容 */
function fillKeywords() {
  if (!S.cfg) return;
  const kw = (S.cfg.keywords && S.cfg.keywords.length)
    ? S.cfg.keywords
    : (S.cfg.bossKeywords || S.cfg.nkKeywords || S.cfg.zhKeywords || S.cfg.lpKeywords || []);
  $('kwInput').value = (kw || []).join(' ');
}

/* 关键词：只用空格分隔（连续空格、换行都算一个分隔符） */
function parseKeywords(raw) {
  return String(raw || '')
    .split(/\s+/)
    .map(x => x.trim())
    .filter(Boolean)
    .slice(0, 60);
}

/* 边打边记：输入后立刻写进内存，400ms 后落盘；切平台 / 关窗口都会先补一次 */
let kwTimer = null, kwDirty = null;
function rememberKeywords() {
  if (!S.cfg) return;
  S.cfg.keywords = parseKeywords($('kwInput').value);
  kwDirty = S.cfg;
  clearTimeout(kwTimer);
  kwTimer = setTimeout(flushKeywords, 400);
}
function flushKeywords() {
  clearTimeout(kwTimer);
  if (kwDirty) { try { bridge.saveCfg(kwDirty); } catch {} }
  kwDirty = null;
}
function bindKeywordMemory() {
  const el = $('kwInput');
  if (!el) return;
  el.addEventListener('input', rememberKeywords);
  el.addEventListener('blur', flushKeywords);
  window.addEventListener('beforeunload', flushKeywords);
}

function fillMax(n) {
  const v = Number(n) || 0;
  $('maxInput').value = (!v || v >= 999) ? '' : v;
}

/* ---------------- 投递报告（md）解析 ---------------- */
const clean = s => String(s).replace(/\*\*/g, '').replace(/`/g, '').trim();

/* 解析程序生成的报告 markdown（标题 / 键值 / 小节 / 表格 / 列表 / 引用） */
function parseReport(md) {
  const out = { title: '', meta: [], sections: [], notes: [] };
  let cur = null;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    if (/^#\s+/.test(line)) { out.title = clean(line.replace(/^#\s+/, '')); continue; }
    if (/^-{3,}$/.test(line)) continue;
    const h = line.match(/^#{2,3}\s+(.+)$/);
    if (h) { cur = { name: clean(h[1]), table: null, list: [] }; out.sections.push(cur); continue; }
    if (line.startsWith('>')) { out.notes.push(clean(line.replace(/^>\s?/, ''))); continue; }
    const li = line.match(/^[-*]\s+(.+)$/);
    if (li) {
      const txt = li[1];
      if (!cur) {
        const kv = txt.match(/^([^：:]{1,12})[：:]\s*(.*)$/);
        if (kv) out.meta.push({ k: kv[1].trim(), v: kv[2].trim() });
        else out.meta.push({ k: '', v: txt });
      } else cur.list.push(txt);
      continue;
    }
    if (line.startsWith('|')) {
      const cells = line.split('|').slice(1, -1).map(s => s.trim());
      if (!cells.length) continue;
      if (cells.every(c => /^:?-{2,}:?$/.test(c))) continue;
      if (!cur) { cur = { name: '', table: null, list: [] }; out.sections.push(cur); }
      if (!cur.table) cur.table = { head: cells, rows: [] };
      else cur.table.rows.push(cells);
      continue;
    }
    if (!cur) out.meta.push({ k: '', v: line });
    else cur.list.push(line);
  }
  return out;
}

const STAT_ORDER = ['扫描', '成功', '跳过', '失败'];

function buildReportHtml(md) {
  const r = parseReport(md);
  const html = [];

  // 统计卡
  const stats = [], rest = [];
  for (const m of r.meta) {
    if (STAT_ORDER.some(k => m.k.includes(k))) stats.push(m);
    else rest.push(m);
  }
  stats.sort((a, b) => {
    const ai = STAT_ORDER.findIndex(k => a.k.includes(k));
    const bi = STAT_ORDER.findIndex(k => b.k.includes(k));
    return ai - bi;
  });
  if (stats.length) {
    html.push('<div class="rvstats">');
    for (const s of stats) {
      const num = clean(s.v).replace(/[^\d.]/g, '') || '0';
      const cls = /成功/.test(s.k) ? 'ok' : /失败/.test(s.k) ? 'bad' : '';
      html.push(`<div class="rvstat ${cls}"><b>${esc(num)}</b><i>${esc(s.k)}</i></div>`);
    }
    html.push('</div>');
  }
  if (rest.length) {
    html.push('<div class="rvmeta">' + rest.map(m =>
      esc(m.k) ? `<span>${esc(m.k)}：<em>${esc(clean(m.v))}</em></span>` : `<span>${esc(clean(m.v))}</span>`
    ).join('') + '</div>');
  }

  // 小节
  for (const sec of r.sections) {
    if (sec.name) html.push(`<div class="rvh">${esc(sec.name)}</div>`);
    if (sec.table && sec.table.rows.length) {
      html.push('<div class="rvtw"><table class="rvtable"><thead><tr>');
      for (const th of sec.table.head) html.push(`<th>${esc(clean(th))}</th>`);
      html.push('</tr></thead><tbody>');
      for (const row of sec.table.rows) {
        html.push('<tr>');
        for (const td of row) html.push(`<td>${esc(clean(td))}</td>`);
        html.push('</tr>');
      }
      html.push('</tbody></table></div>');
    }
    if (sec.list.length) {
      html.push('<div class="rvlist">');
      for (const it of sec.list) {
        const parts = clean(it).split(/[｜|]/).map(x => x.trim()).filter(Boolean);
        const main = parts[0] || it;
        const reason = parts.slice(1).join(' · ');
        html.push(`<div class="rvitem"><span class="dot"></span><span>${esc(main)}${reason ? ` <span class="reason">${esc(reason)}</span>` : ''}</span></div>`);
      }
      html.push('</div>');
    }
  }

  if (r.notes.length) {
    html.push('<div class="rvmeta" style="margin-top:16px">' +
      r.notes.map(n => `<span>${esc(n)}</span>`).join('') + '</div>');
  }

  return html.join('') || '<div class="rvmeta">报告为空</div>';
}

/* ---------------- 历史任务 ---------------- */
const PLAT_LABEL = { boss: 'BOSS 直聘', nk: '牛客网', zh: '智联招聘', lp: '猎聘' };
const TASK_STATUS = {
  running: ['进行中', 'run'],
  stopped: ['已停止', 'warn'],
  done: ['已完成', 'ok'],
  failed: ['出错', 'bad'],
  empty: ['无可投岗位', 'idle'],
};

function fmtWhen(ms) {
  if (!ms) return '—';
  const d = new Date(ms), p = n => String(n).padStart(2, '0');
  const y = d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '-';
  return `${y}${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function statusPill(s) {
  const [txt, cls] = TASK_STATUS[s] || TASK_STATUS.done;
  return `<span class="pill ${cls}"><i></i>${esc(txt)}</span>`;
}

function taskName(t) {
  const n = t.platformName || PLAT_LABEL[t.platform] || '任务';
  const c = t.city ? ' · ' + t.city : (t.platform === 'lp' ? ' · 全国' : '');
  return `${n}${c}`;
}

function taskTitle(t) {
  return `${taskName(t)} · ${fmtWhen(t.updatedAt || t.createdAt)}`;
}

// 任务类型：采集只进池不投；投递是从岗位池勾选后投；海投是老的「采集后直接投」
const TASK_MODES = {
  collect: { label: '采集', cls: 'collect', tip: '只采集写进岗位池，没有投递' },
  apply: { label: '投递', cls: 'apply', tip: '从岗位池勾选后投递' },
  sea: { label: '采集+投递', cls: 'sea', tip: '海投模式：采完直接投' },
};
function taskMode(t) {
  const m = String((t && t.mode) || '');
  if (m === 'collect') return TASK_MODES.collect;
  if (m === 'pool') return TASK_MODES.apply;
  return TASK_MODES.sea;   // 旧记录没有 mode，当时只有一键「采集+投递」
}

function taskSubline(t) {
  if (t.legacy) return '旧版投递报告 · 没有任务快照，只能看内容';
  const st = t.stats || {};
  const kw = (t.keywords || []).slice(0, 3).join('，');
  const cond = [t.typeLabel && t.typeLabel !== '不限' ? t.typeLabel : '', t.edu || ''].filter(Boolean).join(' · ');
  const md = taskMode(t);
  const parts = (md === TASK_MODES.collect
    ? [`采集 ${st.collected || 0}`, `未投递`, kw, cond]
    : [
      t.max > 0 ? `目标 ${t.max}` : '不限量',
      `已投 ${st.sent || 0}`,
      st.failed ? `失败 ${st.failed}` : '',
      `采集 ${st.collected || 0}`,
      kw,
      cond,
    ]).filter(Boolean);
  return parts.join(' · ');
}

function renderTasks(list) {
  S.tasks = list || [];
  const wrap = $('taskList');
  if (!S.tasks.length) {
    wrap.innerHTML = '<div class="rep empty2">还没有任务记录，跑一次就会有</div>';
    return;
  }
  wrap.innerHTML = S.tasks.map(t => {
    const hot = t.status === 'stopped' || t.status === 'failed';
    const md = taskMode(t);
    return `
    <div class="rep${hot ? ' hot' : ''}" data-id="${esc(t.id)}">
      <div class="ic">${esc((t.platformName || t.platform || '?').slice(0, 1))}</div>
      <div class="m">
        <div class="n"><span class="rtag mode ${md.cls}">${md.label}</span>${esc(taskTitle(t))}${t.resumedBy ? '<span class="rtag">已续投</span>' : ''}</div>
        <div class="d">${esc(taskSubline(t))}</div>
      </div>
      ${statusPill(t.status)}
      <div class="go">${t.status === 'stopped' ? '继续 ›' : '查看 ›'}</div>
    </div>`;
  }).join('');
  wrap.querySelectorAll('.rep[data-id]').forEach(el => {
    el.onclick = () => openTask(el.dataset.id);
  });
}

function refreshTasks() {
  bridge.tasks().then(renderTasks).catch(() => {});
}

async function openTask(id) {
  const res = await bridge.getTask(id);
  if (!res || !res.ok) { toast((res && res.msg) || '任务记录读取失败'); return; }
  S.curTask = res.task;
  S.taskView = 'detail';
  $('taskList').classList.add('hide');
  $('taskView').classList.remove('hide');
  $('rvTitle').textContent = taskTitle(S.curTask);
  $('rvBody').innerHTML = buildTaskHtml(S.curTask);
  $('rvBody').scrollTop = 0;
  bindResumeBtn();
  bindTaskRows();
  paintTaskHead();
}

function paintTaskHead() {
  const t = S.curTask;
  if (!t) return;
  const inReport = S.taskView === 'report';
  // 「继续任务」已经移到详情正文顶部的提示条里（那里显眼），头部只留返回/报告/删除
  // 投递报告只在旧版记录里保留：新版任务的明细本来就在这一页
  const showReport = !!t.reportFile && (t.legacy || inReport);
  $('tvReport').classList.toggle('hide', !showReport);
  $('tvReport').textContent = inReport ? '任务详情' : '投递报告';
  $('tvDel').classList.toggle('hide', !!t.legacy || inReport);
}

// 详情页里「继续任务」大按钮的绑定（每次重绘正文都要重绑）
function bindResumeBtn() {
  const b = $('rbResume');
  if (b) b.onclick = resumeTask;
}

// 任务详情里的每一行 → 点开岗位快照（公司 / 实发开场白 / 舆情 / JD）
function bindTaskRows() {
  const box = $('rvBody');
  if (!box) return;
  box.querySelectorAll('.jrow[data-id]').forEach(el => {
    if (!el.dataset.id) return;
    el.onclick = () => openJobModal(el.dataset.id, {
      title: el.dataset.title || '', co: el.dataset.co || '', sal: el.dataset.sal || '',
    });
  });
}

function hideTaskView() {
  S.curTask = null;
  S.taskView = 'list';
  $('taskView').classList.add('hide');
  $('taskList').classList.remove('hide');
  refreshTasks();
}

function buildTaskHtml(t) {
  const h = [];
  const st = t.stats || {};

  if (t.legacy) {
    h.push('<div class="rvmeta"><span>旧版投递报告</span><span>这条记录没有任务快照，只能查看报告内容</span></div>');
    h.push('<div class="rvlist"><div class="rvitem"><span class="dot"></span><span>这是早期版本生成的报告，之后的每个任务都会记录完整条件和采集结果，可直接继续投递。</span></div></div>');
    return h.join('');
  }

  const sentIds = new Set((t.sentItems || []).map(x => x.id));
  const wait = (t.pool || []).filter(x => !sentIds.has(x.id));

  // 「继续任务」放成正文顶部的大按钮：原来挤在右上角那排小字里，很难发现
  if ((t.status === 'stopped' || t.status === 'failed') && !t.resumedBy) {
    const head = t.status === 'failed' ? '这条任务出错中断了，还能接着投' : '这条任务停在中途，还可以接着投';
    if (wait.length) {
      h.push(`<div class="resumebar">
        <div class="rbtx">
          <b>${head}</b>
          <span>还剩 <em>${wait.length}</em> 个岗位没投（已投的会自动跳过），续投不用重新搜一遍</span>
        </div>
        <button class="primary rbbtn" id="rbResume">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h13"></path><path d="M12 5l7 7-7 7"></path></svg>
          继续任务
        </button>
      </div>`);
    } else {
      h.push(`<div class="resumebar flat">
        <div class="rbtx">
          <b>这条任务的岗位都已经投过了</b>
          <span>继续也不会有新岗位。想再投请回左侧点「开始投递」，换个关键词或地区开新任务</span>
        </div>
      </div>`);
    }
  } else if (t.status === 'done' && !t.resumedBy) {
    h.push(`<div class="resumebar flat">
      <div class="rbtx">
        <b>这条任务已经结束</b>
        <span>任务结束后不能再继续；想再投请回左侧点「开始投递」开一条新任务</span>
      </div>
    </div>`);
  } else if (t.resumedBy) {
    h.push(`<div class="resumebar flat">
      <div class="rbtx">
        <b>这条任务已经续投过了</b>
        <span>接着投的是它续出来的那条新任务，去历史任务里找更新的那条</span>
      </div>
    </div>`);
  }

  h.push('<div class="rvstats">');
  h.push(`<div class="rvstat"><b>${st.collected || 0}</b><i>采集</i></div>`);
  h.push(`<div class="rvstat ok"><b>${st.sent || 0}</b><i>已投成功</i></div>`);
  h.push(`<div class="rvstat bad"><b>${st.failed || 0}</b><i>失败</i></div>`);
  const left = t.max > 0 ? Math.max(0, t.max - (st.sent || 0)) : '∞';
  h.push(`<div class="rvstat"><b>${left}</b><i>还差</i></div>`);
  h.push('</div>');

  h.push('<div class="rvmeta">' + [
    `<span>状态</span>${statusPill(t.status)}`,
    `<span>类型 <em>${taskMode(t).label}</em></span>`,
    `<span>地区 <em>${esc(t.city || '全国')}</em></span>`,
    t.typeLabel ? `<span>工作性质 <em>${esc(t.typeLabel)}</em></span>` : '',
    t.edu ? `<span>学历 <em>${esc(t.edu)}</em></span>` : '',
    `<span>目标 <em>${t.max > 0 ? t.max + ' 个' : '不限'}</em></span>`,
    `<span>开始 <em>${esc(fmtWhen(t.createdAt))}</em></span>`,
    t.resumedFrom ? '<span>由上次任务续投</span>' : '',
    t.resumedBy ? '<span>已续投到新任务</span>' : '',
  ].filter(Boolean).join('') + '</div>');

  h.push('<div class="rvh">检索关键词</div>');
  h.push('<div class="kwchips">' + ((t.keywords || []).length
    ? t.keywords.map(k => `<span>${esc(k)}</span>`).join('')
    : '<span class="kwnone">（没有记录）</span>') + '</div>');

  if ((t.sentItems || []).length) {
    h.push(`<div class="rvh">已投成功 ${t.sentItems.length}</div>`);
    h.push('<div class="rvtw"><table class="rvtable"><thead><tr><th>#</th><th>公司</th><th>岗位</th><th>薪资</th></tr></thead><tbody>');
    t.sentItems.forEach((x, i) => h.push(
      `<tr class="jrow" data-id="${esc(x.id || '')}" data-title="${esc(x.title || '')}" data-co="${esc(x.co || '')}" data-sal="${esc(x.sal || '')}">`
      + `<td>${i + 1}</td><td>${esc(x.co || '—')}</td><td>${esc(x.title)}</td><td>${esc(x.sal || '面议')}</td></tr>`));
    h.push('</tbody></table></div>');
  }

  if ((t.failedItems || []).length) {
    h.push(`<div class="rvh">失败 ${t.failedItems.length}</div>`);
    h.push('<div class="rvlist">');
    t.failedItems.slice(0, 60).forEach(x => h.push(
      `<div class="rvitem jrow" data-id="${esc(x.id || '')}" data-title="${esc(x.title || '')}" data-co="${esc(x.co || '')}" data-sal="${esc(x.sal || '')}">`
      + `<span class="dot bad"></span><span>${esc(x.title)} <span class="reason">${esc(x.co || '—')} · ${esc(x.reason || '未知')}</span></span></div>`));
    h.push('</div>');
  }

  if (wait.length) {
    h.push(`<div class="rvh">采集到但还没投 ${wait.length}</div>`);
    h.push('<div class="rvlist">');
    wait.slice(0, 100).forEach(x => h.push(
      `<div class="rvitem"><span class="dot"></span><span>${esc(x.title)} <span class="reason">${esc(x.co || '—')}${x.sal ? ' · ' + esc(x.sal) : ''}</span></span></div>`));
    h.push('</div>');
    if (wait.length > 100) h.push(`<div class="rvmeta"><span>只列出前 100 条，共 ${wait.length} 条</span></div>`);
  } else if (!(t.sentItems || []).length) {
    h.push('<div class="rvmeta"><span>这次没有采集到岗位</span></div>');
  }

  return h.join('');
}

async function toggleTaskReport() {
  const t = S.curTask;
  if (!t) return;
  if (S.taskView === 'report') {
    S.taskView = 'detail';
    $('rvBody').innerHTML = buildTaskHtml(t);
    bindResumeBtn();
    bindTaskRows();
    paintTaskHead();
    $('rvBody').scrollTop = 0;
    return;
  }
  const res = await bridge.readReport(t.reportFile);
  if (!res || !res.ok) { toast('报告读取失败'); return; }
  S.taskView = 'report';
  $('rvBody').innerHTML = buildReportHtml(res.content);
  paintTaskHead();
  $('rvBody').scrollTop = 0;
}

// 把历史任务的条件填回左侧表单，用户能先看到「续的是什么」，也能就地改
function applyTaskToForm(t) {
  setPlatform(t.platform === 'lp' ? 'lp' : t.platform);
  if (t.platform === 'lp') {
    if (lpCityList().includes(t.city)) setLpCity(t.city);
    else setLpCity('');
  } else if (t.city) {
    // 任务里可能记着多个城市（「广州 + 南宁」），恢复时逐个还原
    S.cityQueue = [];
    const names = String(t.city).split(/[+、,，\s]+/).map(x => x.trim()).filter(Boolean);
    let bad = '';
    for (const n of names) { if (!setCity(n) && !bad) bad = n; }
    if (!S.cityQueue.length) {
      S.city = '';
      $('cityCur').textContent = '未选择';
      setNote('cityNote', `城市「${bad || t.city}」不可用，请重选`, true);
      toast(`历史任务里的城市「${bad || t.city}」已不可用，请重新选城市`);
    }
  }
  if (t.platform === 'boss' && t.type) S.bossType = t.type;
  if (t.platform === 'nk') { if (t.type) S.nkType = t.type; if (t.edu) S.nkEdu = t.edu; }
  if (t.platform === 'zh') { if (t.type) S.zhType = t.type; if (t.edu) S.zhEdu = t.edu; }
  if (t.platform === 'lp') { if (t.type) S.lpType = t.type; if (t.edu) S.lpEdu = t.edu; }
  fillEdu();

  $('kwInput').value = (t.keywords || []).join(' ');
  const left = t.max > 0 ? Math.max(1, t.max - ((t.stats && t.stats.sent) || 0)) : 0;
  $('maxInput').value = left > 0 ? String(left) : '';
  const w = $('kwWrap');
  if (w.classList.contains('hide')) { w.classList.remove('hide'); $('kwToggle').textContent = '收起'; }
}

function resumeTask() {
  const t = S.curTask;
  if (!t || t.legacy) return;
  if (t.status !== 'stopped' && t.status !== 'failed') {
    toast(t.resumedBy ? '这条任务已经续投过了，去历史任务里打开新的那条' : '只有中途停止或出错的任务才能继续');
    return;
  }
  if (t.resumedBy) { toast('这条任务已经续投过了，去历史任务里打开新的那条'); return; }
  if (S.running) { toast('正在投递中，先停止再继续'); return; }
  applyTaskToForm(t);
  if ((t.platform === 'boss' || t.platform === 'zh') && !S.city) {
    toast('这条任务没有记录城市，请先选一个城市再继续');
    return;
  }
  // 日志已经常驻在底部，续投时直接开始，并把日志面板展开
  logExpand();
  start({ resumeFrom: t.id });
}

/* ---------------- 启动任务 ---------------- */
function start(extra) {
  if (S.running) return;
  logExpand();               // 开始投递就把底部日志展开，能立刻看到进度
  if (U.forced && !$('upMask').classList.contains('hide')) {
    toast('请先完成更新再开始投递');
    return;
  }
  if (S.platform === 'boss' && !S.city) {
    setNote('cityNote', '请先选择城市', true);
    $('cityInput').focus();
    return;
  }
  if (S.platform === 'zh' && !S.city) {
    setNote('cityNote', '智联要先选城市，否则会搜北京', true);
    $('cityInput').focus();
    return;
  }
  const raw = $('maxInput').value.trim();
  const n = Number(raw);
  // 留空 / 0 / 负数 / 非数字 = 不限，由平台自身额度兜底
  const max = (raw === '' || !Number.isFinite(n) || n <= 0)
    ? 0
    : Math.min(999, Math.floor(n));
  const keywords = parseKeywords($('kwInput').value);
  if (!keywords.length) {
    const wrap = $('kwWrap');
    if (wrap.classList.contains('hide')) { wrap.classList.remove('hide'); $('kwToggle').textContent = '收起'; }
    $('kwInput').focus();
    toast('请先填写检索关键词');
    return;
  }

  // 重置统计
  S.sent = S.fail = S.skip = S.seen = 0;
  S.prog = 0;
  S.lastLine = null;
  box.innerHTML = '';
  paint();
  autoScroll = true;

  badge('run', '运行中');
  setRunning(true, 'sea');
  $('footMsg').textContent = S.platform === 'boss'
    ? `正在投递 · ${cityLabel()}`
    : S.platform === 'zh'
      ? `正在投递 · 智联 ${cityLabel()}`
      : S.platform === 'lp'
        ? `正在投递 · 猎聘 ${S.lpCity || '全国'}`
        : `正在投递 · 牛客${S.city ? ' ' + cityLabel() : '（全国）'}`;

  const queue = S.platform === 'lp' ? [] : (S.cityQueue || []).slice();
  bridge.start({
    platform: S.platform,
    city: S.platform === 'lp' ? (S.lpCity || '') : S.city,
    cities: queue,
    max,
    keywords,
    bossType: S.bossType,
    aiFilter: !!S.aiFilter,
    nkType: S.nkType,
    nkEdu: S.nkEdu,
    zhType: S.zhType,
    zhEdu: S.zhEdu,
    lpType: S.lpType,
    lpEdu: S.lpEdu,
    resumeFrom: (extra && extra.resumeFrom) || '',
  });

  // 记住关键词与数量
  if (S.cfg) {
    if (S.platform === 'boss') {
      S.cfg.keywords = keywords; S.cfg.bossMax = max; S.cfg.bossType = S.bossType; S.cfg.aiFilter = S.aiFilter; S.cfg.city = S.city;
    } else if (S.platform === 'zh') {
      S.cfg.keywords = keywords; S.cfg.zhMax = max;
      S.cfg.zhType = S.zhType; S.cfg.zhEdu = S.zhEdu;
      S.cfg.city = S.city;
    } else if (S.platform === 'lp') {
      S.cfg.keywords = keywords; S.cfg.lpMax = max;
      S.cfg.lpType = S.lpType; S.cfg.lpEdu = S.lpEdu; S.cfg.lpCity = S.lpCity;
    } else {
      S.cfg.keywords = keywords; S.cfg.nkMax = max;
      S.cfg.nkRecruitType = S.nkType; S.cfg.nkEdu = S.nkEdu;
      S.cfg.city = S.city;
    }
    if (S.platform !== 'lp') S.cfg.cities = (S.cityQueue || []).slice(0, MAX_CITIES);
    bridge.saveCfg(S.cfg);
  }
}

function setRunning(on, mode) {
  S.running = on;
  S.runMode = on ? (mode || S.runMode || 'sea') : '';
  S.stopping = false;
  $('btnStart').disabled = on;
  $('btnStart').querySelector('span').textContent = on
    ? (S.runMode === 'collect' ? '采集中…' : '投递中…')
    : '开始采集';
  if ($('btnSea')) $('btnSea').disabled = on;
  $('btnStop').classList.toggle('hide', !on);
  $('btnStop').disabled = false;
  $('btnStop').textContent = '停止';
  $('btnCloseBr').classList.add('hide');   // 状态一变先收起，任务结束后再按需显示
  // 跑任务时禁用池里的投递入口（工具栏「投递选中」+ 详情「直接投递」）
  try { syncSelUI(); } catch {}
}

/* ---------------- 事件 ---------------- */
bridge.on('log', p => {
  if (!p) return;
  if (p.mode === 'begin') newLine(p.text);
  else if (p.mode === 'append') appendLine(p.text);
  else if (p.mode === 'replace') { replaceLine(p.text); parseLine(p.text); }
  else { newLine(p.text); parseLine(p.text); }
});

bridge.on('state', s => {
  setRunning(!!s.running, s && s.mode);
  if (s.running) badge('run', s.mode === 'collect' ? '采集中' : '运行中');
});

bridge.on('pool:done', r => {
  setRunning(false);
  if (r && r.ok) {
    if (r.stopped) {
      badge('idle', '已停止');
      $('footMsg').textContent = `已停止 · 本次新增 ${r.added || 0} 条`;
    } else {
      badge('ok', '采集完成');
      $('footMsg').textContent = `采集完成 · 新增 ${r.added || 0} 条 · 池内更新 ${r.updated || 0} 条 · 池共 ${r.total || 0} 条`;
      toast(`采集完成：新增 ${r.added || 0} 条，去岗位池看看`);
    }
    switchTab('pool');
    $('btnCloseBr').classList.remove('hide');
  } else if (r && r.stopped) {
    badge('idle', '已停止');
    $('footMsg').textContent = r.msg || '已手动停止';
  }
  poolRefresh(false);
});

bridge.on('pool:error', msg => {
  setRunning(false);
  badge('bad', '出错');
  newLine(`\x1b[31m  ✘ ${msg}\x1b[0m`);
  $('footMsg').textContent = msg;
  toast(msg || '采集出错');
});

// 正常拦截（有任务在跑 / 正在补全 / 没勾选…）：只提示，不把状态灯打成「出错」
bridge.on('pool:notice', msg => {
  newLine(`\x1b[33m  ! ${msg}\x1b[0m`);
  $('footMsg').textContent = msg || '';
  toast(msg || '');
});

bridge.on('run:done', r => {
  setRunning(false);
  S.prog = 100;
  if (r.ok) {
    S.sent = r.sent; S.fail = r.failed; S.skip = r.skipped;
    if (r.aborted) {
      badge('idle', '已中断');
      $('footMsg').textContent = `已中断 · 成功 ${r.sent} · 失败 ${r.failed} · 可在「历史任务」里继续`;
    } else {
      badge(r.stopped ? 'idle' : 'ok', r.stopped ? '已停止' : '已完成');
      $('footMsg').textContent = r.stopped
        ? `已停止 · 已投成功 ${r.sent} · 失败 ${r.failed} · 跳过 ${r.skipped}`
        : `完成 · 成功 ${r.sent} · 失败 ${r.failed} · 跳过 ${r.skipped}`;
    }
  } else {
    const stopped = /停止/.test(r.msg || '');
    badge('idle', stopped ? '已停止' : '无结果');
    $('footMsg').textContent = r.msg || '本轮没有可投递的岗位';
  }
  paint();
  refreshTasks();
  try { poolRefresh(false); } catch {}
  if (P.applyInfo) {
    const info = P.applyInfo; P.applyInfo = null;
    if (info.single) {
      const sent = (r && r.sent) || 0;
      toast(sent
        ? `已投递「${info.title}」，可在「显示已投递」里回看`
        : `「${info.title}」没投出去（失败 ${(r && r.failed) || 0} · 跳过 ${(r && r.skipped) || 0}）`);
    }
  }
  if (r.reportFile) newLine(`\x1b[32m  ✔ 报告已保存：${r.reportFile}\x1b[0m`);
  if (r.stopped || r.aborted) {
    newLine(`\x1b[33m  ! 任务已存档，去「历史任务」点这条记录可以接着投\x1b[0m`);
  }
  // 跑完了就把「关闭浏览器」露出来：投递用的那个窗口留着没用，还占内存
  $('btnCloseBr').classList.remove('hide');
});

bridge.on('run:error', msg => {
  setRunning(false);
  P.applyInfo = null;
  badge('bad', '出错');
  S.prog = 0;
  paint();
  newLine(`\x1b[31m  ✘ ${msg}\x1b[0m`);
  $('footMsg').textContent = msg;
});

/* ---------------- 初始化 ---------------- */
// 默认明亮主题（老用户存过 dark 的仍按自己的选择走）
let savedTheme = 'light';
try { savedTheme = localStorage.getItem(THEME_KEY) || 'light'; } catch {}
applyTheme(savedTheme, false);

/* ---------------- 版本更新 ---------------- */
const U = { info: null, forced: false, stage: 'idle', file: '', pct: 0 };

function fmtSize(n) {
  if (!n) return '';
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + ' GB';
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + ' MB';
  return Math.max(1, Math.round(n / 1024)) + ' KB';
}

function fmtSpeed(bps) {
  if (!bps || bps < 1024) return '';
  if (bps >= 1024 ** 2) return (bps / 1024 ** 2).toFixed(1) + ' MB/s';
  return Math.round(bps / 1024) + ' KB/s';
}

function toast(msg, ms = 2600) {
  const el = $('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hide');
  // 重新触发一次弹入动画，连续提示也能看清
  el.style.animation = 'none';
  void el.offsetWidth;
  el.style.animation = '';
  clearTimeout(toast._t);
  toast._t = setTimeout(() => el.classList.add('hide'), ms);
}

function showUpdate(info) {
  const m = info && info.manifest;
  if (!m || !m.version) return;
  if (U.info && U.info.manifest.version === m.version
      && !$('upMask').classList.contains('hide')) return;

  U.info = { manifest: m, current: info.current || S.version || '' };
  U.forced = !!m.forced;
  U.stage = 'idle';
  U.file = '';

  $('upCard').classList.toggle('force', U.forced);
  $('upTitle').innerHTML = (U.forced ? '需要更新到新版本 ' : '发现新版本 ')
    + `<b>v${esc(m.version)}</b>`;
  $('upSub').textContent = `当前 v${U.info.current || '—'}  →  最新 v${m.version}`;
  $('upFlag').textContent = '可选更新';
  $('upFlag').classList.toggle('hide', U.forced);

  const notes = (m.notes || []).filter(Boolean);
  $('upNotes').innerHTML = notes.length
    ? '<ul>' + notes.map(n => `<li>${esc(n)}</li>`).join('') + '</ul>'
    : '<p>本次更新优化了稳定性与使用体验，建议升级到最新版本。</p>';

  $('upMeta').innerHTML = [
    m.size ? `安装包 <i>${fmtSize(m.size)}</i>` : '',
    m.pubDate ? `发布 <i>${esc(m.pubDate)}</i>` : '',
  ].filter(Boolean).join('<em>·</em>');

  $('upLater').classList.toggle('hide', U.forced);
  $('upLater').textContent = '稍后再说';
  $('upLater').disabled = false;
  $('upNow').disabled = false;
  $('upNow').textContent = '立即更新';
  $('upProg').classList.add('hide');
  $('upErr').classList.add('hide');
  $('upBar').style.width = '0%';
  $('upMask').classList.remove('hide');

  $('ver').classList.add('new');
  bridge.setForcing(U.forced);
}

function hideUpdate() {
  $('upMask').classList.add('hide');
  $('ver').classList.remove('new');
  bridge.setForcing(false);
  U.stage = 'idle';
}

async function downloadAndInstall() {
  if (!U.info || U.stage === 'downloading') return;
  const m = U.info.manifest;
  const btn = $('upNow');

  U.stage = 'downloading';
  btn.disabled = true;
  btn.textContent = '正在下载…';
  $('upErr').classList.add('hide');
  $('upProg').classList.remove('hide');
  $('upBar').style.width = '0%';
  $('upPct').textContent = '0%';
  $('upSpd').textContent = '';
  $('upLater').disabled = true;

  const r = await bridge.downloadUpdate(m.version);
  $('upLater').disabled = false;

  if (!r || !r.ok) {
    U.stage = 'error';
    btn.disabled = false;
    btn.textContent = '重试';
    $('upErr').textContent = '下载失败：' + ((r && r.msg) || '请检查网络后重试');
    $('upErr').classList.remove('hide');
    return;
  }

  U.file = r.file;
  U.stage = 'ready';
  $('upBar').style.width = '100%';
  $('upPct').textContent = '100%';
  $('upSpd').textContent = '下载完成';

  const ins = await bridge.installUpdate();
  if (ins && ins.dev) {
    btn.textContent = '已下载';
    $('upErr').classList.add('hide');
    $('upLater').classList.remove('hide');
    // 开发模式跑不了安装程序，留一个退出口；正式版强制更新时没有这个按钮
    $('upLater').textContent = U.forced ? '退出（开发模式）' : '关闭';
    bridge.setForcing(false);
    toast('安装包已下载：' + r.file, 6000);
    return;
  }
  if (ins && ins.ok === false) {
    U.stage = 'error';
    btn.disabled = false;
    btn.textContent = '重试';
    $('upErr').textContent = '无法启动安装程序：' + (ins.msg || '');
    $('upErr').classList.remove('hide');
    return;
  }
  btn.textContent = '正在启动安装程序…';
  $('upSub').textContent = '应用即将关闭，安装完成后会自动重新打开';
}

async function checkUpdates() {
  if (S.running) { toast('投递进行中，结束后再检查更新'); return; }
  const btn = $('ver');
  if (btn.disabled) return;
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = '检查中…';
  let r = null;
  try { r = await bridge.checkUpdate(); } catch (e) { r = { ok: false, msg: e.message }; }
  btn.disabled = false;
  btn.textContent = label;

  if (!r || !r.ok) {
    if (r && r.reason === 'no-source') toast('暂未配置更新源，发布新版本后会自动提示');
    else toast('检查更新失败：' + ((r && r.msg) || '网络异常'));
    return;
  }
  if (!r.available) {
    toast('已是最新版本 v' + (r.current || S.version || ''));
    return;
  }
  showUpdate({ manifest: r.manifest, current: r.current });
}

/* ---------------- 智能体 ---------------- */
const AI = { state: null, kb: null, loaded: false, sendMode: 1, agreeMode: 1, greetMode: 0, busy: false, pendingCount: null, recent: [], soft: false, pendSig: '', pendDraft: {}, pendNeed: false, memSig: '', recentSig: '', recentOpen: {}, recentDraft: {}, recentNeed: false };

// 关键词输入框下的提示只在「AI 生成」时出现，平时整行不占位
function kwTip(t) {
  const p = $('aiKwNote'), s = $('aiKwTip');
  if (!p || !s) return;
  s.textContent = t || '';
  p.hidden = !t;
}

// 智能体动作统一进底部运行日志，不再单独开面板

function renderAiPending(list) {
  const box = $('aiPendingList'), hint = $('aiPendingHint'), badge = $('aiTabBadge');
  const items = Array.isArray(list) ? list : [];
  if (badge) {
    badge.textContent = items.length > 99 ? '99+' : String(items.length);
    badge.classList.toggle('hide', !items.length);
  }
  if (hint) hint.textContent = items.length ? `${items.length} 条待确认 · 写回复思路，AI 生成具体回复并发送` : '有需要你拍板的问题时会出现在这里';
  const prev = AI.pendingCount;
  AI.pendingCount = items.length;
  if (prev !== null && items.length > prev) toast(`有 ${items.length} 条 HR 消息需要你确认`);
  if (!box) return;
  const sig = JSON.stringify(items.map(x => [x.id, x.msg, x.question, x.draft || '']));
  const focused = box.contains(document.activeElement);
  // 定时刷新（soft）时只要光标还在这个列表里就绝不重绘，避免把正在写的思路/已展开的编辑框冲掉；
  // 主动刷新（点发送/忽略后）只有数据变了才重绘，且用 AI.pendDraft 还原还没发的草稿。
  if (focused && (AI.soft || sig === AI.pendSig)) { AI.pendNeed = true; return; }
  if (sig === AI.pendSig && box.childElementCount) return;
  AI.pendSig = sig;
  AI.pendNeed = false;
  if (!items.length) { box.innerHTML = '<div class="pdempty">暂无待确认的问题</div>'; return; }
  box.innerHTML = items.map(it => {
    const id = escHtml(it.id || '');
    const val = AI.pendDraft[it.id || ''] != null ? AI.pendDraft[it.id || ''] : (it.idea || '');
    return `<div class="penditem" data-id="${id}">
      <div class="pendhead"><b>${escHtml(it.name || 'HR')}</b>${it.job ? `<span class="pendjob">${escHtml(it.job)}</span>` : ''}</div>
      <div class="pendmsg">HR：${escHtml(it.msg || '')}</div>
      <div class="pendq">${escHtml(it.question || '需要你确认一下')}</div>
      ${it.draft ? `<div class="penddraft">AI 参考：${escHtml(it.draft)}</div>` : ''}
      <textarea class="pendidea" rows="2" spellcheck="false" placeholder="写你的回复思路（意思 / 条件 / 偏好），AI 会按它组织成发给 HR 的话。比如：这周可以，周三周四都行，优先周三，能自己订票">${escHtml(val)}</textarea>
      <div class="pendbar"><button class="primary sm pend-send">按思路生成并发送</button><button class="ghost sm pend-skip">忽略</button><span class="hint pendtip"></span></div>
    </div>`;
  }).join('');
}

function renderAiLearn(l) {
  const out = $('aiLearnOut'), hint = $('aiLearnHint');
  const count = Number(l && l.count) || 0;
  if (hint) {
    let t = count ? `已从 ${count} 段对话自动总结` : '聊天中自动积累经验，让回复更像本人';
    if (l && l.at) { const d = new Date(l.at); t += ` · 最近 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`; }
    hint.textContent = t;
  }
  if (out) out.textContent = (l && l.text && String(l.text).trim()) || '还没有足够的对话样本：值守回复几条，或点右上「立即总结」后这里会出现经验卡。';
}

function aiSetState(st, soft) {
  if (!st || st.ok === false) return;
  AI.state = st;
  AI.soft = !!soft;
  const badge = $('aiState');
  if (st.watch && st.watch.running) {
    const st2 = st.watch.stats || {};
    badge.textContent = `值守中 · 已回 ${st2.replied || 0}` + (st2.agreed ? ` · 同意 ${st2.agreed}` : '');
    badge.classList.add('on');
    badge.classList.remove('err');
  } else if (!st.hasKey) {
    badge.textContent = '待填 API Key';
    badge.classList.remove('on');
    badge.classList.add('err');
  } else if (!st.kb.resumeLen && !st.kb.profileFilled) {
    badge.textContent = '待建知识库';
    badge.classList.remove('on');
    badge.classList.add('err');
  } else {
    badge.textContent = '已就绪 · 未值守';
    badge.classList.remove('on');
    badge.classList.remove('err');
  }

  const w = $('aiWatch');
  if (w) {
    const running = !!(st.watch && st.watch.running);
    w.textContent = running ? '运行中' : '未运行';
    w.classList.toggle('on', running);
    $('aiStart').classList.toggle('hide', running);
    $('aiStop').classList.toggle('hide', !running);
    const sub = $('aiWatchSub');
    if (running) {
      const t = st.watch.lastScan ? new Date(st.watch.lastScan).toLocaleTimeString() : '—';
      const st2 = st.watch.stats || {};
      sub.textContent = `上次扫描 ${t} · 已回 ${st2.replied || 0} · 同意简历 ${st2.agreed || 0} · 跳过 ${st2.skipped || 0} · 失败 ${st2.failed || 0}`
        + (st.watch.activeName ? ` · 盯「${st.watch.activeName}」` : '')
        + (st.watch.lastError ? ` · ${st.watch.lastError}` : '');
    } else {
      sub.textContent = '开启后每 30 秒把消息页置前扫一次未读';
    }
  }
  AI.sendMode = st.autoSend ? 1 : 0;
  const chips = $('aiSendMode');
  if (chips) chips.querySelectorAll('button').forEach(b => b.classList.toggle('on', Number(b.dataset.send) === AI.sendMode));
  AI.agreeMode = st.autoAgreeResume === false ? 0 : 1;
  const agreeChips = $('aiAgreeMode');
  if (agreeChips) agreeChips.querySelectorAll('button').forEach(b => b.classList.toggle('on', Number(b.dataset.agree) === AI.agreeMode));
  renderAiPending(st.pending || []);
  renderAiLearn(st.learned || {});
  renderAiMemory(st.memory || []);
  refreshAiRecent(!!soft);
  AI.soft = false;
}

function renderAiMemory(list) {
  const box = $('aiMemoryList');
  if (!box) return;
  const items = Array.isArray(list) ? list : [];
  const sig = JSON.stringify(items.map(x => x.id));
  if (sig === AI.memSig && box.childElementCount) return;
  AI.memSig = sig;
  if (!items.length) { box.innerHTML = '<div class="pdempty">还没有记忆：对话里会自动积累，也可以手动添加或纠正回复</div>'; return; }
  box.innerHTML = items.slice().reverse().map(it => {
    const k = it.kind === 'correction' ? '纠正' : (it.kind === 'learned' ? '自动' : '手动');
    return `<div class="memitem" data-id="${escHtml(it.id)}">
      <span class="memkind ${escHtml(it.kind || '')}">${k}</span>
      <span class="memtext">${escHtml(it.text || '')}</span>
      <button class="link sm mem-del" title="删除这条记忆">删除</button>
    </div>`;
  }).join('');
}

async function refreshAiRecent(soft) {
  const box = $('aiRecentList');
  if (!box || !bridge.agentRecentReplies) return;
  try {
    const r = await bridge.agentRecentReplies(12);
    AI.recent = (r && r.items) || [];
    renderAiRecent(false, soft);
  } catch {}
}

function renderAiRecent(force, soft) {
  const box = $('aiRecentList');
  if (!box) return;
  const items = AI.recent || [];
  const sig = JSON.stringify(items.map(x => [x.t, x.reply]));
  const softFlag = soft === undefined ? AI.soft : !!soft;
  const focused = box.contains(document.activeElement);
  if (focused && (softFlag || sig === AI.recentSig)) { AI.recentNeed = true; return; }
  if (!force && sig === AI.recentSig && box.childElementCount) return;
  AI.recentSig = sig;
  AI.recentNeed = false;
  if (!items.length) { box.innerHTML = '<div class="pdempty">还没有自动回复记录</div>'; return; }
  box.innerHTML = items.map((it, i) => {
    const d = it.t ? new Date(it.t) : null;
    const time = d ? `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}` : '';
    const key = String(it.t || (it.name + '_' + i));
    const open = !!AI.recentOpen[key];
    const dr = AI.recentDraft[key] || {};
    const right = dr.right != null ? dr.right : (it.reply || '');
    const note = dr.note || '';
    const resend = !!dr.resend;
    return `<div class="recitem" data-i="${i}" data-key="${escHtml(key)}">
      <div class="rechead"><b>${escHtml(it.name || 'HR')}</b><span class="recjob">${escHtml(it.job || '')}</span><span class="rectime">${time}</span></div>
      <div class="rechr">HR：${escHtml(String(it.hr || '').slice(0, 140))}</div>
      <div class="recme">我：${escHtml(String(it.reply || '').slice(0, 180))}</div>
      <div class="recbar"><button class="ghost sm rec-edit">纠正</button><span class="hint rectip"></span></div>
      <div class="recedit${open ? '' : ' hide'}">
        <textarea class="recright" rows="2" spellcheck="false" placeholder="正确的回复应该怎么写">${escHtml(right)}</textarea>
        <input class="recnote" placeholder="原因 / 以后注意（可选），比如：直接答复，不要把思路发给 HR" autocomplete="off" value="${escHtml(note)}">
        <label class="recresend-wrap"><input type="checkbox" class="recresend"${resend ? ' checked' : ''}> 同时把更正后的回复发给 HR</label>
        <div class="recbar"><button class="primary sm rec-save">保存纠正</button><button class="ghost sm rec-cancel">取消</button><span class="hint rectip2"></span></div>
      </div>
    </div>`;
  }).join('');
}

function aiFillCfg(st) {
  $('aiBase').value = st.baseUrl || 'https://api.deepseek.com';
  $('aiModel').value = st.model || 'deepseek-v4-flash';
  $('aiMaxChars').value = st.maxChars || 60;
  $('aiPoll').value = st.pollSec || 30;
  $('aiDelayMin').value = st.delayMin || 20;
  $('aiDelayMax').value = st.delayMax || 90;
  $('aiMaxPerHour').value = st.maxPerHour || 3;
  $('aiKey').placeholder = st.hasKey ? `已保存 ${st.keyMask}（留空表示不修改）` : 'sk-…';
  if ($('aiBochaKey')) $('aiBochaKey').placeholder = st.hasBocha ? `已保存 ${st.bochaMask}（留空表示不修改）` : '在 open.bochaai.com 申请';
  if ($('aiGreetChars')) $('aiGreetChars').value = st.greetChars || 110;
  AI.greetMode = st.greetAi === true ? 1 : 0;
  greetRender(st);
}

// 开场白开关：首页和「值守与设置」里各有一份，状态统一从这里刷
function greetRender(st) {
  const s = st || AI.state || {};
  const on = AI.greetMode === 1;
  const hasKey = !!s.hasKey;
  const sw = $('greetSw');
  if (sw) {
    sw.classList.toggle('on', on);
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
  }
  const state = $('greetState');
  if (state) state.textContent = on ? (hasKey ? '已开启' : '缺 Key') : '未开启';
  const note = $('greetNote');
  if (note) {
    note.textContent = on
      ? (hasKey
        ? '投递时先读岗位 JD，再结合知识库写一句开场白。'
        : '还没填 API Key，填完才会生效。')
      : '不开启就走平台默认流程。';
    note.classList.toggle('warn', on && !hasKey);
  }
  const go = $('greetGoCfg');
  if (go) go.classList.toggle('hide', !(on && !hasKey));
  const gm = $('aiGreetMode');
  if (gm) gm.querySelectorAll('button').forEach(b => b.classList.toggle('on', Number(b.dataset.greet) === AI.greetMode));
}

async function setGreet(on, save) {
  AI.greetMode = on ? 1 : 0;
  greetRender();
  if (!save) return;
  let st = null;
  try {
    st = await bridge.agentCfgSave({ greetAi: AI.greetMode === 1 });
  } catch {}
  if (st && st.ok !== false) { aiSetState(st); greetRender(st); }
  if (AI.greetMode === 1) {
    newLine('[AI] 已开启投递开场白：投递前按岗位 JD + 知识库生成个性化招呼');
    if (!(AI.state && AI.state.hasKey)) newLine('[AI] ! 还没填 API Key，去「智能体 · 值守与设置」填完才会生效');
  } else {
    newLine('[AI] 已关闭投递开场白：投递走平台默认流程');
  }
}

function aiFillProfile(p) {
  p = p || {};
  $('aiPName').value = p.name || '';
  $('aiPDegree').value = p.degree || '';
  $('aiPMajor').value = p.major || '';
  $('aiPStatus').value = p.status || '';
  $('aiPYears').value = p.years || '';
  $('aiPRole').value = p.expectRole || '';
  $('aiPCity').value = p.expectCity || '';
  $('aiPSkills').value = (p.skills || []).join('、');
  $('aiPProjects').value = (p.projects || []).join('；');
  $('aiPIntro').value = p.intro || '';
}

function aiFillKb(kb) {
  if (!kb) return;
  AI.kb = kb;
  $('aiResume').value = kb.resume || '';
  $('aiResumeLen').textContent = (kb.resume || '').length + ' 字';
  aiFillProfile(kb.profile);
  $('aiQa').value = kb.qa || '';
  $('aiRules').value = kb.rules || '';
  if ($('aiGreetSkill')) $('aiGreetSkill').value = kb.greet || '';
}

async function aiRefresh(force) {
  try {
    const st = await bridge.agentState();
    if (st && st.ok !== false) aiSetState(st, force === false);
    if (!AI.loaded || force) {
      const kb = await bridge.agentKb();
      if (kb && !kb.msg) aiFillKb(kb);
      AI.loaded = true;
    }
    if (st && st.ok !== false && !AI.cfgFilled) {
      aiFillCfg(st);
      AI.cfgFilled = true;
    }
  } catch {}
}

async function aiSaveKb() {
  const split = (v, re) => String(v || '').split(re).map(s => s.trim()).filter(Boolean);
  const patch = {
    resume: $('aiResume').value,
    qa: $('aiQa').value,
    rules: $('aiRules').value,
    greet: $('aiGreetSkill') ? $('aiGreetSkill').value : undefined,
    profile: {
      name: $('aiPName').value.trim(),
      degree: $('aiPDegree').value.trim(),
      major: $('aiPMajor').value.trim(),
      status: $('aiPStatus').value.trim(),
      years: $('aiPYears').value.trim(),
      expectRole: $('aiPRole').value.trim(),
      expectCity: $('aiPCity').value.trim(),
      skills: split($('aiPSkills').value, /[、,，;；\s]+/),
      projects: split($('aiPProjects').value, /[;；\n]+/),
      intro: $('aiPIntro').value.trim(),
    },
  };
  const r = await bridge.agentKbSave(patch);
  const tip = $('aiSaveTip');
  if (r && r.ok) {
    tip.textContent = '已保存到本地知识库';
    newLine('[AI] 知识库已保存');
    aiRefresh();
  } else {
    tip.textContent = (r && r.msg) || '保存失败';
  }
  setTimeout(() => { if (tip.textContent) tip.textContent = ''; }, 4000);
}

function aiBind() {
  // 面板内三个子页
  document.querySelectorAll('.aisub button[data-ai]').forEach(b => {
    b.onclick = () => {
      document.querySelectorAll('.aisub button[data-ai]').forEach(x => x.classList.toggle('on', x === b));
      const k = b.dataset.ai;
      $('aiKb').classList.toggle('hide', k !== 'kb');
      $('aiRun').classList.toggle('hide', k !== 'run');
    };
  });

  $('aiResume').oninput = () => { $('aiResumeLen').textContent = $('aiResume').value.length + ' 字'; };

  const applyResumeResult = (r, label) => {
    $('aiResume').value = r.text || '';
    $('aiResumeLen').textContent = ($('aiResume').value || '').length + ' 字';
    const by = r.profileSource === 'ai' ? 'AI 抽取' : '本地规则';
    if (r.profile) aiFillProfile(r.profile);
    $('aiSaveTip').textContent = r.profile
      ? `已解析 ${label || r.file} · 档案已按${by}自动填好，核对后点「保存知识库」`
      : `已解析 ${label || r.file}${r.warn ? ' · ' + r.warn : ''}`;
    newLine(`[AI] 简历已解析：${label || r.file}（${(r.text || '').length} 字）${r.profile ? '，档案已自动填写' : ''}`);
    aiRefresh(true);
  };

  // 拖拽上传：读成二进制交给主进程解析，和「上传简历」按钮走同一条链路
  const uploadResumeFile = async file => {
    if (!file) return;
    const b = $('aiUpload');
    const old = b.textContent;
    b.disabled = true;
    b.textContent = '正在解析…';
    try {
      const buf = await file.arrayBuffer();
      const r = await bridge.agentUploadBuffer(file.name, new Uint8Array(buf));
      if (r && r.ok) applyResumeResult(r, file.name);
      else toast((r && r.msg) || '解析失败');
    } catch (err) {
      toast('读取文件失败：' + err.message);
    } finally {
      b.disabled = false;
      b.textContent = old;
    }
  };

  $('aiUpload').onclick = async () => {
    const b = $('aiUpload');
    b.disabled = true;
    b.textContent = '正在解析…';
    try {
      const r = await bridge.agentUpload();
      if (r && r.ok) {
        applyResumeResult(r);
      } else if (!r || !r.canceled) {
        toast((r && r.msg) || '解析失败');
      }
    } finally {
      b.disabled = false;
      b.textContent = '上传简历（PDF / Word）';
    }
  };

  // 整张「简历原文」卡片都是投放区；计数器避免拖过子元素时高亮闪烁
  const resumeCard = $('aiResumeCard');
  if (resumeCard) {
    let depth = 0;
    resumeCard.addEventListener('dragenter', e => {
      e.preventDefault(); e.stopPropagation();
      depth++;
      resumeCard.classList.add('dragover');
    });
    resumeCard.addEventListener('dragover', e => { e.preventDefault(); e.stopPropagation(); });
    resumeCard.addEventListener('dragleave', e => {
      e.preventDefault(); e.stopPropagation();
      depth = Math.max(0, depth - 1);
      if (!depth) resumeCard.classList.remove('dragover');
    });
    resumeCard.addEventListener('drop', e => {
      e.preventDefault(); e.stopPropagation();
      depth = 0;
      resumeCard.classList.remove('dragover');
      const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      uploadResumeFile(f);
    });
  }

  $('aiKbDir').onclick = () => bridge.agentOpenKbDir();
  $('aiSaveKb').onclick = aiSaveKb;
  $('aiResetQa').onclick = async () => {
    const kb = await bridge.agentKbReset('qa');
    if (kb) { aiFillKb(kb); toast('标准问答已恢复默认'); }
  };
  $('aiResetRules').onclick = async () => {
    const kb = await bridge.agentKbReset('rules');
    if (kb) { aiFillKb(kb); toast('回复规则已恢复默认'); }
  };
  if ($('aiResetGreet')) $('aiResetGreet').onclick = async () => {
    const kb = await bridge.agentKbReset('greet');
    if (kb) { aiFillKb(kb); toast('开场白技能已恢复默认'); }
  };

  $('aiTest').onclick = async () => {
    const b = $('aiTest');
    b.disabled = true;
    b.textContent = '测试中…';
    const r = await bridge.agentTest();
    $('aiCfgTip').textContent = (r && r.msg) || '';
    toast((r && r.msg) || '测试结束');
    b.disabled = false;
    b.textContent = '测试连接';
  };

  $('aiSaveCfg').onclick = async () => {
    const patch = {
      apiKey: $('aiKey').value,
      bochaApiKey: $('aiBochaKey') ? $('aiBochaKey').value : '',
      baseUrl: $('aiBase').value,
      model: $('aiModel').value,
      maxChars: $('aiMaxChars').value,
      pollSec: $('aiPoll').value,
      delayMin: $('aiDelayMin').value,
      delayMax: $('aiDelayMax').value,
      maxPerHour: $('aiMaxPerHour').value,
      autoSend: AI.sendMode === 1,
      autoAgreeResume: AI.agreeMode === 1,
      greetAi: AI.greetMode === 1,
      greetChars: $('aiGreetChars') ? (Number($('aiGreetChars').value) || 110) : undefined,
    };
    const st = await bridge.agentCfgSave(patch);
    if (st && st.ok !== false) {
      $('aiKey').value = '';
      if ($('aiBochaKey')) $('aiBochaKey').value = '';
      aiSetState(st);
      aiFillCfg(st);
      $('aiCfgTip').textContent = '已保存';
      toast('设置已保存');
    } else {
      $('aiCfgTip').textContent = (st && st.msg) || '保存失败';
    }
    setTimeout(() => { const e = $('aiCfgTip'); if (e) e.textContent = ''; }, 4000);
  };

  $('aiSendMode').onclick = e => {
    const b = e.target.closest('button[data-send]');
    if (!b) return;
    AI.sendMode = Number(b.dataset.send);
    $('aiSendMode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    bridge.agentCfgSave({ autoSend: AI.sendMode === 1 });
  };

  $('aiAgreeMode').onclick = e => {
    const b = e.target.closest('button[data-agree]');
    if (!b) return;
    AI.agreeMode = Number(b.dataset.agree);
    $('aiAgreeMode').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    bridge.agentCfgSave({ autoAgreeResume: AI.agreeMode === 1 });
  };

  $('aiGreetMode').onclick = e => {
    const b = e.target.closest('button[data-greet]');
    if (!b) return;
    setGreet(Number(b.dataset.greet) === 1, true);
  };

  // 首页的开关：和「值守与设置」里的两个按钮是同一个值
  $('greetSw').onclick = () => setGreet(AI.greetMode !== 1, true);
  $('greetGoCfg').onclick = () => {
    const tab = document.querySelector('.tabs button[data-tab="ai"]');
    if (tab) tab.click();
    const sub = document.querySelector('.aisub button[data-ai="run"]');
    if (sub) sub.click();
    setTimeout(() => {
      const k = $('aiKey');
      if (!k) return;
      k.focus({ preventScroll: true });
      if (k.scrollIntoView) k.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }, 80);
  };

  // 开场白字数输入框在某些版本已移除：不能直接取元素，否则这里抛异常会让后面所有按钮
  // （开启值守 / 立即扫描 / 抓取页面结构 / 批量发送）的绑定全部丢失 → 点了没反应
  if ($('aiGreetChars')) {
    $('aiGreetChars').onchange = () => {
      const v = Math.max(60, Math.min(Number($('aiGreetChars').value) || 110, 180));
      $('aiGreetChars').value = v;
      bridge.agentCfgSave({ greetChars: v });
    };
  }

  $('aiStart').onclick = async () => {
    if (AI.busy) return;
    AI.busy = true;
    const b = $('aiStart');
    b.disabled = true;
    b.textContent = '启动中…';
    try {
      const r = await bridge.agentStart();
      toast((r && r.msg) || '已开启');
      if (!r || !r.ok) newLine(`[AI] 开启失败：${(r && r.msg) || '未知原因'}`);
    } finally {
      AI.busy = false;
      b.disabled = false;
      b.textContent = '开启值守';
      aiRefresh();
    }
  };

  $('aiStop').onclick = async () => {
    const r = await bridge.agentStop();
    toast((r && r.msg) || '已停止');
    aiRefresh();
  };

  $('aiScan').onclick = async () => {
    const b = $('aiScan');
    b.disabled = true;
    b.textContent = '扫描中…';
    const r = await bridge.agentScan();
    if (!r || !r.ok) toast((r && r.msg) || '扫描失败');
    else toast(`未读会话 ${(r.convs || []).length} 个`);
    b.disabled = false;
    b.textContent = '立即扫描一次';
    aiRefresh();
  };

  $('aiDiag').onclick = async () => {
    const b = $('aiDiag');
    b.disabled = true;
    b.textContent = '抓取中…';
    const r = await bridge.agentDiag();
    toast(r && r.ok ? '结构已保存，见智能体日志' : ((r && r.msg) || '抓取失败'));
    b.disabled = false;
    b.textContent = '抓取页面结构';
  };

  // 需要你确认：发送 / 忽略（事件委托，列表随状态刷新重绘）
  if ($('aiPendingList')) {
    $('aiPendingList').addEventListener('click', async e => {
      const item = e.target && e.target.closest ? e.target.closest('.penditem') : null;
      if (!item) return;
      const id = item.dataset.id;
      const tip = item.querySelector('.pendtip');
      const btnSend = e.target.closest('.pend-send');
      if (btnSend) {
        const ta = item.querySelector('.pendidea');
        const idea = String((ta && ta.value) || '').trim();
        if (!idea) { if (tip) tip.textContent = '先写下你的回复思路（比如：这周可以，优先周三周四）'; return; }
        btnSend.disabled = true;
        btnSend.textContent = 'AI 生成中…';
        if (tip) tip.textContent = '正在按你的思路生成回复并发送…';
        try {
          const r = await bridge.agentPendingReply(id, idea);
          if (r && r.ok) {
            const sent = String((r && r.text) || '');
            delete AI.pendDraft[id];
            toast(`已发送给「${(r && r.name) || ''}」${sent ? '：' + sent.slice(0, 26) + (sent.length > 26 ? '…' : '') : ''}`);
            aiRefresh(); return;
          }
          if (tip) tip.textContent = (r && r.msg) || '发送失败';
          toast((r && r.msg) || '发送失败');
        } catch (err) { if (tip) tip.textContent = err.message || '发送失败'; }
        btnSend.disabled = false;
        btnSend.textContent = '按思路生成并发送';
      } else if (e.target.closest('.pend-skip')) {
        const r = await bridge.agentPendingDismiss(id);
        if (r && r.ok) { delete AI.pendDraft[id]; toast('已忽略这条（不会再自动回复它）'); aiRefresh(); }
        else toast((r && r.msg) || '操作失败');
      }
    });
    // 记住正在写的思路：定时刷新即使重绘，也不会把用户输入冲掉
    $('aiPendingList').addEventListener('input', e => {
      const ta = e.target && e.target.closest ? e.target.closest('.pendidea') : null;
      if (!ta) return;
      const it = ta.closest('.penditem');
      if (it && it.dataset.id) AI.pendDraft[it.dataset.id] = ta.value;
    });
    $('aiPendingList').addEventListener('focusout', () => {
      setTimeout(() => {
        const b = $('aiPendingList');
        if (b && AI.pendNeed && !b.contains(document.activeElement)) {
          AI.pendNeed = false;
          renderAiPending((AI.state && AI.state.pending) || [], true);
        }
      }, 120);
    });
  }
  if ($('aiLearnNow')) {
    $('aiLearnNow').onclick = async () => {
      const b = $('aiLearnNow');
      if (b.disabled) return;
      b.disabled = true;
      b.textContent = '总结中…';
      try {
        const r = await bridge.agentLearnNow(true);
        toast((r && r.ok) ? (r.updated ? '已更新对话经验卡' : (r.msg || '暂无可总结内容')) : ((r && r.msg) || '总结失败'));
      } catch (err) { toast(err.message || '总结失败'); }
      b.disabled = false;
      b.textContent = '立即总结';
      aiRefresh();
    };
  }

  // 长期记忆：手动添加 / 删除
  if ($('aiMemoryAddBtn')) {
    const addMem = async () => {
      const inp = $('aiMemoryInput');
      const t = String((inp && inp.value) || '').trim();
      if (!t) { toast('先写要记住的内容'); return; }
      const r = await bridge.agentMemoryAdd(t);
      if (r && r.ok) { if (inp) inp.value = ''; toast('已记住'); aiRefresh(); }
      else toast((r && r.msg) || '添加失败');
    };
    $('aiMemoryAddBtn').onclick = addMem;
    $('aiMemoryInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addMem(); } });
  }
  if ($('aiMemoryList')) {
    $('aiMemoryList').addEventListener('click', async e => {
      const del = e.target.closest('.mem-del');
      if (!del) return;
      const item = del.closest('.memitem');
      const id = item && item.dataset.id;
      if (!id) return;
      const r = await bridge.agentMemoryDel(id);
      if (r && r.ok) { toast('已删除这条记忆'); aiRefresh(); }
    });
  }
  if ($('aiRecentRefresh')) $('aiRecentRefresh').onclick = () => refreshAiRecent();
  if ($('aiRecentList')) {
    $('aiRecentList').addEventListener('click', async e => {
      const card = e.target.closest('.recitem');
      if (!card) return;
      const it = (AI.recent || [])[Number(card.dataset.i)];
      if (!it) return;
      const edit = card.querySelector('.recedit');
      const tip = card.querySelector('.rectip2');
      const key = card.dataset.key || '';
      if (e.target.closest('.rec-edit')) {
        if (AI.recentOpen[key]) delete AI.recentOpen[key]; else AI.recentOpen[key] = true;
        if (edit) edit.classList.toggle('hide');
        return;
      }
      if (e.target.closest('.rec-cancel')) {
        delete AI.recentOpen[key];
        if (edit) edit.classList.add('hide');
        return;
      }
      const save = e.target.closest('.rec-save');
      if (!save) return;
      const ta = card.querySelector('.recright');
      const right = String((ta && ta.value) || '').trim();
      if (!right) { if (tip) tip.textContent = '先写正确的回复'; return; }
      const note = String((card.querySelector('.recnote') || {}).value || '').trim();
      const resend = !!(card.querySelector('.recresend') || {}).checked;
      save.disabled = true; save.textContent = resend ? '保存并发送中…' : '保存中…';
      if (tip) tip.textContent = resend ? '正在保存并补发给 HR…' : '正在保存…';
      try {
        const r = await bridge.agentCorrectReply({ name: it.name, job: it.job, hr: it.hr, wrong: it.reply, right, note, resend });
        if (r && r.ok) {
          delete AI.recentOpen[key]; delete AI.recentDraft[key];
          if (edit) edit.classList.add('hide');
          if (resend && r.resent) toast(`已记住纠正，并把更正后的回复发给「${it.name}」`);
          else if (resend && r.resentMsg) toast(`已记住纠正；补发没成功：${r.resentMsg}`);
          else toast('已记住这条纠正，后续回复会参考');
          aiRefresh();
          return;
        }
        if (tip) tip.textContent = (r && r.msg) || '保存失败';
        toast((r && r.msg) || '保存失败');
      } catch (err) { if (tip) tip.textContent = err.message || '保存失败'; }
      save.disabled = false; save.textContent = '保存纠正';
    });
    // 记住正在改的纠正内容与展开状态：定时刷新重绘后仍保留输入和编辑框
    $('aiRecentList').addEventListener('input', e => {
      const card = e.target && e.target.closest ? e.target.closest('.recitem') : null;
      if (!card) return;
      const key = card.dataset.key || '';
      const dr = AI.recentDraft[key] || (AI.recentDraft[key] = {});
      if (e.target.classList.contains('recright')) dr.right = e.target.value;
      else if (e.target.classList.contains('recnote')) dr.note = e.target.value;
    });
    $('aiRecentList').addEventListener('change', e => {
      const card = e.target && e.target.closest ? e.target.closest('.recitem') : null;
      if (!card || !e.target.classList.contains('recresend')) return;
      const key = card.dataset.key || '';
      const dr = AI.recentDraft[key] || (AI.recentDraft[key] = {});
      dr.resend = !!e.target.checked;
    });
    $('aiRecentList').addEventListener('focusout', () => {
      setTimeout(() => {
        const b = $('aiRecentList');
        if (b && AI.recentNeed && !b.contains(document.activeElement)) {
          AI.recentNeed = false;
          renderAiRecent(true);
        }
      }, 120);
    });
  }


  // 面板可见时轻量刷新值守状态
  setInterval(() => {
    if ($('paneAi').classList.contains('hide')) return;
    aiRefresh(false);
  }, 5000);
}

async function aiInit() {
  // 之前这里没有兜底：aiBind 里任何一个元素找不到都会抛异常，
  // 后面所有按钮（开启值守 / 扫描 / 批量发送…）静默失效且没有任何提示
  try { aiBind(); } catch (e) { newLine('\x1b[31m[AI] 界面绑定出错：' + ((e && e.message) || e) + '\x1b[0m'); }
  try { aiInitFold(); } catch {}
  try { await aiRefresh(true); } catch {}
}

// 每个卡片标题都可以点一下收起/展开，状态记在本地，下次打开还是收起的
// 知识库那组默认收起（内容长、平时不看），其它页面默认展开
function aiInitFold() {
  document.querySelectorAll('#paneAi .aicard').forEach(card => {
    const h = card.querySelector('h4');
    if (!h || h.querySelector('.fold')) return;
    const key = 'jd.fold2.' + (h.textContent || '').trim().slice(0, 16);
    const btn = document.createElement('span');
    btn.className = 'fold';
    btn.textContent = '▾';
    h.appendChild(btn);
    const saved = localStorage.getItem(key);
    const col = saved === null ? !!card.closest('#aiKb') : saved === '1';
    if (col) { card.classList.add('collapsed'); btn.textContent = '▸'; }
    h.addEventListener('click', ev => {
      if (ev.target.closest('button,input,a,.right')) return;
      const c = card.classList.toggle('collapsed');
      btn.textContent = c ? '▸' : '▾';
      try { localStorage.setItem(key, c ? '1' : '0'); } catch {}
    });
  });
}

async function init() {
  const st = await bridge.state();
  S.cfg = st.cfg;
  S.cities = st.cities || [];
  S.allCities = st.allCities || S.cities;
  S.bossType = ['all', 'fulltime', 'parttime', 'intern'].includes(st.cfg.bossType) ? st.cfg.bossType : 'intern';
  S.aiFilter = !!st.cfg.aiFilter;
  S.nkType = st.cfg.nkRecruitType || 'intern';
  S.nkEdu = st.cfg.nkEdu || '不限';
  S.zhType = ['all', 'fulltime', 'parttime', 'intern', 'campus'].includes(st.cfg.zhType) ? st.cfg.zhType : 'intern';
  S.zhEdu = ['不限', '大专', '本科'].includes(st.cfg.zhEdu) ? st.cfg.zhEdu : '不限';
  S.lpType = ['all', 'fulltime', 'parttime', 'intern'].includes(st.cfg.lpType) ? st.cfg.lpType : 'intern';
  S.lpEdu = ['不限', '大专', '本科'].includes(st.cfg.lpEdu) ? st.cfg.lpEdu : '不限';
  S.lpCities = Array.isArray(st.lpCities) ? st.lpCities : [];
  S.lpCity = S.lpCities.includes(st.cfg.lpCity) ? st.cfg.lpCity : '';
  S.lpFavs = Array.isArray(st.cfg.lpFavs) ? st.cfg.lpFavs.filter(n => S.lpCities.includes(n)) : [];
  // 选中的市也算一个常用项，免得列表里空着
  if (S.lpCity && !S.lpFavs.includes(S.lpCity)) S.lpFavs.unshift(S.lpCity);

  $('ver').textContent = 'v' + (st.version || '1.0');
  S.version = st.version || '';
  $('histTop').innerHTML = `<span class="hdot"></span>已投 BOSS <b>${st.counts.boss}</b> · 牛客 <b>${st.counts.nowcoder}</b> · 智联 <b>${st.counts.zhilian || 0}</b> · 猎聘 <b>${st.counts.liepin || 0}</b>`;

  // 常用城市（初始为空，选过才出现）
  S.favCities = Array.isArray(st.cfg.favCities) ? st.cfg.favCities : [];
  // 多城市：优先读 cities 队列，老配置只有 city 时按单城市处理
  S.cityQueue = Array.isArray(st.cfg.cities) && st.cfg.cities.length
    ? st.cfg.cities.filter(n => S.allCities.some(c => c.name === n)).slice(0, MAX_CITIES)
    : (st.cfg.city ? [st.cfg.city] : []);
  S.city = S.cityQueue[0] || '';
  $('cityCur').textContent = cityLabel();
  renderCityList('');

  renderTasks(st.tasks);
  setPlatform('boss');

  bind();
  bindKeywordMemory();   // 关键词边打边记，下次打开自动带出来
  aiInit().catch(() => {});

  // 主进程查到新版本 / 下载进度
  bridge.on('update:available', p => showUpdate(p));
  bridge.on('update:noclose', () => {
    if (!U.forced) return;
    toast('请先完成更新，更新后才能继续使用');
    const card = $('upCard');
    card.classList.remove('shake');
    void card.offsetWidth;
    card.classList.add('shake');
  });
  bridge.on('update:progress', p => {
    if (U.stage !== 'downloading') return;
    const pct = p.total ? Math.min(99.5, (p.received / p.total) * 100) : (p.pct || 0);
    $('upBar').style.width = pct.toFixed(1) + '%';
    $('upPct').textContent = Math.round(pct) + '%';
    $('upSpd').textContent = [p.total ? fmtSize(p.total) : '', fmtSpeed(p.speed)]
      .filter(Boolean).join(' · ');
  });
}

function bind() {
  document.querySelectorAll('#platSeg button').forEach(b => {
    b.onclick = () => setPlatform(b.dataset.plat);
  });

  const ci = $('cityInput');
  ci.oninput = () => renderCityList(ci.value);
  ci.onkeydown = e => {
    if (e.key === 'Escape') { ci.value = ''; renderCityList(''); ci.blur(); return; }
    if (e.key !== 'Enter') return;
    const typed = ci.value.trim();
    if (!typed) return;
    const exact = S.allCities.find(c => c.name === typed);
    if (exact) { setCity(exact.name); return; }
    const first = $('cityList').querySelector('button[data-c]');
    if (first) setCity(first.dataset.c);
  };

  $('typeChips').onclick = e => {
    const b = e.target.closest('button[data-type]');
    if (!b || S.running) return;
    S.nkType = b.dataset.type;
    $('typeChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
  };

  $('eduChips').onclick = e => {
    const b = e.target.closest('button[data-edu]');
    if (!b || S.running) return;
    S.nkEdu = b.dataset.edu;
    $('eduChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (S.cfg) { S.cfg.nkEdu = S.nkEdu; bridge.saveCfg(S.cfg); }
  };

  $('zhTypeChips') && ($('zhTypeChips').onclick = e => {
    const b = e.target.closest('button[data-ztype]');
    if (!b || S.running) return;
    S.zhType = b.dataset.ztype;
    $('zhTypeChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (S.cfg) { S.cfg.zhType = S.zhType; bridge.saveCfg(S.cfg); }
  });

  $('zhEduChips') && ($('zhEduChips').onclick = e => {
    const b = e.target.closest('button[data-edu]');
    if (!b || S.running) return;
    S.zhEdu = b.dataset.edu;
    $('zhEduChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (S.cfg) { S.cfg.zhEdu = S.zhEdu; bridge.saveCfg(S.cfg); }
  });

  document.querySelectorAll('.aiChips').forEach(box => {
    box.onclick = e => {
      const b = e.target.closest('button');
      if (!b) return;
      S.aiFilter = b.dataset.ai === '1';
      document.querySelectorAll('.aiChips').forEach(x =>
        x.querySelectorAll('button').forEach(y => y.classList.toggle('on', y.dataset.ai === b.dataset.ai)));
      if (S.cfg) { S.cfg.aiFilter = S.aiFilter; bridge.saveCfg(S.cfg); }
      toast(S.aiFilter ? '已开启 AI 过滤：只投与关键词同行业的岗位（四个平台通用）' : '已关闭过滤：搜到什么投什么');
    };
  });

  $('bossTypeChips') && ($('bossTypeChips').onclick = e => {
    const b = e.target.closest('button[data-btype]');
    if (!b || S.running) return;
    S.bossType = b.dataset.btype;
    $('bossTypeChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (S.cfg) { S.cfg.bossType = S.bossType; bridge.saveCfg(S.cfg); }
  });

  $('lpTypeChips') && ($('lpTypeChips').onclick = e => {
    const b = e.target.closest('button[data-lptype]');
    if (!b || S.running) return;
    S.lpType = b.dataset.lptype;
    $('lpTypeChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (S.cfg) { S.cfg.lpType = S.lpType; bridge.saveCfg(S.cfg); }
  });

  $('lpEduChips') && ($('lpEduChips').onclick = e => {
    const b = e.target.closest('button[data-edu]');
    if (!b || S.running) return;
    S.lpEdu = b.dataset.edu;
    $('lpEduChips').querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b));
    if (S.cfg) { S.cfg.lpEdu = S.lpEdu; bridge.saveCfg(S.cfg); }
  });

  $('kwToggle').onclick = () => {
    const w = $('kwWrap');
    const hidden = w.classList.toggle('hide');
    $('kwToggle').textContent = hidden ? '展开' : '收起';
  };

  // 用知识库里的整份简历生成检索词，任何专业都走同一套提示词
  $('aiGenKw').onclick = async () => {
    const b = $('aiGenKw');
    if (b.disabled) return;
    const label = b.querySelector('.aigen-t') || b;
    b.disabled = true;
    label.textContent = '生成中…';
    kwTip('正在读简历生成…');
    try {
      const r = await bridge.agentGenerateKeywords();
      if (r && r.ok && (r.text || (r.keywords || []).length)) {
        $('kwInput').value = r.text || (r.keywords || []).join(' ');
        const w = $('kwWrap');
        if (w.classList.contains('hide')) { w.classList.remove('hide'); $('kwToggle').textContent = '收起'; }
        kwTip(`已填入 ${(r.keywords || []).length} 个（${r.source === 'ai' ? 'AI 生成' : '本地档案'}${r.msg ? ' · ' + r.msg : ''}）`);
        if (S.cfg) { S.cfg.keywords = parseKeywords($('kwInput').value); bridge.saveCfg(S.cfg); }
        toast('已根据简历生成检索关键词');
      } else {
        kwTip((r && r.msg) || '生成失败');
        toast((r && r.msg) || '生成失败');
      }
    } catch (e) {
      kwTip(e.message || '生成失败');
    } finally {
      b.disabled = false;
      label.textContent = 'AI 生成';
    }
  };

  $('btnStart').onclick = startCollect;
  $('btnSea').onclick = startSea;
  $('btnStop').onclick = () => {
    if (S.stopping) return;
    S.stopping = true;
    $('btnStop').disabled = true;
    $('btnStop').textContent = '停止中…';
    $('footMsg').textContent = '正在停止…';
    bridge.stop();
  };
  $('btnCloseBr').onclick = async () => {
    const b = $('btnCloseBr');
    if (b.disabled) return;
    b.disabled = true;
    b.textContent = '正在关闭…';
    try {
      const r = await bridge.closeBrowser();
      if (r && r.ok) {
        b.classList.add('hide');
        $('footMsg').textContent = '浏览器已关闭';
        toast('投递浏览器已关闭');
      } else {
        toast((r && r.msg) || '没找到正在运行的投递浏览器');
      }
    } catch {
      toast('关闭失败，可以在任务栏里手动关掉');
    } finally {
      b.disabled = false;
      b.textContent = '关闭浏览器';
    }
  };
  $('btnDir').onclick = () => bridge.openDir();
  $('ver').onclick = checkUpdates;
  $('upNow').onclick = downloadAndInstall;
  $('upLater').onclick = () => hideUpdate();
  $('rvBack').onclick = hideTaskView;
  $('tvReport').onclick = toggleTaskReport;
  $('tvDel').onclick = async () => {
    const t = S.curTask;
    if (!t || t.legacy) return;
    const r = await bridge.deleteTask(t.id);
    if (!r || !r.ok) { toast('删除失败，可能文件被占用了'); return; }
    hideTaskView();
    toast('已删除这条任务记录');
  };

  $('btnTheme').onclick = () => {
    const cur = document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
    applyTheme(cur === 'light' ? 'dark' : 'light');
  };

  document.querySelectorAll('.tabs button').forEach(b => {
    b.onclick = () => switchTab(b.dataset.tab);
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !S.running) start();
  });
}

/* ================= 岗位池（精准投递） ================= */
const P = {
  jobs: [], batches: [], stats: {},
  filter: { query: '', city: '', platform: '', onlyJd: false, showApplied: false },
  curId: '',
  loading: false,
  sel: new Set(),        // 勾选的岗位 id（用于批量评估 / 生成开场白 / 投递）
  busy: false,           // 评估 / 生成中，防重复点击
  applyInfo: null,       // 本次投递的来源（工具栏批量 / 详情单投），任务结束后提示用
  greetLimit: 180,       // 开场白字数上限（来自智能体配置 greetChars）
};

const VERDICT_CLS = { '推荐': 'good', '可投': 'ok', '慎投': 'warn', '不建议': 'bad' };
function hasGreeting(j) { return !!(j && j.greeting && String(j.greeting.text || '').trim()); }
function evalBadgeHtml(ev) {
  if (!ev || !ev.verdict) return '';
  const c = VERDICT_CLS[ev.verdict] || 'ok';
  return `<span class="pverdict ${c}">${escHtml(ev.verdict)}</span>`;
}
function repBadgeHtml(rep) {
  if (!rep || !rep.verdict) return '';
  if (rep.verdict === 'negative') {
    const n = (rep.items || []).length;
    return `<span class="prep neg">负面 ${n}</span>`;
  }
  if (rep.verdict === 'none' && !rep.noName) return '<span class="prep none">未查到</span>';
  return '';
}
function fmtTime(t) {
  try {
    const d = new Date(t);
    const p = n => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}/${d.getDate()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  } catch { return ''; }
}

function syncSelUI() {
  const n = P.sel.size;
  const ev = $('poolEvalBtn'), gr = $('poolGreetBtn'), rp = $('poolRepBtn'), ap = $('poolApplyBtn');
  if (ev) { ev.textContent = n ? `AI 评估 (${n})` : 'AI 评估'; ev.disabled = P.busy || !n; }
  if (gr) { gr.textContent = n ? `生成开场白 (${n})` : '生成开场白'; gr.disabled = P.busy || !n; }
  if (rp) { rp.textContent = n ? `核查舆情 (${n})` : '核查舆情'; rp.disabled = P.busy || !n; }
  if (ap) { ap.textContent = n ? `投递选中 (${n})` : '投递选中'; ap.disabled = P.busy || S.running || !n; }
  const rm = $('poolRemoveBtn');
  if (rm) { rm.textContent = n ? `删除选中 (${n})` : '删除选中'; rm.disabled = P.busy || S.running || !n; }
  const selBtn = $('poolSelBtn');
  if (selBtn) {
    const ids = P.jobs.filter(j => j.status !== 'applied').map(j => j.id);
    selBtn.disabled = !ids.length || P.busy;
    selBtn.classList.toggle('has', n > 0);
    const lbl = $('poolSelLabel');
    if (lbl) lbl.textContent = n ? `已选 ${n} 项` : '批量选择';
    if (!ids.length) closeSelMenu();
  }
  renderPdApply(P.jobs.find(j => j.id === P.curId));
}

function closeSelMenu() {
  const w = $('poolSelWrap'), m = $('poolSelMenu');
  if (w) w.classList.remove('open');
  if (m) m.classList.add('hide');
}

// 批量选择菜单：按当前列表统计可选项数量
function updateSelMenu() {
  const list = P.jobs.filter(j => j.status !== 'applied');
  const counts = {
    all: list.length,
    greet: list.filter(hasGreeting).length,
    uneval: list.filter(j => !(j.eval && j.eval.verdict)).length,
    norep: list.filter(j => !(j.rep && j.rep.verdict)).length,
  };
  $('psmAll').textContent = `(${counts.all})`;
  $('psmGreet').textContent = `(${counts.greet})`;
  $('psmEval').textContent = `(${counts.uneval})`;
  $('psmRep').textContent = `(${counts.norep})`;
  const map = { all: counts.all, greet: counts.greet, uneval: counts.uneval, norep: counts.norep };
  document.querySelectorAll('#poolSelMenu button[data-act]').forEach(b => {
    const act = b.dataset.act;
    if (act === 'clear') b.disabled = P.busy || P.sel.size === 0;
    else b.disabled = P.busy || !map[act];
  });
}

function applySelAction(act) {
  const list = P.jobs.filter(j => j.status !== 'applied');
  if (act === 'clear') {
    P.sel.clear();
  } else {
    let ids = [];
    if (act === 'all') ids = list.map(j => j.id);
    else if (act === 'greet') ids = list.filter(hasGreeting).map(j => j.id);
    else if (act === 'uneval') ids = list.filter(j => !(j.eval && j.eval.verdict)).map(j => j.id);
    else if (act === 'norep') ids = list.filter(j => !(j.rep && j.rep.verdict)).map(j => j.id);
    P.sel.clear();
    ids.forEach(id => P.sel.add(id));
    if (!ids.length) {
      toast(act === 'greet' ? '当前列表里还没有已生成开场白的岗位' : '当前列表没有符合条件的岗位');
    } else {
      toast(`已选 ${ids.length} 个岗位`);
    }
  }
  document.querySelectorAll('#poolList .prow-cb').forEach(cb => {
    if (!cb.disabled) cb.checked = P.sel.has(cb.dataset.id);
  });
  syncSelUI();
  closeSelMenu();
}

function switchTab(t) {
  document.querySelectorAll('.tabs button').forEach(x => x.classList.toggle('on', x.dataset.tab === t));
  $('panePool').classList.toggle('hide', t !== 'pool');
  $('paneRep').classList.toggle('hide', t !== 'rep');
  $('paneAi').classList.toggle('hide', t !== 'ai');
  if (t === 'pool') poolRefresh(false);
  if (t === 'ai') aiRefresh(false);
  if (t === 'rep') refreshTasks();
}

function escHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

async function poolRefresh(showToast) {
  if (P.loading) return;
  P.loading = true;
  try {
    const r = await bridge.poolList({
      query: P.filter.query, city: P.filter.city, platform: P.filter.platform,
      onlyJd: P.filter.onlyJd, showApplied: P.filter.showApplied,
    });
    if (r && r.ok === false && r.msg) toast(r.msg);
    P.jobs = (r && r.jobs) || [];
    P.batches = (r && r.batches) || [];
    P.stats = (r && r.stats) || {};
    // 勾选只保留仍在当前列表里的岗位（切筛选/已投递隐藏时自动去掉）
    { const vis = new Set(P.jobs.map(j => j.id)); for (const id of [...P.sel]) if (!vis.has(id)) P.sel.delete(id); }
    renderPool();
    // 详情面板开着的话：岗位被筛掉就收起，否则刷新内容
    if (P.curId) {
      if (P.jobs.some(j => j.id === P.curId)) openPoolJob(P.curId);
      else { P.curId = ''; $('poolDetail').classList.add('hide'); }
    }
    if (showToast) toast(`已刷新，当前 ${P.jobs.length} 个岗位`);
  } catch (e) { toast('读取岗位池失败：' + (e.message || e)); }
  finally { P.loading = false; }
}

function renderPool() {
  const st = P.stats || {};
  const cities = Object.keys(st.byCity || {});
  const cur = P.filter.city || '';
  if (cur && !cities.includes(cur)) cities.unshift(cur);
  const opts = ['<option value="">全部城市</option>', ...cities.map(c => `<option value="${escHtml(c)}"${c === cur ? ' selected' : ''}>${escHtml(c)}</option>`)].join('');
  const sel = $('poolCity');
  if (sel.dataset.sig !== opts) { sel.innerHTML = opts; sel.dataset.sig = opts; }

  $('poolCount').textContent = st.total
    ? `当前显示 ${P.jobs.length} 个 · 池内共 ${st.total}（未投 ${st.new || 0} · 已投递 ${st.applied || 0}）`
    : '';

  const list = $('poolList');
  const empty = $('poolEmpty');
  if (!P.jobs.length) {
    list.innerHTML = '';
    list.classList.add('hide');
    empty.classList.remove('hide');
    const hasAny = (st.total || 0) > 0;
    empty.querySelector('b').textContent = hasAny ? '没有符合筛选条件的岗位' : '岗位池还是空的';
    empty.querySelector('p').textContent = hasAny ? '换个筛选条件试试' : '去左侧点「开始采集」';
    syncSelUI();
    return;
  }
  empty.classList.add('hide');
  list.classList.remove('hide');
  list.innerHTML = P.jobs.map(j => {
    const jdLen = j.jd ? String(j.jd).length : 0;
    const jdTag = jdLen >= 60 ? `<span class="ptag jd">JD ${jdLen} 字</span>` : '<span class="ptag nojd">无 JD</span>';
    const status = j.status || 'new';
    let stTag = '';
    if (status === 'applied') stTag = '<span class="pstat applied">已投递</span>';
    else if (status === 'expired') stTag = '<span class="pstat expired">失效</span>';
    else if (status === 'failed') stTag = '<span class="pstat failed">失败</span>';
    const sub = [j.co || '公司未显示', j.sal, j.city, j.kw ? `来自「${j.kw}」` : ''].filter(Boolean).join(' · ');
    const plat = PLAT_SHORT[j.platform] || 'BOSS';
    const checked = P.sel.has(j.id);
    const cb = `<label class="prow-cbwrap"><input type="checkbox" class="prow-cb" data-id="${escHtml(j.id)}"${checked ? ' checked' : ''}${status === 'applied' ? ' disabled' : ''}></label>`;
    return `<div class="prow${status === 'applied' ? ' applied' : ''}${P.curId === j.id ? ' on' : ''}" data-id="${escHtml(j.id)}">
      ${cb}
      <div class="prow-main">
        <div class="prow-t"><b>${escHtml(j.title || '（无标题）')}</b><span class="ptag plat">${plat}</span>${j.isIntern ? '<span class="ptag intern">实习</span>' : ''}${hasGreeting(j) ? '<span class="ptag greet">开场白</span>' : ''}</div>
        <div class="prow-s">${escHtml(sub)}</div>
      </div>
      <div class="prow-r">${repBadgeHtml(j.rep)}${evalBadgeHtml(j.eval)}${jdTag}${stTag}</div>
    </div>`;
  }).join('');
  syncSelUI();
}

function openPoolJob(id) {
  const j = P.jobs.find(x => x.id === id);
  if (!j) return;
  P.curId = id;
  $('poolDetail').classList.remove('hide');
  $('pdTitle').textContent = j.title || '（无标题）';
  $('pdMeta').textContent = [PLAT_SHORT[j.platform] || 'BOSS', j.co || '公司未显示', j.sal, j.city, j.isIntern ? '实习' : '', j.exp, j.edu].filter(Boolean).join(' · ');
  const jd = String(j.jd || '').trim();
  $('pdJdLen').textContent = jd ? `${jd.length} 字` : '';
  $('pdJd').textContent = jd || '（这个岗位没抓到 JD —— 采集时可能被登录墙/验证码拦了，或岗位页没有正文）';
  $('pdJd').classList.toggle('empty', !jd);
  document.querySelectorAll('#poolList .prow').forEach(el => el.classList.toggle('on', el.dataset.id === id));
  renderPdEval(j);
  renderPdRep(j);
  renderPdGreet(j);
  renderPdApply(j);
}

function renderPdRep(j) {
  const box = $('pdRepBox'), hint = $('pdRepHint'), btn = $('pdRepBtn');
  if (!box) return;
  const r = j && j.rep;
  const co = String((j && j.co) || '').trim();
  const noCo = !co || /^(公司未显示|未知|—|-)$/.test(co);
  if (btn) btn.style.display = noCo ? 'none' : '';
  if (!r || !r.verdict) {
    box.innerHTML = `<span class="pdempty">${noCo ? '无公司名，无法核查' : '未核查'}</span>`;
    if (hint) hint.textContent = '';
    if (btn) btn.textContent = '查该公司舆情';
    return;
  }
  const meta = [r.fromCache ? '缓存' : '', r.checkedAt ? fmtTime(r.checkedAt) : ''].filter(Boolean).join(' · ');
  if (r.verdict === 'error') {
    box.innerHTML = `<span class="pdempty">核查失败：${escHtml(r.note || '未知原因')}</span>`;
    if (hint) hint.textContent = '';
    if (btn) btn.textContent = '重试';
    return;
  }
  if (r.verdict === 'negative') {
    const items = (r.items || []).map(it => `<div class="repitem">
      <div class="repihead"><span class="reptag">${escHtml(it.platform || '网页')}</span><span class="repdate">${it.dateKnown ? escHtml(it.date) : '时间未知'}</span><span class="repreason">${escHtml(it.reason || '负面')}</span></div>
      <a class="replink" href="${escHtml(it.url || '#')}" target="_blank" rel="noreferrer">${escHtml(it.title || it.url || '')}</a>
      ${it.snippet ? `<div class="repsnip">${escHtml(it.snippet)}</div>` : ''}
    </div>`).join('');
    box.innerHTML = `<div class="pdrepnote warn">${escHtml(r.note || '')}</div>${items}`;
  } else {
    box.innerHTML = `<div class="pdrepnote">${escHtml(r.note || '未检索到公开负面（信息有限）')}</div>`;
  }
  if (hint) hint.textContent = meta;
  if (btn) btn.textContent = '重新核查';
}

async function runRep(ids) {
  if (P.busy) return;
  const list = (ids || []).filter(Boolean);
  if (!list.length) { toast('先勾选岗位'); return; }
  P.busy = true; syncSelUI();
  try {
    const r = await bridge.poolRep(list);
    if (r && r.ok === false && r.msg) { await poolRefresh(false); toast(r.msg); return; }
    await poolRefresh(false);
    const neg = (r && r.negative) || 0, n = (r && r.done) || 0, cached = (r && r.cached) || 0;
    toast(`舆情核查完成：${n} 家公司` + (neg ? `，${neg} 家检索到负面` : '，未检索到负面') + (cached ? `（${cached} 家来自缓存）` : ''));
  } catch (e) { toast('舆情核查失败：' + (e.message || e)); }
  finally { P.busy = false; syncSelUI(); }
}

const PLAT_SHORT = { boss: 'BOSS', zh: '智联', nk: '牛客', lp: '猎聘' };

/** 应用内确认弹窗（替代系统 window.confirm）：返回 Promise<boolean> */
function uiConfirm(opts) {
  opts = opts || {};
  return new Promise(resolve => {
    const m = $('confirmModal');
    $('cmTitle').textContent = opts.title || '确认操作';
    $('cmBody').innerHTML = opts.html || '';
    const ok = $('cmOk'), cancel = $('cmCancel'), x = $('cmX');
    ok.textContent = opts.okText || '确定';
    ok.classList.toggle('danger', !!opts.danger);
    cancel.textContent = opts.cancelText || '取消';
    const done = v => {
      m.classList.add('hide');
      ok.onclick = null; cancel.onclick = null; x.onclick = null; m.onclick = null;
      document.removeEventListener('keydown', onKey);
      resolve(v);
    };
    const onKey = e => {
      if (m.classList.contains('hide')) return;
      if (e.key === 'Escape') { e.preventDefault(); done(false); }
      else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); done(true); }
    };
    ok.onclick = () => done(true);
    cancel.onclick = () => done(false);
    x.onclick = () => done(false);
    m.onclick = e => { if (e.target === m) done(false); };
    document.addEventListener('keydown', onKey);
    m.classList.remove('hide');
  });
}

function applyConfirmHtml(jobs, single) {
  const counts = {};
  for (const j of jobs) { const p = PLAT_SHORT[j.platform] || 'BOSS'; counts[p] = (counts[p] || 0) + 1; }
  const platChips = Object.entries(counts).map(([k, v]) => `<span class="ac-chip"><b>${k}</b> ${v}</span>`).join('');
  const withGreet = jobs.filter(j => j.greeting && j.greeting.text).length;
  const greetChip = withGreet ? `<span class="ac-chip">已存开场白 <b>${withGreet}</b></span>` : '';
  const sec = Math.max(8, jobs.length * 5);
  const rows = jobs.slice(0, 8).map(j => {
    const p = PLAT_SHORT[j.platform] || 'BOSS';
    const meta = [j.co || '公司未显示', j.city, j.exp].filter(Boolean).join(' · ');
    return `<div class="ac-row"><span class="ptag plat">${p}</span><div class="ac-t"><b>${escHtml(j.title || '（无标题）')}</b><span>${escHtml(meta)}</span></div>${j.sal ? `<span class="ac-sal">${escHtml(j.sal)}</span>` : ''}</div>`;
  }).join('');
  const more = jobs.length > 8 ? `<div class="ac-more">还有 ${jobs.length - 8} 个岗位未列出</div>` : '';
  const notes = [];
  notes.push(withGreet
    ? `<b>${withGreet}</b> 个岗位会用已保存 / 编辑过的开场白；其余按「AI 开场白」开关处理（开＝按 JD 现场生成，关＝平台默认招呼）。`
    : '开场白按「AI 开场白」开关处理（开＝按 JD 现场生成，关＝平台默认招呼）。');
  if (jobs.some(j => j.platform === 'zh')) notes.push('智联：投递后会进入会话补发开场白（已保存的优先）。');
  if (jobs.some(j => j.platform === 'lp')) notes.push('猎聘：点「聊一聊」后会在聊天窗补发开场白（已保存的优先）。');
  if (jobs.some(j => j.platform === 'nk')) notes.push('<span class="warn">牛客：暂按平台默认招呼投递，不支持自动补发自定义开场白。</span>');
  notes.push(`每个约 4–6 秒，预计 <b>${sec}–${sec + 10} 秒</b>；会消耗投递 / 沟通额度，已失效的会自动跳过。`);
  const html = `<div class="ac-chips"><span class="ac-chip">共 <b>${jobs.length}</b> 个</span>${platChips}${greetChip}</div>`
    + `<div class="ac-list">${rows}${more}</div>`
    + `<div class="ac-note">${notes.join('<br>')}</div>`;
  return { title: single ? '确认投递这个岗位' : `确认投递 ${jobs.length} 个岗位`, html, okText: '确认投递' };
}

// 投递入口：工具栏「投递选中」与详情「直接投递」共用这一段
async function startPoolApply(ids, opts) {
  opts = opts || {};
  if (S.running) { toast('有任务正在运行，先等它结束或点停止'); return false; }
  const list = (ids || []).map(String).filter(Boolean);
  if (!list.length) { toast(opts.single ? '没有可投递的岗位' : '先勾选要投递的岗位'); return false; }
  const jobs = list.map(id => P.jobs.find(j => j.id === id)).filter(Boolean);
  if (!jobs.length) { toast('岗位不在当前列表里，刷新后再试'); return false; }
  const info = applyConfirmHtml(jobs, !!opts.single);
  const okGo = await uiConfirm(info);
  if (!okGo) return false;
  if (S.running) { toast('有任务正在运行，先等它结束或点停止'); return false; }
  logExpand();
  S.sent = S.fail = S.skip = S.seen = 0; S.prog = 0; S.lastLine = null;
  box.innerHTML = ''; paint(); autoScroll = true;
  P.applyInfo = { single: !!opts.single, title: jobs[0].title || '这个岗位' };
  badge('run', '投递中');
  setRunning(true, 'pool');
  $('footMsg').textContent = opts.single ? '正在投递这 1 个岗位…' : `正在投递选中的 ${jobs.length} 个岗位…`;
  bridge.poolApply(jobs.map(j => j.id));
  return true;
}

async function runPoolApply() {
  if (!P.sel.size) { toast('先勾选要投递的岗位'); return; }
  await startPoolApply([...P.sel]);
}

// 详情里「直接投递」：只投当前打开的这个岗位
async function applyCurrentJob() {
  if (!P.curId) { toast('先点开一个岗位'); return; }
  if (S.running) { toast('有任务正在运行，先等它结束或点停止'); return; }
  if (P.busy) { toast('正在评估 / 生成开场白，稍等一下再投'); return; }
  const j = P.jobs.find(x => x.id === P.curId);
  if (!j) { toast('这个岗位不在当前列表里，刷新后再试'); return; }
  if (j.status === 'applied') { toast('这个岗位已经投递过了'); return; }
  if (j.status === 'expired') { toast('这个岗位已失效，投递时会被跳过'); return; }

  // 开场白改了没保存 → 先问要不要存这一版（否则发出去的是旧的 / 现生成的）
  const typed = $('pdGreetText').value.trim();
  const saved = (j.greeting && j.greeting.text) || '';
  if (typed && typed !== saved) {
    const wantSave = await uiConfirm({
      title: '开场白还没保存',
      html: '<div class="ac-text">开场白有改动还没保存。投递时发的是<b>「保存」过的那一版</b>（没保存就按「AI 开场白」开关现生成）。</div>',
      okText: '保存并投递',
      cancelText: '不保存直接投',
    });
    if (wantSave) {
      const r = await bridge.poolGreetSave(j.id, typed);
      if (!r || !r.ok) { toast((r && r.msg) || '开场白保存失败'); return; }
      await poolRefresh(false);
      const fresh = P.jobs.find(x => x.id === j.id);
      if (fresh && fresh.greeting) j.greeting = fresh.greeting;
    }
  }
  await startPoolApply([j.id], { single: true });
}

function renderPdEval(j) {
  const box = $('pdEvalBox'), hint = $('pdEvalHint'), btn = $('pdEvalBtn');
  if (!box) return;
  const ev = j && j.eval;
  if (!ev || !ev.verdict) {
    box.innerHTML = '<span class="pdempty">未评估</span>';
    hint.textContent = '';
    btn.textContent = '评估';
    btn.disabled = !(j && j.jd && String(j.jd).length >= 60);
    return;
  }
  const pts = (ev.points || []).map(x => `<li>${escHtml(x)}</li>`).join('');
  const rk = (ev.risks || []).filter(Boolean).map(x => `<li>${escHtml(x)}</li>`).join('');
  box.innerHTML = `<div class="pdevhead">${evalBadgeHtml(ev)}<span class="pdtime">${ev.model ? escHtml(ev.model) + ' · ' : ''}${fmtTime(ev.at)}</span></div>`
    + (pts ? `<ul class="pdpts">${pts}</ul>` : '')
    + (rk ? `<div class="pdrisks"><b>风险 / 缺项</b><ul>${rk}</ul></div>` : '')
    + (ev.advice ? `<div class="pdadvice">建议：${escHtml(ev.advice)}</div>` : '');
  hint.textContent = '';
  btn.textContent = '重新评估';
  btn.disabled = false;
}

function updateGreetLen() {
  const n = $('pdGreetText').value.trim().length;
  $('pdGreetLen').textContent = n ? `${n} 字 / 上限 ${P.greetLimit}` : '';
  $('pdGreetSaveBtn').disabled = !n;
}

function renderPdGreet(j) {
  const ta = $('pdGreetText');
  if (!ta) return;
  const g = j && j.greeting;
  ta.value = (g && g.text) || '';
  $('pdGreetState').textContent = g ? (g.edited ? '已保存 · 已编辑' : '已生成 · 未改') : '';
  $('pdGreetGenBtn').textContent = g ? '重新生成' : '生成开场白';
  updateGreetLen();
}

function renderPdApply(j) {
  const btn = $('pdApplyBtn');
  if (!btn) return;
  if (!j) { btn.textContent = '直接投递'; btn.disabled = true; return; }
  const st = j.status || 'new';
  if (st === 'applied') {
    btn.textContent = '已投递';
    btn.disabled = true;
    return;
  }
  if (st === 'expired') {
    btn.textContent = '已失效';
    btn.disabled = true;
    return;
  }
  btn.textContent = st === 'failed' ? '重试投递' : '直接投递';
  btn.disabled = !!S.running || !!P.busy;
}

async function runEval(ids) {
  if (P.busy) return;
  const list = (ids || []).filter(Boolean);
  if (!list.length) { toast('先勾选岗位'); return; }
  P.busy = true; syncSelUI();
  const btn = $('poolEvalBtn');
  const pdBtn = $('pdEvalBtn');
  if (pdBtn) pdBtn.disabled = true;
  let done = 0, fail = 0, firstErr = '';
  for (let i = 0; i < list.length; i++) {
    const id = list[i];
    btn.textContent = `评估中 ${i + 1}/${list.length}…`;
    try {
      const r = await bridge.poolEval([id]);
      if (r && r.ok) { done++; }
      else {
        fail++;
        firstErr = firstErr || (r && r.msg) || '评估失败';
        if (r && r.msg && /API Key|知识库/.test(r.msg)) { await poolRefresh(false); break; }
      }
      await poolRefresh(false);
    } catch (e) { fail++; firstErr = firstErr || (e.message || String(e)); }
  }
  P.busy = false;
  syncSelUI();
  if (P.curId) { const j = P.jobs.find(x => x.id === P.curId); if (j) renderPdEval(j); }
  if (fail) toast(`评估完成 ${done} 个，失败 ${fail} 个` + (firstErr ? `（${firstErr}）` : ''));
  else toast(`评估完成 ${done} 个`);
}

async function runGreet(id, opts) {
  if (!id) return { ok: false };
  const batch = !!(opts && opts.batch);
  const gbtn = $('pdGreetGenBtn');
  if (!batch && gbtn && P.curId === id) { gbtn.disabled = true; gbtn.textContent = '生成中…'; }
  let out = { ok: false };
  try {
    const r = await bridge.poolGreet(id);
    if (r && r.ok) {
      out = { ok: true };
      await poolRefresh(false);
      if (!batch) toast('开场白已生成，可修改后点保存');
    } else {
      const msg = (r && r.msg) || '生成失败';
      if (batch) toast(`「${(P.jobs.find(x => x.id === id) || {}).title || id}」生成失败：${msg.slice(0, 30)}`);
      else toast(msg);
      out = { ok: false, msg };
    }
  } catch (e) {
    const msg = e.message || String(e);
    if (!batch) toast('生成失败：' + msg);
    out = { ok: false, msg };
  } finally {
    if (!batch && gbtn && P.curId === id) {
      const j = P.jobs.find(x => x.id === id);
      if (j) renderPdGreet(j);
      gbtn.disabled = false;
    }
  }
  return out;
}

async function runGreetBatch() {
  if (P.busy) return;
  const ids = [...P.sel];
  if (!ids.length) { toast('先勾选岗位'); return; }
  P.busy = true; syncSelUI();
  const btn = $('poolGreetBtn');
  let ok = 0, fail = 0;
  for (let i = 0; i < ids.length; i++) {
    btn.textContent = `生成开场白 ${i + 1}/${ids.length}…`;
    const r = await runGreet(ids[i], { batch: true });
    if (r && r.ok) ok++; else fail++;
  }
  P.busy = false; syncSelUI();
  toast(fail ? `开场白：成功 ${ok}，失败 ${fail}` : `已生成 ${ok} 条开场白`);
}

async function saveGreetingNow() {
  if (!P.curId) return;
  const text = $('pdGreetText').value.trim();
  if (!text) { toast('话术不能为空'); return; }
  const r = await bridge.poolGreetSave(P.curId, text);
  if (r && r.ok) { toast('已保存，投递时用这一版'); await poolRefresh(false); }
  else toast((r && r.msg) || '保存失败');
}

/* ---------------- 岗位快照弹窗（历史任务里点开某条投递） ---------------- */
function closeJobModal() { $('jobModal').classList.add('hide'); }

function gotoPoolJob(id) {
  switchTab('pool');
  P.filter.query = ''; P.filter.city = ''; P.filter.onlyJd = false; P.filter.showApplied = true;
  $('poolSearch').value = ''; $('poolOnlyJd').checked = false; $('poolShowApplied').checked = true;
  const sel = $('poolCity'); if (sel) sel.value = '';
  Promise.resolve(poolRefresh(false)).then(() => {
    if (P.jobs.some(j => j.id === id)) openPoolJob(id);
  }).catch(() => {});
}

async function openJobModal(id, fb) {
  if (!id) return;
  $('jobModal').classList.remove('hide');
  $('jmTitle').textContent = (fb && fb.title) || '岗位';
  $('jmState').textContent = '';
  $('jmBody').innerHTML = '<div class="msub">正在读岗位池…</div>';
  $('jmPool').onclick = () => { closeJobModal(); gotoPoolJob(id); };
  let r = null;
  try { r = await bridge.poolJob(id); } catch {}
  if (!r || !r.ok) {
    $('jmBody').innerHTML = `<div class="msub">${esc((r && r.msg) || '读取岗位池失败')}（岗位池上限清理时可能会删掉老记录）</div>`
      + `<div class="msub">${esc([fb && fb.co, fb && fb.sal].filter(Boolean).join(' · ') || '')}</div>`
      + bossLinkHtml(id);
    return;
  }
  renderJobModal(r.job);
}

function bossLinkHtml(id) {
  if (!id) return '';
  return `<div class="msec"><a class="replink" href="https://www.zhipin.com/job_detail/${encodeURIComponent(id)}.html" target="_blank" rel="noreferrer">在 BOSS 打开这个岗位</a></div>`;
}

function renderJobModal(j) {
  $('jmTitle').textContent = j.title || '（无标题）';
  const stMap = { applied: '已投递', expired: '已失效', failed: '投递失败', skipped: '已跳过', new: '未投递' };
  $('jmState').textContent = stMap[j.status] || '未投递';
  const h = [];
  h.push(`<div class="msub">${esc([j.co || '公司未显示', j.sal, j.city, j.isIntern ? '实习' : '', j.exp, j.edu].filter(Boolean).join(' · '))}</div>`);
  const meta2 = [j.batchId ? '批次 ' + j.batchId : '', j.kw ? '关键词「' + j.kw + '」' : '',
    j.appliedAt ? '投递 ' + fmtTime(j.appliedAt) : ''].filter(Boolean).join(' · ');
  if (meta2) h.push(`<div class="msub">${esc(meta2)}</div>`);

  if (j.greeting && j.greeting.text) {
    h.push(`<div class="msec"><h6>发出的开场白 <span class="hint">${j.greeting.edited ? '你编辑过' : 'AI 生成'}${j.greeting.at ? ' · ' + fmtTime(j.greeting.at) : ''}</span></h6>`
      + `<div class="mgreet">${esc(j.greeting.text)}</div></div>`);
  } else {
    h.push('<div class="msec"><h6>开场白</h6><div class="msub">没有记录（走的是平台默认招呼，或还没走到发话术这一步）</div></div>');
  }

  if (j.eval && j.eval.verdict) {
    const pts = (j.eval.points || []).map(x => `<li>${esc(x)}</li>`).join('');
    const rk = (j.eval.risks || []).filter(Boolean).map(x => `<li>${esc(x)}</li>`).join('');
    h.push(`<div class="msec"><h6>AI 评估 ${evalBadgeHtml(j.eval)}</h6>`
      + (pts ? `<ul class="pdpts">${pts}</ul>` : '')
      + (rk ? `<div class="pdrisks"><b>风险 / 缺项</b><ul>${rk}</ul></div>` : '')
      + (j.eval.advice ? `<div class="pdadvice">建议：${esc(j.eval.advice)}</div>` : '') + '</div>');
  }

  if (j.rep && j.rep.verdict) {
    if (j.rep.verdict === 'negative') {
      const items = (j.rep.items || []).map(it => `<div class="repitem">
        <div class="repihead"><span class="reptag">${esc(it.platform || '网页')}</span><span class="repdate">${it.dateKnown ? esc(it.date) : '时间未知'}</span><span class="repreason">${esc(it.reason || '负面')}</span></div>
        <a class="replink" href="${esc(it.url || '#')}" target="_blank" rel="noreferrer">${esc(it.title || it.url || '')}</a>
        ${it.snippet ? `<div class="repsnip">${esc(it.snippet)}</div>` : ''}
      </div>`).join('');
      h.push(`<div class="msec"><h6>公司舆情 <span class="hint">${j.rep.checkedAt ? fmtTime(j.rep.checkedAt) : ''}</span></h6>`
        + `<div class="pdrepnote warn">${esc(j.rep.note || '')}</div>${items}</div>`);
    } else {
      h.push(`<div class="msec"><h6>公司舆情</h6><div class="pdrepnote">${esc(j.rep.note || '未检索到公开负面（信息有限）')}</div></div>`);
    }
  } else {
    h.push('<div class="msec"><h6>公司舆情</h6><div class="msub">还没查过（去岗位池勾选后点「核查舆情」）</div></div>');
  }

  if (j.jd) {
    const jd = String(j.jd);
    h.push(`<div class="msec"><h6>岗位 JD <span class="hint">${jd.length} 字</span></h6><div class="mjd">${esc(jd.slice(0, 1600))}</div></div>`);
  }
  h.push(bossLinkHtml(j.id));
  $('jmBody').innerHTML = h.join('');
}

// 从岗位池删除：详情里删单个，工具栏删勾选的一批
async function runRemove(ids, opts) {
  opts = opts || {};
  const list = (ids || []).map(String).filter(Boolean);
  if (!list.length) { toast('先勾选要删除的岗位'); return false; }
  if (S.running) { toast('有任务正在运行，等它结束再删'); return false; }
  let title = '';
  const delTip = '只删池里的记录：平台上的投递状态、已投历史、历史任务都不动。';
  if (opts.single) {
    const j = P.jobs.find(x => x.id === list[0]) || {};
    title = j.title || '这个岗位';
    const okDel = await uiConfirm({
      title: '从岗位池删除',
      html: `<div class="ac-text">确认删除「<b>${escHtml(title)}</b>」？</div><div class="ac-del">${delTip}</div>`,
      okText: '删除', cancelText: '取消', danger: true,
    });
    if (!okDel) return false;
  } else {
    const okDel = await uiConfirm({
      title: '从岗位池批量删除',
      html: `<div class="ac-text">确认删除选中的 <b>${list.length}</b> 个岗位？</div><div class="ac-del">${delTip}</div>`,
      okText: '删除', cancelText: '取消', danger: true,
    });
    if (!okDel) return false;
  }
  try {
    const r = await bridge.poolRemove(list);
    if (!r || !r.ok) { toast((r && r.msg) || '删除失败'); return false; }
    list.forEach(id => P.sel.delete(id));
    if (opts.single && P.curId && P.curId === list[0]) {
      P.curId = '';
      $('poolDetail').classList.add('hide');
      document.querySelectorAll('#poolList .prow').forEach(el => el.classList.remove('on'));
    }
    await poolRefresh(false);
    toast(opts.single ? `已删除「${title}」` : `已从岗位池删除 ${r.removed || list.length} 个岗位`);
    return true;
  } catch (e) { toast('删除失败：' + (e.message || e)); return false; }
}

/* ---------------- 左侧设置栏：整栏收起（状态记在本地） ---------------- */
const SIDE_COLLAPSE_KEY = 'jd_side_collapsed';
function applySideCollapse(on, remember) {
  const shell = document.querySelector('.shell');
  const btn = $('sideFoldBtn');
  if (shell) shell.classList.toggle('side-collapsed', !!on);
  if (btn) {
    btn.textContent = on ? '展开设置 »' : '« 收起侧栏';
    btn.setAttribute('aria-expanded', on ? 'false' : 'true');
  }
  if (remember) { try { localStorage.setItem(SIDE_COLLAPSE_KEY, on ? '1' : '0'); } catch {} }
}
function initSideCollapse() {
  let on = false;
  try { on = localStorage.getItem(SIDE_COLLAPSE_KEY) === '1'; } catch {}
  applySideCollapse(on, false);
  const btn = $('sideFoldBtn');
  if (btn) {
    btn.onclick = () => {
      const shell = document.querySelector('.shell');
      applySideCollapse(!(shell && shell.classList.contains('side-collapsed')), true);
    };
  }
}

function collectFormCheck() {
  const plat = S.platform;
  if (!['boss', 'zh', 'nk', 'lp'].includes(plat)) { toast('先选择一个平台再采集'); return null; }
  if ((plat === 'boss' || plat === 'zh') && !S.city) {
    setNote('cityNote', plat === 'zh' ? '智联要先选城市，否则会搜北京' : '请先选择城市', true);
    $('cityInput').focus();
    return null;
  }
  const raw = $('maxInput').value.trim();
  const n = Number(raw);
  const max = (raw === '' || !Number.isFinite(n) || n <= 0) ? 0 : Math.min(999, Math.floor(n));
  const keywords = parseKeywords($('kwInput').value);
  if (!keywords.length) {
    const wrap = $('kwWrap');
    if (wrap.classList.contains('hide')) { wrap.classList.remove('hide'); $('kwToggle').textContent = '收起'; }
    $('kwInput').focus();
    toast('请先填写检索关键词');
    return null;
  }
  const cities = plat === 'lp' ? (S.lpCity ? [S.lpCity] : []) : (S.cityQueue || []).slice();
  return { max, keywords, cities, city: plat === 'lp' ? (S.lpCity || '') : (S.city || '') };
}

function startCollect() {
  if (S.running) return;
  if (U.forced && !$('upMask').classList.contains('hide')) { toast('请先完成更新再开始'); return; }
  const f = collectFormCheck();
  if (!f) return;
  const plat = ['boss', 'zh', 'nk', 'lp'].includes(S.platform) ? S.platform : 'boss';
  const cities = f.cities || [];
  const city = f.city || '';
  if (S.cfg) {
    S.cfg.keywords = f.keywords;
    S.cfg.bossKeywords = f.keywords.slice();
    S.cfg.nkKeywords = f.keywords.slice();
    S.cfg.zhKeywords = f.keywords.slice();
    S.cfg.lpKeywords = f.keywords.slice();
    if (plat === 'zh') {
      S.cfg.zhMax = f.max; S.cfg.zhType = S.zhType; S.cfg.zhEdu = S.zhEdu;
    } else if (plat === 'nk') {
      S.cfg.nkMax = f.max; S.cfg.nkRecruitType = S.nkType; S.cfg.nkEdu = S.nkEdu;
    } else if (plat === 'lp') {
      S.cfg.lpMax = f.max; S.cfg.lpType = S.lpType; S.cfg.lpEdu = S.lpEdu;
      if (S.lpCity) S.cfg.lpCity = S.lpCity;
    } else {
      S.cfg.bossMax = f.max; S.cfg.bossType = S.bossType;
    }
    if (plat !== 'lp') { S.cfg.city = S.city; S.cfg.cities = cities.slice(0, MAX_CITIES); }
    bridge.saveCfg(S.cfg);
  }
  S.sent = S.fail = S.skip = S.seen = 0; S.prog = 0; S.lastLine = null;
  box.innerHTML = ''; paint(); autoScroll = true;
  logExpand();
  badge('run', '采集中');
  setRunning(true, 'collect');
  const placeTxt = plat === 'lp' ? (S.lpCity || '全国') : (plat === 'nk' && !S.city ? '全国' : cityLabel());
  $('footMsg').textContent = `正在采集（只采不投）· ${plat === 'boss' ? '' : (PLAT_SHORT[plat] || '') + ' '}${placeTxt}`;
  bridge.poolCollect({
    platform: plat, city, cities, max: f.max, keywords: f.keywords,
    bossType: S.bossType, zhType: S.zhType, zhEdu: S.zhEdu,
    nkType: S.nkType, nkEdu: S.nkEdu, lpType: S.lpType, lpEdu: S.lpEdu,
  });
}

async function startSea() {
  if (S.running) return;
  if (U.forced && !$('upMask').classList.contains('hide')) { toast('请先完成更新再开始'); return; }
  const f = collectFormCheck();
  if (!f) return;
  const plat = PLAT_SHORT[S.platform] || 'BOSS';
  const okGo = await uiConfirm({
    title: '海投模式',
    html: `<div class="ac-text">跳过挑选，按关键词<b>直接采集并投递</b>。</div>`
      + `<div class="ac-chips" style="margin-top:12px"><span class="ac-chip">平台 <b>${plat}</b></span><span class="ac-chip">关键词 <b>${f.keywords.length}</b> 个</span><span class="ac-chip">城市 <b>${escHtml(f.cities.join('、') || '未选')}</b></span></div>`
      + '<div class="ac-note">确认后会直接消耗沟通 / 投递额度；已投过的会自动跳过。</div>',
    okText: '开始海投',
    cancelText: '取消',
  });
  if (!okGo) return;
  start();
}

function initPoolUI() {
  let timer = 0;
  const debounce = fn => { clearTimeout(timer); timer = setTimeout(fn, 220); };
  $('poolSearch').addEventListener('input', () => {
    P.filter.query = $('poolSearch').value.trim();
    debounce(() => poolRefresh(false));
  });
  $('poolCity').addEventListener('change', () => { P.filter.city = $('poolCity').value; poolRefresh(false); });
  $('poolPlat').addEventListener('change', () => { P.filter.platform = $('poolPlat').value; poolRefresh(false); });
  $('poolOnlyJd').addEventListener('change', () => { P.filter.onlyJd = $('poolOnlyJd').checked; poolRefresh(false); });
  $('poolShowApplied').addEventListener('change', () => { P.filter.showApplied = $('poolShowApplied').checked; poolRefresh(false); });
  $('poolRefresh').addEventListener('click', () => poolRefresh(true));

  // 勾选：行内 checkbox 用事件委托；点勾选框不触发「打开详情」
  $('poolList').addEventListener('change', e => {
    const cb = e.target && e.target.closest ? e.target.closest('.prow-cb') : null;
    if (!cb) return;
    if (cb.checked) P.sel.add(cb.dataset.id); else P.sel.delete(cb.dataset.id);
    syncSelUI();
  });
  $('poolList').addEventListener('click', e => {
    if (e.target && e.target.closest && e.target.closest('.prow-cbwrap')) return;
    const row = e.target && e.target.closest ? e.target.closest('.prow') : null;
    if (row && row.dataset.id) openPoolJob(row.dataset.id);
  });
  // 批量选择下拉：全选 / 选择已生成开场白 / 未评估 / 未查舆情 / 清空
  $('poolSelBtn').addEventListener('click', e => {
    e.stopPropagation();
    const menu = $('poolSelMenu');
    if (menu.classList.contains('hide')) {
      updateSelMenu();
      $('poolSelWrap').classList.add('open');
      menu.classList.remove('hide');
    } else closeSelMenu();
  });
  $('poolSelMenu').addEventListener('click', e => {
    const b = e.target && e.target.closest ? e.target.closest('button[data-act]') : null;
    if (!b || b.disabled) return;
    applySelAction(b.dataset.act);
  });
  document.addEventListener('click', e => {
    const w = $('poolSelWrap');
    if (w && !w.contains(e.target)) closeSelMenu();
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape') closeSelMenu();
  });

  $('poolEvalBtn').addEventListener('click', () => runEval([...P.sel]));
  $('poolGreetBtn').addEventListener('click', () => runGreetBatch());
  $('poolRepBtn').addEventListener('click', () => runRep([...P.sel]));
  $('poolApplyBtn').addEventListener('click', () => runPoolApply());
  $('pdRepBtn').addEventListener('click', () => { if (P.curId) runRep([P.curId]); });
  bridge.on('pool:event', ev => {
    if (ev && ev.kind === 'rep' && ev.n) {
      const b = $('poolRepBtn');
      if (b && P.busy) b.textContent = `核查舆情 ${ev.i}/${ev.n}…`;
    }
  });
  $('pdClose').addEventListener('click', () => {
    P.curId = '';
    $('poolDetail').classList.add('hide');
    document.querySelectorAll('#poolList .prow').forEach(el => el.classList.remove('on'));
  });
  $('pdEvalBtn').addEventListener('click', () => { if (P.curId) runEval([P.curId]); });
  $('pdGreetGenBtn').addEventListener('click', () => { if (P.curId) runGreet(P.curId); });
  $('pdApplyBtn').addEventListener('click', () => applyCurrentJob());
  $('pdGreetSaveBtn').addEventListener('click', () => saveGreetingNow());
  $('pdGreetText').addEventListener('input', () => {
    updateGreetLen();
    const cur = P.jobs.find(x => x.id === P.curId);
    if (cur && cur.greeting) $('pdGreetState').textContent = '有改动，记得保存';
    else if ($('pdGreetText').value.trim()) $('pdGreetState').textContent = '有改动，记得保存';
  });
  $('poolRemoveBtn').addEventListener('click', () => runRemove([...P.sel]));
  $('pdDelBtn').addEventListener('click', () => { if (P.curId) runRemove([P.curId], { single: true }); });
  $('jmClose').addEventListener('click', () => closeJobModal());
  $('jobModal').addEventListener('click', e => { if (e.target === $('jobModal')) closeJobModal(); });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('jobModal').classList.contains('hide')) closeJobModal();
  });

  // 开场白字数上限跟着智能体设置走（缺省 180）
  try {
    bridge.agentState().then(s => {
      if (s && Number(s.greetChars) > 0) { P.greetLimit = Math.max(60, Math.min(Number(s.greetChars), 180)); updateGreetLen(); }
    }).catch(() => {});
  } catch {}

  poolRefresh(false);
}
initSideCollapse();
initPoolUI();

init().catch(e => {
  newLine('\x1b[31m界面初始化失败：' + (e && e.message) + '\x1b[0m');
});
