// 值守按钮绑定自测用：最小 mock，记录 agentStart/agentScan/待确认/学习 调用
const calls = { start: 0, scan: 0, diag: 0, cfgSave: [], pendingSend: [], pendingReply: [], pendingDismiss: [], learnNow: 0, memAdd: [], memDel: [], correct: [] };
let pending = [
  { id: 'p1', name: '陈女士', job: '小程序开发实习生｜160-200元/天｜上海｜易题咨询', msg: '明天下午三点方便来公司面试吗？', question: 'HR 约明天下午 3 点线下面试，你方便吗？', draft: '明天下午可以的，请问具体地址是？', at: 1798170000000 },
];
let memory = [
  { id: 'm1', text: '能接受三班倒和夜班，可接受深圳坐班', kind: 'learned', src: 'dialogue', at: 1798170000000 },
];
const recent = [
  { t: 1798180261259, name: '刘女士', job: '远程运维实习生｜120-140元/天｜深圳｜赛特智能', hr: '这边工作内容大概和您简单说一下，这份工作是需要三班倒的…你是否接受？', reply: '先问清是否需要在深圳坐班、能不能远程，再答复班次；如果三班倒和深圳坐班都能接受，就回：三班倒和夜班我这边可以接受…', custom: true },
  { t: 1798190000000, name: '陈女士', job: '小程序开发实习生｜160-200元/天｜上海', hr: '能来面试吗？', reply: '可以的，您看什么时间方便？', custom: false },
];
let learned = {
  count: 6, at: 1798170000000,
  text: '## 我的口吻\n- 句子短，直接给答案\n## 高频问题怎么答\n- 面试时间：先问地址再定\n## 要避免的 AI 腔\n- 不要「好的，感谢您的」开头\n## 本人已确认的口径\n- 可即时到岗',
};
const base = {
  state: async () => ({
    version: '1.2.31-selftest',
    cfg: { city: '广州', cities: ['广州'], favCities: ['广州'], keywords: ['前端开发'], bossKeywords: ['前端开发'], bossMax: 5, bossType: 'intern' },
    cities: [{ name: '广州', code: '101280100', prov: '广东' }],
    allCities: [{ name: '广州', code: '101280100', prov: '广东' }],
    counts: { boss: 0, nowcoder: 0, zhilian: 0, liepin: 0 },
    tasks: [],
  }),
  saveCfg: async () => ({ ok: true }),
  tasks: async () => [],
  poolList: async () => ({ ok: true, jobs: [], batches: [], stats: {} }),
  agentState: async () => ({
    ok: true, hasKey: true, keyMask: 'sk-••••26f4', hasBocha: true, bochaMask: 'sk-••••050e',
    baseUrl: 'https://api.deepseek.com', model: 'deepseek-v4-flash', maxChars: 200,
    delayMin: 2, delayMax: 5, maxPerHour: 24, pollSec: 30, autoSend: true, autoAgreeResume: true, greetAi: true,
    kbDir: '', kb: { resumeLen: 1200, profileFilled: 5, hasQa: true, hasRules: true },
    watch: { running: false, lastScan: 0, lastError: '', activeName: '', activeAt: 0, stats: { replied: 0, failed: 0, skipped: 0, agreed: 0 } },
    pending: pending.slice(),
    memory: memory.slice(),
    corrections: [],
    learned: { ...learned },
  }),
  agentKb: async () => ({ resume: '简历', profile: {}, qa: '', rules: '', greet: '' }),
  agentStart: async () => { calls.start++; return { ok: true, msg: '值守已开启' }; },
  agentStop: async () => ({ ok: true, msg: '值守已停止' }),
  agentScan: async () => { calls.scan++; return { ok: true, convs: [] }; },
  agentDiag: async () => { calls.diag++; return { ok: true }; },
  agentCfgSave: async p => { calls.cfgSave.push(p); return { ok: true }; },
  agentPendingSend: async (id, text) => {
    calls.pendingSend.push({ id, text });
    if (id === 'p-fail') return { ok: false, msg: '打开会话失败（CLICK_NO_EFFECT）' };
    pending = pending.filter(x => x.id !== id);
    return { ok: true, name: '陈女士' };
  },
  agentPendingReply: async (id, idea) => {
    calls.pendingReply.push({ id, idea });
    if (id === 'p-fail') return { ok: false, msg: '打开会话失败（CLICK_NO_EFFECT）' };
    pending = pending.filter(x => x.id !== id);
    return { ok: true, name: '陈女士', text: '明天下午三点可以，麻烦发下具体地址' };
  },
  agentPendingDismiss: async id => { calls.pendingDismiss.push(id); pending = pending.filter(x => x.id !== id); return { ok: true, removed: 1 }; },
  agentLearnNow: async () => { calls.learnNow++; return { ok: true, updated: true, count: 8, at: Date.now(), text: learned.text }; },
  agentMemoryAdd: async text => { calls.memAdd.push(text); const it = { id: 'm' + (memory.length + 1), text, kind: 'manual', src: 'manual', at: Date.now() }; memory.push(it); return { ok: true, item: it, items: memory.slice() }; },
  agentMemoryDel: async id => { calls.memDel.push(id); memory = memory.filter(x => x.id !== id); return { ok: true, removed: 1, items: memory.slice() }; },
  agentRecentReplies: async () => ({ ok: true, items: recent.slice() }),
  agentCorrectReply: async input => {
    calls.correct.push(input);
    const right = String((input && input.right) || '').trim();
    if (!right) return { ok: false, msg: '先写正确的回复' };
    memory.push({ id: 'mc' + (memory.length + 1), text: right, kind: 'correction', src: 'correct', at: Date.now() });
    return { ok: true, id: 'c1', resent: !!(input && input.resend), resentMsg: '', corrections: [], memory: memory.slice() };
  },
};
window.api = new Proxy(base, { get: (t, k) => (k in t ? t[k] : async () => ({ ok: true })) });
window.__aiCalls = calls;
window.__setPending = list => { pending = list; };
