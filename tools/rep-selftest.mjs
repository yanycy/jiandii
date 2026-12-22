// 公司舆情核查自测：时间窗动态计算、博查搜索、平台映射、完整核查（真实博查 + DeepSeek）
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const DATA = process.env.AAB_DATA_DIR || path.join(process.env.APPDATA, 'jiandi', '简递数据');
const Agt = await import(pathToFileURL(path.join(ROOT, 'lib', 'agent.mjs')).href);
Agt.initAgent({ dataDir: DATA, log: m => console.log('[AI]', m) });

let pass = 0, fail = 0;
const ck = (name, ok, extra = '') => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra ? ' → ' + extra : '')); } };

// 1) 时间窗：北京时间今天 − 2 年 .. 今天
ck('时间窗 2026-12-22 → 2024-12-22..2026-12-22', Agt.buildFreshnessRange(new Date('2026-12-22T04:00:00Z')) === '2024-12-22..2026-12-22', Agt.buildFreshnessRange(new Date('2026-12-22T04:00:00Z')));
ck('时间窗跨年 2027-01-05 → 2025-01-05..2027-01-05', Agt.buildFreshnessRange(new Date('2027-01-05T04:00:00Z')) === '2025-01-05..2027-01-05');
ck('时间窗闰日 2024-02-29 → 2022-02-28..2024-02-29', Agt.buildFreshnessRange(new Date('2024-02-29T04:00:00Z')) === '2022-02-28..2024-02-29', Agt.buildFreshnessRange(new Date('2024-02-29T04:00:00Z')));
ck('UTC 16:30 已是北京时间次日（2026-12-22T16:30Z → 2026-12-23）', Agt.buildFreshnessRange(new Date('2026-12-22T16:30:00Z')) === '2024-12-23..2026-12-23', Agt.buildFreshnessRange(new Date('2026-12-22T16:30:00Z')));

// 2) 平台映射
const cases = [
  [{ url: 'https://www.xiaohongshu.com/explore/123', site: 'www.xiaohongshu.com' }, '小红书'],
  [{ url: 'https://www.zhihu.com/question/1', site: '知乎' }, '知乎'],
  [{ url: 'https://tousu.sina.com.cn/complaint/view/1', site: '黑猫投诉' }, '黑猫投诉'],
  [{ url: 'https://www.maimai.cn/article/1', site: 'maimai.cn' }, '脉脉'],
  [{ url: 'https://www.kanzhun.com/gongsi/1', site: '看准网' }, '看准网'],
  [{ url: 'https://example.com/a', site: 'example.com' }, 'example.com'],
];
for (const [it, want] of cases) ck(`平台映射 → ${want}`, Agt.bochaPlatform(it) === want, Agt.bochaPlatform(it));

// 3) 博查搜索直连
console.log('\n[真实] 博查搜索测试...');
try {
  const list = await Agt.bochaSearch('得物 投诉', { freshness: Agt.buildFreshnessRange(), count: 5, summary: true });
  ck('bochaSearch 返回数组且有字段', Array.isArray(list) && list.length > 0 && 'title' in list[0] && 'url' in list[0] && 'site' in list[0], JSON.stringify(list[0] || {}).slice(0, 120));
  console.log('   首条:', list[0].site, '|', list[0].date, '|', list[0].title.slice(0, 30));
} catch (e) { ck('bochaSearch 可用', false, e.message); }

// 4) 完整核查：有负面的知名品牌 + 基本查不到的小公司
for (const [name, city] of [['得物', '上海'], ['规律未来智能科技', '广州']]) {
  console.log(`\n[真实] 核查「${name}」...`);
  const t0 = Date.now();
  const r = await Agt.checkCompanyReputation(name, city);
  const ms = Date.now() - t0;
  console.log(`   verdict=${r.verdict} | queries=${r.queries} | searched=${r.searched} | items=${(r.items || []).length} | ${ms}ms`);
  console.log('   note:', r.note);
  for (const it of (r.items || []).slice(0, 4)) console.log(`   - [${it.platform}] ${it.date || '时间未知'} ${it.reason} | ${it.title.slice(0, 34)} | ${it.url.slice(0, 60)}`);
  ck('verdict 合法', ['negative', 'none', 'error'].includes(r.verdict), r.verdict);
  ck('6 组关键词都查了', r.verdict === 'error' ? true : r.queries === 6, r.queries);
  ck('返回带说明 note', !!r.note);
  if (r.verdict === 'negative') {
    const it = r.items[0];
    ck('负面条目含平台/时间/标题/链接', ['platform', 'dateKnown', 'title', 'url'].every(k => k in it), JSON.stringify(it).slice(0, 100));
  } else if (r.verdict === 'none') {
    ck('未查到文案说明信息有限', /信息有限|未检索到/.test(r.note || ''), r.note);
  }
}

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
