// 自测：反问确认解析 / 待确认队列 / 对话学习总结（真实模型；临时数据目录，不动真实数据）
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as Agt from '../lib/agent.mjs';

const real = path.join(process.env.APPDATA, 'jiandi', '简递数据');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jd-learn-'));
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
// 清掉复制过来的待确认/学习产物，避免干扰
for (const f of ['pending.json', 'learned.md', 'learn-meta.json', 'dialogues.json']) {
  try { fs.unlinkSync(path.join(tmp, '智能体', f)); } catch {}
}
Agt.initAgent({ dataDir: tmp, log: () => {}, sleep: ms => new Promise(r => setTimeout(r, ms)), getCdp: null });
const T = Agt.__watchTest;
let pass = 0, fail = 0;
const ck = (name, ok, extra) => { if (ok) { pass++; console.log('  ✔ ' + name); } else { fail++; console.log('  ✘ ' + name + (extra !== undefined ? ' → ' + JSON.stringify(extra).slice(0, 260) : '')); } };

// 1) 解析 #确认 / #建议
const p1 = T.parseConfirmReply('#确认：HR 约明天下午 3 点线下面试，你方便吗？\n#建议：明天下午可以的，请问具体地址是？', 200);
ck('解析 #确认 / #建议 两行格式', p1 && p1.question.includes('面试') && p1.draft.includes('明天下午'), p1);
ck('普通回复不会被误判成确认', T.parseConfirmReply('可以的，明天下午我方便', 200) === null);
ck('带引号/前缀的变体也能识别', !!T.parseConfirmReply('#确认: 薪资底线是多少？\n#建议：按岗位预算来', 200));

// 2) 真实模型：需要本人拍板的问题 → confirm
const job = { title: '小程序开发实习生', company: '易题咨询', salary: '160-200元/天', city: '上海', jd: '负责微信小程序全栈开发，需线下实习。' };
const cfg = T.cfgLoad();
let d1 = null;
try { d1 = await T.composeReplyEx({ message: '你好，明天下午三点方便来我们公司线下面试吗？', history: [], job }, cfg); } catch (e) { d1 = { err: e.message }; }
ck('面试时间类问题触发「需确认」', d1 && d1.kind === 'confirm' && d1.question && /面试/.test(d1.question), d1);

// 3) 真实模型：标准问答里有的（能实习多久）→ 直接回复且口语、不触发确认
let d2 = null;
try { d2 = await T.composeReplyEx({ message: '你这边能实习多久？什么时候能到岗？', history: [], job }, cfg); } catch (e) { d2 = { err: e.message }; }
ck('标准问答命中时直接回复（不反问）', d2 && d2.kind === 'reply' && d2.text && d2.text.length <= 200 && !/#确认/.test(d2.text), d2);
console.log('    回复示例：' + (d2 && d2.text));

// 4) 待确认队列存取与忽略
T.pendingSave([{ id: 'p1', name: '陈女士', job: '小程序开发实习生', msg: '能来面试吗', question: '面试时间确认', draft: '可以的', key: '陈女士|m1', at: Date.now() }]);
ck('待确认写入并可读取', T.pendingLoad().length === 1 && T.pendingLoad()[0].id === 'p1');
const ds = Agt.agentPendingDismiss('p1');
ck('忽略待确认：移除并标记该消息不再回复', ds.ok && T.pendingLoad().length === 0 && Agt.agentState().pending.length === 0, ds);

// 5) 对话学习：写入样本 → 自动总结出四节经验卡
const samples = [
  { name: '张女士', job: '前端开发实习生｜150元/天｜广州', hr: '明天下午能来面试吗？', reply: '明天下午我这边可以，具体几点、地址在哪？' },
  { name: '王先生', job: '实施工程师实习｜4-5K｜南宁', hr: '能出差吗？', reply: '可以的，我这边能出差也能驻场。' },
  { name: '李女士', job: 'Web前端实习｜120-150元/天｜深圳', hr: '期望薪资多少？', reply: '按你们岗位预算来就行，方便说下范围吗？' },
  { name: '陈女士', job: '小程序开发实习生｜上海', hr: '最快什么时候到岗？', reply: '随时可以到岗，这周就能来。' },
  { name: '刘先生', job: '技术支持实习｜广州', hr: '之前做过类似项目吗？', reply: '做过，官网和小程序双端都是我自己跟完的，简历里有写。' },
];
for (const s of samples) T.recordDialogue({ ...s, t: Date.now() });
const r1 = await Agt.agentLearnNow(false);
ck('攒够样本自动总结出经验卡', r1.ok && r1.updated && r1.text && /我的口吻/.test(r1.text) && /高频问题/.test(r1.text), r1 && { ok: r1.ok, updated: r1.updated, msg: r1.msg, len: r1.text && r1.text.length });
console.log('    经验卡预览：' + String(r1.text || '').replace(/\n+/g, ' / ').slice(0, 260));
const st = Agt.agentState();
ck('状态里带回经验卡与样本数', st.learned && st.learned.count === 5 && st.learned.text.length > 80, { count: st.learned && st.learned.count, len: st.learned && st.learned.text.length });
const r2 = await Agt.agentLearnNow(false);
ck('没有新样本时不重复总结', r2.ok && r2.updated === false, r2);

try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
console.log(`\n结果：通过 ${pass}，失败 ${fail}`);
process.exit(fail ? 1 : 0);
