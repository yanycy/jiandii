// 岗位池界面离屏自测用：模拟主进程 API（不碰真实数据）
const cities = [
  { name: '广州', code: '101280100', prov: '广东' },
  { name: '南宁', code: '101300100', prov: '广西' },
];
const JD1 = '岗位职责：\n1、负责公司 AI 产品的现场部署、环境搭建与调试；\n2、对接客户业务需求，完成数据接入与联调测试。\n任职要求：\n1、本科及以上，计算机相关专业，每周到岗 5 天，可实习 3 个月以上；\n2、熟悉 Linux 常用命令，能独立完成环境部署。';
const JD2 = '岗位职责：1、参与 ToB SaaS 产品前端开发，负责管理后台页面与业务模块实现；2、基于 Vue3 + TypeScript 开发，配合后端完成接口联调。任职要求：本科在读，每周可到岗 4 天以上，熟悉 Vue3 及生态。';
let JOBS = [
  { id: 'j1', title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'new', addedAt: 3, jd: JD1, platform: 'boss' },
  { id: 'j2', title: '前端开发实习生', co: '北极星网络', sal: '150-200元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'new', addedAt: 2, jd: JD2, platform: 'zh' },
  { id: 'j3', title: '某个没抓到 JD 的岗位', co: '某某公司', sal: '100-120元/天', city: '南宁', isIntern: true, kw: '前端开发', exp: '实习', edu: '大专', status: 'new', addedAt: 1, jd: '', platform: 'boss' },
  { id: 'j4', title: '已经投过的岗位', co: '旧公司', sal: '120元/天', city: '广州', isIntern: true, kw: '前端开发', exp: '实习', edu: '本科', status: 'applied', addedAt: 0, jd: JD2, platform: 'boss' },
];
const calls = { collect: [], cfg: [] };
// 历史任务：三种类型各一条（采集 / 投递 / 老的海投无 mode）
const TASKS = [
  { id: 't-collect', platform: 'boss', platformName: 'BOSS 直聘', mode: 'collect', city: '南宁',
    keywords: ['FDE前线部署工程师'], max: 5, typeLabel: '实习', status: 'done',
    createdAt: 1797917000000, updatedAt: 1797917600000,
    stats: { collected: 30, sent: 0, failed: 0, skipped: 0 }, sentItems: [], failedItems: [], pool: [], reportFile: '' },
  { id: 't-apply', platform: 'boss', platformName: 'BOSS 直聘', mode: 'pool', city: '南宁',
    keywords: ['FDE前线部署工程师'], max: 1, typeLabel: '实习', status: 'done',
    createdAt: 1797917500000, updatedAt: 1797917700000,
    stats: { collected: 1, sent: 1, failed: 0, skipped: 0 },
    sentItems: [{ id: 'j1', title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州' }],
    failedItems: [], pool: [{ id: 'j1', title: 'FDE 前线部署工程师（实习）', co: '云汐科技' }],
    reportFile: '投递报告_BOSS_南宁_20261222_1403.md' },
  { id: 't-sea', platform: 'boss', platformName: 'BOSS 直聘', city: '广州',
    keywords: ['前端开发'], max: 20, typeLabel: '实习', status: 'done',
    createdAt: 1797916000000, updatedAt: 1797916100000,
    stats: { collected: 15, sent: 12, failed: 1, skipped: 2 }, sentItems: [], failedItems: [], pool: [], reportFile: '' },
];
const JOB_DETAIL = {
  id: 'j1', title: 'FDE 前线部署工程师（实习）', co: '云汐科技', sal: '200-300元/天', city: '广州',
  isIntern: true, exp: '实习', edu: '本科', status: 'applied', batchId: 'b-20261222-1333',
  kw: 'FDE前线部署工程师', appliedAt: 1797917700000,
  greeting: { text: '2027 届计算机专业，实习 7 个月……（改过）', edited: true, at: 1797917700000 },
  eval: { verdict: '推荐', points: ['做过 Vue3 + TS 完整项目'], risks: [], advice: '优先投', at: 1797917600000, model: 'deepseek-v4-flash' },
  rep: { verdict: 'negative', checkedAt: 1797917700000, note: '近 2 年检索到 1 条公开负面（共查 6 组关键词）',
    items: [{ platform: '小红书', date: '2026-03-02', dateKnown: true, title: '云汐科技入职体验分享', snippet: '有员工提到绩效延迟发放', url: 'https://www.xiaohongshu.com/explore/abc', reason: '欠薪' }] },
  jd: '岗位职责：负责 AI 产品现场部署、环境搭建与调试；对接客户需求完成数据接入与联调。',
};
const filterJobs = f => {
  f = f || {};
  const q = String(f.query || '').toLowerCase();
  let list = JOBS.filter(j => {
    if (!f.showApplied && j.status === 'applied') return false;
    if (f.city && j.city !== f.city) return false;
    if (f.platform && (j.platform || 'boss') !== f.platform) return false;
    if (f.onlyJd && !(j.jd && j.jd.length >= 60)) return false;
    if (q && !((j.title + ' ' + (j.co || '')).toLowerCase().includes(q))) return false;
    return true;
  });
  const all = JOBS;
  const stats = {
    total: all.length,
    new: all.filter(j => j.status === 'new').length,
    applied: all.filter(j => j.status === 'applied').length,
    byCity: all.reduce((a, j) => { a[j.city] = (a[j.city] || 0) + 1; return a; }, {}),
    byPlatform: all.reduce((a, j) => { const p = j.platform || 'boss'; a[p] = (a[p] || 0) + 1; return a; }, {}),
  };
  return { ok: true, jobs: list, batches: [], stats };
};
const base = {
  state: async () => ({
    version: '1.2.26-selftest',
    cfg: { city: '广州', cities: ['广州'], favCities: ['广州', '南宁'], keywords: ['前端开发'], bossKeywords: ['前端开发'], bossMax: 5, bossType: 'intern' },
    cities, allCities: cities,
    counts: { boss: 0, nowcoder: 0, zhilian: 0, liepin: 0 },
    tasks: [],
  }),
  saveCfg: async c => { calls.cfg.push(JSON.parse(JSON.stringify(c))); return { ok: true }; },
  poolList: async f => filterJobs(f),
  poolCollect: opts => { calls.collect.push(JSON.parse(JSON.stringify(opts))); },
  poolEval: async ids => {
    calls.eval = calls.eval || []; calls.eval.push((ids || []).slice());
    let done = 0;
    for (const id of (ids || [])) {
      const j = JOBS.find(x => x.id === id); if (!j) continue;
      j.eval = {
        verdict: id === 'j1' ? '推荐' : '可投',
        points: ['做过 Vue3 + TS 完整项目（双端交付）', '实习 7 个月，可即时到岗'],
        risks: id === 'j1' ? [] : ['简历未提及管理后台组件库经验'],
        advice: '可以投，重点讲双端交付', at: Date.now(), model: 'deepseek-v4-flash',
      };
      done++;
    }
    return { ok: true, done, fail: 0, results: [] };
  },
  poolGreet: async id => {
    const j = JOBS.find(x => x.id === id); if (!j) return { ok: false, msg: '岗位不在池里' };
    const t = '2027 届计算机专业，实习 7 个月。看到 JD 里写现场部署与客户对接，我在牛码跟过三个客户项目，从需求到上线都是我对接。可即时到岗，方便的话想和您聊两句。';
    j.greeting = { text: t, edited: false, at: Date.now() };
    return { ok: true, text: t };
  },
  poolGreetSave: async (id, text) => {
    const j = JOBS.find(x => x.id === id); if (!j) return { ok: false, msg: '岗位不在池里' };
    j.greeting = { text: String(text || '').trim(), edited: true, at: Date.now() };
    return { ok: true, text: j.greeting.text };
  },
  poolRep: async ids => {
    calls.rep = calls.rep || []; calls.rep.push((ids || []).slice());
    let neg = 0;
    for (const id of (ids || [])) {
      const j = JOBS.find(x => x.id === id); if (!j) continue;
      if (id === 'j1') {
        j.rep = { verdict: 'negative', name: j.co, city: j.city, checkedAt: Date.now(), queries: 6, fromCache: false, note: '近 2 年检索到 1 条公开负面（共查 6 组关键词）', items: [{ platform: '小红书', date: '2026-03-02', dateKnown: true, title: '云汐科技入职体验分享', snippet: '有员工提到绩效延迟发放', url: 'https://www.xiaohongshu.com/explore/abc', reason: '欠薪' }] };
        neg++;
      } else {
        j.rep = { verdict: 'none', name: j.co, city: j.city, checkedAt: Date.now(), queries: 6, fromCache: false, note: '近 2 年未检索到公开负面（信息有限，共查 6 组关键词）', items: [] };
      }
    }
    return { ok: true, companies: (ids || []).length, done: (ids || []).length, negative: neg, cached: 0, fail: 0 };
  },
  poolApply: ids => { calls.apply = calls.apply || []; calls.apply.push((ids || []).slice()); },
  poolJob: async id => (String(id) === JOB_DETAIL.id
    ? { ok: true, job: JOB_DETAIL }
    : { ok: false, msg: '岗位池里已经没有这条记录了' }),
  poolFill: async () => ({ ok: true, total: 0, fixed: 0, msg: '池里没有缺公司名 / JD 的岗位' }),
  poolRemove: async ids => {
    const list = (Array.isArray(ids) ? ids : [ids]).map(String).filter(Boolean);
    calls.remove = calls.remove || [];
    calls.remove.push(list.slice());
    const before = JOBS.length;
    JOBS = JOBS.filter(j => !list.includes(j.id));
    return { ok: true, removed: before - JOBS.length };
  },
  tasks: async () => TASKS.map(t => JSON.parse(JSON.stringify(t))),
  getTask: async id => {
    const t = TASKS.find(x => x.id === String(id));
    return t ? { ok: true, task: JSON.parse(JSON.stringify(t)) } : { ok: false, msg: '没有这条任务记录' };
  },
  start: () => {},
  stop: () => {},
  agentState: async () => ({ hasKey: true, greetAi: true, greetChars: 180 }),
  agentKb: async () => ({}),
};
window.api = new Proxy(base, { get: (t, k) => (k in t ? t[k] : async () => ({})) });
window.__poolCalls = calls;
window.__setJobs = js => { JOBS = js; };
