// 长期记忆 + 回复纠正 后端自测（真实模型；临时数据目录，不动真实数据）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Agt from '../lib/agent.mjs';

const real = path.join(process.env.APPDATA, 'jiandi', '简递数据');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-mem-'));
const cp = (a, b) => {
  fs.mkdirSync(b, { recursive: true });
  for (const e of fs.readdirSync(a, { withFileTypes: true })) {
    const s1 = path.join(a, e.name), d1 = path.join(b, e.name);
    if (e.isDirectory()) cp(s1, d1); else if (e.isFile()) fs.copyFileSync(s1, d1);
  }
};
for (const d of ['知识库', '智能体']) {
  const src = path.join(real, d);
  if (fs.existsSync(src)) cp(src, path.join(tmp, d));
}
for (const f of ['memory.json', 'corrections.json', 'dialogues.json', 'learned.md', 'learn-meta.json', 'pending.json']) {
  try { fs.unlinkSync(path.join(tmp, '智能体', f)); } catch {}
}
Agt.initAgent({ dataDir: tmp, log: () => {}, sleep: ms => new Promise(r => setTimeout(r, ms)), getCdp: null });
const T = Agt.__watchTest;
let pass = 0, fail = 0;
const ck = (name, ok, extra) => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 260) : '')); } };

// 1) 手动添加 + 去重 + 删除
const m1 = T.memoryAdd('能接受三班倒和夜班', 'manual', 'manual');
const m2 = T.memoryAdd('能接受三班倒和夜班', 'manual', 'manual');
ck('手动添加记忆并自动去重', !!m1 && !!m2 && m1.id === m2.id && T.memoryLoad().length === 1, { n: T.memoryLoad().length });
const m3 = T.memoryAdd('可接受深圳坐班', 'manual', 'manual');
const del = Agt.agentMemoryDel(m3.id);
ck('添加第二条与删除记忆', T.memoryLoad().length === 1 && del.ok && del.removed === 1 && del.items.length === 1, { n: del.items.length });

// 2) 从对话片段提炼长期记忆（真实模型）
const samples = [
  { t: Date.now() - 60000, name: '刘女士', job: '远程运维实习生｜深圳｜赛特智能', hr: '这份工作需要三班倒，早班6:30-14:30，中班14:30-22:30，晚班22:30-6:30，一周左右调班。你是否接受？餐补16，夜班有补贴50。', reply: '三班倒和夜班我这边可以接受，想确认下是必须在深圳办公室坐班吗？餐补和夜班补贴没问题。', custom: true },
  { t: Date.now() - 30000, name: '李先生', job: '实施工程师实习｜南宁', hr: '你什么时候能到岗？能实习多久？', reply: '随时能到岗，可以全职实习6个月以上，每周到岗5天。', custom: true },
];
const mr = await T.summarizeMemories(samples, samples);
const texts = T.memoryLoad().map(x => x.text);
ck('从对话提炼出长期记忆（三班倒/到岗/实习时长）', mr.ok && mr.added >= 1 && texts.some(t => /三班倒|夜班|坐班/.test(t)) && texts.some(t => /到岗|实习|6\s*个月/.test(t)), { added: mr.added, texts });

// 3) 纠正回复：写纠错记录 + 写入长期记忆（不补发）
const cr = await Agt.agentCorrectReply({
  name: '刘女士', job: '远程运维实习生｜深圳｜赛特智能',
  hr: '这份工作需要三班倒，你是否接受？',
  wrong: '先问清是否需要在深圳坐班、能不能远程，再答复班次；如果三班倒和深圳坐班都能接受，就回：…',
  right: '三班倒和夜班我这边可以接受，想确认下是必须在深圳办公室坐班吗？',
  note: '直接答复，不要把思路发给 HR', resend: false,
});
const cs = T.correctionsLoad();
ck('纠正保存：记录错误→正确+原因，并沉淀为长期记忆', cr.ok && cs.length === 1 && cs[0].right.includes('三班倒和夜班') && cs[0].wrong.includes('先问清') && T.memoryLoad().some(x => /不要把思路/.test(x.text) && /三班倒/.test(x.text)), cs[0]);

// 4) 系统提示词里真的带上了长期记忆与纠正记录
const prompt = T.buildSystemPrompt({ resume: '黄选权 简历内容', profile: { name: '黄选权' }, qa: '标准问答', rules: '回复规则' }, { maxChars: 200 }, 200, {});
ck('系统提示词包含【长期记忆】与【回复纠正】且内容正确', prompt.includes('【长期记忆') && prompt.includes('三班倒') && prompt.includes('【回复纠正') && prompt.includes('错误回法') && prompt.includes('正确回法'), { len: prompt.length });
ck('开场白提示词不注入长期记忆（保持聚焦 JD）', !T.buildSystemPrompt({ resume: 'x', profile: {}, qa: '', rules: '' }, { maxChars: 200 }, 200, { greeting: true }).includes('【长期记忆'));

// 5) 最近回复列表（供纠正入口）
const rr = Agt.agentRecentReplies(5);
ck('最近回复列表可读出', Array.isArray(rr));

console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
process.exit(fail ? 1 : 0);
