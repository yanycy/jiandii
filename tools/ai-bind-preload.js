// 值守按钮绑定自测用：最小 mock，记录 agentStart/agentScan 调用
const calls = { start: 0, scan: 0, diag: 0, cfgSave: [] };
const base = {
  state: async () => ({
    version: '1.2.30-selftest',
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
  }),
  agentKb: async () => ({ resume: '简历', profile: {}, qa: '', rules: '', greet: '' }),
  agentStart: async () => { calls.start++; return { ok: true, msg: '值守已开启' }; },
  agentStop: async () => ({ ok: true, msg: '值守已停止' }),
  agentScan: async () => { calls.scan++; return { ok: true, convs: [] }; },
  agentDiag: async () => { calls.diag++; return { ok: true }; },
  agentCfgSave: async p => { calls.cfgSave.push(p); return { ok: true }; },
};
window.api = new Proxy(base, { get: (t, k) => (k in t ? t[k] : async () => ({ ok: true })) });
window.__aiCalls = calls;
