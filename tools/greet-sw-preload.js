// 离屏自测用：模拟主进程暴露给渲染层的 window.api，不碰真实数据
const state = {
  ok: true,
  hasKey: false,
  greetAi: false,
  greetChars: 110,
  autoSend: true,
  autoAgreeResume: true,
  baseUrl: 'https://api.deepseek.com',
  model: 'deepseek-v4-flash',
  maxChars: 60,
  pollSec: 30,
  delayMin: 20,
  delayMax: 90,
  maxPerHour: 3,
  keyMask: '',
  watch: {},
};

const base = {
  state: async () => ({
    version: '1.2.15',
    cfg: {},
    cities: [],
    allCities: [],
    counts: { boss: 0, nowcoder: 0, zhilian: 0, liepin: 0 },
    tasks: [],
  }),
  agentState: async () => ({ ...state }),
  agentKb: async () => ({}),
  agentCfgSave: async p => {
    Object.assign(state, p || {});
    return { ...state, ok: true };
  },
};

window.api = new Proxy(base, {
  get: (t, k) => (k in t ? t[k] : async () => ({})),
});
