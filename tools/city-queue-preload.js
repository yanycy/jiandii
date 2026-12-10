// 离屏自测用：模拟主进程暴露的 window.api，专测多城市队列（不碰真实数据）
const cities = [
  { name: '广州', code: '101280100', prov: '广东' },
  { name: '南宁', code: '101300100', prov: '广西' },
  { name: '深圳', code: '101280600', prov: '广东' },
];
const calls = { start: null, cfg: [] };
const base = {
  state: async () => ({
    version: '1.2.19-selftest',
    cfg: { city: '广州', cities: ['广州'], favCities: ['广州', '南宁'], keywords: ['FDE'], bossMax: 10, bossType: 'intern' },
    cities,
    allCities: cities,
    counts: { boss: 0, nowcoder: 0, zhilian: 0, liepin: 0 },
    tasks: [],
  }),
  start: async p => { calls.start = p; return { ok: true }; },
  saveCfg: async c => { calls.cfg.push(JSON.parse(JSON.stringify(c))); return { ok: true }; },
  agentState: async () => ({ hasKey: false, greetAi: false, greetChars: 110 }),
  agentKb: async () => ({}),
};
window.api = new Proxy(base, { get: (t, k) => (k in t ? t[k] : async () => ({})) });
window.__calls = calls;
