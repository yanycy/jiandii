// 用真实知识库 + 真实模型验证「按回复思路生成具体回复」
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
process.env.AAB_DATA_DIR = process.env.AAB_DATA_DIR || path.join(process.env.APPDATA, 'jiandi', '简递数据');
const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const Agt = await import(pathToFileURL(path.join(ROOT, 'lib', 'agent.mjs')).href);
Agt.initAgent({ dataDir: process.env.AAB_DATA_DIR, log: () => {}, sleep: ms => new Promise(r => setTimeout(r, ms)), getCdp: null });
const T = Agt.__watchTest;
const cfg = Agt.agentState();
console.log('hasKey:', cfg.hasKey, 'model:', cfg.model, 'maxChars:', cfg.maxChars);
const cases = [
  {
    name: '面试时间',
    args: {
      message: '面试谈，你哪天能到公司面试？',
      history: [
        { role: 'them', text: '你好，方便先发一份简历吗' },
        { role: 'me', text: '好的，简历发您了' },
        { role: 'them', text: '面试谈，你哪天能到公司面试？' },
      ],
      job: 'AI 硬件结构工程师 | 150-300元/天 | 深圳 | 同舟共渡',
      question: 'HR 问你哪天能到深圳公司线下面试，需要你确认具体可行的日期（要算上从南宁去深圳的行程安排）',
      idea: '这周可以，周三周四都行，优先周三，能自己订票',
    },
  },
  {
    name: '到岗时间',
    args: {
      message: '你什么时候能到岗？能实习多久？',
      history: [{ role: 'them', text: '你什么时候能到岗？能实习多久？' }],
      job: '实施工程师实习 | 4-6K | 南宁',
      question: 'HR 问到岗时间和实习时长',
      idea: '随时能到岗，能全职实习 6 个月以上，每周 5 天',
    },
  },
];
let fail = 0;
for (const c of cases) {
  try {
    const text = await T.composeReplyFromIdea(c.args, { maxChars: 200, ...cfg });
    console.log(`\n[${c.name}] 思路：${c.args.idea}`);
    console.log(`[${c.name}] 生成：${text}（${text.length} 字）`);
    if (!text || text.length > 200) fail++;
  } catch (e) { fail++; console.log(`[${c.name}] ERR`, e.message); }
}
console.log('\n结果：', fail ? `失败 ${fail}` : '全部通过');
process.exit(fail ? 1 : 0);
