/**
 * 简递 · 智能体模块
 *
 * 职责：
 *   1. 本地知识库（简历原文 / 结构化档案 / 标准问答 / 回复规则）的读写与解析
 *   2. DeepSeek 调用（OpenAI 兼容协议），失败有明确降级提示
 *   3. BOSS 直聘聊天页值守：扫描未读 → 生成回复 → 随机延迟 → 自动发送 → 去重与限频
 *
 * 设计约束（对应方案文档「关键边界」）：
 *   - 不碰采集/投递/登录逻辑，本模块独立挂在旁边
 *   - API Key 与知识库只存本地（简递数据/），不进代码、不进仓库、不进日志
 *   - 页面元素一律「先抓真实 DOM 再定位」，定位失败返回可诊断的原因而不是静默失败
 *
 * 运行环境由 auto-apply.mjs 通过 initAgent() 注入，避免与入口文件循环依赖。
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { extractPdfText } from './pdftext.mjs';

// ------------------------------------------------------------------ 运行环境
let ENV = {
  dataDir: '',
  log: () => {},
  sleep: ms => new Promise(r => setTimeout(r, ms)),
  ensureChrome: null,
  getCdp: null,
};

export function initAgent(env) {
  ENV = { ...ENV, ...env };
  try { kbEnsure(); } catch {}
}

const AI = m => { try { ENV.log(`[AI] ${m}`); } catch {} };

// ------------------------------------------------------------------ 路径
const kbDir = () => path.join(ENV.dataDir, '知识库');
const agDir = () => path.join(ENV.dataDir, '智能体');
const F = {
  resume: () => path.join(kbDir(), 'resume.txt'),
  profile: () => path.join(kbDir(), 'profile.json'),
  qa: () => path.join(kbDir(), 'qa.md'),
  rules: () => path.join(kbDir(), 'rules.md'),
  greetSkill: () => path.join(kbDir(), 'greet-skill.md'),
  cfg: () => path.join(agDir(), 'agent.json'),
  records: () => path.join(agDir(), 'replied.json'),
  diag: () => path.join(agDir(), 'dom-diag.json'),
  pending: () => path.join(agDir(), 'pending.json'),     // 需要本人确认的问题队列
  dialogues: () => path.join(agDir(), 'dialogues.json'), // 聊天样本（用于自动学习总结）
  learned: () => path.join(agDir(), 'learned.md'),       // 自动总结出的回复经验卡
  learnMeta: () => path.join(agDir(), 'learn-meta.json'),
  memory: () => path.join(agDir(), 'memory.json'),       // 长期记忆：事实 / 偏好 / 已确认口径
  corrections: () => path.join(agDir(), 'corrections.json'), // 回复纠正记录（错→对）
};

function ensureDir(p) { try { fs.mkdirSync(p, { recursive: true }); } catch {} }

// ------------------------------------------------------------------ 默认内容
const DEFAULT_PROFILE = {
  name: '', gender: '', degree: '', major: '', years: '', status: '',
  expectRole: '', expectCity: '', skills: [], projects: [], intro: '', extra: '',
};

const DEFAULT_QA = `# 标准问答（AI 优先按这里的口径回复，问法相近就算命中）

## 期望薪资
- 问：期望薪资多少 / 薪资要求
- 答：按岗位预算来就可以，我主要看成长和项目匹配度，方便的话您可以说下这个岗位的薪资范围。

## 能实习多久 / 到岗时间
- 问：能实习几个月 / 什么时候能到岗
- 答：可以稳定实习 3 个月以上，每周到岗 5 天，随时可以入职。

## 是否在读 / 学历
- 问：你现在是大几 / 什么学历 / 还在读书吗
- 答：我目前是本科在读（2026 届），课程已经修完，可以全职实习。

## 为什么投这个岗位
- 问：为什么想来我们公司 / 为什么投这个岗位
- 答：岗位方向和我的项目经历比较匹配，想在这个方向长期做下去，看到贵司在招就投了。

## 有没有相关经验
- 问：做过类似项目吗 / 有几年经验
- 答：做过相关的课程和实战项目，简历里有写，具体细节我可以再详细说。
`;

const DEFAULT_RULES = `# 回复规则

## 语气
- 礼貌、简洁、像本人打字，不用书面语和客套模板。
- 每次只说一段话，60 字以内，不发多条。

## 绝对禁止（硬约束）
- 不得承诺具体薪资数字、不得承诺转正/涨薪/期权。
- 不得虚构学历、公司、项目、获奖、工作年限。
- 不得说「我是 AI / 机器人 / 自动回复」。
- 不得索要或提供身份证、银行卡等隐私信息。
- 不主动发链接、不主动谈远程/兼职等未确认的安排。

## 不确定时
- 资料里没有的信息，统一回：这个我确认一下再回复您。
`;

// 投递开场白的「技能卡」：约束 AI 怎么写才叫贴合岗位。
// 用户可在「知识库 → 开场白技能」里改，改完即生效（每次投递都重新读取）。
const DEFAULT_GREET_SKILL = `# 开场白技能：JD 分析 × 简历匹配

目标：一段话让 HR 三秒内确认「这个人看过我的 JD，而且真的做过类似的事」。
唯一判据：把这段话换到一个完全不相干的岗位上（比如财务、销售），如果还能原样发出去，就是失败，必须重写。

本技能融合「JD 分析（jd-analysis）」与「简历岗位匹配（resume-match-analyzer）」两套方法：
先用 JD 分析把岗位读透，再用简历匹配在知识库里找证据、打分取舍，最后才动笔写话术。

## 一、JD 拆解（按 JD 分析的方法，缺哪项跳过哪项，不许脑补）
1. 岗位职责与每日产出：交付什么（页面 / 接口 / 部署上线 / 客户培训 / 现场排障 / 测试用例 / 数据报表…）。
2. 必备项（硬性门槛，权重最高）：学历、专业、届别、经验年限、证书、到岗时间、实习时长。
3. 权重项（核心能力，按 JD 措辞强度排序）：硬技术（语言 / 框架 / 工具 / 平台）、业务场景（行业 / 客户类型 / 交付现场：驻场、出差、甲方现场）。
4. 加分项：优先条件与独有经验（如 RAG、Dify、驻场、双端同源、现场部署）。
5. 红线 / 排除项：JD 写死不招或硬卡的条件，命中就不写也不暗示满足。
6. 隐性诉求：从措辞里读出的筛人点（能否出差、能否驻场、抗压、直接对接客户、写文档、到岗速度）。

## 二、简历证据提取（按简历匹配的方法，只用知识库「个人档案 / 项目经历 / 简历原文 / 标准问答」里的事实）
对上面每一项，找一条能对上号的证据，必须说清：做过什么 → 用什么做 → 结果或产出（有数字最好）。
区分角色：参与 / 负责 / 主导，不夸大。
找不到就标「无」，绝不编；不写「熟悉 / 了解 / 精通 / 掌握」这类没有项目兜底的词。

## 三、匹配矩阵（心里先打一遍分，再决定写什么）
四个维度，各给 0-10 分：
- 硬性门槛（权重 30%）：必备项逐条比对，命中才可直接引用。
- 核心技能（45%）：JD 权重项里最强的 1-2 项与证据的重合度。
- 场景经验（15%）：同行业、同客户形态、同交付方式。
- 综合素质（10%）：沟通、文档、到岗条件、实习时长。
评分必须有简历原文证据；信息不足标「简历未提及」，给中间分不拔高。
8 分以上的才是主力证据；6 分以下的不写进话术。

## 四、证据取舍（写进话术的规则）
1. 硬性门槛先过：不满足的红线不写，也不要用别的证据去掩饰。
2. 主力证据只选 1 条，按优先级：独占命中（JD 明确要、一般候选人不常有）> 硬技术命中 > 场景命中。
3. 再加 1 条「人的条件」命中（能出差 / 可稳定实习 X 个月 / 每周 5 天 / 能直接对接甲方）——这是筛人点，比技术栈更容易被问。
4. 加分项命中可在句尾轻带一句，不是必写。
5. 最多两条证据；两条以上变成简历复述，直接扣分。
6. 硬技术没命中就只写场景证据 + 可迁移能力（跟到验收 / 驻场 / 培训 / 交付文档），宁短勿虚，绝不拿不相干的项目凑。

## 五、句子结构（一整段，不分行、不列点）
① 身份锚点（≤14 字）：届别 / 学历 / 专业 / 实习年限，例「2027 届计算机专业，实习 7 个月」。
② 呼应 JD：必须出现 JD 里的原词，讲清「你们要的 X，我做过 Y」，让 HR 一眼看出你真的读过这份 JD。
③ 证据句：做过什么 + 用什么 + 结果（带数字或明确产出）。
④ 条件命中（可选）：能出差 / 可稳定实习 X 个月 / 每周 5 天 / 能直接对接甲方。
⑤ 轻邀请：一句话，例「方便的话想和您聊两句」。这条不能省。
可选：开头用「看到 JD 里写到 ___」锚定这份 JD，比「您好」有效得多。

## 六、硬约束
- 字数按设置上限，能压到 80 字左右更好；一整段，不分行。
- **禁用词**：熟悉、了解、精通、掌握、擅长、具备一定的、有一定的、对…有深入理解。
  一律换成有动作、有对象的写法：「上手做过 / 搭过 / 交付过 / 用它做过 Y / 用它把 X 跑通了」。
- 不用感叹号；不写「贵公司发展前景 / 企业文化 / 非常感兴趣 / 期待与您共事」这类空话。
- 不复述简历时间线；不写「已发送简历」「简历您先看」这类废话（平台默认招呼已经说过）。
- 不出现 JD 里没有的技术名词；不暗示没做过的经验（年限、职级、团队规模）。
- 不提薪资、不问是否招人；到岗时间、实习时长按标准问答的口径直接给数字，不写「我确认一下再回复您」。
- 只输出要发出去的那段话本身。

## 七、写完自检（任一条不过就重写）
1. 话术里有没有 2 个以上来自这份 JD 的原词？
2. 每一句都能在简历原文里找到证据吗？有没有把没做过的说成做过？
3. 换个不相干的岗位，这段话还成立吗？成立就是没贴合。
4. 有没有一句会让 HR 想追问「你们当时具体怎么做的」？没有就补一个具体细节。
5. 扫一遍禁用词，出现一个就改一处。
6. JD 点到的硬要求，话术里至少回应到 2 个；凑不够就换证据，别拿不相干的项目充数。
7. 邀请句完整吗？被字数截断时优先保住邀请句。`;

function defaultCfg() {
  return {
    enabled: false,            // 值守开关（运行期状态，落盘用于崩溃恢复提示）
    autoSend: true,            // true = 直接发送；false = 只生成草稿写日志
    autoAgreeResume: true,     // HR 请求发附件简历时自动点「同意」并附一段自我介绍
    greetAi: false,            // 投递点「立即沟通」时，先读岗位 JD + 知识库生成开场白并发出（默认关，走平台默认流程）
    greetChars: 110,           // 开场白目标字数（60~180）
    apiKey: '',                // 只存本地
    baseUrl: 'https://api.deepseek.com',
    model: 'deepseek-v4-flash',
    temperature: 0.7,
    maxChars: 60,
    delayMin: 20,              // 每条回复前随机延迟（秒），压风控
    delayMax: 90,
    maxPerHour: 3,             // 单会话每小时最多回几条
    maxPerTick: 3,             // 每轮最多处理几个会话
    pollSec: 30,               // 轮询间隔（秒）：上次扫完 30 秒后再扫一次未读
    blacklist: ['系统通知', '小助手', '客服', 'BOSS直聘团队', '简历助手', '智能助手'],
  };
}

// ------------------------------------------------------------------ 知识库
export function kbEnsure() {
  ensureDir(kbDir());
  ensureDir(agDir());
  const writeIfMissing = (file, content) => {
    try { if (!fs.existsSync(file)) fs.writeFileSync(file, content, 'utf8'); } catch {}
  };
  writeIfMissing(F.resume(), '');
  writeIfMissing(F.profile(), JSON.stringify(DEFAULT_PROFILE, null, 2));
  writeIfMissing(F.qa(), DEFAULT_QA);
  writeIfMissing(F.rules(), DEFAULT_RULES);
  writeIfMissing(F.greetSkill(), DEFAULT_GREET_SKILL);
  upgradeGreetSkill();
  return kbDir();
}

// 旧版默认技能卡（1.2.20 及以前）的指纹：命中就自动升级成新版；
// 用户自己改过的内容指纹对不上，原样保留，不覆盖。
const LEGACY_GREET_SHAS = [
  '05b7b2a23fef91591b4c1e727ad9e698250a01eb812ecb64e1cb7f0dfeb4fc49',
];

function upgradeGreetSkill() {
  try {
    const p = F.greetSkill();
    if (!fs.existsSync(p)) return;
    const cur = fs.readFileSync(p, 'utf8');
    if (cur.trim() === DEFAULT_GREET_SKILL.trim()) return;
    const h = crypto.createHash('sha256').update(cur.trim()).digest('hex');
    if (LEGACY_GREET_SHAS.includes(h)) fs.writeFileSync(p, DEFAULT_GREET_SKILL, 'utf8');
  } catch {}
}

function readText(file, def = '') {
  try { return fs.readFileSync(file, 'utf8'); } catch { return def; }
}

function readProfile() {
  try {
    const raw = JSON.parse(readText(F.profile(), '{}'));
    return { ...DEFAULT_PROFILE, ...(raw && typeof raw === 'object' ? raw : {}) };
  } catch { return { ...DEFAULT_PROFILE }; }
}

export function kbLoad() {
  kbEnsure();
  return {
    resume: readText(F.resume(), ''),
    profile: readProfile(),
    qa: readText(F.qa(), DEFAULT_QA),
    rules: readText(F.rules(), DEFAULT_RULES),
    greet: readText(F.greetSkill(), DEFAULT_GREET_SKILL),
    dir: kbDir(),
  };
}

export function kbSave(patch = {}) {
  kbEnsure();
  if (typeof patch.resume === 'string') fs.writeFileSync(F.resume(), patch.resume, 'utf8');
  if (patch.profile && typeof patch.profile === 'object') {
    const p = { ...readProfile(), ...patch.profile };
    if (Array.isArray(p.skills)) p.skills = p.skills.map(s => String(s).trim()).filter(Boolean);
    if (Array.isArray(p.projects)) p.projects = p.projects.map(s => String(s).trim()).filter(Boolean);
    fs.writeFileSync(F.profile(), JSON.stringify(p, null, 2), 'utf8');
  }
  if (typeof patch.qa === 'string') fs.writeFileSync(F.qa(), patch.qa, 'utf8');
  if (typeof patch.rules === 'string') fs.writeFileSync(F.rules(), patch.rules, 'utf8');
  if (typeof patch.greet === 'string') fs.writeFileSync(F.greetSkill(), patch.greet, 'utf8');
  AI(`知识库已保存（简历 ${readText(F.resume(), '').length} 字）`);
  return { ok: true, dir: kbDir() };
}

export function kbReset(kind) {
  kbEnsure();
  if (kind === 'qa') fs.writeFileSync(F.qa(), DEFAULT_QA, 'utf8');
  if (kind === 'rules') fs.writeFileSync(F.rules(), DEFAULT_RULES, 'utf8');
  if (kind === 'greet') fs.writeFileSync(F.greetSkill(), DEFAULT_GREET_SKILL, 'utf8');
  if (kind === 'profile') fs.writeFileSync(F.profile(), JSON.stringify(DEFAULT_PROFILE, null, 2), 'utf8');
  return kbLoad();
}

// ------------------------------------------------------------------ 简历解析
// UTF-8 文本：直接读
function parsePlain(buf) {
  let s = buf.toString('utf8');
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  return s;
}

// DOCX：本质是 zip，取 word/document.xml 后把段落转成换行
function readZipEntries(buf) {
  let eocd = -1;
  const from = Math.max(0, buf.length - 66000);
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return [];
  const count = buf.readUInt16LE(eocd + 10);
  const cdOff = buf.readUInt32LE(eocd + 16);
  const out = [];
  let p = cdOff;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const cmtLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    out.push({ name, method, compSize, localOff });
    p += 46 + nameLen + extraLen + cmtLen;
  }
  return out;
}

function readZipFile(buf, entry) {
  try {
    const p = entry.localOff;
    if (buf.readUInt32LE(p) !== 0x04034b50) return null;
    const nameLen = buf.readUInt16LE(p + 26);
    const extraLen = buf.readUInt16LE(p + 28);
    const start = p + 30 + nameLen + extraLen;
    const data = buf.subarray(start, start + entry.compSize);
    if (entry.method === 0) return data;
    if (entry.method === 8) return zlib.inflateRawSync(data);
    return null;
  } catch { return null; }
}

const XML_ENTITY = { '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&apos;': "'", '&nbsp;': ' ' };

function parseDocx(buf) {
  const entries = readZipEntries(buf);
  const target = entries.find(e => e.name === 'word/document.xml') || entries.find(e => /word\/document\d*\.xml$/.test(e.name));
  if (!target) return '';
  const raw = readZipFile(buf, target);
  if (!raw) return '';
  let xml = raw.toString('utf8');
  // 域代码（页码/目录之类）和修订删除的内容不是正文，先去掉
  xml = xml.replace(/<w:instrText[^>]*>[\s\S]*?<\/w:instrText>/g, '');
  xml = xml.replace(/<w:delText[^>]*>[\s\S]*?<\/w:delText>/g, '');
  xml = xml.replace(/<w:tab[^>]*\/>/g, '\t');
  xml = xml.replace(/<w:br[^>]*\/>/g, '\n');
  xml = xml.replace(/<\/w:p>/g, '\n');
  // 简历模板基本都用表格排版，保留单元格/行的分隔，不然字段会粘成一句
  xml = xml.replace(/<\/w:tc>/g, '\t');
  xml = xml.replace(/<\/w:tr>/g, '\n');
  xml = xml.replace(/<\/w:tbl>/g, '\n');
  xml = xml.replace(/<[^>]+>/g, '');
  xml = xml.replace(/&[a-z]+;/g, m => XML_ENTITY[m] || m);
  return xml
    .replace(/[ \t]*\t[ \t]*/g, '\t')
    .replace(/\t{2,}/g, '\t')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// PDF：取文字层（含 CID/Identity-H 字体的 ToUnicode 反查），扫描件会返回明确原因
const PDF_REASON = {
  notpdf: '这个文件不像是 PDF（扩展名和内容对不上）',
  broken: 'PDF 结构损坏，读不出内容',
  encrypted: 'PDF 设了打开密码/加密保护，请先解除密码另存一份',
  nopage: 'PDF 里没找到页面内容',
  notext: '这个 PDF 没有文字层（多半是扫描件 / 图片导出的 PDF），请把简历内容粘贴到下方文本框',
  lowquality: 'PDF 文字层解析不出有效内容（可能是特殊字体或扫描件），请把简历内容粘贴到下方文本框',
};

function parsePdf(buf) {
  const r = extractPdfText(buf);
  if (!r.ok) return { ok: false, msg: PDF_REASON[r.reason] || 'PDF 解析失败，请把简历内容粘贴到下方文本框' };
  return { ok: true, text: r.text };
}

/**
 * 解析简历文件，返回 { ok, text, warn }
 * 支持 .txt/.md/.docx/.pdf
 */
export function parseResumeFile(file) {
  try {
    const ext = path.extname(file).toLowerCase();
    const buf = fs.readFileSync(file);
    if (ext === '.txt' || ext === '.md' || ext === '.markdown' || ext === '.json') {
      return { ok: true, text: parsePlain(buf) };
    }
    if (ext === '.docx') {
      const text = parseDocx(buf);
      if (!text) return { ok: false, msg: '这个 docx 里没读到文字（可能是图片版简历），请把内容粘贴到下方文本框' };
      return { ok: true, text };
    }
    if (ext === '.pdf') {
      const r = parsePdf(buf);
      if (!r.ok) return { ok: false, msg: r.msg };
      const warn = r.text.length < 200 ? 'PDF 里读到的文字偏少，建议看一眼再保存' : '';
      return { ok: true, text: r.text, warn };
    }
    if (ext === '.doc') {
      return { ok: false, msg: '旧版 .doc 是二进制格式，读不了正文内容。请在 Word / WPS 里「另存为 .docx」后上传，或直接把内容粘贴到文本框' };
    }
    return { ok: false, msg: `不支持的文件类型 ${ext || '(无扩展名)'}，请上传 pdf / docx / txt / md` };
  } catch (e) {
    return { ok: false, msg: '读取文件失败：' + (e && e.message) };
  }
}

// ---------------------------------------------------------------- 自动建档
// 解析完简历立刻把能确定的信息填进「结构化档案」，不用再手打一遍
const PROFILE_SYS = `你在做简历信息抽取。只输出一个 JSON 对象，不要解释，不要代码块以外的任何文字。
字段与要求：
- name：姓名
- gender：性别（男/女，没有就空）
- degree：最高学历（博士/硕士/本科/大专/专科/中专/高中）
- major：专业
- years：已有工作/实习年限或身份（如「1 年」「应届」「实习 6 个月」）。这是「已经做过多久」，不是「未来能实习多久」；在校且无经历填「应届/在校」。
- status：求职身份（实习 / 应届 / 社招）
- expectRole：期望工作方向，可以有多个，用「 / 」连接，例如「Web前端 / 实施工程师」；不限定行业，简历写什么方向就抽什么方向。
- expectCity：期望城市（简历没写期望城市时，用现所在地/意向城市）
- skills：技能字符串数组（语言、框架、工具、证书、业务能力都算，最多 20 个），不要只抽 IT 技能。
- projects：经历条目字符串数组，最多 8 条。务必从任意「实习经历 / 项目经历 / 项目经验 / 实践经历 / 在校经历 / 工作经历 / 科研经历 / 课程设计 / 比赛经历 / 社会实践」等小节逐条抽取；标题不叫「项目经历」也要抽。每条尽量包含「时间/单位/项目名 + 做了什么 + 结果」，不要只给项目名。
- intro：自我介绍，120 字以内，尽量用简历原文，不要吹。
简历里没有的信息给空字符串或空数组，绝对不要编造。不要因为简历是文科、商科、设计、医疗、教育等非技术专业就留空。`;

function looseJson(s) {
  let t = String(s || '').trim().replace(/^```(?:json)?/i, '').replace(/```\s*$/, '').trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(t.slice(a, b + 1)); } catch { return null; }
}

const toStr = v => (typeof v === 'string' ? v.trim() : (v == null ? '' : String(v).trim()));
const toArr = v => (Array.isArray(v)
  ? v.map(toStr).filter(Boolean)
  : String(v || '').split(/[、,，;；\n]+/).map(s => s.trim()).filter(Boolean));

const SKILL_WORDS = ['HTML', 'CSS', 'JavaScript', 'TypeScript', 'Vue', 'React', 'Nuxt', 'UniApp', '小程序', 'Node',
  'Java', 'SpringBoot', 'Spring', 'Python', 'MySQL', 'Redis', 'MongoDB', 'Git', 'Linux', 'Docker', 'Electron',
  'ElementPlus', 'Element', 'Bootstrap', 'jQuery', 'SQL', 'PHP', 'Go', 'C++', 'C#', 'Flutter', 'Android',
  'Figma', 'Axure', 'Photoshop', 'Nginx', 'Kafka', 'Webpack', 'Vite', 'Pinia', 'Vuex'];

// 没有 Key 或调用失败时的本地兜底：能认出几个算几个
function profileByRules(text) {
  const t = String(text || '');
  const lines = t.split('\n').map(s => s.trim()).filter(Boolean);
  const grab = res => { for (const re of res) { const m = re.exec(t); if (m && toStr(m[1])) return toStr(m[1]); } return ''; };

  const name = grab([/姓\s*名[:：|]?\s*([\u4e00-\u9fa5]{2,4}|[A-Za-z][A-Za-z .]{1,20})/])
    || (/^[\u4e00-\u9fa5]{2,4}$/.test(lines[0] || '') ? lines[0] : '');
  const degree = grab([/(博士|硕士|本科|大专|专科|中专|高中)/]);
  const major = (grab([/(?:^|\n)\s*专\s*业[:：|]\s*([^\n|，,]{2,24})/, /专\s*业[:：|]\s*([^\n|，,]{2,24})/]) || '').trim();
  const status = grab([/(应届毕业生|应届|实习生|实习|社招|在校)/]).replace('毕业生', '');
  const years = grab([/(\d{1,2})\s*年(?:以上)?(?:工作)?经验/]);
  const city = (grab([/(?:期望城市|意向城市|现居地|现所在地|所在地)[:：|]\s*([^\s\n|，,：:]{2,12})/]) || '').replace(/(邮箱|电话|手机|性别).*$/, '');
  const role = (grab([/(?:意向岗位|期望岗位|目标岗位|期望工作方向|求职意向)[:：|]\s*([^\n]{2,40})/]) || '')
    .replace(/^(?:意向岗位|期望岗位|目标岗位|期望工作方向|求职意向)[:：|]?\s*/, '');

  const skills = SKILL_WORDS.filter(s => new RegExp(s.replace(/[+]/g, '\\+'), 'i').test(t)).slice(0, 15);

  const introM = /(?:自我评价|个人评价|自我描述)[:：]?\s*\n?([\s\S]{10,400}?)(?:\n\s*(?:求职意向|工作经验|实习经历|工作经历|教育经历|项目经历|相关技能|技能|荣誉|在校经历)\s*|$)/.exec(t);
  const intro = introM ? toStr(introM[1]).replace(/\s*\n\s*/g, ' ').slice(0, 200) : '';

  return {
    name, degree, major,
    years: years ? years + ' 年' : (status === '应届' ? '应届' : ''),
    status: status === '实习生' ? '实习' : status,
    expectRole: role, expectCity: city, skills, projects: projectsByRules(t), intro,
  };
}

// 项目/实习经历本地兜底：不假设行业，只按「小节标题 + 换行分条」切。
// 标题可能是「实习经历」「项目经验」「实践经历」「在校经历」，不能只认「项目经历」四个字。
const PROJECT_HEAD_RE = /(?:^|\n)\s*(实习经历|项目经历|项目经验|实践经历|在校经历|工作经历|科研经历|课程设计|比赛经历|社会实践|校园经历|相关经历|主要项目|项目实践)\s*[:：]?/;
const SECTION_STOP_RE = /^(?:求职意向|教育经历|相关技能|专业技能|技能|自我评价|个人评价|自我描述|荣誉|奖项|证书|语言|兴趣爱好|基本信息|联系方式|到岗时间|实习时间|开发能力|开发工具|期望|自我评价)/;
function projectsByRules(text) {
  const t = String(text || '');
  const lines = t.split('\n').map(s => s.trim()).filter(Boolean);
  const heads = [];
  lines.forEach((ln, i) => { if (PROJECT_HEAD_RE.test('\n' + ln) && ln.length <= 30) heads.push(i); });
  if (!heads.length) return [];

  const out = [];
  for (const h of heads) {
    const chunks = [];
    let cur = '';
    for (let i = h + 1; i < lines.length; i++) {
      const ln = lines[i];
      if (SECTION_STOP_RE.test(ln) && ln.length <= 30) break;
      const bullet = /^[•·▪◦*\-–—①-⑨]|^[（(]?\d+[)）.、]/.test(ln);
      const date = /^(19|20)\d{2}[.\-/年]\d{1,2}/.test(ln);
      const label = /^(?:项目名称|项目|公司|单位|职务|岗位|时间|负责|结果|描述|内容)[:：]/.test(ln);
      const newItem = !bullet && !date && !label && ln.length <= 40 && cur;
      if (newItem) { chunks.push(cur); cur = ln; }
      else cur = cur ? `${cur} ${ln}` : ln;
      if (out.length + chunks.length >= 8) break;
    }
    if (cur) chunks.push(cur);
    for (const c of chunks) {
      const s = toStr(c).replace(/^[•·▪◦*\-–—\s]+/, '').replace(/\s+/g, ' ').slice(0, 150);
      if (s.length >= 8 && !out.includes(s)) out.push(s);
      if (out.length >= 8) return out;
    }
  }
  return out;
}

// 只补抽 projects：主抽取没给全时用，关闭推理模型避免 max_tokens 被思考过程吃光。
const PROJECT_SYS = `你是简历经历条目抽取器。只输出一个 JSON 字符串数组，不要解释，不要代码块以外的文字。
从下面简历中找出所有「项目 / 实习 / 实践 / 在校 / 工作 / 科研 / 比赛」经历，不限于某个行业或专业。
每条写成「时间/单位/项目名：做了什么，结果怎样」的一句话；没有时间或单位就省略那部分。
最多 8 条，不要编造，不要把「自我评价」「技能清单」「教育经历」当经历。`;
async function projectsByAI(src) {
  const cfg = cfgLoad();
  if (!cfg.apiKey) return [];
  try {
    const r = await llmChat([
      { role: 'system', content: PROJECT_SYS },
      { role: 'user', content: '简历原文：\n' + src.slice(0, 10000) },
    ], { maxTokens: 900, temperature: 0.05, timeout: 45000, noThink: true });
    const raw = String((r && r.content) || '').trim();
    const a = raw.indexOf('['), b = raw.lastIndexOf(']');
    if (a < 0 || b <= a) return [];
    const arr = JSON.parse(raw.slice(a, b + 1));
    return Array.isArray(arr) ? arr.map(toStr).filter(Boolean).slice(0, 8) : [];
  } catch (e) {
    AI('项目经历补抽失败：' + e.message);
    return [];
  }
}

function normalizeProfile(p) {
  return {
    name: toStr(p.name).slice(0, 20),
    gender: toStr(p.gender).slice(0, 4),
    degree: toStr(p.degree).slice(0, 10),
    major: toStr(p.major).slice(0, 30),
    years: toStr(p.years).slice(0, 20),
    status: toStr(p.status).slice(0, 10),
    expectRole: toStr(p.expectRole).slice(0, 80),
    expectCity: toStr(p.expectCity).slice(0, 20),
    skills: toArr(p.skills).slice(0, 20).map(s => s.slice(0, 24)),
    projects: toArr(p.projects).slice(0, 8).map(s => s.slice(0, 150)),
    intro: toStr(p.intro).slice(0, 400),
    extra: toStr(p.extra).slice(0, 200),
  };
}

/**
 * 从简历原文抽取结构化档案并落盘。
 * 有 Key 用模型抽（准），没有就本地规则（能用）。
 * @returns {{ok:boolean, profile?:object, source?:'ai'|'rule', msg?:string}}
 */
export async function profileFromResume(text) {
  const src = String(text || '').trim();
  if (src.length < 20) return { ok: false, msg: '简历内容太少，没法建档' };
  const cfg = cfgLoad();
  let got = null, source = 'rule';

  if (cfg.apiKey) {
    try {
      const out = await llmChat([
        { role: 'system', content: PROFILE_SYS },
        { role: 'user', content: '简历原文：\n' + src.slice(0, 6000) },
      ], { maxTokens: 1200, temperature: 0.1, timeout: 45000, noThink: true });
      const p = looseJson(out && out.content);
      if (p) { got = p; source = 'ai'; }
    } catch (e) {
      AI('AI 抽取档案失败，改用本地规则：' + e.message);
    }
  }
  if (!got) got = profileByRules(src);

  // 主抽取常常把「项目经历」漏掉（尤其是标题叫「实习经历」或排版分栏的简历）：
  // 先用本地规则补，再用一次只抽经历的模型调用兜底，确保任何专业/格式的简历都能填进去。
  const aiProjects = normalizeProfile(got).projects || [];
  // AI 已经抽出 2 条以上就不再叠本地原文，否则同一个项目会以「摘要 + 原始 bullets」重复两遍。
  let mergedProjects = aiProjects.length >= 2
    ? aiProjects.slice(0, 8)
    : [...new Set([...aiProjects, ...projectsByRules(src)])].slice(0, 8);
  if (source === 'ai' && mergedProjects.length < 2) {
    const more = await projectsByAI(src);
    if (more.length) mergedProjects = [...new Set([...mergedProjects, ...more])].slice(0, 8);
  }
  got.projects = mergedProjects;

  const next = normalizeProfile(got);
  const old = readProfile();
  const merged = { ...old };
  for (const k of Object.keys(next)) {
    const v = next[k];
    const empty = Array.isArray(v) ? !v.length : !v;
    if (!empty) merged[k] = v;      // 只覆盖有值的字段，用户手填的不清空
  }
  kbSave({ profile: merged });
  AI(`档案已自动填写（${source === 'ai' ? 'AI 抽取' : '本地规则'}）：${merged.name || '未识别姓名'} / ${merged.degree || '—'} / ${merged.expectRole || '—'}`);
  return { ok: true, profile: merged, source };
}

// ------------------------------------------------------------------ 检索关键词
// 用整份简历 + 结构化档案生成投递关键词。提示词不预设任何行业/岗位，
// 计算机、市场、财务、设计、教育、医药等简历走的是同一套规则。
const KEYWORD_SYS = `你是招聘平台检索词生成器。根据求职者简历生成适合搜索岗位的「检索关键词」，不是写提示词、不是写句子。
只输出一行：8~14 个短词，用空格分隔，不要编号、不要标点、不要解释、不要 Markdown。
要求：
1. 适用于任何专业和行业，不要预设技术岗，不要硬编码任何岗位词表。
2. 只从简历/档案里真实出现过的信息提取：期望方向、专业、核心技能、工具/证书、实习/项目/工作内容、行业或业务场景、求职身份（如实习/应届，简历明确才写）。
3. 覆盖多个方向时，分别给对应方向的词；不要输出城市、薪资、姓名、公司名、手机号、邮箱。
4. 每个词 2~12 个字，尽量是招聘搜索里会用的岗位名/职能词/技能词，不要造长短语。
5. 绝对不要编造简历里没有的经历、技能或方向。`;

function keywordsByRules(kb) {
  const p = kb.profile || {};
  const bits = [];
  const push = v => { const s = toStr(v); if (s) bits.push(s); };
  push(p.expectRole);
  push(p.major);
  push(p.status);
  (p.skills || []).slice(0, 8).forEach(push);
  (p.projects || []).slice(0, 2).forEach(v => {
    const m = String(v || '').match(/[\u4e00-\u9fa5A-Za-z0-9+#.]{2,12}/g);
    if (m) m.slice(0, 4).forEach(push);
  });
  return [...new Set(bits.map(s => s.replace(/[、,，;；/|]+/g, ' ').trim()).filter(s => s.length >= 2 && s.length <= 14))].slice(0, 14);
}

function cleanKeywords(raw) {
  return [...new Set(String(raw || '')
    .replace(/^```[\s\S]*?\n/, '').replace(/```$/, '')
    .replace(/[，,、;；|/]+/g, ' ')
    .split(/[\s\n\r\t]+/)
    .map(s => s.replace(/^[-*•·\d.、)]+/, '').trim())
    .filter(s => s.length >= 2 && s.length <= 14 && !/^(关键词|检索词|建议|如下|输出)$/.test(s)))].slice(0, 14);
}

export async function generateKeywords() {
  const kb = kbLoad();
  const resume = String(kb.resume || '').trim();
  const prof = profileText(kb.profile || {});
  if (!resume && !prof) return { ok: false, msg: '知识库还是空的：先在「知识库」上传/粘贴简历或填写档案' };
  const cfg = cfgLoad();
  if (!cfg.apiKey) {
    const keywords = keywordsByRules(kb);
    if (!keywords.length) return { ok: false, msg: '还没填 API Key，且档案里也没有可提取的关键词' };
    return { ok: true, keywords, text: keywords.join(' '), source: 'rule', msg: '没有 API Key，已用本地档案生成通用关键词' };
  }
  try {
    const r = await llmChat([
      { role: 'system', content: KEYWORD_SYS },
      { role: 'user', content: [
        '【结构化档案】', prof || '（未填写）',
        '', '【简历原文】', resume.slice(0, 10000) || '（未上传）',
        '', '请只输出那一行空格分隔的关键词。',
      ].join('\n') },
    ], { maxTokens: 300, temperature: 0.2, timeout: 45000, noThink: true });
    const keywords = cleanKeywords(r && r.content);
    if (!keywords.length) return { ok: false, msg: '模型没有返回可用关键词，请重试或手动填写' };
    AI(`AI 已根据简历生成 ${keywords.length} 个检索关键词：${keywords.join(' ')}`);
    return { ok: true, keywords, text: keywords.join(' '), source: 'ai' };
  } catch (e) {
    const keywords = keywordsByRules(kb);
    if (keywords.length) return { ok: true, keywords, text: keywords.join(' '), source: 'rule', msg: 'AI 生成失败，已用本地档案兜底：' + e.message };
    return { ok: false, msg: e.message };
  }
}


// ------------------------------------------------------------------ 设置
// API Key 单独存在用户目录（%APPDATA%\简递\secret.json），不放在安装目录里的数据文件夹。
// 这样覆盖安装 / 换版本 / 清理 简递数据 都不会把 Key 弄丢，也不会跟着知识库被拷来拷去。
function secretFile() {
  const base = process.env.APPDATA || process.env.LOCALAPPDATA
    || (process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'AppData', 'Roaming') : '');
  return path.join(base || ENV.dataDir, '简递', 'secret.json');
}

function keyFromDisk() {
  try {
    const j = JSON.parse(fs.readFileSync(secretFile(), 'utf8')) || {};
    return String(j.apiKey || '').trim();
  } catch { return ''; }
}

function keyToDisk(k) {
  writeSecret({ apiKey: k || '' });
}

// secret.json 里同时放 DeepSeek Key（apiKey）和博查 Key（bochaApiKey），
// 写其中一个不能把另一个冲掉 —— 所以统一走「读→合并→写」，空值等于删除该字段。
function readSecret() {
  try { return JSON.parse(fs.readFileSync(secretFile(), 'utf8')) || {}; } catch { return {}; }
}

function writeSecret(patch) {
  try {
    const f = secretFile();
    ensureDir(path.dirname(f));
    const next = { ...readSecret(), ...(patch || {}) };
    for (const k of Object.keys(next)) {
      if (k !== 'updatedAt' && (next[k] == null || String(next[k]).trim() === '')) delete next[k];
    }
    const keys = Object.keys(next).filter(k => k !== 'updatedAt');
    if (!keys.length) { try { fs.unlinkSync(f); } catch {} return; }
    next.updatedAt = Date.now();
    fs.writeFileSync(f, JSON.stringify(next, null, 2), 'utf8');
  } catch {}
}

export function bochaKey() {
  return String(readSecret().bochaApiKey || '').trim();
}

export function bochaSaveKey(k) {
  writeSecret({ bochaApiKey: String(k || '').trim() });
}

export function bochaState() {
  const k = bochaKey();
  return { hasBocha: !!k, bochaMask: maskKey(k) };
}

let keyMigrated = false;

function cfgLoad() {
  ensureDir(agDir());
  let raw = {};
  let rawOk = false;
  try { raw = JSON.parse(readText(F.cfg(), '{}')) || {}; rawOk = true; } catch {}
  const cfg = { ...defaultCfg(), ...raw };
  const diskKey = keyFromDisk();
  if (diskKey) {
    cfg.apiKey = diskKey;
  } else if (cfg.apiKey && !keyMigrated) {
    // 老版本把 Key 存在 简递数据/智能体/agent.json 里，搬一次到用户目录
    keyMigrated = true;
    keyToDisk(cfg.apiKey);
    if (rawOk && raw.apiKey) {
      try { fs.writeFileSync(F.cfg(), JSON.stringify({ ...raw, apiKey: '' }, null, 2), 'utf8'); } catch {}
    }
  }
  cfg.delayMin = clampNum(cfg.delayMin, 1, 600, 20);
  cfg.delayMax = clampNum(cfg.delayMax, cfg.delayMin, 900, 90);
  cfg.maxPerHour = clampNum(cfg.maxPerHour, 1, 50, 3);
  cfg.maxPerTick = clampNum(cfg.maxPerTick, 1, 10, 3);
  cfg.pollSec = clampNum(cfg.pollSec, 10, 600, 30);
  cfg.maxChars = clampNum(cfg.maxChars, 20, 200, 60);
  return cfg;
}

function clampNum(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, n));
}

function cfgSave(patch = {}) {
  const cfg = { ...cfgLoad(), ...patch };
  ensureDir(agDir());
  if (Object.prototype.hasOwnProperty.call(patch, 'apiKey')) {
    keyToDisk(patch.apiKey || '');
    cfg.apiKey = patch.apiKey || '';
  }
  if (Object.prototype.hasOwnProperty.call(patch, 'bochaApiKey')) {
    bochaSaveKey(patch.bochaApiKey || '');
    cfg.bochaApiKey = '';
  }
  const onDisk = { ...cfg, apiKey: '', bochaApiKey: '' };   // 密钥不进 agent.json
  fs.writeFileSync(F.cfg(), JSON.stringify(onDisk, null, 2), 'utf8');
  return cfg;
}

function maskKey(k) {
  const s = String(k || '');
  if (!s) return '';
  if (s.length <= 8) return '••••';
  return s.slice(0, 4) + '••••••' + s.slice(-4);
}

// 给界面用的状态（绝不返回完整 Key）
export function agentState() {
  const cfg = cfgLoad();
  const kb = kbLoad();
  const p = kb.profile;
  const filled = ['name', 'degree', 'major', 'expectRole', 'intro'].filter(k => String(p[k] || '').trim()).length;
  return {
    ok: true,
    enabled: cfg.enabled,
    autoSend: cfg.autoSend,
    autoAgreeResume: cfg.autoAgreeResume !== false,
    greetAi: cfg.greetAi === true,
    greetChars: cfg.greetChars || 110,
    hasKey: !!cfg.apiKey,
    keyMask: maskKey(cfg.apiKey),
    hasBocha: !!bochaKey(),
    bochaMask: maskKey(bochaKey()),
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    maxChars: cfg.maxChars,
    delayMin: cfg.delayMin,
    delayMax: cfg.delayMax,
    maxPerHour: cfg.maxPerHour,
    pollSec: cfg.pollSec,
    kbDir: kb.dir,
    kb: {
      resumeLen: (kb.resume || '').length,
      profileFilled: filled,
      hasQa: (kb.qa || '').trim().length > 40,
      hasRules: (kb.rules || '').trim().length > 20,
    },
    watch: {
      running: WATCH.running,
      lastScan: WATCH.lastScan,
      lastError: WATCH.lastError,
      activeName: WATCH.active.name,
      activeAt: WATCH.active.at,
      stats: WATCH.stats,
    },
    pending: pendingLoad(),
    learned: {
      count: learnMetaLoad().count || 0,
      at: learnMetaLoad().at || 0,
      text: readText(F.learned(), ''),
    },
    memory: memoryLoad(),
    corrections: correctionsLoad(),
  };
}

export function agentSaveCfg(patch = {}) {
  const clean = {};
  if (typeof patch.apiKey === 'string' && patch.apiKey && !/^[•*]+$/.test(patch.apiKey) && !patch.apiKey.includes('••')) {
    clean.apiKey = patch.apiKey.trim();
  }
  if (typeof patch.clearKey === 'boolean' && patch.clearKey) clean.apiKey = '';
  if (typeof patch.bochaApiKey === 'string' && patch.bochaApiKey && !/^[•*]+$/.test(patch.bochaApiKey) && !patch.bochaApiKey.includes('••')) {
    clean.bochaApiKey = patch.bochaApiKey.trim();
  }
  if (typeof patch.clearBochaKey === 'boolean' && patch.clearBochaKey) clean.bochaApiKey = '';
  for (const k of ['baseUrl', 'model']) {
    if (typeof patch[k] === 'string' && patch[k].trim()) clean[k] = patch[k].trim();
  }
  for (const k of ['maxChars', 'delayMin', 'delayMax', 'maxPerHour', 'pollSec', 'temperature', 'greetChars']) {
    if (patch[k] !== undefined) clean[k] = Number(patch[k]);
  }
  for (const k of ['autoSend', 'autoAgreeResume', 'greetAi']) {
    if (typeof patch[k] === 'boolean') clean[k] = patch[k];
  }
  if (Array.isArray(patch.blacklist)) clean.blacklist = patch.blacklist.map(s => String(s).trim()).filter(Boolean);
  const cfg = cfgSave(clean);
  AI(`设置已保存（模型 ${cfg.model}${clean.apiKey ? ' · Key 已更新' : ''}）`);
  return agentState();
}

// ------------------------------------------------------------------ 模型调用
function apiUrl(cfg) {
  const base = String(cfg.baseUrl || 'https://api.deepseek.com').replace(/\/+$/, '');
  return /\/chat\/completions$/.test(base) ? base : base + '/chat/completions';
}

export async function llmChat(messages, opt = {}) {
  const cfg = cfgLoad();
  if (!cfg.apiKey) throw new Error('还没填 DeepSeek API Key（在「值守与设置」里填，只存本地）');
  const body = {
    model: cfg.model || 'deepseek-v4-flash',
    messages,
    temperature: opt.temperature ?? cfg.temperature,
    max_tokens: opt.maxTokens ?? 400,
    stream: false,
  };
  // DeepSeek 的推理模型会把「思考过程」也算进 max_tokens。判定/抽取这类任务不需要推理，
  // 关掉后 reasoning_tokens 归零，既不会被挤断内容，也快 3~4 倍。
  if (opt.noThink) body.thinking = { type: 'disabled' };
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opt.timeout ?? 60000);
  let res;
  try {
    res = await fetch(apiUrl(cfg), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + cfg.apiKey },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') throw new Error('调用模型超时（60 秒），检查网络后重试');
    throw new Error('连不上模型接口：' + ((e && e.message) || '网络错误'));
  }
  clearTimeout(timer);

  const text = await res.text().catch(() => '');
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}

  if (!res.ok) {
    const detail = (json && json.error && (json.error.message || json.error.type)) || text.slice(0, 200) || '';
    if (res.status === 401) throw new Error('Key 无效或已过期（401），请检查 API Key');
    if (res.status === 402) throw new Error('账户余额不足（402），请到 platform.deepseek.com 充值');
    if (res.status === 429) throw new Error('调用太频繁被限流（429），稍等一会再试');
    if (res.status === 404) throw new Error('接口地址或模型名不对（404）：' + detail);
    throw new Error(`模型接口报错 ${res.status}：${detail}`);
  }
  const choice = json && json.choices && json.choices[0];
  const content = choice && choice.message ? choice.message.content : '';
  if (!content) {
    // finish_reason=length 说明推理把 token 额度吃光了，正文一个字都还没输出
    if (choice && choice.finish_reason === 'length') {
      throw new Error('模型输出被截断（推理占满了 token 上限），可重试或减少一次判定的条数');
    }
    throw new Error('模型返回为空，稍后重试');
  }
  return { content, usage: (json && json.usage) || null, model: (json && json.model) || body.model, finish: choice && choice.finish_reason };
}

export async function agentTest() {
  try {
    const r = await llmChat([
      { role: 'system', content: '你是一个连通性测试助手，只回答被要求的内容。' },
      { role: 'user', content: '只回复四个字：连接正常' },
    ], { temperature: 0, maxTokens: 20, timeout: 30000 });
    AI(`模型连通测试通过（${r.model}）`);
    return { ok: true, msg: `连接正常 · 模型 ${r.model}`, usage: r.usage };
  } catch (e) {
    AI('模型连通测试失败：' + e.message);
    return { ok: false, msg: e.message };
  }
}

// ------------------------------------------------------------------ 提示词
function profileText(p) {
  const L = [];
  const push = (k, v) => { const s = String(v == null ? '' : v).trim(); if (s) L.push(`${k}：${s}`); };
  push('姓名', p.name);
  push('性别', p.gender);
  push('学历', p.degree);
  push('专业', p.major);
  push('工作/实习年限', p.years);
  push('当前身份', p.status);
  push('期望工作方向', p.expectRole);
  push('期望城市', p.expectCity);
  if (Array.isArray(p.skills) && p.skills.length) push('技能', p.skills.join('、'));
  if (Array.isArray(p.projects) && p.projects.length) push('项目经历', p.projects.join('；'));
  push('自我介绍', p.intro);
  push('补充说明', p.extra);
  return L.join('\n');
}

function buildSystemPrompt(kb, cfg, maxChars = cfg.maxChars, opts = {}) {
  // 投递开场白是「主动搭话」而不是「回答 HR」，事实来源相同，但输出目标不同：
  // rules 里的「60 字以内」是给日常回复定的，套到开场白上会把话压成空话，这里要明确让位。
  const greet = !!opts.greeting;
  const resume = String(kb.resume || '').slice(0, 8000);
  const prof = profileText(kb.profile || {});
  const out = greet
    ? [
      '【输出要求（本次是投递开场白，优先于其他条款）】',
      `1. 最终话术 ${maxChars} 字以内，一整段，不分行、不列点、不用感叹号。`,
      '2. 回复规则里关于字数的条款以本条第 1 项为准。',
      '3. 不写「您好，我是…」这类完整自我介绍；平台默认招呼已经发过履历，这条是补充。',
      '4. 不要用 Markdown、不要加粗、不要加引号；按用户消息要求输出【JD拆解】【匹配评分】【话术】三段，最终发出去的只有【话术】段正文。',
      '5. 不虚构任何学历、公司、项目、获奖、年限；不承诺薪资、不提待遇。',
      '6. 不要用「这个我确认一下再回复您」这类兜底话术：到岗时间、实习时长按标准问答的口径直接给数字，没有依据就干脆不提这件事。',
    ]
    : [
      '【输出要求】',
      `1. 只说一段话，不超过 ${maxChars} 字；优先 20~70 字，口语化、礼貌，像真人打字。`,
      '2. 不要用 Markdown、不要列点、不要加引号或「回复：」这类前缀。',
      '3. 不要自称 AI、机器人、助手，不要说这是自动回复。',
      '4. 不承诺具体薪资数字，被问薪资就按标准问答的口径回。',
      '5. 不虚构任何学历、公司、项目、获奖、年限。',
      '6. 平时只输出要发出去的那段话本身，不要解释；只有触发下面「需要本人确认」时才按两行格式输出。',
      '',
      '【像真人说话（优先级高于回复规则里的语气条款）】',
      '- 你就是求职者本人在打字，不是客服也不是 AI：句子短一点，用口语，别用书面语和排比。',
      '- 不要每句都用「好的，感谢您的…」开头；不要「首先/其次/此外/总而言之/综上」这类作文连接词；少用感叹号。',
      '- 一次只回 1~2 句，接着对方的话头直接说最关心的点，别复述 HR 的问题、别再把简历介绍一遍。',
      '- 可以有自然的口气（嗯嗯、可以的、行、挺好的），但别堆语气词和表情。',
      '- 顺着前面的对话说（我这边、那、可以的呀），像连续聊天，不要每次从零开始。',
      '',
      '【需要本人确认时（优先级高于任何兜底话术）】',
      '如果 HR 问的事必须由我本人拍板、或资料里没有答案，不要编，也不要用「我确认一下再回复您」直接敷衍 HR；',
      '改为只输出下面两行，让我本人来定（不要在它前面输出别的内容）：',
      '#确认：<一句问我本人的话，说清 HR 问了什么、需要我确认什么>',
      '#建议：<你建议怎么回，我确认后可直接发送>',
      '会触发的情况：面试时间 / 地点 / 通勤；到岗日期、每周到岗天数、能实习多久（标准问答没写时）；薪资、补贴底线；',
      '是否接受出差、加班、夜班、驻场、大小周、转岗、外派；简历里没写的技能或经历是否真做过；对方的录用条件或 offer。',
      '资料里已经写明口径的（如是否在读、能实习几个月），直接按标准问答回，不要问我。',
    ];
  const learned = readText(F.learned(), '').trim();
  const mem = memoryLoad();
  const corr = correctionsLoad();
  const memLines = mem.slice(-30).map(x => '- ' + x.text).join('\n').slice(0, 1800);
  const corrLines = corr.slice(-8).map(x =>
    `- 场景：HR 说「${String(x.hr || '').slice(0, 50)}」；错误回法：${String(x.wrong || '').slice(0, 60)}；正确回法：${String(x.right || '').slice(0, 80)}${x.note ? '；原因：' + String(x.note).slice(0, 40) : ''}`
  ).join('\n').slice(0, 1600);
  return [
    '你是求职者本人的求职助理，正在 BOSS 直聘上代替他回复招聘方 HR 的消息。',
    '',
    '【事实来源】只能使用下面「个人档案」「简历原文」「标准问答」里出现过的信息，',
    greet ? '任何没写到的内容都不能编造。' : '没写到的内容按「回复规则」兜底，或按下面「需要本人确认」交给我本人确认，绝对不能编造。',
    '',
    '【个人档案】',
    prof || '（未填写）',
    '',
    '【简历原文】',
    resume || '（未上传）',
    '',
    '【标准问答】',
    // 开场白不回答 HR 的问题，塞进来只会稀释 JD 的注意力
    greet ? '（开场白不涉及问答，本节略）' : (String(kb.qa || '').slice(0, 3000) || '（无）'),
    '',
    '【回复规则】',
    String(kb.rules || '').slice(0, 3000) || '（无）',
    '',
    ...(greet ? [] : [
      '【长期记忆（本人确认过的事实与偏好，回答时必须遵守，不能与它矛盾）】',
      memLines || '（暂无）',
      '',
      ...(corrLines ? [
        '【回复纠正（本人纠正过的错误回复，遇到类似场景必须按正确回法来）】',
        corrLines,
        '',
      ] : []),
      '【对话经验卡（从之前和其他 HR 的真实聊天自动总结，口吻与答法优先参考）】',
      learned || '（暂无，系统会在聊天中自动积累）',
      '',
    ]),
    ...out,
  ].join('\n');
}

function cleanReply(s, maxChars) {
  let t = String(s || '').trim();
  t = t.replace(/^```[\s\S]*?\n/, '').replace(/```$/,'');
  t = t.replace(/^(回复|答复|答)[:：]\s*/, '');
  t = t.replace(/^["'「『]+|["'」』]+$/g, '');
  t = t.replace(/\*\*/g, '').replace(/^\s*[-*]\s+/gm, '');
  t = t.replace(/\s*\n+\s*/g, ' ').trim();
  if (t.length > maxChars) {
    // 超长就在最近的句读处截断，避免半句话
    const cut = t.slice(0, maxChars);
    const i = Math.max(cut.lastIndexOf('，'), cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'));
    t = i >= maxChars * 0.5 ? cut.slice(0, i + 1) : cut;
  }
  return t.trim();
}

function jobLine(job) {
  if (!job) return '';
  const bits = [job.title, job.salary, job.city, job.company].filter(Boolean);
  const line = bits.join('｜');
  return line || job.raw || '';
}

// 模型被要求「需要本人确认」时输出两行：#确认：… / #建议：…
function parseConfirmReply(raw, limit) {
  const s = String(raw || '').trim();
  const m = s.match(/(?:^|\n)\s*[#＃]\s*确认\s*[:：]\s*([^\n]+)/);
  if (!m) return null;
  const dm = s.match(/(?:^|\n)\s*[#＃]\s*(?:建议回复|建议)\s*[:：]\s*([\s\S]+)$/);
  return {
    question: cleanReply(m[1], 160) || '这个需要你确认一下',
    draft: dm ? cleanReply(dm[1], limit) : '',
  };
}

async function replyRaw({ message, history, job, mode }, cfg) {
  const kb = kbLoad();
  if (!String(kb.resume || '').trim() && !String(profileText(kb.profile).trim())) {
    throw new Error('知识库还是空的：先在「知识库」里上传简历或填写档案，否则 AI 只能瞎编');
  }
  const ctx = (history || []).slice(-6).map(m => `${m.role === 'me' ? '我' : 'HR'}：${m.text}`).join('\n');
  const jl = jobLine(job);
  const intro = mode === 'resume-intro';
  const ask = intro
    ? [
      '【当前在聊的岗位】' + (jl || '（页面没取到岗位信息，就按简历里的求职方向写）'),
      '【刚刚发生的事】HR 索要简历，我已经按 BOSS 页面流程点了「同意」或「发简历」，附件简历已经发过去了。',
      '【现在要写的内容】紧跟在发送简历之后的一小段自我介绍。',
      '要求：紧扣上面这个岗位——先一句对上岗位职责/关键词，再从简历里挑 1~2 段最贴合的实测经历（做过什么、用什么做的、结果怎样），',
      '不要复述整份简历，不要罗列所有技能，不要提薪资和“已发送简历”这类废话，最后一句轻一点（如「简历您先看，细节随时聊」）。',
      '字数 80~140 字，口语化，像真人打完字发出去的。不要输出 #确认 这类标记。',
    ].join('\n')
    : '';
  const limit = intro ? Math.max(cfg.maxChars, 140) : cfg.maxChars;
  const messages = [
    { role: 'system', content: buildSystemPrompt(kb, cfg, limit) },
    { role: 'user', content: [
      jl ? '【当前在聊的岗位】' + jl : '',
      ctx ? '【最近的对话】\n' + ctx : '',
      '【HR 刚发来的消息】\n' + message,
      '',
      intro ? ask : '请写出我要回复的那段话（需要本人确认时只输出 #确认 / #建议 两行）。',
    ].filter(Boolean).join('\n\n') },
  ];
  // 回复/介绍都不需要推理；不开 thinking:disabled 时 reasoning_content 会挤满
  // max_tokens，导致 content 为空被判「模型输出被截断」，自动回复偶发失败。
  const r = await llmChat(messages, { maxTokens: intro ? 420 : 320, noThink: true });
  return { raw: String((r && r.content) || ''), limit };
}

// 兼容旧调用方：返回要发送的文字；模型若标了「需确认」，返回它的建议回复兜底
async function composeReply(args, cfg) {
  const { raw, limit } = await replyRaw(args, cfg);
  const cf = parseConfirmReply(raw, limit);
  const body = cf ? (cf.draft || '我这边确认一下，稍后回复您') : raw;
  const reply = cleanReply(body, limit);
  if (!reply) throw new Error('模型没给出可用回复，稍后重试');
  return reply;
}

// 值守用：返回 { kind:'reply', text } 或 { kind:'confirm', question, draft }（需要本人确认）
export async function composeReplyEx(args, cfg) {
  const { raw, limit } = await replyRaw(args, cfg);
  const cf = parseConfirmReply(raw, limit);
  if (cf) return { kind: 'confirm', ...cf };
  const reply = cleanReply(raw, limit);
  if (!reply) throw new Error('模型没给出可用回复，稍后重试');
  return { kind: 'reply', text: reply };
}

// 「需要你确认」里本人只给回复思路（意思/条件/偏好），具体措辞由 AI 按知识库与语气经验卡组织。
// 必须严格照思路写：不改条件、不加本人没说的承诺；输出直接可发的那段话。
async function composeReplyFromIdea({ message, history, job, question, idea }, cfg) {
  const kb = kbLoad();
  if (!String(kb.resume || '').trim() && !String(profileText(kb.profile).trim())) {
    throw new Error('知识库还是空的：先在「知识库」里上传简历或填写档案，否则 AI 只能瞎编');
  }
  const ctx = (history || []).slice(-8).map(m => `${m.role === 'me' ? '我' : 'HR'}：${m.text}`).join('\n');
  const jl = typeof job === 'string' ? job : jobLine(job);
  const limit = Math.max(60, Math.min(Number(cfg.maxChars) || 200, 300));
  const messages = [
    { role: 'system', content: buildSystemPrompt(kb, cfg, limit) },
    { role: 'user', content: [
      jl ? '【当前在聊的岗位】' + jl : '',
      ctx ? '【最近的对话】\n' + ctx : '',
      '【HR 发来的消息】\n' + String(message || ''),
      question ? '【之前需要本人确认的点】' + question : '',
      '【本人的回复思路】（这是本人给的意思/条件，必须严格照它写：不改条件、不加本人没说的承诺）\n' + String(idea || '').trim(),
      '',
      `请按上面的思路，写出直接发给 HR 的那段话：${limit} 字以内，口语化、像真人打字，不要 Markdown、不要加引号、不要解释，只输出要发送的正文。`,
    ].filter(Boolean).join('\n\n') },
  ];
  const r = await llmChat(messages, { maxTokens: 360, noThink: true });
  const reply = cleanReply(String((r && r.content) || ''), limit);
  if (!reply) throw new Error('模型没给出可用回复，稍后重试');
  return reply;
}

// ------------------------------------------------------------------ 投递开场白
// 投递时点「立即沟通」，平台会先发一句默认招呼。这里在读 JD 之后写一句
// 「一眼看出对口」的开场白，替掉模板腔，让对方愿意继续聊。
// 与 composeReply 的差别：没有对话历史、不回答具体问题，重心是「JD 关键词 × 简历事实」的对齐。
async function composeGreeting({ job, cfg }) {
  const kb = kbLoad();
  if (!String(kb.resume || '').trim() && !String(profileText(kb.profile).trim())) {
    throw new Error('知识库还是空的：先在「知识库」里上传简历或填写档案');
  }
  const jl = jobLine(job);
  const jdRaw = String((job && job.jd) || '').trim();
  // JD 太短说明详情页没展开 / 被折叠，硬凑关键词只会写偏，按「只凭标题」处理
  const jdOk = jdRaw.length >= 60;
  const jd = jdOk ? jdRaw.slice(0, 2600) : '';
  const limit = Math.max(60, Math.min(Number(cfg.greetChars) || 110, 180));
  const skill = String(kb.greet || '').trim() || DEFAULT_GREET_SKILL;
  const ask = [
    '【目标岗位】' + (jl || '（页面没取到标题，按下面 JD 判断）'),
    jdOk
      ? '【岗位 JD 原文】\n' + jd
      : '【岗位 JD】（页面没取到正文，只能凭岗位标题 + 简历里的求职方向写，禁止编造 JD 里可能有的技术名词）',
    '',
    '【开场白技能卡】（必须按它执行，优先级高于你的默认写法）',
    skill.slice(0, 6000),
    '',
    '【本次任务】点「立即沟通」时平台已自动发出默认招呼，你要写紧跟在它后面的那条补充消息。',
    '严格按技能卡走三步：先用「JD 分析」拆出必备 / 权重 / 加分 / 红线 / 隐性诉求，',
    '再用「简历匹配」逐维打分、挑出 8 分以上的主力证据和人的条件命中，最后才写话术。',
    '',
    '输出格式（严格三段，不要用 Markdown 标题，不要加粗）：',
    '【JD拆解】必备=…；权重=…；加分=…；红线=…；隐性=…（没有的写「无」）',
    '【匹配评分】硬门槛=X/10；核心技能=X/10；场景=X/10；软素质=X/10；主力证据=…；条件命中=…',
    `【话术】${Math.max(46, limit - 16)} 字以内的正文，结尾另起一句轻邀请（约 12 字，如「方便的话想和您聊两句」），邀请必须完整，不能省`,
  ].join('\n');

  const messages = [
    { role: 'system', content: buildSystemPrompt(kb, cfg, limit, { greeting: true }) },
    { role: 'user', content: ask },
  ];
  // 开场白同样不需要推理，关掉 thinking 免得 token 被思考过程吃掉；
  // token 上限要留出「JD拆解 + 匹配评分」两段草稿的空间，否则话术会被截断。
  const r = await llmChat(messages, { maxTokens: 1000, noThink: true });
  const raw = String(r.content || '');
  // 只取【话术】标记之后的正文；模型偶尔漏标记就退回整段，cleanReply 会剥掉前缀
  const m = raw.match(/【\s*话术\s*】([\s\S]*)$/);
  const body = (m ? m[1] : raw).replace(/^\s*[:：]\s*/, '');
  let reply = cleanReply(body, limit);
  if (!reply) throw new Error('模型没给出可用的开场白');
  // 模型偶尔写超，被 cleanReply 截在逗号上，尾巴的邀请句就没了。
  // 预算够就补一句最简短的收尾，不够就把半句收成句号。
  const hasAsk = /(聊|沟通|交流|方便|联系|详聊|电话|面谈|请教)/.test(reply.slice(-26));
  if (!hasAsk) {
    // 邀请句是这段话的落点，宁可超十来个字也不能没有
    const core = reply.replace(/[，,、；;：:。.!！?？]\s*$/, '');
    reply = core + '，方便的话想和您聊两句';
  }
  // 草稿留在日志里，方便回看「它到底为什么这么写」
  if (m) {
    const draft = raw.slice(0, raw.length - m[0].length).replace(/\s*\n+\s*/g, ' ').trim();
    if (draft) AI('开场白草稿：' + draft.slice(0, 360));
  }
  return reply;
}

// 供投递流程调用：失败不抛异常，返回 {ok:false}，由调用方退回平台默认招呼
export async function greetForJob(job) {
  const cfg = cfgLoad();
  try {
    const text = await composeGreeting({ job, cfg });
    AI(`开场白（${(job && job.title) || '当前岗位'}）：${text}`);
    return { ok: true, text };
  } catch (e) {
    AI('生成开场白失败，本次用平台默认招呼：' + e.message);
    return { ok: false, msg: e.message };
  }
}

// ------------------------------------------------------------------ 岗位评估（增量 B）
// 两个 skill 的精简版：JD 分析（jd-analysis）× 简历匹配（resume-match-analyzer）。
// 只给建议与要点，不打分、不引入职业规划基准。
const EVAL_SKILL = `# 岗位评估卡（JD 分析 × 简历匹配，精简版）
目标：3 秒判断「这个岗位值不值得投」，只给结论和依据，不打分。

## 一、看 JD（按 JD 分析）
1. 必备项（硬门槛）：学历、专业、届别、经验、证书、到岗时间、实习时长。
2. 权重项（核心能力）：硬技术（语言/框架/工具/平台）、业务场景（行业/客户/交付形态）。
3. 加分项与隐性诉求：能出差、驻场、直接对客、写文档、抗压。

## 二、对简历（按简历匹配）
只在「个人档案 / 简历原文」里找证据：做过什么 → 用什么 → 结果。
区分参与 / 负责 / 主导，不夸大；找不到证据就写「简历未提及」，绝不编造。

## 三、结论（四选一 + 依据）
- verdict：推荐 / 可投 / 慎投 / 不建议
  - 推荐：硬门槛满足，且权重项里有 1 条以上强证据
  - 可投：硬门槛基本满足，有可迁移证据，值得一试
  - 慎投：有明显缺项或红线，但并非完全没机会
  - 不建议：硬门槛不满足或红线命中
- points：2-3 条匹配要点，每条 ≤26 字，带简历里的具体证据
- risks：0-2 条风险或缺项，每条 ≤22 字；没有就空数组
- advice：一句话建议，≤24 字

禁止出现任何分数、百分制、几颗星；不要写职业规划建议。`;

function parseEvalJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  let obj;
  try { obj = JSON.parse(s.slice(a, b + 1)); } catch { return null; }
  if (!obj || typeof obj !== 'object') return null;
  const VER = ['推荐', '可投', '慎投', '不建议'];
  const verdict = VER.includes(obj.verdict) ? obj.verdict : null;
  if (!verdict) return null;
  const arr = (v, n, len) => (Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []))
    .map(x => String(x == null ? '' : x).replace(/^[\s\-•·\d.、)）]+/, '').trim()).filter(Boolean).slice(0, n).map(x => x.slice(0, len));
  return {
    verdict,
    points: arr(obj.points, 3, 40),
    risks: arr(obj.risks, 2, 30),
    advice: String(obj.advice || '').trim().slice(0, 40),
  };
}

/** 评估单个岗位：返回 { ok:true, data:{verdict,points,risks,advice}, model } 或 { ok:false, msg } */
export async function evalJob(job) {
  const kb = kbLoad();
  const jd = String((job && job.jd) || '').trim();
  if (jd.length < 60) return { ok: false, msg: '这个岗位没抓到 JD 正文，没法评估' };
  const prof = profileText(kb.profile || {});
  if (!String(kb.resume || '').trim() && !prof.trim()) {
    return { ok: false, msg: '知识库是空的：先在「智能体 → 知识库」里上传简历或填档案' };
  }
  const cfg = cfgLoad();
  const sys = [
    '你是求职者本人的求职助理，正在帮他判断一个岗位值不值得投。',
    '只能使用下面「个人档案」「简历原文」里出现的事实，绝对不能编造经历、技能、年限。',
    '',
    '【个人档案】',
    prof || '（未填写）',
    '',
    '【简历原文】',
    String(kb.resume || '').slice(0, 8000) || '（未上传）',
    '',
    '【输出格式】只输出一个 JSON 对象，不要 Markdown、不要解释：',
    '{"verdict":"推荐|可投|慎投|不建议","points":["..."],"risks":["..."],"advice":"..."}',
  ].join('\n');
  const usr = [
    '【岗位】' + (jobLine(job) || '（未知岗位）'),
    '【JD 原文】',
    jd.slice(0, 2600),
    '',
    EVAL_SKILL,
    '',
    '按评估卡给结论，只输出 JSON。',
  ].join('\n');
  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await llmChat([
        { role: 'system', content: sys },
        { role: 'user', content: usr },
      ], { maxTokens: 500, noThink: true, temperature: 0.2, timeout: 45000 });
      const data = parseEvalJson(r.content);
      if (data) {
        AI(`岗位评估（${(job && job.title) || ''}）：${data.verdict}${data.advice ? ' · ' + data.advice : ''}`);
        return { ok: true, data, model: r.model || cfg.model };
      }
      lastErr = new Error('模型返回格式不对，解析失败');
    } catch (e) { lastErr = e; }
  }
  return { ok: false, msg: (lastErr && lastErr.message) || '评估失败' };
}

// ------------------------------------------------------------------ 投递时选简历（智联简历选择弹窗）
// 选项全部从页面实时读取（在线简历 + 任意数量/任意命名的附件），名称不写死。
const RESUME_GENERIC_RE = /^(简历|个人简历|resume|cv|在线简历|附件|附件简历|pdf|doc|docx|\d{4}|\d{1,2}月|\d{1,2}日|更新|上传)$/i;

function resumeLongestCommon(a, b) {
  a = String(a || '').toLowerCase();
  b = String(b || '').toLowerCase();
  if (!a || !b) return 0;
  let max = 0;
  const dp = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    for (let j = b.length; j >= 1; j--) {
      if (a[i - 1] === b[j - 1]) { dp[j] = dp[j - 1] + 1; if (dp[j] > max) max = dp[j]; } else dp[j] = 0;
    }
  }
  return max;
}

/** 规则兜底：拿文件名里的有效段和岗位标题/JD 做最长公共子串 + 英文 token 匹配；匹配不上就保持当前选项 */
function resumeRulePick(job, options, activeIdx) {
  const hay = [job && job.title, job && (job.co || job.company), job && (job.sal || job.salary), job && job.city, job && job.jd]
    .filter(Boolean).join(' ').toLowerCase();
  const keep = {
    ok: true,
    index: Math.max(0, Math.min(options.length - 1, activeIdx)),
    reason: '附件方向不明显，保持当前选项',
    source: 'rule',
  };
  if (!hay.trim()) return keep;
  let best = null;
  for (let i = 0; i < options.length; i++) {
    const o = options[i];
    if (o.online) continue;                       // 在线简历只在没有更贴合的附件时作为默认
    const name = String(o.name || '').replace(/\.(pdf|docx?|doc)$/i, '');
    const segs = name.split(/[\s\-_（）()【】[\]·,，、]+/).map(x => x.trim())
      .filter(x => x && !RESUME_GENERIC_RE.test(x));
    let score = 0, token = '';
    for (const seg of segs) {
      const lcs = resumeLongestCommon(seg, hay);
      if (lcs >= 2) { score += lcs; if (lcs > token.length) token = seg; }
      for (const w of (seg.match(/[A-Za-z][A-Za-z0-9+#.]{1,}/g) || [])) {
        if (hay.includes(w.toLowerCase())) { score += Math.min(6, w.length + 1); if (w.length > token.length) token = w; }
      }
    }
    if (score >= 2 && (!best || score > best.score)) best = { index: i, score, token };
  }
  if (!best) return keep;
  return { ok: true, index: best.index, reason: `文件名命中「${String(best.token || '').slice(0, 14)}」`, source: 'rule' };
}

/**
 * 智联投递弹窗里智能选一份简历：
 * options = [{ name, tip, online, active }]（页面实时读的，数量不限、名字不限）
 * 优先让模型按岗位/JD 与简历名称语义匹配；模型不可用或返回异常时退回规则兜底。
 * 返回 { ok:true, index, reason, source:'model'|'rule', model? }
 */
export async function pickResumeForJob(job, options) {
  const opts = (Array.isArray(options) ? options : []).filter(x => x && String(x.name || '').trim());
  if (!opts.length) return { ok: false, msg: '没有可选的简历' };
  const activeIdx = Math.max(0, opts.findIndex(x => x.active));
  if (opts.length === 1) return { ok: true, index: 0, reason: '只有一份简历', source: 'rule' };
  const cfg = cfgLoad();
  if (!cfg.apiKey) return resumeRulePick(job, opts, activeIdx);

  const meta = [job && job.title, job && (job.co || job.company), job && (job.sal || job.salary), job && job.city].filter(Boolean).join('｜');
  const jd = String((job && job.jd) || '').trim();
  const list = opts.map((o, i) => `${i}. ${o.name}${o.online ? '（在线简历）' : '（附件简历' + (o.tip ? '，' + o.tip : '') + '）'}`).join('\n');
  const sys = [
    '你是求职者本人的求职助理，正在帮他在招聘平台（BOSS 直聘 / 智联招聘）投递或回复 HR 时选择「要发出去的那份简历」。',
    '候选人可能有多份在线/附件简历，文件名可能写明了方向（如某某工程师/某某岗），也可能只是通用命名或看不出内容。',
    '判断原则：',
    '1. 根据岗位名称、公司、JD 里的职能/技术方向，去匹配简历文件名里透露的方向，选最贴合这个岗位的那一份；',
    '2. 不要因为「附件是 PDF」就一律选附件；方向明显不相关或看不出方向时，选「在线简历」更稳妥；',
    '3. 只能从给定编号里选一个，不能编造新的简历；',
    '4. 只输出一个 JSON，不要 Markdown、不要解释：{"index": 数字, "reason": "不超过 20 字的理由"}',
    `当前默认选中：${opts[activeIdx] ? opts[activeIdx].name : ''}`,
  ].join('\n');
  const usr = [
    '【岗位】' + (meta || '（未知岗位）'),
    '【JD 原文】',
    jd ? jd.slice(0, 1800) : '（没取到 JD，仅按岗位名称判断）',
    '',
    '【可选简历】',
    list,
    '',
    '请选最适合这个岗位的一份，只输出 JSON。',
  ].join('\n');
  try {
    const r = await llmChat([
      { role: 'system', content: sys },
      { role: 'user', content: usr },
    ], { maxTokens: 220, noThink: true, temperature: 0.1, timeout: 30000 });
    let s = String((r && r.content) || r || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
    const a = s.indexOf('{'), b = s.lastIndexOf('}');
    let obj = null;
    if (a >= 0 && b > a) { try { obj = JSON.parse(s.slice(a, b + 1)); } catch {} }
    const idx = obj ? Number(obj.index) : NaN;
    if (Number.isInteger(idx) && idx >= 0 && idx < opts.length) {
      return {
        ok: true, index: idx,
        reason: String(obj.reason || '').trim().slice(0, 30) || `模型选择 ${opts[idx].name}`,
        source: 'model', model: (r && r.model) || cfg.model || '',
      };
    }
  } catch { /* 模型不可用：走规则兜底 */ }
  return resumeRulePick(job, opts, activeIdx);
}

// ------------------------------------------------------------------ 公司舆情核查（增量 C）
// 数据源：博查 Web Search API；时间窗 = 北京时间「今天−2年 .. 今天」（每次查询动态算）。
const BOCHA_URL = 'https://api.bocha.cn/v1/web-search';

export function buildFreshnessRange(now = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' });
  const today = fmt.format(now);                 // YYYY-MM-DD
  const [y, m, d] = today.split('-').map(Number);
  let py = y - 2, pm = m, pd = d;
  if (pm === 2 && pd === 29) {
    const leap = (py % 4 === 0 && py % 100 !== 0) || py % 400 === 0;
    if (!leap) pd = 28;
  }
  const from = `${py}-${String(pm).padStart(2, '0')}-${String(pd).padStart(2, '0')}`;
  return `${from}..${today}`;
}

export async function bochaSearch(query, opts = {}) {
  const key = bochaKey();
  if (!key) throw new Error('还没填博查 API Key（在「智能体 → 值守与设置」里填）');
  const body = {
    query: String(query || '').trim(),
    count: Math.min(50, Math.max(1, Number(opts.count) || 10)),
    summary: opts.summary !== false,
  };
  if (opts.freshness) body.freshness = opts.freshness;
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), opts.timeout || 15000);
  let res, text;
  try {
    res = await fetch(BOCHA_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    text = await res.text().catch(() => '');
  } catch (e) {
    clearTimeout(timer);
    if (e && e.name === 'AbortError') throw new Error('博查搜索超时（15 秒）');
    throw new Error('连不上博查接口：' + ((e && e.message) || '网络错误'));
  }
  clearTimeout(timer);
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch {}
  if (res.status === 401 || res.status === 403) throw new Error('博查 API Key 无效或已过期（' + res.status + '）');
  if (res.status === 429) throw new Error('博查调用太频繁（429），稍等再试');
  if (!res.ok) throw new Error(`博查接口报错 ${res.status}` + ((json && (json.msg || json.message)) ? '：' + (json.msg || json.message) : ''));
  if (!json || Number(json.code) !== 200) throw new Error('博查返回异常：' + ((json && (json.msg || json.message)) || '未知错误'));
  const arr = (json.data && json.data.webPages && json.data.webPages.value) || [];
  return arr.map(x => ({
    title: String(x.name || '').trim(),
    url: String(x.url || '').trim(),
    snippet: String(x.snippet || '').replace(/\s+/g, ' ').trim(),
    summary: String(x.summary || '').replace(/\s+/g, ' ').trim(),
    site: String(x.siteName || '').trim(),
    date: String(x.datePublished || '').slice(0, 10),
  }));
}

const BOCHA_PLATFORM_RULES = [
  [/xiaohongshu\.com|xhslink\.com/i, '小红书'],
  [/zhihu\.com/i, '知乎'],
  [/maimai\.cn/i, '脉脉'],
  [/kanzhun\.com/i, '看准网'],
  [/tousu\.sina|blackcat/i, '黑猫投诉'],
  [/weibo\.(com|cn)/i, '微博'],
  [/douyin\.com/i, '抖音'],
  [/bilibili\.com/i, 'B站'],
  [/tianyancha\.com/i, '天眼查'],
  [/qcc\.com/i, '企查查'],
  [/zhipin\.com/i, 'BOSS直聘'],
  [/jobui\.com/i, '职友集'],
];

function hostOf(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } }

export function bochaPlatform(item) {
  const site = String((item && item.site) || '');
  const url = String((item && item.url) || '');
  if (/黑猫/.test(site) || /blackcat|tousu\.sina/i.test(url)) return '黑猫投诉';
  for (const [re, label] of BOCHA_PLATFORM_RULES) {
    if (re.test(url) || re.test(site)) return label;
  }
  const host = hostOf(url);
  if (site && site.includes('.')) return site;
  return site || host || '网页';
}

export function companyKeyOf(name, city) {
  const n = String(name || '').replace(/\s+/g, '').trim();
  return `${n || '未知公司'}|${String(city || '').trim()}`;
}

// 名称命中判断用的词：全名 + 去括号 + 去常见后缀的字号
function companyTokens(name) {
  const full = String(name || '').replace(/\s+/g, '').replace(/[（(][^）)]*[）)]/g, '').trim();
  let core = full.replace(/(股份)?有限公司$|有限责任公司$|集团有限公司$|集团$|公司$/g, '');
  core = core.replace(/(科技|网络|信息|技术|智能|软件|数据|数字|文化|教育|咨询|服务)$/, '');
  const out = [full];
  if (core && core.length >= 2 && core !== full) out.push(core);
  const noCity = full.replace(/^[\u4e00-\u9fa5]{2,4}(省|市|区)/, '');
  if (noCity && noCity !== full && noCity.length >= 2) out.push(noCity);
  return [...new Set(out.filter(Boolean))];
}

export const REP_QUERY_TEMPLATES = [
  c => c,                      // 单独搜公司名
  c => `${c} 投诉`,
  c => `${c} 拖欠工资 欠薪`,
  c => `${c} 裁员`,
  c => `${c} 怎么样 值得去吗`,
  c => `${c} 避雷 坑`,
];

function parseJudgeJson(text) {
  let s = String(text || '').trim();
  s = s.replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try {
    const o = JSON.parse(s.slice(a, b + 1));
    if (!o || typeof o !== 'object') return null;
    return { items: Array.isArray(o.items) ? o.items : [] };
  } catch { return null; }
}

/**
 * 核查一家公司近 2 年的公开负面（博查 6 组关键词 + 名称命中过滤 + 模型判读）
 * 返回 { verdict:'negative'|'none'|'error', items:[{platform,date,dateKnown,title,snippet,url,reason}], note, queries, checkedAt, freshness, noName? }
 */
export async function checkCompanyReputation(name, city) {
  const co = String(name || '').replace(/\s+/g, ' ').trim();
  if (!co || /^(公司未显示|未知|—|-)$/.test(co)) {
    return { verdict: 'none', items: [], note: '公司名缺失，无法核查', checkedAt: Date.now(), queries: 0, noName: true };
  }
  const freshness = buildFreshnessRange();
  const queries = REP_QUERY_TEMPLATES.map(fn => fn(co));
  const raw = [];
  const seen = new Set();
  let searchErr = null;
  for (const q of queries) {
    try {
      const list = await bochaSearch(q, { freshness, count: 10, summary: true });
      for (const it of list) {
        if (!it.url || seen.has(it.url)) continue;
        seen.add(it.url);
        raw.push(it);
      }
    } catch (e) { searchErr = e; break; }
    await ENV.sleep(240);
  }
  if (searchErr && !raw.length) {
    return { verdict: 'error', items: [], note: String(searchErr.message || searchErr).slice(0, 80), checkedAt: Date.now(), queries: queries.length, freshness };
  }

  const toks = companyTokens(co).map(t => t.toLowerCase());
  const candidates = raw.filter(it => {
    const hay = (it.title + ' ' + it.snippet + ' ' + it.summary).toLowerCase();
    return toks.some(t => hay.includes(t));
  }).slice(0, 24);

  const base = { checkedAt: Date.now(), queries: queries.length, searched: raw.length, freshness };
  if (!candidates.length) {
    return { ...base, verdict: 'none', items: [], note: `近 2 年未检索到公开负面（信息有限，共查 ${queries.length} 组关键词）` };
  }

  const numbered = candidates.map((c, i) => `${i}. [${bochaPlatform(c)}${c.date ? ' ' + c.date : ''}] ${c.title.slice(0, 50)}｜${(c.summary || c.snippet).slice(0, 110)}`).join('\n');
  const sys = [
    '你是求职者本人的信息核查助手，帮他从搜索结果里挑出「这家公司的负面信息」。',
    '判定标准：',
    '1. 必须是关于这家公司本身的（同一主体、同一品牌）；只是提到同名关键词、行业新闻、别家公司的投诉，全部不算。',
    '2. 必须是负面：欠薪 / 拖欠工资、裁员 / 毁约、骗局 / 虚假宣传、加班严重 / 管理混乱、劳动纠纷、大量消费者投诉等；中性或正面内容不算。',
    '3. 只标出真正负面的条目；拿不准的宁可不标。',
    '只输出 JSON，不要解释：{"items":[{"i":0,"reason":"10 字内负面类型"}]}，没有就 {"items":[]}',
  ].join('\n');
  const usr = `公司：${co}${city ? '（' + city + '）' : ''}\n\n候选搜索结果：\n${numbered}\n\n挑出这家公司的负面条目，输出 JSON。`;

  let judged = null, lastErr = null;
  for (let attempt = 0; attempt < 2 && !judged; attempt++) {
    try {
      const r = await llmChat([
        { role: 'system', content: sys },
        { role: 'user', content: usr },
      ], { maxTokens: 400, noThink: true, temperature: 0.1, timeout: 45000 });
      judged = parseJudgeJson(r.content);
      if (!judged) lastErr = new Error('模型返回格式不对');
    } catch (e) { lastErr = e; }
  }
  if (!judged) {
    return { ...base, verdict: 'error', items: [], note: '模型判读失败：' + String((lastErr && lastErr.message) || '').slice(0, 50) };
  }
  const items = [];
  const used = new Set();
  for (const x of judged.items) {
    const i = Number(x && x.i);
    if (!Number.isInteger(i) || i < 0 || i >= candidates.length || used.has(i)) continue;
    used.add(i);
    const c = candidates[i];
    items.push({
      platform: bochaPlatform(c),
      date: c.date || '',
      dateKnown: !!c.date,
      title: c.title.slice(0, 80),
      snippet: (c.summary || c.snippet).slice(0, 160),
      url: c.url,
      reason: String((x && x.reason) || '负面').slice(0, 20),
    });
  }
  if (!items.length) {
    return { ...base, verdict: 'none', items: [], note: `近 2 年未检索到公开负面（信息有限，共查 ${queries.length} 组关键词，筛出候选 ${candidates.length} 条）` };
  }
  return { ...base, verdict: 'negative', items, note: `近 2 年检索到 ${items.length} 条公开负面（共查 ${queries.length} 组关键词）` };
}

// 试运行：只生成不发送，用来验证「AI 是否认识你」
export async function agentTryReply(text) {
  const msg = String(text || '').trim();
  if (!msg) return { ok: false, msg: '先输入一条 HR 可能发来的消息' };
  const cfg = cfgLoad();
  try {
    const reply = await composeReply({ message: msg, history: [] }, cfg);
    AI(`试生成回复：「${msg.slice(0, 30)}」→「${reply}」`);
    return { ok: true, reply };
  } catch (e) {
    AI('试生成失败：' + e.message);
    return { ok: false, msg: e.message };
  }
}

// ------------------------------------------------------------------ 去重 / 限频记录
function recordsLoad() {
  try {
    const raw = JSON.parse(readText(F.records(), '{}'));
    return {
      replied: (raw && raw.replied) || {},   // key -> 时间戳
      conv: (raw && raw.conv) || {},         // 会话名 -> [时间戳]
    };
  } catch { return { replied: {}, conv: {} }; }
}

function recordsSave(rec) {
  try {
    const keys = Object.keys(rec.replied || {});
    if (keys.length > 800) {
      keys.sort((a, b) => rec.replied[a] - rec.replied[b]);
      for (const k of keys.slice(0, keys.length - 800)) delete rec.replied[k];
    }
    const now = Date.now();
    for (const name of Object.keys(rec.conv || {})) {
      rec.conv[name] = (rec.conv[name] || []).filter(t => now - t < 6 * 3600 * 1000).slice(-30);
    }
    ensureDir(agDir());
    fs.writeFileSync(F.records(), JSON.stringify(rec, null, 2), 'utf8');
  } catch {}
}

function repliedBefore(key) { return !!recordsLoad().replied[key]; }

function seenRecently(key, ms) {
  const t = Number(recordsLoad().replied[key] || 0);
  return !!t && Date.now() - t < ms;
}

// 只记「这条已处理」用于去重，不计入单会话每小时发送配额
function markSeen(key) {
  const rec = recordsLoad();
  rec.replied[key] = Date.now();
  recordsSave(rec);
}

// 真正发出去一条消息才调用：既去重，也计入限频
function markReplied(name, key) {
  const rec = recordsLoad();
  rec.replied[key] = Date.now();
  rec.conv[name] = (rec.conv[name] || []).concat(Date.now());
  recordsSave(rec);
}

function hitHourlyCap(name, maxPerHour) {
  const rec = recordsLoad();
  const now = Date.now();
  const list = (rec.conv[name] || []).filter(t => now - t < 3600 * 1000);
  return list.length >= maxPerHour;
}

// ------------------------------------------------------------------ 待确认队列 / 对话学习
function pendingLoad() {
  try {
    const a = JSON.parse(readText(F.pending(), '[]'));
    return Array.isArray(a) ? a.filter(x => x && x.id) : [];
  } catch { return []; }
}
function pendingSave(list) {
  try { ensureDir(agDir()); fs.writeFileSync(F.pending(), JSON.stringify((list || []).slice(-60), null, 2), 'utf8'); } catch {}
}

export function agentPendingList() { return pendingLoad(); }

// 用户在界面里改好回复 → 发到对应 HR 的会话
export async function agentPendingSend(id, text) {
  const body = String(text == null ? '' : text).trim();
  if (!body) return { ok: false, msg: '回复内容不能为空' };
  const list = pendingLoad();
  const item = list.find(x => x && x.id === id);
  if (!item) return { ok: false, msg: '这条待确认已经不存在了（可能已处理）' };
  try {
    const cdp = await ensureCdp();
    for (let i = 0; i < 60 && WATCH.busy; i++) await ENV.sleep(500);   // 等当前这轮扫描跑完，避免抢会话
    WATCH.busy = true;
    try {
      await ensureChatTarget(cdp, true);
      const opened = await openConv(cdp, item.name, { preview: item.msg || '', time: '' });
      if (!opened.ok) return { ok: false, msg: `打开「${item.name}」的会话失败（${opened.why}）` };
      const conv = await waitConvReady(cdp, item.name);
      if (!conv) return { ok: false, msg: '会话打开了但消息没加载出来，稍后再试' };
      const sent = await sendByInput(cdp, body);
      if (!sent.ok) return { ok: false, msg: `发送失败（${sent.why}）` };
      const okSend = await confirmSent(cdp, body);
      if (!okSend) return { ok: false, msg: '点了发送但没确认到消息，请到 BOSS 里看一眼' };
      markReplied(item.name, item.key || `${item.name}|${String(item.msg || '').slice(0, 60)}`);
      pendingSave(pendingLoad().filter(x => x.id !== id));
      recordDialogue({ t: Date.now(), name: item.name, job: item.job || '', hr: item.msg || '', reply: body, custom: true });
      maybeLearnSoon();
      AI(`已按你的确认回复「${item.name}」：${body}`);
      return { ok: true, name: item.name };
    } finally { WATCH.busy = false; }
  } catch (e) {
    return { ok: false, msg: (e && e.message) || String(e) };
  }
}

// 「需要你确认」新版：本人只写回复思路 → AI 结合 HR 原话/上下文/知识库/语气经验卡生成具体回复 → 发送
export async function agentPendingReply(id, idea) {
  const gist = String(idea == null ? '' : idea).trim();
  if (!gist) return { ok: false, msg: '先写下你的回复思路（比如：这周可以，优先周三周四）' };
  const list = pendingLoad();
  const item = list.find(x => x && x.id === id);
  if (!item) return { ok: false, msg: '这条待确认已经不存在了（可能已处理）' };
  let cfg;
  try { cfg = cfgLoad(); } catch { cfg = {}; }
  try {
    const cdp = await ensureCdp();
    for (let i = 0; i < 60 && WATCH.busy; i++) await ENV.sleep(500);   // 等当前这轮扫描跑完，避免抢会话
    WATCH.busy = true;
    try {
      await ensureChatTarget(cdp, true);
      const opened = await openConv(cdp, item.name, { preview: item.msg || '', time: '' });
      if (!opened.ok) return { ok: false, msg: `打开「${item.name}」的会话失败（${opened.why}）` };
      const conv = await waitConvReady(cdp, item.name);
      if (!conv) return { ok: false, msg: '会话打开了但消息没加载出来，稍后再试' };
      let body = '';
      try {
        body = await composeReplyFromIdea({
          message: item.msg || '', history: conv.msgs || [], job: conv.job || item.job || '',
          question: item.question || '', idea: gist,
        }, cfg);
      } catch (e) {
        return { ok: false, msg: '生成回复失败：' + ((e && e.message) || String(e)) };
      }
      AI(`按你的思路生成回复（${item.name}）：${body}`);
      const sent = await sendByInput(cdp, body);
      if (!sent.ok) return { ok: false, msg: `发送失败（${sent.why}）`, text: body };
      const okSend = await confirmSent(cdp, body);
      if (!okSend) return { ok: false, msg: '点了发送但没确认到消息，请到 BOSS 里看一眼', text: body };
      markReplied(item.name, item.key || `${item.name}|${String(item.msg || '').slice(0, 60)}`);
      pendingSave(pendingLoad().filter(x => x.id !== id));
      recordDialogue({ t: Date.now(), name: item.name, job: item.job || '', hr: item.msg || '', reply: body, custom: true });
      maybeLearnSoon();
      AI(`已按你的思路回复「${item.name}」：${body}`);
      return { ok: true, name: item.name, text: body };
    } finally { WATCH.busy = false; }
  } catch (e) {
    return { ok: false, msg: (e && e.message) || String(e) };
  }
}

export function agentPendingDismiss(id) {
  const list = pendingLoad();
  const item = list.find(x => x && x.id === id);
  if (!item) return { ok: true, removed: 0 };
  pendingSave(list.filter(x => x.id !== id));
  try { if (item.key) markSeen(item.key); } catch {}
  return { ok: true, removed: 1 };
}

function learnMetaLoad() { try { return JSON.parse(readText(F.learnMeta(), '{}')) || {}; } catch { return {}; } }
function learnMetaSave(m) { try { ensureDir(agDir()); fs.writeFileSync(F.learnMeta(), JSON.stringify(m || {}, null, 2), 'utf8'); } catch {} }
function dialoguesLoad() { try { const a = JSON.parse(readText(F.dialogues(), '[]')); return Array.isArray(a) ? a : []; } catch { return []; } }
function dialoguesSave(list) {
  try { ensureDir(agDir()); fs.writeFileSync(F.dialogues(), JSON.stringify((list || []).slice(-150), null, 2), 'utf8'); } catch {}
}
const LEARNING = { running: false };

function recordDialogue(d) {
  if (!d || !d.reply) return;
  const list = dialoguesLoad();
  list.push({
    t: d.t || Date.now(), name: String(d.name || '').slice(0, 20), job: String(d.job || '').slice(0, 60),
    hr: String(d.hr || '').slice(0, 300), reply: String(d.reply || '').slice(0, 400), custom: !!d.custom,
  });
  dialoguesSave(list);
}

function cleanLearned(t) {
  let s = String(t || '').trim();
  s = s.replace(/^```[\s\S]*?\n/, '').replace(/```$/, '').trim();
  if (s.length > 1800) {
    const cut = s.slice(0, 1800);
    const i = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('。'));
    s = i > 300 ? cut.slice(0, i + 1) : cut;
  }
  return s;
}

async function summarizeDialogues(fresh, all, oldNote) {
  const cfg = cfgLoad();
  if (!cfg.apiKey) return { ok: false, msg: '先填 DeepSeek API Key' };
  const samples = (fresh.length ? fresh : all.slice(-12)).slice(-15)
    .map((d, i) => `${i + 1}. ${d.job ? '岗位：' + d.job + '；' : ''}HR：${d.hr}\n   ${d.custom ? '我（本人确认/改写过）' : '我'}：${d.reply}`).join('\n');
  if (!samples.trim()) return { ok: false, msg: '还没有积累到聊天记录' };
  const sys = [
    '你是求职者本人的表达教练。下面是他本人在 BOSS 直聘上和不同 HR 的真实聊天片段（HR 说的话 + 我方回复；标注「本人确认/改写过」的是本人亲手定的）。',
    '请把可复用的经验合并更新到一份简洁的「对话经验卡」，供之后的自动回复参考，让它更像本人、更贴 HR 的问法。',
    '规则：',
    '1. 只保留通用经验：不要写具体 HR 姓名、公司名、联系方式；',
    '2. 固定四节输出（用 ## 开头的小标题）：',
    '   ## 我的口吻（句子长短、常用词、怎么接话）',
    '   ## 高频问题怎么答（面试、到岗、薪资、经历、条件类）',
    '   ## 要避免的 AI 腔',
    '   ## 本人已确认的口径（只写本人明确确认过的，如到岗时间、实习时长、底线）',
    '3. 保留旧经验卡里仍然有效的内容并合并重复，总长 300~700 字，短句、直接，不要客套；',
    '4. 新样本和旧卡都不支持的不要编；只输出经验卡正文，不要解释。',
    oldNote ? '\n【旧经验卡】\n' + oldNote : '',
  ].join('\n');
  const r = await llmChat([
    { role: 'system', content: sys },
    { role: 'user', content: '【新增聊天记录】\n' + samples + '\n\n请输出更新后的完整经验卡。' },
  ], { maxTokens: 900, noThink: true, temperature: 0.3, timeout: 60000 });
  const text = cleanLearned(r && r.content);
  if (!text) throw new Error('模型没有返回可用的经验总结');
  return { ok: true, text };
}

// 从聊天样本里自动总结经验卡（增量：只喂上次之后的新样本 + 旧卡）
export async function agentLearnNow(force = false) {
  if (LEARNING.running) return { ok: false, msg: '正在总结中，稍等几秒' };
  LEARNING.running = true;
  try {
    const all = dialoguesLoad();
    const meta = learnMetaLoad();
    const idx = Math.max(0, Math.min(Number(meta.index) || 0, all.length));
    const fresh = all.slice(idx);
    if (!fresh.length && !force) {
      return { ok: true, updated: false, count: all.length, text: readText(F.learned(), ''), msg: '还没有新的聊天记录需要总结' };
    }
    const old = readText(F.learned(), '').trim();
    const res = await summarizeDialogues(fresh, all, old);
    if (!res.ok) return { ...res, count: all.length, text: old };
    ensureDir(agDir());
    fs.writeFileSync(F.learned(), res.text, 'utf8');
    learnMetaSave({ index: all.length, count: all.length, at: Date.now() });
    AI(`对话学习：${fresh.length ? `从 ${fresh.length} 段新对话` : '重新总结最近对话'}更新了回复经验（累计 ${all.length} 段）`);
    // 顺带从同一批对话里提炼长期记忆（事实/偏好/已确认口径）
    try {
      const mr = await summarizeMemories(fresh, all);
      if (mr && mr.added) AI(`长期记忆：从对话新增 ${mr.added} 条`);
    } catch {}
    return { ok: true, updated: true, count: all.length, at: Date.now(), text: res.text, memory: memoryLoad() };
  } catch (e) {
    AI('对话学习失败：' + ((e && e.message) || e));
    return { ok: false, msg: (e && e.message) || String(e) };
  } finally {
    LEARNING.running = false;
  }
}

function maybeLearnSoon() {
  if (LEARNING.running) return;
  const all = dialoguesLoad();
  const meta = learnMetaLoad();
  const fresh = all.length - Math.max(0, Math.min(Number(meta.index) || 0, all.length));
  if (fresh < 5) return;
  agentLearnNow(false).catch(() => {});
}

// ------------------------------------------------------------------ 长期记忆 + 回复纠正
function memoryLoad() {
  try {
    const j = JSON.parse(readText(F.memory(), '{}'));
    const items = Array.isArray(j) ? j : (j && Array.isArray(j.items) ? j.items : []);
    return items.filter(x => x && x.id && x.text);
  } catch { return []; }
}
function memorySave(items) {
  try { ensureDir(agDir()); fs.writeFileSync(F.memory(), JSON.stringify({ items: (items || []).slice(-80) }, null, 2), 'utf8'); } catch {}
}
function memoryAdd(text, kind = 'fact', src = 'manual') {
  const t = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!t) return null;
  const list = memoryLoad();
  const dup = list.find(x => x.text === t || (x.text.length >= 8 && t.length >= 8 && (x.text.includes(t) || t.includes(x.text))));
  if (dup) return dup;
  const item = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), text: t, kind: String(kind || 'fact').slice(0, 12), src: String(src || '').slice(0, 12), at: Date.now() };
  list.push(item);
  memorySave(list);
  return item;
}
function memoryRemove(id) {
  const list = memoryLoad();
  const next = list.filter(x => x.id !== id);
  memorySave(next);
  return next.length !== list.length;
}

function correctionsLoad() {
  try {
    const j = JSON.parse(readText(F.corrections(), '{}'));
    const items = Array.isArray(j) ? j : (j && Array.isArray(j.items) ? j.items : []);
    return items.filter(x => x && x.id && x.right);
  } catch { return []; }
}
function correctionsSave(items) {
  try { ensureDir(agDir()); fs.writeFileSync(F.corrections(), JSON.stringify({ items: (items || []).slice(-40) }, null, 2), 'utf8'); } catch {}
}

// 从聊天片段里提炼「以后也能复用的事实/偏好/条件/红线」，写入长期记忆（去重）
async function summarizeMemories(fresh, all) {
  const cfg = cfgLoad();
  if (!cfg.apiKey) return { ok: false, added: 0 };
  const samples = (fresh.length ? fresh : all.slice(-15)).slice(-20)
    .map((d, i) => `${i + 1}. ${d.job ? '岗位：' + d.job + '；' : ''}HR：${String(d.hr || '').slice(0, 160)}\n   ${d.custom ? '我（本人确认/改写过）' : '我'}：${String(d.reply || '').slice(0, 160)}`).join('\n');
  if (!samples.trim()) return { ok: true, added: 0 };
  const old = memoryLoad();
  const sys = [
    '你是求职者本人的记忆整理助手。下面是他本人在 BOSS 直聘上和 HR 的聊天片段（HR 的话 + 我方回复；标注「本人确认/改写过」的是本人亲手定的）。',
    '请从中提炼「以后回复其他 HR 时也能复用的事实、偏好、条件、红线、已确认口径」，写入长期记忆。',
    '规则：',
    '1. 只提取本人明确表达过的事实/偏好/条件（如：能接受三班倒和夜班、可接受深圳坐班、到岗时间、实习时长、期望城市、不考虑纯销售等），不要提取 HR 的公司信息；',
    '2. 一条一句话，尽量短（≤40 字），不要写 HR 姓名；',
    '3. 只输出 JSON 字符串数组，没有可新增的返回 []，不要解释、不要 Markdown；',
    '4. 不要重复已有记忆，也不要把同一件事换个说法重复写。',
    '已有记忆：\n' + (old.map(x => '- ' + x.text).join('\n') || '（无）'),
  ].join('\n');
  const r = await llmChat([
    { role: 'system', content: sys },
    { role: 'user', content: '【聊天片段】\n' + samples + '\n\n输出 JSON 数组。' },
  ], { maxTokens: 500, noThink: true, temperature: 0.2, timeout: 60000 });
  let raw = String((r && r.content) || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = raw.indexOf('['), b = raw.lastIndexOf(']');
  let arr = [];
  if (a >= 0 && b > a) { try { arr = JSON.parse(raw.slice(a, b + 1)); } catch {} }
  let added = 0;
  for (const t of (Array.isArray(arr) ? arr : [])) {
    const s = String(t || '').replace(/\s+/g, ' ').trim();
    if (s.length < 4 || s.length > 100) continue;
    const before = memoryLoad().length;
    memoryAdd(s, 'learned', 'dialogue');
    if (memoryLoad().length > before) added++;
  }
  return { ok: true, added };
}

export function agentMemoryList() { return memoryLoad(); }
export function agentMemoryAdd(text) {
  const t = String(text == null ? '' : text).trim();
  if (!t) return { ok: false, msg: '记忆内容不能为空' };
  const it = memoryAdd(t, 'manual', 'manual');
  if (!it) return { ok: false, msg: '内容不能为空' };
  return { ok: true, item: it, items: memoryLoad() };
}
export function agentMemoryDel(id) {
  const before = memoryLoad().length;
  memoryRemove(String(id || ''));
  const items = memoryLoad();
  return { ok: true, removed: before - items.length, items };
}

// 最近自动回复（供「纠正」入口展示）
export function agentRecentReplies(limit = 15) {
  const all = dialoguesLoad();
  const n = Math.max(1, Math.min(Number(limit) || 15, 40));
  return all.slice(-n).reverse().map(x => ({ t: x.t, name: x.name, job: x.job, hr: x.hr, reply: x.reply, custom: !!x.custom }));
}

// 用户纠正某条回复：记入「纠正记录」+ 长期记忆；可选把更正后的回复补发给 HR
export async function agentCorrectReply(input) {
  const o = input || {};
  const right = String(o.right == null ? '' : o.right).trim();
  if (!right) return { ok: false, msg: '先写正确的回复' };
  const rec = {
    id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5),
    at: Date.now(),
    name: String(o.name || '').slice(0, 20),
    job: String(o.job || '').slice(0, 80),
    hr: String(o.hr || '').slice(0, 200),
    wrong: String(o.wrong || '').slice(0, 300),
    right: right.slice(0, 300),
    note: String(o.note || '').slice(0, 120),
    resent: false,
  };
  const list = correctionsLoad();
  list.push(rec);
  correctionsSave(list);
  memoryAdd(rec.note ? `${rec.right}（${rec.note}）` : rec.right, 'correction', 'correct');
  AI(`已记住纠正（${rec.name || 'HR'}）：${rec.right.slice(0, 60)}`);

  let resent = false, resentMsg = '';
  if (o.resend && rec.name) {
    try {
      const cdp = await ensureCdp();
      for (let i = 0; i < 60 && WATCH.busy; i++) await ENV.sleep(500);
      WATCH.busy = true;
      try {
        await ensureChatTarget(cdp, true);
        const opened = await openConv(cdp, rec.name, { preview: rec.hr || '', time: '' });
        if (!opened.ok) resentMsg = `打开「${rec.name}」的会话失败（${opened.why}）`;
        else {
          const conv = await waitConvReady(cdp, rec.name);
          if (!conv) resentMsg = '会话打开了但消息没加载出来';
          else {
            const sent = await sendByInput(cdp, rec.right);
            if (!sent.ok) resentMsg = `发送失败（${sent.why}）`;
            else {
              const okSend = await confirmSent(cdp, rec.right);
              if (!okSend) resentMsg = '点了发送但没确认到消息，请到 BOSS 里看一眼';
              else {
                resent = true;
                rec.resent = true; rec.resentAt = Date.now();
                correctionsSave(correctionsLoad().map(x => x.id === rec.id ? rec : x));
                recordDialogue({ t: Date.now(), name: rec.name, job: rec.job || '', hr: rec.hr || '', reply: rec.right, custom: true });
                AI(`已把更正后的回复发给「${rec.name}」：${rec.right}`);
              }
            }
          }
        }
      } finally { WATCH.busy = false; }
    } catch (e) { resentMsg = (e && e.message) || String(e); }
  }
  return { ok: true, id: rec.id, resent, resentMsg, corrections: correctionsLoad(), memory: memoryLoad() };
}

// ------------------------------------------------------------------ 页面脚本
const PAGE_HELPERS = `
  const clean=s=>(s||'').replace(/\\s+/g,' ').trim();
  const vis=e=>{ if(!e||!e.getBoundingClientRect) return false; const r=e.getBoundingClientRect(); const st=getComputedStyle(e);
    return r.width>2 && r.height>2 && st.display!=='none' && st.visibility!=='hidden' && Number(st.opacity)!==0; };
  // 真正可点的元素：不仅要有尺寸，还必须在视口内、且没有被 disabled。
  // 之前只判尺寸，历史消息里滚出屏幕的「同意」也会被当成可点，坐标是负数 → 点到别处 → STILL_ASKING。
  const inView=e=>{ if(!e||!e.getBoundingClientRect) return false; const r=e.getBoundingClientRect();
    return r.bottom>2 && r.top<innerHeight-2 && r.right>2 && r.left<innerWidth-2; };
  const clickable=e=>vis(e) && inView(e) && !e.disabled
    && !/\\bdisabled\\b/.test(String(e.className||'')) && e.getAttribute('aria-disabled')!=='true';
`;

// 扫描会话列表：只取「有未读数字」的会话
// 真实结构：div.user-list > div.user-list-content(滚动容器) > ul[role=group] > li[role=listitem]
// 列表是虚拟滚动（ul 用 padding 撑高），所以每轮都要重新取节点，不能缓存 li。
const SCAN_JS = `(()=>{${PAGE_HELPERS}
  const out={url:location.href, convs:[], diag:{}};
  // 「全部 / 未读 / 新招呼」筛选页签：除「全部」外，列表项往往不再渲染数字角标。
  // 用户截图停在「新招呼」页签，只看角标会以为全是已读 → 一条都不处理。
  let listRoot=document.querySelector('.user-list')||document.body;
  // 「全部/未读/新招呼」页签通常在列表上方的 header 里，往上扩一层才找得到
  if(listRoot.parentElement && listRoot.parentElement!==document.body) listRoot=listRoot.parentElement;
  const NO_BADGE_TABS=['未读','新招呼','新收藏','沟通中','仅沟通'];
  // 页签文字可能带数量，如「未读(1)」：去掉尾部括号数字再比对，否则认不出这个页签
  const tabBase=t=>clean(t).replace(/[（(]\\s*\\d+\\+?\\s*[）)]\\s*$/,'').trim();
  // 选中态：class / aria-selected / 加粗 / 品牌青 / 底部下划线，任一命中即可
  const tabSelected=el=>{
    let n=el;
    for(let i=0;i<4&&n;i++,n=n.parentElement){
      const cls=String(n.className||'');
      if(/(^|[-_])(active|selected|current|cur|on)([-_]|$)/i.test(cls)) return true;
      if(n.getAttribute&&n.getAttribute('aria-selected')==='true') return true;
    }
    const st=getComputedStyle(el);
    if(Number(st.fontWeight)>=600) return true;
    const m=(st.color||'').match(/rgba?\\(\\s*(\\d+),\\s*(\\d+),\\s*(\\d+)/);
    if(m){ const r=+m[1],g=+m[2],b=+m[3]; if(g>120&&b>120&&r<110) return true; }
    const pe=el.parentElement, ps=pe?getComputedStyle(pe):null;
    if(ps && pe && pe.children.length<=1){
      const bw=parseFloat(ps.borderBottomWidth||'0');
      const bc=String(ps.borderBottomColor||'');
      if(bw>=1 && bc && !/transparent|rgba?\\(\\s*0,\\s*0,\\s*0,\\s*0\\)/.test(bc)) return true;
    }
    return false;
  };
  // 主路径：从页签栏 .label-list li 直接读（带数字的「未读(1)」也能认出；顺手拿红点角标与坐标）
  // 「新招呼」页签的角标是红点而不是数字：说明有 HR 主动打招呼没被点开，但这类会话在「全部」列表里
  // 行内没有未读角标 → 只扫列表项会永远漏掉，所以把页签红点/坐标也交给外层处理。
  let tabs=[];
  for(const li of [...document.querySelectorAll('.label-list li')]){
    if(!vis(li)) continue;
    const name=tabBase(li.innerText);
    if(!name) continue;
    const r=li.getBoundingClientRect();
    const badge=li.querySelector('.badge');
    const cls=String(li.className||'');
    tabs.push({
      name,
      selected:/(^|[-_])(selected|active|current|cur|on)([-_]|$)/i.test(cls) || li.getAttribute('aria-selected')==='true',
      alert:!!(badge && vis(badge)),
      at:{x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2)},
    });
  }
  // 兜底：老写法从叶子文字里找页签（页签栏结构变了时还能用）
  if(!tabs.length){
    const tabCands=[];
    for(let n=listRoot,depth=0;n&&depth<4&&!tabCands.length;n=n.parentElement,depth++){
      const leaf=[...n.querySelectorAll('span,div,a,li,b,em')].filter(e=>e.children.length===0);
      for(const e of leaf){
        const nm=tabBase(e.innerText);
        if(!NO_BADGE_TABS.includes(nm) && nm!=='全部') continue;
        if(e.closest && e.closest('li[role="listitem"]')) continue;
        tabCands.push({ name:nm, selected:tabSelected(e) });
      }
    }
    tabs=tabCands;
  }
  out.diag.tabs=tabs;
  const curTab=tabs.find(t=>t.selected)||null;
  const tabName=curTab?curTab.name:'';
  const unreadTab=!!curTab && NO_BADGE_TABS.includes(curTab.name);
  out.diag.unreadTab=unreadTab;
  out.diag.tabName=tabName;
  out.diag.greetAlert=tabs.some(t=>t.name==='新招呼' && t.alert);
  out.diag.unreadAlert=tabs.some(t=>t.name==='未读' && t.alert);

  const unreadOf=(badge,dotted)=>{
    const n=/^\\d+\\+?$/.test(badge) ? (parseInt(badge,10)||1) : (badge?1:0);
    // 只渲染红点、不带数字时 innerText 是空的，但角标元素还在 —— 也算一条未读
    const m=dotted ? Math.max(1,n) : n;
    return unreadTab ? Math.max(1,m) : m;
  };
  const items=[...document.querySelectorAll('.user-list li[role="listitem"], ul[role="group"] li[role="listitem"], .user-list li')].filter(vis);
  out.diag.itemCount=items.length;
  const scroller=document.querySelector('.user-list-content')||document.querySelector('.user-list');
  out.diag.scrollTop=scroller?Math.round(scroller.scrollTop):-1;
  items.forEach((li,i)=>{
    // 列表项结构：.figure>img(+.notice-badge) / .text>span.time / .title-box>.name-box>.name-text / .last-msg>.last-msg-text
    const nameEl=li.querySelector('.name-text')||li.querySelector('.name-box')||li.querySelector('[class*="name"]');
    const msgEl=li.querySelector('.last-msg-text')||li.querySelector('.last-msg')||li.querySelector('.text');
    const badgeEl=li.querySelector('.notice-badge,[class*="unread"]');
    const timeEl=li.querySelector('.time');
    const avatarEl=li.querySelector('img');
    const badge=clean(badgeEl&&badgeEl.innerText);
    const dotted=!!badgeEl && vis(badgeEl);      // 只有红点没数字时，元素还在
    out.convs.push({
      i,
      name:clean(nameEl&&nameEl.innerText).slice(0,20),
      preview:clean(msgEl&&msgEl.innerText).slice(0,80),
      time:clean(timeEl&&timeEl.innerText).slice(0,20),
      avatar:avatarEl ? String(avatarEl.src||'').slice(0,300) : '',
      badge,
      unread: unreadOf(badge, dotted),
    });
  });
  out.diag.sampleItems=items.slice(0,2).map(li=>(li.outerHTML||'').slice(0,500));
  return JSON.stringify(out);
})()`;

// 批量发消息前抓「消息列表」：会话列表是虚拟滚动，必须边滚边收集并去重，
// 直到滚动到底且连续两轮没有新条目才停，不能用「固定滚几次」猜。
// 滚动循环放在 Node 侧驱动，页面脚本每次只做一次「同步收集 + 滚一屏」并立即返回。
// 原因：Chrome 窗口被遮挡时页面内 rAF 会被冻结、setTimeout 被压到 1 分钟一次，
// 在页面里 await 循环会直接把 CDP 调用挂死（实测 40s 超时），同步脚本则每次都秒回。
const BATCH_RESET_JS = `(()=>{${PAGE_HELPERS}
  const sc=document.querySelector('.user-list-content')||document.querySelector('.user-list');
  const seen=new Map();
  const collect=()=>{
    const lis=[...document.querySelectorAll('.user-list li[role="listitem"], ul[role="group"] li[role="listitem"], .user-list li')].filter(vis);
    for(const li of lis){
      const nameEl=li.querySelector('.name-text')||li.querySelector('.name-box')||li.querySelector('[class*="name"]');
      const msgEl=li.querySelector('.last-msg-text')||li.querySelector('.last-msg')||li.querySelector('.text');
      const badgeEl=li.querySelector('.notice-badge,[class*="unread"]');
      const timeEl=li.querySelector('.time');
      const avatarEl=li.querySelector('img');
      const name=clean(nameEl&&nameEl.innerText).slice(0,20);
      if(!name) continue;
      const avatar=avatarEl?String(avatarEl.src||'').slice(0,300):'';
      const key=name+'|'+avatar;
      if(seen.has(key)) continue;
      const badge=clean(badgeEl&&badgeEl.innerText);
      seen.set(key,{
        name,
        preview:clean(msgEl&&msgEl.innerText).slice(0,80),
        time:clean(timeEl&&timeEl.innerText).slice(0,20),
        avatar, badge,
        unread:/^\\d+\\+?$/.test(badge)?parseInt(badge,10)||1:(badge?'?':0),
      });
    }
    return seen.size;
  };
  window.__jdBatch={sc,seen,collect,steps:0};
  if(sc) sc.scrollTop=0;
  collect();
  return 'OK';
})()`;

const BATCH_STEP_JS = `(()=>{
  const b=window.__jdBatch;
  if(!b) return JSON.stringify({done:true,count:0});
  b.collect();
  const sc=b.sc;
  if(!sc) return JSON.stringify({done:true,count:b.seen.size});
  const before=sc.scrollTop;
  const max=Math.max(0,sc.scrollHeight-sc.clientHeight);
  sc.scrollTop=Math.min(max,before+Math.max(320,Math.round(sc.clientHeight*0.85)));
  b.steps++;
  const stable=(sc.scrollTop>=max-2)||(sc.scrollTop===before);
  return JSON.stringify({done:false,count:b.seen.size,stable,steps:b.steps,
    scrollTop:Math.round(sc.scrollTop),scrollHeight:Math.round(sc.scrollHeight)});
})()`;

const BATCH_RESULT_JS = `(()=>{
  const b=window.__jdBatch;
  if(!b) return JSON.stringify({url:location.href,convs:[],diag:{count:0}});
  b.collect();
  return JSON.stringify({url:location.href,convs:[...b.seen.values()],
    diag:{count:b.seen.size,steps:b.steps,scrollTop:b.sc?Math.round(b.sc.scrollTop):-1,scrollHeight:b.sc?Math.round(b.sc.scrollHeight):-1}});
})()`;

// 关键教训：BOSS 的会话项只认「真实鼠标事件」。用 JS 里 dispatchEvent(new MouseEvent)
// 或 el.click() 都是 isTrusted=false 的合成事件，看起来点成功（返回 OPENED），页面却完全不动，
// 于是日志一直刷「打开的是 X，不是 Y」。所以这里只负责「滚到可视区 + 量坐标」，
// 真正的点击交给 CDP Input.dispatchMouseEvent（真事件）。
const PREP_CONV_JS = (name, hint) => `(async()=>{${PAGE_HELPERS}
  const want=${JSON.stringify(name)};
  const hint=${JSON.stringify(hint || {})};
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  const listItems=()=>[...document.querySelectorAll('.user-list li[role="listitem"], ul[role="group"] li[role="listitem"], .user-list li')].filter(vis);
  const nameOf=li=>{ const n=li.querySelector('.name-text')||li.querySelector('.name-box'); return clean(n&&n.innerText); };
  const norm=s=>String(s||'').replace(/\\s+/g,'');
  const find=()=>{
    const lis=listItems();
    let pool=lis.filter(li=>nameOf(li)===want);
    if(!pool.length) pool=lis.filter(li=>{ const s=nameOf(li); return s && (s.startsWith(want)||want.startsWith(s)); });
    if(!pool.length) return null;
    if(pool.length===1) return pool[0];
    // 同名会话（例如列表里有两个「李女士」）：用列表预览 / 时间对号，避免点错人导致真正未读的那条永远不回
    const pv=norm(clean(hint.preview)).replace(/^\\[[^\\]]{1,4}\\]/,'').slice(0,14);
    if(pv){
      const hit=pool.find(li=>norm(clean(li.innerText)).includes(pv));
      if(hit) return hit;
    }
    const tm=clean(hint.time).trim();
    if(tm){
      const hit=pool.find(li=>clean(((li.querySelector('.time')||{}).innerText))===tm);
      if(hit) return hit;
    }
    return pool[0];
  };
  let li=find();
  if(!li){
    // 名单是虚拟滚动，目标可能在可视窗口外面：先把列表滚回顶部再找
    const sc=document.querySelector('.user-list-content');
    if(sc){ sc.scrollTop=0; }
    await sleep(320);
    li=find();
  }
  if(!li) return JSON.stringify({ok:false,why:'NO_ITEM',count:listItems().length});
  li.scrollIntoView({block:'center'});
  await sleep(300);
  li=find();
  if(!li) return JSON.stringify({ok:false,why:'GONE_AFTER_SCROLL'});
  const box=e=>{ if(!e) return null; const r=e.getBoundingClientRect();
    if(!(r.width>2&&r.height>2)) return null; return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2),w:Math.round(r.width),h:Math.round(r.height)}; };
  const figure=li.querySelector('.figure')||li.querySelector('.figure img');
  const friend=li.querySelector('.friend-content')||li;
  const top=clean(((document.querySelector('.top-info-content .name-text')||{}).innerText));
  return JSON.stringify({
    ok:true,
    name:nameOf(li),
    preview:clean(((li.querySelector('.last-msg-text')||{}).innerText)).slice(0,80),
    top,
    avatar:box(figure),
    row:box(friend),
    li:box(li),
    badge:clean(((li.querySelector('.notice-badge')||{}).innerText)),
  });
})()`;

// 读当前打开的会话：消息在 .chat-message > .message-item，
// 角色看 class（item-friend=HR / item-myself=我），拿不到就看气泡左右位置。
const READ_CONV_JS = `(()=>{${PAGE_HELPERS}
  const pane=document.querySelector('.chat-conversation')||document.body;
  const paneRect=pane.getBoundingClientRect();
  const topEl=pane.querySelector('.top-info-content .name-text')||pane.querySelector('.top-info-content [class*="name"]');
  const topName=clean(topEl&&topEl.innerText).slice(0,40);
  const selEl=document.querySelector('.user-list .friend-content.selected .name-text')||document.querySelector('.user-list .friend-content.selected .name-box');
  const selectedName=clean(selEl&&selEl.innerText).slice(0,40);
  // 会话头部就是当前在聊的岗位：position-name / salary / city（公司名在 .base-info 的第二个 span）
  const jobEl=document.querySelector('.chat-position-content');
  const job={
    title:clean((document.querySelector('.chat-position-content .position-name')||{}).innerText).slice(0,60),
    salary:clean((document.querySelector('.chat-position-content .salary')||{}).innerText).slice(0,30),
    city:clean((document.querySelector('.chat-position-content .city')||{}).innerText).slice(0,20),
    // 公司名在 .base-info 里排第 2 个（第 1 个是 HR 姓名，最后是「招聘HR」这类职位）
    // 注意：clean() 已经把空白塌成单个空格，这里直接按空格切，别再写正则（模板字符串会把 \s 吃掉）
    company:(()=>{ const t=clean(((document.querySelector('.top-info-content .base-info')||{}).innerText)||'');
      const parts=t.split(' ').filter(Boolean); return (parts[1]||'').slice(0,40); })(),
    raw:clean(jobEl&&jobEl.innerText).replace(/查看职位\s*$/,'').slice(0,120),
  };

  let box=document.querySelector('.chat-message')||document.querySelector('.chat-record .chat-message');
  if(!box){ for(const s of ['.chat-message-list','[class*="message-list"]','[class*="message-container"]']){ const el=document.querySelector(s); if(el){ box=el; break; } } }

  const msgs=[];
  const cards=[];
  if(box){
    // 消息区也是滚动容器：先滚到底，保证「最后一条」是最新的。
    // 滚到底同时也是 BOSS 回写「已读」的触发点：只改 scrollTop 有时不触发它的滚动监听，
    // 所以补发一个 scroll 事件，让当前会话里 HR 的新消息真的被标记已读。
    try{
      box.scrollTop=box.scrollHeight;
      box.dispatchEvent(new Event('scroll',{bubbles:true}));
      window.dispatchEvent(new Event('scroll'));
    }catch{}
    const items=[...box.querySelectorAll('.message-item, [class*="message-item"]')].filter(vis);
    for(const it of items.slice(-16)){
      const cls=String(it.className||'');
      const body=it.querySelector('.text-content')||it.querySelector('.message-text');
      const cardEl=it.querySelector('.message-card-wrap');
      const kind=body?'text':(it.querySelector('.message-emoji,.item-image')?'emoji':(cardEl?'card':(it.querySelector('.item-resume,.item-jobdesc')?'card':'other')));
      let text=clean(body&&body.innerText);
      if(!text && kind==='emoji') text='[表情]';
      if(!text && cardEl){
        const title=clean((cardEl.querySelector('.message-card-top-title,.message-card-top-text')||{}).innerText);
        const btns=[...cardEl.querySelectorAll('.card-btn')].map(b=>clean(b.innerText)).filter(Boolean);
        text='[卡片]'+title+(btns.length?'（'+btns.join('/')+'）':'');
        cards.push({ mid:String(it.getAttribute('data-mid')||''), title, btns, fromFriend:/item-friend|friend/i.test(cls) });
      }
      if(!text && kind==='card') text='[卡片消息]';
      if(!text) continue;                       // 只有时间的分隔行，跳过
      let role='';
      if(/item-myself|myself/i.test(cls)) role='me';
      else if(/item-friend|friend/i.test(cls)) role='them';
      else {
        const br=(body||it).getBoundingClientRect();
        role=(br.width && (br.left+br.width/2) > (paneRect.left+paneRect.width/2)) ? 'me' : 'them';
      }
      msgs.push({ role, text: text.slice(0,300), kind, cls: cls.slice(0,48), mid: String(it.getAttribute('data-mid')||'') });
    }
  }
  const inputs=[...document.querySelectorAll('#chat-input,.chat-input,[contenteditable="true"],textarea')].filter(vis);
  const sendBtns=[...document.querySelectorAll('button,[role="button"],[class*="send"]')].filter(vis)
    .filter(b=>/^发送$/.test(clean(b.innerText))||/send/i.test(String(b.className||'')));

  // ---- 「同意接收附件简历」：HR 发来的卡片里有 同意/拒绝，底部操作条还有一组 btn-agree ----
  // 只认「最近 6 条内、HR 发出、之后我没再说话、按钮真的可点」的那一张。
  // BOSS 的历史卡片点过同意后按钮仍留在 DOM 里（class 变 card-btn disabled，坐标滚到屏幕外），
  // 以前会把它当成新请求反复点 → 点空 → STILL_ASKING，还把本轮普通回复一起吞掉。
  const RESUME_RE=/附件简历|发一份简历|简历过来|发送简历|发一下简历|接受简历/;
  const box2=e=>{ if(!clickable(e)) return null; const r=e.getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}; };
  const items=box?[...box.querySelectorAll('.message-item')].filter(vis):[];
  const cardAgree=[];
  const cardSkipped={mine:0,old:0,answered:0,unusable:0};
  // 「这个请求已经处理过」的唯一证据，是我方之后真的把简历发出去了。
  // 以前用「后面有没有我方消息」判断，结果 HR 发来同意请求、我先回了一句文字，
  // 卡片就被当成已处理 —— 简历永远发不出去（用户截图里的场景）：
  //   我想要一份您的附件简历，您是否同意 / 好的了解… / 之后再也不发简历。
  const sentResumeAfter=idx=>items.slice(idx+1).some(x=>{
    if(!/item-myself/.test(String(x.className||''))) return false;
    return !!x.querySelector('.item-resume,.resume-card,[class*="item-resume"],[class*="resume-card"]');
  });
  for(const c of [...box.querySelectorAll('.message-card-wrap')].filter(vis)){
    const title=clean((c.querySelector('.message-card-top-title,.message-card-top-text')||{}).innerText);
    if(!RESUME_RE.test(title)) continue;
    const host=c.closest('.message-item');
    if(!host) continue;
    const cls=String(host.className||'');
    if(/item-myself/.test(cls)){ cardSkipped.mine++; continue; }
    if(!/item-friend/.test(cls)) continue;
    const idx=items.indexOf(host);
    if(idx<0 || idx < items.length-6){ cardSkipped.old++; continue; }
    if(sentResumeAfter(idx)){ cardSkipped.answered++; continue; }
    const btn=[...c.querySelectorAll('.card-btn')].find(b=>/^同意$/.test(clean(b.innerText)));
    if(!btn) continue;
    const at=box2(btn);
    if(!at){ cardSkipped.unusable++; continue; }
    cardAgree.push({ mid:String(host.getAttribute('data-mid')||''), title, at });
  }
  // 底部操作条（拒绝 / 同意）的 class 随 BOSS 版本变过，只认 .op .btn-agree 会漏。
  // 改为：视口下半部、和「拒绝」同一行、不在卡片里的「同意」按钮。
  const scope=document.querySelector('.chat-conversation')||document.body;
  const btns=[...scope.querySelectorAll('button,[role="button"],a,.btn,[class*="btn"]')];
  const refuseEls=btns.filter(e=>clean(e.innerText)==='拒绝' && vis(e));
  const barAgree=[];
  const seenAt=new Set();
  for(const e of btns){
    if(clean(e.innerText)!=='同意' || !clickable(e)) continue;
    if(e.closest('.message-card-wrap')) continue;
    const r=e.getBoundingClientRect();
    if(r.top < innerHeight*0.45) continue;
    const sameRow=refuseEls.some(x=>{ const q=x.getBoundingClientRect();
      return Math.abs((q.top+q.height/2)-(r.top+r.height/2))<40 && Math.abs(q.left-r.left)<r.width*4; });
    if(!sameRow) continue;
    const at=box2(e);
    if(!at) continue;
    const k=at.x+','+at.y;
    if(seenAt.has(k)) continue;
    seenAt.add(k);
    barAgree.push(at);
  }
  const barRefuse=refuseEls.length;
  const hasResumeAsk = cardAgree.length>0 || (barAgree.length>0 && barRefuse>0);

  return JSON.stringify({
    url:location.href,
    topName,
    selectedName,
    job,
    msgs,
    cards,
    resumeAsk: hasResumeAsk ? { fromCard: cardAgree, bar: barAgree } : null,
    hasInput: inputs.length>0,
    hasSend: sendBtns.length>0,
    diag: {
      msgCount: msgs.length,
      msgTotal: box?box.querySelectorAll('.message-item, [class*="message-item"]').length:0,
      boxClass: box?String(box.className||''):'',
      inputClass: inputs[0]?String(inputs[0].className||'')+'|'+inputs[0].tagName:'',
      sendText: sendBtns[0]?clean(sendBtns[0].innerText)||String(sendBtns[0].className||''):'',
      cardCount: cardAgree.length,
      barAgreeCount: barAgree.length,
      barRefuse,
      cardSkipped,
    },
  });
})()`;

// 输入框 / 发送按钮的位置与状态（真实点击前先量坐标）
const INPUT_INFO_JS = `(()=>{${PAGE_HELPERS}
  const box=e=>{ if(!e) return null; const r=e.getBoundingClientRect();
    if(!(r.width>2&&r.height>2)) return null; return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}; };
  const cands=[...document.querySelectorAll('#chat-input,.chat-input,[contenteditable="true"],textarea')].filter(vis);
  const input=cands.find(e=>e.id==='chat-input'||/chat-input/.test(String(e.className||'')))||cands[0];
  const send=[...document.querySelectorAll('button.btn-sure-v2,button.btn-send,button,[role="button"]')].filter(vis)
    .find(b=>/^发送$/.test(clean(b.innerText)));
  return JSON.stringify({
    input: box(input),
    inputText: clean(input&&input.innerText).slice(0,200),
    focused: (document.activeElement && (document.activeElement.id || String(document.activeElement.className||''))) || '',
    // 焦点在输入框内部（contenteditable 里常落进子节点），清空旧草稿时用它判断
    inInput: !!(input && document.activeElement && (input === document.activeElement || input.contains(document.activeElement))),
    send: box(send),
    sendDisabled: send ? /disabled/.test(String(send.className||'')) : true,
  });
})()`;
// HR 直接打字说「发下简历」时，要用底部工具栏的「发简历」按钮（不是卡片里的「同意」）。
// 只读探测按钮坐标；真正点击交给 CDP 真鼠标事件。
const RESUME_BTN_JS = `(()=>{${PAGE_HELPERS}
  const btn=[...document.querySelectorAll('.chat-controls .toolbar-btn,.chat-controls .toolbar-btn-content,.chat-controls [class*="toolbar-btn"]')]
    .find(e=>clean(e.innerText)==='发简历' && clickable(e));
  if(!btn) return JSON.stringify({at:null});
  const r=btn.getBoundingClientRect();
  return JSON.stringify({at:{x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)},
    text:clean(btn.innerText),cls:String(btn.className||'')});
})()`;

// 点击「发简历」后可能出现二次确认弹窗，也可能直接插入附件简历系统消息。
// 返回最近的 12 条消息供调用方比对「有没有新增」，避免把历史里的旧简历消息误判成刚发送。
const RESUME_STATE_JS = `(()=>{${PAGE_HELPERS}
  const box=e=>{ if(!clickable(e)) return null; const r=e.getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)}; };
  const items=[...document.querySelectorAll('.chat-message .message-item')].map(it=>({
    mid:String(it.getAttribute('data-mid')||''), text:clean(it.innerText).slice(0,200), cls:String(it.className||'')
  })).slice(-12);
  const dialogs=[...document.querySelectorAll('[role="dialog"],.el-dialog,.boss-dialog,[class*="dialog"],[class*="modal"]')].filter(vis);
  // 只在弹窗内部找确认按钮。全局找会命中聊天输入框旁的「发送」，
  // 一旦把草稿直接发出去就是误发消息，比这次不发简历严重得多。
  const confirm=dialogs.length
    ? dialogs.flatMap(d=>[...d.querySelectorAll('button,[role="button"],.btn,.card-btn')]).filter(vis)
        .filter(b=>/^(确定|确认|发送|发简历|同意|继续发送|确定发送)$/.test(clean(b.innerText)))
        .map(b=>({text:clean(b.innerText),at:box(b)})).find(x=>x.at) || null
    : null;
  return JSON.stringify({items,confirm:confirm||null,
    modalText:dialogs.map(d=>clean(d.innerText).slice(0,120)).join(' | ').slice(0,300)});
})()`;

// 页面结构诊断：定位失败时用它抓真实 DOM，而不是靠猜
const DIAG_JS = `(()=>{${PAGE_HELPERS}
  const dump=(sel,n)=>{ try{ return [...document.querySelectorAll(sel)].filter(vis).slice(0,n).map(e=>({
    tag:e.tagName, cls:String(e.className||'').slice(0,90),
    text:clean(e.innerText).slice(0,80),
    childCount:e.querySelectorAll('*').length,
    box:{w:Math.round(e.getBoundingClientRect().width),h:Math.round(e.getBoundingClientRect().height)},
    html:(e.outerHTML||'').slice(0,600),
  })); }catch{ return []; } };
  return JSON.stringify({
    url: location.href,
    title: document.title,
    convTitle: (()=>{ const e=document.querySelector('.top-info-content .name-text'); return e?clean(e.innerText):''; })(),
    listCandidates: dump('ul.chat-user-list,[class*="chat-user-list"],[class*="user-list"],[class*="conversation"]',3),
    msgCandidates: dump('.chat-message,[class*="message-list"],[class*="chat-message"]',3),
    msgItems: dump('.chat-message .message-item',4),
    inputCandidates: dump('#chat-input,.chat-input,[contenteditable="true"],textarea',4),
    sendCandidates: dump('button,[role="button"]',12),
  }, null, 1);
})()`;

// ------------------------------------------------------------------ 值守
const CHAT_URL = 'https://www.zhipin.com/web/geek/chat';

const WATCH = {
  running: false,
  busy: false,
  timer: null,
  targetId: '',
  session: '',
  sessionFor: '',
  lastScan: 0,
  lastFront: 0,
  lastFrontTarget: '',
  lastError: '',
  lastJsError: '',
  caughtUp: false,
  // 当前打开着的会话（HR 直接在这个窗口继续说话时，左侧列表不会出现未读角标，
  // 只看 unread 会永远漏掉它）。fp = 消息区结构指纹，用来判断「有没有新消息进来」。
  active: { fp: '', name: '', at: 0, changed: false },
  greetNextAt: 0,   // 「新招呼」页签空扫后，到点前不再重复切页签
  // 停在「未读 / 新招呼」等筛选页签时，列表不显示角标，需要按全部未读处理
  unreadTab: null,
  tabKey: null,
  stats: { replied: 0, failed: 0, skipped: 0, agreed: 0 },
};

// 手动批量发消息：和值守互斥，避免两个流程同时抢浏览器、把消息发到错会话。
const BATCH = { running: false, stop: false };

// 点开过但没读到内容（页面还没渲染完/被虚拟列表挤掉）的会话。
// BOSS 一打开会话就会把未读标记清掉，不记住重试的话这条消息就永远丢了。
const PENDING = new Map();

async function ensureCdp() {
  if (!ENV.getCdp) throw new Error('内部错误：CDP 未注入');
  return await ENV.getCdp();
}

async function ensureChatTarget(cdp, forceFront = false) {
  const pages = await cdp.listPages();
  const hit = pages.find(p => (p.url || '').includes('/web/geek/chat'));
  let tid = '', changed = false;
  if (hit) tid = hit.targetId;
  else if (WATCH.targetId && pages.some(p => p.targetId === WATCH.targetId)) {
    // 之前那个标签页还在，但已经跳走了（比如点去看了职位详情）→ 拉回消息页
    tid = WATCH.targetId;
    changed = true;
    AI('把 BOSS 标签页切回消息页…');
    await cdp.send('Target.activateTarget', { targetId: tid }, null).catch(() => {});
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tid, flatten: true }, null);
    await cdp.send('Page.navigate', { url: CHAT_URL }, sessionId).catch(() => {});
    try { await cdp.send('Target.detachFromTarget', { sessionId }, null, 5000); } catch {}
    await ENV.sleep(4000);
  } else {
    AI('没找到 BOSS 消息页，新开一个聊天标签页…');
    const r = await cdp.send('Target.createTarget', { url: CHAT_URL }, null);
    tid = r.targetId;
    changed = true;
    await ENV.sleep(6000);
  }
  if (WATCH.targetId !== tid) { WATCH.session = ''; WATCH.sessionFor = ''; changed = true; }
  WATCH.targetId = tid;
  // 消息页必须在最前面：后台标签页会被浏览器降频，虚拟列表和未读角标根本不更新
  await frontChat(cdp, tid, forceFront || changed);
  return tid;
}

// 把 BOSS 消息页放到前台（真窗口可见，才有真实渲染和真实点击坐标）。
// 一轮 tick 里会发几十条指令，必须节流，否则会不停抢用户焦点。
async function frontChat(cdp, tid, force = false) {
  const now = Date.now();
  if (!force && WATCH.lastFrontTarget === tid && now - WATCH.lastFront < 20000) return;
  WATCH.lastFront = now;
  WATCH.lastFrontTarget = tid;
  try {
    await cdp.send('Target.activateTarget', { targetId: tid }, null);
  } catch {}
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tid, flatten: true }, null);
    await cdp.send('Page.bringToFront', {}, sessionId).catch(() => {});
    await unfreezePage(cdp, sessionId);
    await cdp.send('Target.detachFromTarget', { sessionId }, null, 5000).catch(() => {});
  } catch {}
}

// Chrome 窗口被别的程序盖住时，页面会被降频/冻结：rAF 停摆、setTimeout 被压到 1 分钟一次，
// 异步页面脚本会直接把 CDP 调用挂死。这两条 CDP 指令让页面自认为「可见且有焦点」。
async function unfreezePage(cdp, sessionId) {
  await cdp.send('Page.setWebLifecycleState', { state: 'active' }, sessionId).catch(() => {});
  await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }, sessionId).catch(() => {});
}

// 复用一个常驻会话：每轮扫描要发好几次指令，反复 attach/detach 又慢又容易和输入事件抢。
// 会话一旦建立就直接复用，不再每次都 listPages / 置前；只有 tick 开头会强制校验一次。
async function chatSession(cdp) {
  if (WATCH.session && WATCH.sessionFor && WATCH.sessionFor === WATCH.targetId) {
    return { tid: WATCH.targetId, sid: WATCH.session };
  }
  const tid = await ensureChatTarget(cdp, true);
  if (WATCH.session && WATCH.sessionFor === tid) return { tid, sid: WATCH.session };
  const { sessionId } = await cdp.send('Target.attachToTarget', { targetId: tid, flatten: true }, null);
  await unfreezePage(cdp, sessionId);
  WATCH.session = sessionId;
  WATCH.sessionFor = tid;
  return { tid, sid: sessionId };
}

function isSessionGone(msg) {
  return /Session with given id|Cannot find context|Target closed|No target with given id|Inspected target navigated/i.test(String(msg || ''));
}

async function evalInChat(cdp, expr, awaitPromise = false, timeout = 20000) {
  for (let attempt = 0; attempt < 2; attempt++) {
    let sid = '';
    try {
      ({ sid } = await chatSession(cdp));
      const r = await cdp.send('Runtime.evaluate', {
        expression: expr,
        returnByValue: true,
        awaitPromise,
        userGesture: true,
      }, sid, timeout);
      if (r.exceptionDetails) {
        const m = r.exceptionDetails.exception?.description || r.exceptionDetails.text || 'js error';
        WATCH.lastJsError = String(m).slice(0, 200);
        return undefined;
      }
      return r.result?.value;
    } catch (e) {
      if (isSessionGone(e.message) && attempt === 0) {
        WATCH.session = ''; WATCH.sessionFor = '';
        continue;
      }
      return undefined;
    }
  }
  return undefined;
}

// 真实鼠标点击（CDP Input）。JS 里 dispatch 的合成事件 isTrusted=false，
// BOSS 的会话切换 / 同意按钮 / 发送按钮都只认这种真事件。
async function mouseClick(cdp, pt) {
  const { sid } = await chatSession(cdp);
  const x = Math.round(pt.x), y = Math.round(pt.y);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }, sid, 8000);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, sid, 8000);
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, sid, 8000);
}

const KEYMAP = {
  a: { code: 'KeyA', vk: 65 },
  Enter: { code: 'Enter', vk: 13 },
  Backspace: { code: 'Backspace', vk: 8 },
  Delete: { code: 'Delete', vk: 46 },
};

async function pressKey(cdp, key, modifiers = 0) {
  const { sid } = await chatSession(cdp);
  const m = KEYMAP[key] || { code: key, vk: 0 };
  const base = { key, code: m.code, windowsVirtualKeyCode: m.vk, nativeVirtualKeyCode: m.vk, modifiers };
  const text = key === 'Enter' ? '\r' : undefined;
  await cdp.send('Input.dispatchKeyEvent', {
    type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...base,
    ...(text ? { text, unmodifiedText: text } : {}),
  }, sid, 8000);
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, sid, 8000);
}

function isBlacklisted(name, cfg) {
  const n = String(name || '');
  if (!n) return true;
  return (cfg.blacklist || []).some(b => b && n.includes(b));
}

// 只过滤系统/平台类的噪音。注意不要把「附件简历」写进来：
// HR 请求发简历的卡片预览就是「我想要一份您的附件简历，您是否同意」，写进来会把最该回的会话过滤掉。
// 只跳过「系统推送」这类非真人会话；判断依据是会话名，不看预览文本。
// 以前用「通知/活动/请先/系统」筛预览，把「系统集成工程师」「请先发一份简历」
// 「活动策划」这些 HR 真话一起拦掉了 → 用户反馈的「没检测到、不回复」。
const SYS_CONV_RE = /(系统|通知|BOSS直聘|智联招聘|猎聘)/;
// 对真人 HR 说的话，只拦真正的系统文案
const HR_SPAM_RE = /(验证码|系统消息|系统通知|简历已查看|已查看你的简历|无法投递|您已成功投递)/;

function randomInt(min, max) {
  const a = Math.max(0, Math.floor(min));
  const b = Math.max(a, Math.floor(max));
  return a + Math.floor(Math.random() * (b - a + 1));
}

async function readConv(cdp) {
  const raw = await evalInChat(cdp, READ_CONV_JS);
  try { return JSON.parse(raw || '{}'); } catch { return null; }
}

const nameMatch = (a, b) => {
  const x = String(a || '').trim(), y = String(b || '').trim();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
};

// 点开会话后消息区是异步渲染的（先出 loading 再出 .chat-message），
// 固定睡 1.4 秒会读到空列表 —— 所以在超时窗口内轮询到「名字对得上且有条目」为止。
async function waitConvReady(cdp, name, tries = 12) {
  let last = null;
  for (let i = 0; i < tries; i++) {
    const c = await readConv(cdp);
    if (c) {
      last = c;
      const who = String(c.selectedName || c.topName || '');
      const okName = !who || nameMatch(who, name);
      if (c.msgs && c.msgs.length && okName) return c;
    }
    await ENV.sleep(500);
  }
  return last;
}

// 点「对应的 HR 头像」切会话：真鼠标事件，头像 → 会话行 → 整行 三级兜底。
// 点完必须等标题真的变成目标名字才算成功，否则就是点空了
//（之前日志里刷屏的「打开的是 X，不是 Y」就是这么来的：合成事件返回 OPENED，页面一动不动）。
async function openConv(cdp, name, hint) {
  let why = 'NOT_SWITCHED';
  for (let round = 0; round < 2; round++) {
    const raw = await evalInChat(cdp, PREP_CONV_JS(name, hint), true);
    let p = null;
    try { p = JSON.parse(raw || 'null'); } catch {}
    if (!p || !p.ok) {
      why = (p && p.why) || 'NO_ITEM';
      if (why === 'NO_ITEM') break;
      continue;
    }
    if (p.top && nameMatch(p.top, name)) return { ok: true, already: true, who: p.top };
    const points = [p.avatar, p.row, p.li].filter(Boolean);
    const labels = ['avatar', 'row', 'li'];
    for (let i = 0; i < points.length; i++) {
      await mouseClick(cdp, points[i]);
      const who = await waitSwitch(cdp, name, 6);
      if (who) return { ok: true, who, by: labels[i] };
    }
    why = 'CLICK_NO_EFFECT';
    await ENV.sleep(400);
  }
  return { ok: false, why };
}

async function waitSwitch(cdp, name, tries = 6) {
  for (let i = 0; i < tries; i++) {
    const c = await readConv(cdp);
    if (c) {
      const who = String(c.selectedName || c.topName || '');
      if (who && nameMatch(who, name)) return who;
    }
    await ENV.sleep(400);
  }
  return '';
}

// 点「同意」接收附件简历：先点卡片里的同意，不行再点底部操作条的同意
async function agreeResume(cdp, ask) {
  const points = [];
  for (const c of (ask && ask.fromCard) || []) if (c.at) points.push({ at: c.at, by: 'card' });
  for (const at of (ask && ask.bar) || []) points.push({ at, by: 'bar' });
  for (const p of points) {
    await mouseClick(cdp, p.at);
    await ENV.sleep(1500);
    const after = await readConv(cdp);
    if (!after) return { ok: true, by: p.by, unconfirmed: true };
    if (!after.resumeAsk) return { ok: true, by: p.by };
  }
  return { ok: false, why: points.length ? 'STILL_ASKING' : 'NO_BUTTON' };
}

// 真键盘打字 + 真鼠标点发送。
// 之前用 execCommand / el.click() 都是合成事件：输入框看着有字、按钮点了却没反应。
// 判断输入框里的内容是不是「我们要发的那句话」。
// 关键点：页面读回来的 innerText 被 clean() 归一过空白——中文全角空格 U+3000 会变成半角，
// 直接 includes 会误判成「混入旧草稿」，导致批量发自定义消息时几乎条条失败。
// 所以比较前两边都去掉所有空白，只留实义字符。
export function draftDirty(typed, want) {
  const norm = s => String(s || '').replace(/[\s\u3000]+/g, '');
  const a = norm(typed);
  const b = norm(want);
  if (!b) return false;
  return a.length > b.length + 2 || !a.includes(b.slice(0, 10));
}

async function sendByInput(cdp, text) {
  const info = async () => {
    const raw = await evalInChat(cdp, INPUT_INFO_JS);
    try { return JSON.parse(raw || 'null'); } catch { return null; }
  };
  const focusInput = () => evalInChat(cdp, `(()=>{const i=document.querySelector('#chat-input,.chat-input,[contenteditable="true"]');
    if(!i) return false; i.focus(); try{const r=document.createRange(); r.selectNodeContents(i); r.collapse(false); const s=getSelection(); s.removeAllRanges(); s.addRange(r);}catch(e){} return true;})()`);
  let st = await info();
  if (!st || !st.input) return { ok: false, why: 'NO_INPUT' };
  await mouseClick(cdp, st.input);
  await ENV.sleep(220);
  st = await info();
  // 真鼠标点了但焦点没落进输入框（弹窗残影/页面切换中）：用 JS 聚焦兜底，否则后面 insertText 会打空
  if (!st || !st.inInput) {
    await focusInput().catch(() => {});
    await ENV.sleep(150);
    st = await info();
  }
  // 焦点确实落在输入框里，才敢用 Ctrl+A / Backspace 清残留草稿（真按键才和 Vue v-model 同步），
  // 否则不乱按键，避免把别处的选中内容删掉
  if (st && st.inputText && (st.inInput || /chat-input/.test(String(st.focused || '')))) {
    await pressKey(cdp, 'a', 2);
    await pressKey(cdp, 'Backspace');
    await ENV.sleep(150);
  }
  let typed = false;
  for (let attempt = 0; attempt < 2 && !typed; attempt++) {
    if (attempt > 0) { await focusInput().catch(() => {}); await ENV.sleep(150); }
    const { sid } = await chatSession(cdp);
    await cdp.send('Input.insertText', { text }, sid, 15000);
    await ENV.sleep(500);
    st = await info();
    typed = !!(st && st.inputText);
  }
  if (!typed) return { ok: false, why: 'TYPE_FAILED' };
  // 有旧草稿没清掉时，宁可不发，也别把「草稿+新内容」一起发出去。
  if (draftDirty(st.inputText, text)) {
    AI(`输入框里疑似混入了旧草稿，本条放弃发送：${st.inputText.slice(0, 30)}`);
    await pressKey(cdp, 'a', 2);
    await pressKey(cdp, 'Backspace');
    return { ok: false, why: 'DIRTY_INPUT' };
  }
  if (st.send && !st.sendDisabled) {
    await mouseClick(cdp, st.send);
    return { ok: true, why: 'CLICKED' };
  }
  await pressKey(cdp, 'Enter');
  await ENV.sleep(700);
  const st2 = await info();
  if (st2 && st2.inputText) return { ok: false, why: 'SEND_DISABLED' };
  return { ok: true, why: 'ENTER' };
}

// ------------------------------------------------------------------ 投递开场白发送
// 点「立即沟通」后 BOSS 会打开 /web/geek/chat。这里独立 attach 那个标签页发送，
// 不复用 chatSession：值守可能同时开着，共用 WATCH 的 target/session 会互相抢页面
// （值守有把标签拉回消息页的逻辑，会把正在投递的岗位页导航走）。
async function waitChatTarget(cdp, ms = 10000, knownIds = [], preferId = '') {
  const deadline = Date.now() + ms;
  for (;;) {
    const pages = await cdp.listPages().catch(() => []);
    const chats = (pages || []).filter(p => /\/web\/geek\/chat/.test(p.url || ''));
    // 投递时 BOSS 是在「当前标签内」跳到会话页的：优先认这一个，免得发到用户自己开着的会话
    if (preferId) {
      const self = chats.find(p => p.targetId === preferId);
      if (self) return { id: self.targetId, isNew: false };
    }
    // 再优先用「这次点击新开出来的」那个标签页
    const fresh = chats.find(p => !knownIds.includes(p.targetId));
    if (fresh) return { id: fresh.targetId, isNew: true };
    if (chats.length) return { id: chats[0].targetId, isNew: false };
    if (Date.now() > deadline) return { id: '', isNew: false };
    await ENV.sleep(700);
  }
}

export async function sendGreetingToChat(cdp, text, opts = {}) {
  const body = String(text || '').trim();
  if (!body) return { ok: false, why: 'EMPTY' };
  if (!cdp || typeof cdp.listPages !== 'function') return { ok: false, why: 'NO_CDP' };
  const knownIds = Array.isArray(opts.knownIds) ? opts.knownIds : [];
  const picked = await waitChatTarget(cdp, opts.waitMs || 10000, knownIds, opts.preferId || '');
  const tid = picked.id;
  if (!tid) return { ok: false, why: 'NO_CHAT_PAGE' };
  let sid = '';
  try {
    // 新开的聊天标签常是后台标签：后台标签不产生真实渲染帧，坐标点击会落空 → 先置前
    await cdp.send('Target.activateTarget', { targetId: tid }, null).catch(() => {});
    ({ sessionId: sid } = await cdp.send('Target.attachToTarget', { targetId: tid, flatten: true }, null));
    const call = (m, p, t = 15000) => cdp.send(m, p, sid, t);
    await call('Page.bringToFront', {}, 8000).catch(() => {});

    const info = async () => {
      const r = await call('Runtime.evaluate', { expression: INPUT_INFO_JS, returnByValue: true, userGesture: true });
      try { return JSON.parse((r && r.result && r.result.value) || 'null'); } catch { return null; }
    };
    // 真鼠标：BOSS 的发送按钮只认 trusted 事件
    const clickAt = async pt => {
      const x = Math.round(pt.x), y = Math.round(pt.y);
      await call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }, 8000);
      await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 }, 8000);
      await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 }, 8000);
    };
    const press = async (key, modifiers = 0) => {
      const m = KEYMAP[key] || { code: key, vk: 0 };
      const base = { key, code: m.code, windowsVirtualKeyCode: m.vk, nativeVirtualKeyCode: m.vk, modifiers };
      const isEnter = key === 'Enter';
      await call('Input.dispatchKeyEvent', {
        type: isEnter ? 'keyDown' : 'rawKeyDown', ...base,
        ...(isEnter ? { text: '\r', unmodifiedText: '\r' } : {}),
      }, 8000);
      await call('Input.dispatchKeyEvent', { type: 'keyUp', ...base }, 8000);
    };

    // 新标签首屏要等输入框挂上来，轮询而不是死等固定时长
    let st = null;
    for (let i = 0; i < 12; i++) {
      st = await info();
      if (st && st.input) break;
      await ENV.sleep(600);
    }
    if (!st || !st.input) return { ok: false, why: 'NO_INPUT' };

    await clickAt(st.input);
    await ENV.sleep(250);
    st = await info();
    // 输入框里通常留着 BOSS 的默认招呼草稿：不清掉会「默认招呼 + 我们这句」两条一起发出去
    if (st && st.inputText && (st.inInput || /chat-input/.test(String(st.focused || '')))) {
      await press('a', 2);
      await press('Backspace');
      await ENV.sleep(200);
    }
    await call('Input.insertText', { text: body }, 15000);
    await ENV.sleep(450);
    st = await info();
    if (!st || !st.inputText) return { ok: false, why: 'TYPE_FAILED' };
    // 有旧草稿没清干净时宁可不发，也别把两段拼在一起发出去
    if (draftDirty(st.inputText, body)) {
      await press('a', 2);
      await press('Backspace');
      return { ok: false, why: 'DIRTY_INPUT' };
    }

    // BOSS 的发送按钮是 Vue @click：实测真实鼠标事件打上去没反应，
    // 页面内 b.click() 才真的发出去，所以先走页面点击，再退坐标点击 / 回车
    const sendInPage = async () => {
      const raw = await call('Runtime.evaluate', {
        expression: `(()=>{const clean=s=>String(s||'').replace(/\\s+/g,' ').trim();
          const b=[...document.querySelectorAll('button.btn-sure-v2,button.btn-send,button')]
            .filter(x=>{const r=x.getBoundingClientRect();return r.width>2&&r.height>2;})
            .find(x=>clean(x.innerText)==='发送');
          if(!b) return 'NOBTN'; b.click(); return 'OK';})()`,
        returnByValue: true, userGesture: true,
      }, 10000).catch(() => null);
      return !!(raw && raw.result && raw.result.value === 'OK');
    };
    if (st.send && !st.sendDisabled) {
      if (!(await sendInPage())) await clickAt(st.send);
    } else {
      await press('Enter');
    }
    await ENV.sleep(1000);

    const head = body.slice(0, 8);
    let st2 = await info();
    // 还有一种可能：内容被当成草稿留着没发（页面点击被吞）。补一次回车，别重复点按钮导致发两遍
    if (st2 && st2.inputText) {
      await press('Enter');
      await ENV.sleep(800);
      st2 = await info();
    }
    if (st2 && st2.inputText && String(st2.inputText).includes(head)) return { ok: false, why: 'SEND_NOT_CONFIRMED' };
    return { ok: true, why: 'SENT' };
  } catch (e) {
    return { ok: false, why: 'ERR:' + String((e && e.message) || e).slice(0, 80) };
  } finally {
    if (sid) { try { await cdp.send('Target.detachFromTarget', { sessionId: sid }, null, 5000); } catch {} }
    // 每投一个岗位 BOSS 就新开一个聊天标签，不关掉会越堆越多、拖慢浏览器
    if (picked.isNew && opts.closeNew !== false) {
      try { await cdp.send('Target.closeTarget', { targetId: tid }, null, 5000); } catch {}
    }
  }
}

// 发送后必须回到会话里确认「真的有这条我发出的内容」。
// 只点按钮不确认就 markReplied，会把偶发的点击失败永久记成「已回复」，HR 那边却什么都没收到。
async function confirmSent(cdp, text, tries = 6) {
  const head = String(text || '').trim().slice(0, 6);
  if (!head) return false;
  for (let i = 0; i < tries; i++) {
    if (i) await ENV.sleep(700);
    const c = await readConv(cdp);
    const recent = ((c && c.msgs) || []).slice(-4);
    if (recent.some(m => m.role === 'me' && String(m.text || '').includes(head))) return true;
  }
  return false;
}

// HR 不用卡片、直接打字要简历时（如「发下简历」「方便发一份简历吗」「简历发我看看」），
// 应点底部工具栏「发简历」，而不是找「同意」按钮。
const RESUME_ASK_RE = /(?:发|发送|给|来|提供|附上|发一下|发下|来一份|要|需要|麻烦).{0,8}简历|简历.{0,8}(?:发|给|来|提供|附上|看一下|看下)|附件简历/;
const RESUME_SENT_RE = /附件简历请求已发送|附件简历已发送|您的附件简历|已发送给对方|已查看了您的附件简历|对方已同意|点击预览附件简历|点击查看附件|附件简历已发出|简历[-－].*\.(?:pdf|doc|docx)/i;

// BOSS 点「发简历」后会弹「请选择要发送的简历」（.choose-resume-dialog），
// 列出已上传的附件简历（数量 / 文件名都不固定，运行时实时读），选中一项（li.list-item.selected）才能点「发送」。
const RESUME_CHOOSER_JS = `(()=>{${PAGE_HELPERS}
  const dlg=document.querySelector('.choose-resume-dialog');
  if(!dlg || !vis(dlg)) return JSON.stringify({open:false});
  const box=e=>{ if(!clickable(e)) return null; const r=e.getBoundingClientRect();
    return {x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2)}; };
  const items=[...dlg.querySelectorAll('.resume-list li.list-item')].map((li,i)=>{
    const nameEl=li.querySelector('.resume-name');
    const descEl=li.querySelector('.item-desc');
    return {
      i,
      name: clean(nameEl ? nameEl.innerText : li.innerText).slice(0,80),
      desc: clean(descEl ? descEl.innerText : '').slice(0,60),
      selected: /\\bselected\\b|\\bactive\\b/.test(String(li.className||'')),
      at: box(li),
    };
  }).filter(x=>x.name);
  const send=[...dlg.querySelectorAll('button,.btn-confirm')].find(b=>/^发送$/.test(clean(b.innerText)) && vis(b));
  let sendAt=null;
  if(send){ const r=send.getBoundingClientRect(); sendAt={x:Math.round(r.left+r.width/2), y:Math.round(r.top+r.height/2)}; }
  return JSON.stringify({
    open:true, items, send:sendAt,
    sendDisabled: send ? (!!send.disabled || /\\bdisabled\\b/.test(String(send.className||''))) : true,
  });
})()`;

async function readChooser(cdp) {
  const raw = await evalInChat(cdp, RESUME_CHOOSER_JS);
  try { return JSON.parse(raw || '{"open":false}'); } catch { return { open: false }; }
}

// 点「同意 / 发简历」后，选简历弹窗可能延迟几秒才出现（BOSS 要先向服务端确认）。
// 旧逻辑只等 ~2.8 秒，没等到就以为是「直接发出去了」→ 弹窗留在屏幕上、简历根本没发。
// 这里统一等到「弹窗出现」或超时（由调用方再用「会话里真的多了已发送消息」判定成功）。
async function waitChooser(cdp, ms = 9000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    const ch = await readChooser(cdp);
    if (ch.open) return ch;
    await ENV.sleep(350);
  }
  return { open: false };
}

// 会话里「附件简历已发送」的系统消息 / 简历卡片数量：用来确认这次真的发出去了，
// 而不是只看到卡片按钮变灰就当成成功。
const RESUME_DONE_JS = `(()=>{${PAGE_HELPERS}
  const items=[...document.querySelectorAll('.chat-message .message-item, .message-item')].filter(vis);
  let n=0;
  for(const it of items.slice(-16)){
    const cls=String(it.className||'');
    const t=clean(it.innerText||'');
    if(/item-system/.test(cls) && /附件简历/.test(t) && /已发送|点击查看附件/.test(t)){ n++; continue; }
    if(it.querySelector('.item-resume,.resume-card,[class*="item-resume"],[class*="resume-card"]')) n++;
  }
  return JSON.stringify({ n });
})()`;

async function countResumeSent(cdp) {
  const raw = await evalInChat(cdp, RESUME_DONE_JS);
  try { return (JSON.parse(raw || '{}').n) || 0; } catch { return 0; }
}

// 把「请选择要发送的简历」弹窗关掉——不关会挡住聊天输入框，后面文字回复会全部 TYPE_FAILED
async function closeChooser(cdp) {
  try {
    await evalInChat(cdp, `(()=>{const d=document.querySelector('.choose-resume-dialog'); if(!d) return true;
      const c=document.querySelector('.boss-popup__close'); if(c){c.click(); return true;}
      document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',keyCode:27,bubbles:true})); return true;})()`);
    await ENV.sleep(400);
  } catch {}
}

// 选简历并发送：读弹窗里的全部简历 → 智能体按岗位/JD 选最合适的一份 → 点选并校验 → 点「发送」
// 不写死简历名称和数量；模型不可用时 pickResumeForJob 自带规则兜底
async function sendResumeWithPick(cdp, job) {
  const ch = await readChooser(cdp);
  if (!ch.open) return { ok: false, why: 'NO_CHOOSER' };
  const items = ch.items || [];
  if (!items.length) { await closeChooser(cdp); return { ok: false, why: 'NO_RESUME_ITEM' }; }
  const opts = items.map(x => ({ name: x.name, tip: x.desc, online: false, active: x.selected }));
  let pick = null;
  try { pick = await pickResumeForJob(job || {}, opts); } catch {}
  let idx = (pick && pick.ok && Number.isInteger(pick.index)) ? pick.index : items.findIndex(x => x.selected);
  if (!(idx >= 0 && idx < items.length)) idx = 0;
  const chosen = items[idx];
  AI(`简历 已选「${chosen.name}」（${(pick && pick.reason) || '默认'}，共 ${items.length} 份可选）`);

  // 点选：先真鼠标点坐标，再用 selected 状态确认；没选上退回元素 click()
  let selected = !!chosen.selected;
  for (let attempt = 0; attempt < 3 && !selected; attempt++) {
    const fresh = await readChooser(cdp);
    const cur = fresh.open ? fresh.items[idx] : null;
    if (cur && cur.at) await mouseClick(cdp, cur.at).catch(() => {});
    else await evalInChat(cdp, `(()=>{const li=document.querySelectorAll('.choose-resume-dialog .resume-list li.list-item')[${idx}]; if(li) li.click();})()`);
    await ENV.sleep(450);
    let s = await readChooser(cdp);
    selected = !!(s.open && s.items[idx] && s.items[idx].selected);
    if (!selected) {
      await evalInChat(cdp, `(()=>{const li=document.querySelectorAll('.choose-resume-dialog .resume-list li.list-item')[${idx}]; if(li){li.click(); return true;} return false;})()`);
      await ENV.sleep(350);
      s = await readChooser(cdp);
      selected = !!(s.open && s.items[idx] && s.items[idx].selected);
    }
  }
  // 选不上/没发成时不要把弹窗关掉：留着它，下一轮「遗留弹窗」分支会重新识别并重试，
  // 否则卡片按钮已经变灰（点过同意），弹窗又被关掉 → 这份简历永远发不出去。
  if (!selected) return { ok: false, why: 'SELECT_FAILED' };

  // 发送前的消息快照：点「发送」后用来确认新消息真的出现了
  const beforeRaw = await evalInChat(cdp, RESUME_STATE_JS);
  let before = [];
  try { before = (JSON.parse(beforeRaw || '{}').items) || []; } catch {}

  const ch2 = await readChooser(cdp);
  if (!ch2.send) return { ok: false, why: 'NO_SEND_BTN' };
  await mouseClick(cdp, ch2.send);
  await ENV.sleep(900);
  let gone = false;
  for (let i = 0; i < 14; i++) {
    const s = await readChooser(cdp);
    if (!s.open) { gone = true; break; }
    if (i === 3 && s.send) await mouseClick(cdp, s.send).catch(() => {});
    await ENV.sleep(500);
  }
  if (!gone) return { ok: false, why: 'SEND_NOT_CONFIRMED' };

  // 弹窗已关，再等会话里出现新的简历系统消息（最多约 3 秒，出现即返回）
  for (let i = 0; i < 6; i++) {
    const raw = await evalInChat(cdp, RESUME_STATE_JS);
    let st = null;
    try { st = JSON.parse(raw || '{}'); } catch {}
    const fresh = ((st && st.items) || []).filter(x => !before.some(b => b.mid && b.mid === x.mid));
    if (fresh.some(x => RESUME_SENT_RE.test(String(x.text || '')))) break;
    await ENV.sleep(500);
  }
  return { ok: true, by: 'chooser', picked: chosen.name };
}

function findResumeTextAsk(msgs) {
  const arr = (Array.isArray(msgs) ? msgs : []).slice(-14);
  let idx = -1;
  for (let i = arr.length - 1; i >= 0; i--) {
    const m = arr[i];
    if (m.role === 'them' && m.kind === 'text' && !/item-system/.test(String(m.cls || '')) && RESUME_ASK_RE.test(String(m.text || ''))) { idx = i; break; }
  }
  if (idx < 0 || idx < arr.length - 8) return null;   // 太旧的历史，不翻旧账
  const laterHr = arr.slice(idx + 1).filter(m => m.role === 'them' && m.kind === 'text' && !/item-system/.test(String(m.cls || ''))).length;
  if (laterHr > 2) return null;                       // 后面已经聊了很多别的，视为过期
  for (let j = idx + 1; j < arr.length; j++) {
    const m = arr[j];
    if (RESUME_SENT_RE.test(String(m.text || ''))) return null;   // 简历已经发过了
    if (m.kind === 'card' && /附件简历/.test(String(m.text || ''))) return null;
  }
  return { mid: String(arr[idx].mid || ''), text: String(arr[idx].text || '') };
}

// 真鼠标点「发简历」→ 新版会弹出选简历弹窗（交给智能体按岗位选一份再发送）；
// 没有弹窗时退回旧逻辑：轮询「新增系统消息」或「二次确认弹窗」。
async function sendResumeByButton(cdp, job) {
  const st0 = await evalInChat(cdp, RESUME_STATE_JS);
  let before = [];
  try { before = (JSON.parse(st0 || '{}').items) || []; } catch {}
  const btn = await evalInChat(cdp, RESUME_BTN_JS);
  let at = null;
  try { at = (JSON.parse(btn || '{}').at) || null; } catch {}
  if (!at) return { ok: false, why: 'NO_RESUME_BUTTON' };

  await mouseClick(cdp, at);

  // 先看有没有弹出「请选择要发送的简历」（可能延迟几秒才出现，等久一点）
  const ch = await waitChooser(cdp, 9000);
  if (ch.open) return await sendResumeWithPick(cdp, job);

  let confirmedOnce = false;
  for (let i = 0; i < 12; i++) {
    await ENV.sleep(700);
    const raw = await evalInChat(cdp, RESUME_STATE_JS);
    let st = null;
    try { st = JSON.parse(raw || '{}'); } catch {}
    if (!st) continue;
    const fresh = (st.items || []).filter(x => !before.some(b => b.mid && b.mid === x.mid));
    if (fresh.some(x => RESUME_SENT_RE.test(String(x.text || '')))) return { ok: true, by: 'toolbar' };
    if (st.confirm && !confirmedOnce) {
      confirmedOnce = true;
      AI('「发简历」出现二次确认，点「' + st.confirm.text + '」继续');
      await mouseClick(cdp, st.confirm.at);
      continue;
    }
    if (fresh.length && st.modalText && /简历/.test(st.modalText) && confirmedOnce) {
      // 有些弹窗点完只更新文案不新增消息，再等两轮
      continue;
    }
  }
  return { ok: false, why: 'NO_SEND_CONFIRM' };
}

// 发送/同意简历后补一段贴合当前岗位的自我介绍；失败时由调用方继续走普通文字回复。
async function sendIntro(cdp, name, conv, job, cfg) {
  let intro = '';
  try {
    intro = await composeReply({
      message: '（HR 索要简历，我已按页面流程点了「同意」或「发简历」，附件简历已发出）',
      history: conv.msgs || [],
      job,
      mode: 'resume-intro',
    }, cfg);
  } catch (e) {
    AI(`生成自我介绍失败：${e.message}`);
    return { ok: false, why: 'INTRO_FAILED' };
  }
  if (!intro) return { ok: false, why: 'NO_INTRO' };
  AI(`自我介绍（贴合「${job.title || '当前岗位'}」）：${intro}`);
  if (!cfg.autoSend) {
    AI('当前是「只生成草稿」模式，自我介绍没有发送');
    WATCH.stats.skipped++;
    return { ok: false, why: 'DRAFT' };
  }
  if (hitHourlyCap(name, cfg.maxPerHour)) {
    AI(`「${name}」本小时已达 ${cfg.maxPerHour} 条上限：简历已发，自我介绍本轮不发送`);
    WATCH.stats.skipped++;
    return { ok: false, why: 'CAP' };
  }
  const wait = randomInt(cfg.delayMin, cfg.delayMax);
  AI(`等待 ${wait} 秒后发送自我介绍…`);
  for (let i = 0; i < wait; i += 5) {
    if (!WATCH.running) return { ok: false, why: 'STOPPED' };
    await ENV.sleep(Math.min(5, wait - i) * 1000);
  }
  const s = await sendByInput(cdp, intro);
  if (!s.ok) return { ok: false, why: s.why };
  const confirmed = await confirmSent(cdp, intro);
  if (!confirmed) {
    AI('已点发送，但没在会话里确认到自我介绍；本轮不记为已回复');
    WATCH.stats.failed++;
    return { ok: false, why: 'NOT_CONFIRMED' };
  }
  markReplied(name, `${name}|${intro.slice(0, 60)}`);
  const lastText = (conv.msgs || []).filter(m => m.kind === 'text' && m.text).slice(-1)[0];
  if (lastText && lastText.role !== 'me') markSeen(`${name}|${lastText.text.slice(0, 60)}`);
  WATCH.stats.replied++;
  AI(`已发送给「${name}」：${intro}`);
  return { ok: true, intro };
}

async function processConv(cdp, conv, cfg, opt = {}) {
  const name = conv.name;
  let conv2 = null;
  if (opt.active) {
    // 会话本来就开在眼前：不要再点左侧列表（点空或滚动会把当前会话挤走），直接读消息区
    conv2 = await waitConvReady(cdp, name, 5);
  } else {
    const opened = await openConv(cdp, name, conv);
    if (!opened.ok) {
      AI(`打开「${name}」的会话失败（${opened.why}）`);
      if ((PENDING.get(name) || 0) < 3) PENDING.set(name, (PENDING.get(name) || 0) + 1);
      WATCH.stats.failed++;
      return;
    }
    if (opened.by) {
      const by = opened.by === 'avatar' ? '头像' : opened.by === 'row' ? '会话行' : '整行';
      AI(`已点${by}打开「${name}」`);
    }
    conv2 = await waitConvReady(cdp, name);
  }
  if (!conv2 || !conv2.msgs || !conv2.msgs.length) {
    if ((PENDING.get(name) || 0) < 3) PENDING.set(name, (PENDING.get(name) || 0) + 1);
    AI(`会话「${name}」打开了但消息没渲染出来，下一轮重试`);
    WATCH.stats.failed++;
    return;
  }
  const who = String(conv2.selectedName || conv2.topName || '');
  if (who && !nameMatch(who, name)) {
    if ((PENDING.get(name) || 0) < 3) PENDING.set(name, (PENDING.get(name) || 0) + 1);
    AI(`会话没切过去（当前「${who}」，目标「${name}」），为免回错人本轮跳过，下轮重试`);
    WATCH.stats.skipped++;
    return;
  }
  PENDING.delete(name);

  const job = conv2.job || null;
  if (jobLine(job)) AI(`当前岗位：${jobLine(job)}`);

  // ---- 0) 上一轮遗留的「请选择要发送的简历」弹窗（延迟弹出 / 上次没选成）：先处理掉，否则会挡住输入框 ----
  {
    const stale = await readChooser(cdp);
    if (stale.open) {
      AI(`发现选简历弹窗还开着（${(stale.items || []).length} 份可选），先按岗位选一份发送`);
      const r0 = await sendResumeWithPick(cdp, job);
      if (r0.ok) {
        markSeen(`简历同意|${name}|chooser`);
        WATCH.stats.agreed++;
        AI(`已发送「${r0.picked}」给「${name}」`);
        conv2 = (await readConv(cdp)) || conv2;
        const intro0 = await sendIntro(cdp, name, conv2, job, cfg);
        if (intro0.ok) return;
        if (intro0.why === 'NOT_CONFIRMED' || intro0.why === 'STOPPED' || intro0.why === 'DRAFT') return;
      } else {
        AI(`选简历弹窗处理失败（${r0.why}），下轮再试`);
        WATCH.stats.failed++;
        WATCH.lastError = '选简历弹窗处理失败：' + r0.why;
        return;   // 弹窗还开着，别发文字（也发不进去）
      }
    }
  }

  // ---- 1) HR 要简历：卡片点「同意」，直接打字则点底部「发简历」；成功后补贴合岗位的介绍 ----
  // 两者都是写入操作，只在「自动发送 + 自动处理简历请求」都开启时执行。
  const cardAsk = conv2.resumeAsk;
  const textAsk = cardAsk ? null : findResumeTextAsk(conv2.msgs);   // 卡片优先，避免同一次请求点两遍
  const resumeEnabled = cfg.autoAgreeResume !== false && cfg.autoSend !== false;
  if ((cardAsk || textAsk) && !resumeEnabled) {
    AI('当前是「只生成草稿」或「不自动处理简历」模式：没有点「同意 / 发简历」');
  }
  if ((cardAsk || textAsk) && resumeEnabled) {
    const byCard = !!cardAsk;
    const c0 = byCard ? ((cardAsk.fromCard || [])[0] || {}) : null;
    const mid = byCard ? (c0.mid || '') : (textAsk.mid || textAsk.text.slice(0, 20));
    const askKey = `${byCard ? '简历同意' : '简历发送'}|${name}|${mid}`;
    const failKey = `${byCard ? '简历同意失败' : '简历发送失败'}|${name}|${mid}`;
    if (!repliedBefore(askKey) && !seenRecently(failKey, 60 * 1000)) {
      const sentBefore = await countResumeSent(cdp);
      let r = byCard ? await agreeResume(cdp, cardAsk) : await sendResumeByButton(cdp, job);

      // 点「同意」后 BOSS 会（可能延迟几秒）弹「请选择要发送的简历」：
      // 不管 agreeResume 怎么判，都以页面事实为准 —— 弹窗出现就让智能体选一份发送；
      // 没有弹窗就必须看到会话里真的多了一条「附件简历已发送」，否则一律算失败。
      if (byCard) {
        const ch = await waitChooser(cdp, 9000);
        if (ch.open) {
          const r2 = await sendResumeWithPick(cdp, job);
          if (r2.ok) r = { ok: true, by: 'card', picked: r2.picked };
          else {
            AI(`选简历弹窗自动选择没成功（${r2.why}），弹窗保留，下一轮重试`);
            r = { ok: false, why: r2.why };
          }
        } else {
          const sentNow = await countResumeSent(cdp);
          if (sentNow > sentBefore) r = { ok: true, by: 'card' };
          else r = { ok: false, why: 'NO_SEND_CONFIRM' };
        }
      }
      if (!r.ok) {
        markSeen(failKey);
        AI(`点「${byCard ? '同意' : '发简历'}」没生效（${r.why}），1 分钟后重试；本轮不再发普通文字回复（避免说出“简历已发”但实际没发）`);
        WATCH.stats.failed++;
        WATCH.lastError = byCard ? '同意接收简历失败' : '发送附件简历失败';
        return;
      }
      markSeen(askKey);
      WATCH.stats.agreed++;
      AI(byCard
        ? `已点「同意」接收「${name}」的附件简历${r.picked ? `，并发送「${r.picked}」` : ''}（${r.by === 'card' ? '卡片按钮' : '底部按钮'}）`
        : `已点底部「发简历」给「${name}」发送附件简历${r.picked ? `「${r.picked}」` : ''}`);
      conv2 = (await readConv(cdp)) || conv2;
      const intro = await sendIntro(cdp, name, conv2, job, cfg);
      if (intro.ok) return;
      // 介绍已经点过发送但没确认时不能重复发；其他失败才降级到普通文字回复
      if (intro.why === 'NOT_CONFIRMED' || intro.why === 'STOPPED' || intro.why === 'DRAFT') return;
      AI('继续按普通文字消息回复');
    }
    // 这次没处理成功（等 1 分钟重试 / 弹窗待处理）：绝不退回普通文字回复，避免又对 HR 说“简历发您了”
    if (!repliedBefore(askKey)) { WATCH.stats.skipped++; return; }
  }

  // ---- 2) 普通文字回复 ----
  let msgs = conv2.msgs || [];
  let texts = msgs.filter(m => m.kind === 'text' && m.text);
  if (!texts.length) {
    AI(`会话「${name}」里没有文字消息（只有卡片/表情），跳过`);
    WATCH.stats.skipped++;
    return;
  }

  // 列表预览去重键：停在「未读/新招呼」页签时用它跳掉已经处理过的会话，
  // 只写 replied 不计配额，所以用 markSeen
  const listKey = `列表|${name}|${conv.preview || ''}`;

  let last = texts[texts.length - 1];
  if (last.role === 'me' && !opt.active) {
    // 刚点开的会话，消息区可能先渲染出上一次的缓存（最后一句还是我方），
    // 立刻判「已回复」会把 HR 刚到的新消息吃掉。等一拍再读一次确认。
    await ENV.sleep(1200);
    const again = await readConv(cdp);
    const t2 = ((again && again.msgs) || []).filter(m => m.kind === 'text' && m.text);
    const l2 = t2[t2.length - 1];
    if (l2 && l2.role !== 'me') {
      msgs = again.msgs; texts = t2; last = l2;
      AI(`「${name}」重读后发现新消息：${last.text.slice(0, 30)}`);
    }
  }
  if (last.role === 'me') { markSeen(listKey); WATCH.stats.skipped++; return; }   // 已回复过
  if (HR_SPAM_RE.test(last.text)) { WATCH.stats.skipped++; return; }

  // key 带上消息 id：HR 再发一模一样的一句话（比如第二次「方便发份简历吗」），
  // 只按文本去重会被当成「已回过」直接跳过 —— 用户截图里漏回的就是这种。
  const key = `${name}|${last.mid || last.text.slice(0, 60)}`;
  if (repliedBefore(key)) { markSeen(listKey); WATCH.stats.skipped++; return; }
  // 已经放进「需要你确认」队列的消息：等本人处理，不再重复生成/发送
  if (pendingLoad().some(x => x.key === key)) { markSeen(listKey); WATCH.stats.skipped++; return; }
  if (hitHourlyCap(name, cfg.maxPerHour)) {
    AI(`「${name}」本小时已达 ${cfg.maxPerHour} 条上限，跳过`);
    WATCH.stats.skipped++;
    return;
  }

  let dec;
  try {
    dec = await composeReplyEx({ message: last.text, history: msgs, job }, cfg);
  } catch (e) {
    AI(`生成回复失败（${name}）：${e.message}`);
    WATCH.stats.failed++;
    WATCH.lastError = e.message;
    return;
  }

  AI(`「${name}」HR：${last.text.slice(0, 40)}`);

  // 模型判断需要本人拍板（面试时间/薪资/到岗/是否接受某条件…）→ 不编、不发，放进待确认队列反问本人
  if (dec.kind === 'confirm') {
    const id = 'p' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    pendingSave([...pendingLoad(), {
      id, name, job: jobLine(job), msg: last.text.slice(0, 400),
      question: dec.question, draft: dec.draft || '', key, at: Date.now(),
    }]);
    markSeen(listKey);
    WATCH.stats.skipped++;
    AI(`需要你确认（${name}）：${dec.question}`);
    if (dec.draft) AI(`建议回复：${dec.draft}`);
    AI('已放到「智能体 → 值守与设置 → 需要你确认」，改完点发送即可');
    return;
  }
  const reply = dec.text;
  AI(`拟回复：${reply}`);

  if (!cfg.autoSend) {
    AI('当前是「只生成草稿」模式，没有发送。确认内容无误后可在设置里打开自动发送');
    markReplied(name, key);
    markSeen(listKey);
    WATCH.stats.skipped++;
    return;
  }

  // 模拟真人节奏：随机延迟，降低风控概率
  const wait = randomInt(cfg.delayMin, cfg.delayMax);
  AI(`等待 ${wait} 秒后发送（随机延迟，模拟真人）…`);
  for (let i = 0; i < wait; i += 5) {
    if (!WATCH.running) return;
    await ENV.sleep(Math.min(5, wait - i) * 1000);
  }

  const sent = await sendByInput(cdp, reply);
  if (!sent.ok) {
    AI(`发送失败（${name}）：${sent.why}；本条跳过`);
    WATCH.stats.failed++;
    return;
  }
  // 校验：会话里真的出现我发的这句，才记为已回复。
  // 只点按钮不确认就记账，会把偶发的点击失败永久当成「已回」，HR 那边却什么都没收到。
  const confirmed = await confirmSent(cdp, reply);
  if (confirmed) {
    markReplied(name, key);
    markSeen(listKey);
    WATCH.stats.replied++;
    AI(`已回复「${name}」：${reply}`);
    // 记进聊天样本；攒够几条自动让模型总结「经验卡」，让后面的回复越来越像本人
    recordDialogue({ t: Date.now(), name, job: jobLine(job), hr: last.text, reply });
    maybeLearnSoon();
  } else {
    AI(`已点发送，但没在会话里确认到这条内容；本轮不记为已回复，下一轮会重试`);
    WATCH.stats.failed++;
  }
}


// ------------------------------------------------------------------ 当前会话监测
// 问题：值守回复完停在某个 HR 的会话里，HR 接着说话时，BOSS 不会给左侧列表加未读角标
//（窗口正开着这个会话），只扫 unread 的老逻辑永远看不见这条消息，也就不会回复/标记已读。
// 做法：每轮直接读当前打开会话的消息区，用「总条数 + 最后两条消息」做结构指纹；
// 指纹变了（或仍有没回掉的 HR 消息）就按最新那条直接回复，不再依赖左侧未读角标。
function convFp(c) {
  const msgs = (c && c.msgs) || [];
  const tail = msgs.slice(-2)
    .map(m => `${m.mid || ''}|${m.role}|${String(m.text || '').slice(0, 40)}`)
    .join('¦');
  return `${(c && c.diag && c.diag.msgTotal) || msgs.length}¦${tail}`;
}

async function checkActiveConv(cdp, cfg, skipNames = []) {
  const c = await readConv(cdp);
  if (!c || !c.msgs || !c.msgs.length) return false;

  const name = String(c.selectedName || c.topName || '').trim();
  if (!name) return false;
  // 同一个会话如果也在本轮未读名单里，交给主循环统一处理，避免一次消息回两遍
  if (skipNames.some(n => nameMatch(n, name))) return false;

  const fp = convFp(c);
  const changed = fp !== WATCH.active.fp;
  const prevName = WATCH.active.name;
  WATCH.active = { fp, name, at: Date.now(), changed };
  if (changed && prevName && prevName === name) {
    AI(`当前会话「${name}」消息区有变化（${(c.diag && c.diag.msgTotal) || c.msgs.length} 条）`);
  }

  const texts = c.msgs.filter(m => m.kind === 'text' && m.text);
  const last = texts[texts.length - 1];

  // HR 的「同意接收附件简历」请求还挂着时，即使最后一句是我方文字也要进去点同意。
  // 否则就是用户截图里的死局：HR 要简历 → 我先回了一句 → 之后永远不发简历。
  if (c.resumeAsk && cfg.autoSend !== false && cfg.autoAgreeResume !== false) {
    const mid = ((c.resumeAsk.fromCard || [])[0] || {}).mid || 'bar';
    if (!repliedBefore(`简历同意|${name}|${mid}`)) {
      AI(`当前会话「${name}」有未处理的简历请求，直接处理`);
      await processConv(cdp, { name, preview: '简历请求', unread: 1, active: true }, cfg, { active: true });
      return true;
    }
  }

  if (!last || last.role === 'me') return false;          // 最后一句是我方，等她继续说
  if (isBlacklisted(name, cfg) || SYS_CONV_RE.test(name) || HR_SPAM_RE.test(last.text)) return false;

  // 与 processConv 保持同一套去重键：带消息 id，HR 重复发同一句话也算新消息
  const key = `${name}|${last.mid || last.text.slice(0, 60)}`;
  if (repliedBefore(key)) return false;
  if (pendingLoad().some(x => x.key === key)) return false;   // 已在「需要你确认」队列里等本人处理
  // 指纹没变 = 还是上一轮没处理成功的那条（发送失败/页面没刷新）；给 90 秒冷却再试，
  // 否则每轮都会重新点一次发送，既刷屏又有风控风险。
  if (!changed && seenRecently('当前会话|' + key, 90 * 1000)) return false;
  markSeen('当前会话|' + key);

  AI(`当前会话「${name}」${changed ? '检测到新消息' : '仍有未回复消息'}：${last.text.slice(0, 40)}`);
  await processConv(cdp, { name, preview: last.text, unread: 1, active: true }, cfg, { active: true });
  return true;
}

async function scanOnce(cdp) {
  // 消息页必须在前台且已登录渲染完，未读角标才是实时的
  await ensureChatTarget(cdp, true);
  let scan = null;
  for (let i = 0; i < 2; i++) {
    const raw = await evalInChat(cdp, SCAN_JS);
    try { scan = JSON.parse(raw || 'null'); } catch { scan = null; }
    if (scan && scan.diag && scan.diag.itemCount) return scan;
    if (i === 0) await ENV.sleep(1500);
  }
  return scan;
}

// 「新招呼」页签的角标是红点，而这类 HR 主动打招呼的会话在「全部」列表里没有未读角标 →
// 只扫当前列表永远漏掉。这里点进「新招呼」页签单独扫一轮，再切回原页签，把还没回过的并进本轮。
async function sweepNewGreets(cdp, scan) {
  if (!scan || !scan.diag || !scan.diag.greetAlert) return [];
  if (scan.diag.tabName === '新招呼') return [];          // 当前就在这个页签，正常扫描已覆盖
  const tabs = scan.diag.tabs || [];
  const greetTab = tabs.find(t => t.name === '新招呼' && t.at);
  if (!greetTab) return [];
  const backTab = tabs.find(t => t.selected && t.at && t.name !== '新招呼') || tabs.find(t => t.name === '全部' && t.at);
  let list = [];
  try {
    await mouseClick(cdp, greetTab.at);
    await ENV.sleep(900);
    const raw = await evalInChat(cdp, SCAN_JS);
    let s2 = null;
    try { s2 = JSON.parse(raw || 'null'); } catch {}
    if (s2 && Array.isArray(s2.convs)) {
      list = s2.convs.filter(c => c.name).map(c => ({ ...c, unread: Math.max(1, c.unread || 0), fromGreet: true }));
    }
  } catch {}
  finally {
    if (backTab && backTab.at) {
      try { await mouseClick(cdp, backTab.at); } catch {}
      await ENV.sleep(500);
    }
  }
  return list;
}

async function tick() {
  if (!WATCH.running || WATCH.busy) return;
  WATCH.busy = true;
  const cfg = cfgLoad();
  try {
    const cdp = await ensureCdp();
    const scan = await scanOnce(cdp);
    WATCH.lastScan = Date.now();
    if (!scan) { WATCH.lastError = '消息页没有返回数据（可能还没加载完）'; return; }

    const url = String(scan.url || '');
    if (!/zhipin\.com/.test(url)) {
      AI(`当前标签页不是 BOSS（${url.slice(0, 60)}），重新打开消息页…`);
      WATCH.targetId = '';
      WATCH.session = ''; WATCH.sessionFor = '';
      await ensureChatTarget(cdp, true);
      return;
    }
    if (!scan.diag || !scan.diag.itemCount) {
      WATCH.lastError = '没扫到会话列表（可能未登录或页面结构变了）';
      AI('没扫到会话列表。先在浏览器里登录 BOSS 并打开消息页；若界面正常，点「抓取页面结构」把诊断发我');
      return;
    }

    const convs = scan.convs || [];
    const tabName = String(scan.diag.tabName || '').trim();
    const tabKey = (scan.diag.unreadTab ? '1' : '0') + '|' + (scan.diag.unreadTab ? tabName : '');
    if (tabKey !== WATCH.tabKey) {
      WATCH.tabKey = tabKey;
      WATCH.unreadTab = !!scan.diag.unreadTab;
      AI(WATCH.unreadTab
        ? `当前停在「${tabName || '筛选'}」页签：列表项不显示角标，已按全部未读处理`
        : '已回到「全部」列表，按未读角标处理');
      // 切页签后整列会话都换了，旧的会话指纹不能再拿来判断「有没有新消息」
      WATCH.active = { fp: '', name: WATCH.active.name, at: Date.now(), changed: false };
    }
    const unread = convs
      .filter(c => c.unread > 0)
      .filter(c => !isBlacklisted(c.name, cfg))
      .filter(c => !SYS_CONV_RE.test(c.name));
    // 停在「未读 / 新招呼」这类筛选页签时整列都会算未读（列表本来只放待处理会话）。
    // 回复过的会话预览会变成我方最后一句，用「名字 + 预览」粗筛一次，
    // 否则每轮都把整列重新点开一遍，既慢又容易触发风控。
    const unreadPick = scan.diag.unreadTab
      ? unread.filter(c => !repliedBefore(`列表|${c.name}|${c.preview || ''}`))
      : unread;
    AI(`扫描完成：会话 ${convs.length} 个，未读 ${convs.filter(c => c.unread > 0).length} 个`
      + (WATCH.unreadTab && tabName ? `（当前${tabName}页签）` : ''));

    // HR 发来的「附件简历请求」卡片（列表预览是「我想要一份您的附件简历，您是否同意」）：
    // 这种会话在「全部」列表里不显示未读数字，只靠角标会永远漏掉 → 按预览文字也捞出来
    const CARD_PREVIEW_RE = /我想要一份您的附件简历|附件简历[，,]\s*您是否同意|请求您的附件简历|想获得您的附件简历/;
    const cardPick = convs
      .filter(c => c.name && CARD_PREVIEW_RE.test(String(c.preview || '')))
      .filter(c => !isBlacklisted(c.name, cfg))
      .filter(c => !SYS_CONV_RE.test(c.name))
      .map(c => ({ ...c, unread: Math.max(1, c.unread || 0), fromCard: true }))
      .filter(c => !repliedBefore(`列表|${c.name}|${c.preview || ''}`));

    // 之前点开却没读到内容的，优先补回来（未读标记已经被点掉了）
    const retry = [...PENDING.keys()]
      .filter(n => !unread.some(c => c.name === n))
      .map(n => ({ name: n, preview: '', time: '', unread: 1, retry: true }));

    // 同名会话（两个「李女士」）靠「名字 + 预览」区分，不能只按名字去重
    const merged = [];
    const seenConv = new Set();
    for (const c of [...cardPick, ...retry, ...unreadPick]) {
      const k = `${c.name}|${c.preview || ''}`;
      if (seenConv.has(k)) continue;
      seenConv.add(k);
      merged.push(c);
    }
    if (cardPick.length) AI(`发现 ${cardPick.length} 个简历请求卡片（列表无未读角标）：${cardPick.slice(0, 4).map(c => c.name).join('、')}`);
    let targets = merged.slice(0, cfg.maxPerTick);

    // 「新招呼」红点：这类会话在「全部」列表里没有未读数字，单独点进该页签扫一轮。
    // 扫完已是「我方最后一句」的（预览带 [送达]/[已读]）直接跳过；空结果后 5 分钟内不重复切页签。
    if (scan.diag.greetAlert && scan.diag.tabName !== '新招呼' && Date.now() >= (WATCH.greetNextAt || 0)) {
      const gAll = await sweepNewGreets(cdp, scan);
      const gPick = gAll
        .filter(c => !isBlacklisted(c.name, cfg))
        .filter(c => !SYS_CONV_RE.test(c.name))
        .filter(c => !/^\[(送达|已读|未读)\]/.test(String(c.preview || '')))
        .filter(c => !/^您正在与Boss/.test(String(c.preview || '')))   // 系统提示，不是真人打招呼
        // 只回最近两天内的新招呼：新招呼页签里还躺着几个月前没理的旧招呼，翻旧账既怪又容易触发风控
        .filter(c => /^(刚刚|今天|昨天|\d{1,2}:\d{2})$/.test(String(c.time || '').trim()))
        .filter(c => !repliedBefore(`列表|${c.name}|${c.preview || ''}`))
        .filter(c => !targets.some(t => t.name === c.name && (t.preview || '') === (c.preview || '')));
      if (gPick.length) {
        AI(`「新招呼」页签有红点：扫到 ${gPick.length} 个新招呼待处理（${gPick.slice(0, 5).map(c => c.name).join('、')}${gPick.length > 5 ? '…' : ''}）`);
        targets = [...targets, ...gPick].slice(0, Math.max(cfg.maxPerTick, 3));
      } else {
        WATCH.greetNextAt = Date.now() + 5 * 60 * 1000;
      }
    }

    // 一个没有未读时的兜底：刚启动/刚开值守时，补处理「最新一条还没回复的会话」，
    // 只在本次运行做一次，避免反复翻旧账。
    if (!targets.length && !WATCH.caughtUp) {
      WATCH.caughtUp = true;
      const fresh = convs
        .filter(c => !isBlacklisted(c.name, cfg))
        .filter(c => /^(刚刚|今天|\d{1,2}:\d{2}|昨天)/.test(c.time || ''))
        .filter(c => !SYS_CONV_RE.test(c.name));
      if (fresh.length) {
        AI(`本轮没有未读，补处理最近一条会话：${fresh[0].name}`);
        targets.push(fresh[0]);
      }
    }

    if (targets.length) AI(`本轮待处理 ${targets.length} 个：${targets.map(t => t.name).join('、')}`);

    // 先看「已经开在眼前」的会话：HR 在当前窗口继续发消息时列表不会有未读角标，
    // 只靠上面的 unread 会一直漏。放在循环前处理，避免刚看完就被切走。
    let activeHandled = false;
    try {
      activeHandled = await checkActiveConv(cdp, cfg, targets.map(t => t.name));
    } catch (e) {
      AI('检查当前会话出错：' + e.message);
    }

    // 最后一道兜底：没有未读、当前会话也没变化时，看一眼列表最上面（消息最新）的会话。
    // BOSS 在「会话正开着 / 停在筛选页签」等场景下不给角标，只靠 unread 会长期漏。
    // 同一个「名字 + 预览」5 分钟内只查一次；点开后发现最后一句是我方会自动去重，不会反复打开。
    if (!targets.length && !activeHandled) {
      const head = convs.find(c => c.name
        && !isBlacklisted(c.name, cfg)
        && !SYS_CONV_RE.test(c.name)
        && !/^(我|\[我\]|我[:：])/.test(String(c.preview || '').trim())
        && !repliedBefore(`列表|${c.name}|${c.preview || ''}`)
        && !seenRecently(`列表检查|${c.name}|${c.preview || ''}`, 5 * 60 * 1000));
      if (head) {
        markSeen(`列表检查|${head.name}|${head.preview || ''}`);
        AI(`没有未读角标，主动检查列表最新会话「${head.name}」：${String(head.preview || '').slice(0, 30)}`);
        try { await processConv(cdp, head, cfg); }
        catch (e) { AI('检查最新会话出错：' + e.message); }
      }
    }

    for (const c of targets) {
      if (!WATCH.running) break;
      try { await processConv(cdp, c, cfg); }
      catch (e) { WATCH.stats.failed++; WATCH.lastError = e.message; AI('处理会话出错：' + e.message); }
      await ENV.sleep(randomInt(2000, 5000));
    }
    WATCH.lastError = '';
  } catch (e) {
    WATCH.lastError = e.message;
    AI('值守本轮出错：' + e.message);
  } finally {
    WATCH.busy = false;
  }
}

// 固定节拍轮询：上一轮跑得久也不会把间隔拉长，保证「每 N 秒看一眼」
function schedule() {
  clearTimeout(WATCH.timer);
  if (!WATCH.running) return;
  const cfg = cfgLoad();
  WATCH.timer = setTimeout(async () => {
    if (!WATCH.running) return;
    try { await tick(); } catch {}
    schedule();
  }, Math.max(10, cfg.pollSec) * 1000);
  if (WATCH.timer.unref) WATCH.timer.unref();
}

export async function agentStart() {
  if (WATCH.running) return { ok: true, msg: '值守已在运行' };
  const cfg = cfgLoad();
  if (!cfg.apiKey) return { ok: false, msg: '先填 DeepSeek API Key 再开启值守' };
  const kb = kbLoad();
  if (!String(kb.resume || '').trim() && !profileText(kb.profile).trim()) {
    return { ok: false, msg: '知识库还是空的：先上传简历或填写档案，否则生成的回复没有依据' };
  }

  AI('正在启动智能体值守…');
  try {
    if (ENV.ensureChrome) {
      const pre = await ENV.ensureChrome('boss');
      if (!pre || !pre.ok) return { ok: false, msg: '浏览器没启动起来，先解决浏览器问题再开值守' };
    }
    const cdp = await ensureCdp();
    await ensureChatTarget(cdp, true);
    // 顺手确认消息页真的渲染出来了
    const raw = await evalInChat(cdp, SCAN_JS);
    let scan = null;
    try { scan = JSON.parse(raw || '{}'); } catch {}
    if (!scan || !scan.diag || !scan.diag.itemCount) {
      AI('消息页已打开，但还没扫到会话列表：确认浏览器里已登录 BOSS，且没停在登录页');
    } else {
      AI(`消息页已置前，当前扫到 ${scan.diag.itemCount} 个会话`);
    }
  } catch (e) {
    return { ok: false, msg: '连浏览器失败：' + e.message };
  }

  cfgSave({ enabled: true });
  WATCH.running = true;
  WATCH.caughtUp = false;
  WATCH.active = { fp: '', name: '', at: 0, changed: false };
  WATCH.unreadTab = null;
  WATCH.tabKey = null;
  WATCH.stats = { replied: 0, failed: 0, skipped: 0, agreed: 0 };
  AI(`值守已开启：每 ${cfg.pollSec} 秒把 BOSS 消息页置前并扫一次未读，${cfg.autoSend ? '自动发送' : '只生成草稿'}，单会话每小时最多 ${cfg.maxPerHour} 条`);
  AI(`遇到 HR 索要简历：卡片点「同意」，直接打字则点底部「发简历」，并补一段贴合当前岗位的自我介绍`);
  AI('提醒：自动回复违反平台用户协议，存在账号被限流的风险，请自行评估；程序已做随机延迟与限频降低概率');
  // 首轮扫描放到后台跑：生成+随机延迟可能几十秒，不能把界面卡在「启动中」
  tick().catch(() => {});
  schedule();
  return { ok: true, msg: '值守已开启' };
}


export function agentStop() {
  const was = WATCH.running;
  WATCH.running = false;
  clearTimeout(WATCH.timer);
  WATCH.timer = null;
  try { cfgSave({ enabled: false }); } catch {}
  if (was) AI('值守已停止');
  return { ok: true, msg: was ? '值守已停止' : '值守本来就没运行' };
}

// 手动扫一轮（不等待随机延迟太长时用）：立即执行一次扫描
export async function agentScanOnce() {
  const cfg = cfgLoad();
  if (!cfg.apiKey) return { ok: false, msg: '先填 API Key' };
  try {
    const cdp = await ensureCdp();
    await ensureChatTarget(cdp, true);
    const raw = await evalInChat(cdp, SCAN_JS);
    const scan = JSON.parse(raw || '{}');
    const convs = (scan.convs || []).filter(c => c.unread > 0);
    AI(`手动扫描：会话 ${ (scan.convs || []).length } 个，未读 ${convs.length} 个${convs.length ? '：' + convs.map(c => c.name).join('、') : ''}`);
    return { ok: true, convs, diag: scan.diag };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

// 页面结构诊断（定位不到元素时用来核实真实 DOM）
export async function agentDiag() {
  try {
    const cdp = await ensureCdp();
    await ensureChatTarget(cdp, true);
    const raw = await evalInChat(cdp, DIAG_JS);
    let data = null;
    try { data = JSON.parse(raw || 'null'); } catch {}
    if (!data) return { ok: false, msg: '聊天页没有返回结构数据（页面可能没加载完）' };
    ensureDir(agDir());
    const file = F.diag();
    fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
    const sendTexts = (data.sendCandidates || []).map(x => x.text).filter(Boolean).slice(0, 8);
    AI(`页面结构已抓取：会话列表 ${(data.listCandidates || []).length} 个候选，消息区 ${(data.msgCandidates || []).length} 个，输入框 ${(data.inputCandidates || []).length} 个，按钮文案 ${sendTexts.join(' / ')}`);
    AI(`完整结构已存到：${file}`);
    return { ok: true, file, summary: { url: data.url, sendTexts } };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

// ------------------------------------------------------------------ 手动批量发消息
// 只读抓会话列表（含头像），供界面勾选；滚动到稳定才返回，不靠固定次数猜。
export async function agentBatchConvs() {
  if (BATCH.running) return { ok: false, msg: '批量发送正在进行，先等这一轮结束' };
  if (WATCH.busy) return { ok: false, msg: '值守正在处理消息，稍后再获取列表' };
  try {
    const cdp = await ensureCdp();
    await ensureChatTarget(cdp, true);
    await evalInChat(cdp, BATCH_RESET_JS);
    let stable = 0, lastCount = 0, diag = {};
    for (let i = 0; i < 24; i++) {
      await ENV.sleep(140);                 // Node 侧计时，不受页面 timer 节流影响
      const s = JSON.parse((await evalInChat(cdp, BATCH_STEP_JS)) || '{}');
      if (s.done) break;
      diag = s;
      stable = (s.count === lastCount && s.stable) ? stable + 1 : 0;
      lastCount = s.count;
      if (stable >= 2) break;              // 到底且连续两轮没有新会话
    }
    const data = JSON.parse((await evalInChat(cdp, BATCH_RESULT_JS)) || '{}');
    const convs = (data.convs || []).filter(c => c && c.name).slice(0, 80);
    AI(`批量列表：已获取 ${convs.length} 个会话${data.diag ? `（滚动 ${data.diag.steps} 屏，容器 ${data.diag.scrollTop}/${data.diag.scrollHeight}）` : ''}`);
    return { ok: true, convs, diag: data.diag || diag };
  } catch (e) {
    return { ok: false, msg: e.message };
  }
}

// 用户勾选 + 二次确认后才调用。一次最多 10 人，逐条真实点击会话、发送、确认，中间随机间隔。
export async function agentBatchSend(payload = {}) {
  if (payload.confirm !== true) return { ok: false, msg: '缺少发送确认：必须在界面里二次确认' };
  if (WATCH.running || WATCH.busy) return { ok: false, msg: '先停止值守再批量发送，避免两个流程同时抢浏览器' };
  if (BATCH.running) return { ok: false, msg: '已有批量发送任务在进行' };
  const names = [...new Set((Array.isArray(payload.names) ? payload.names : [])
    .map(s => String(s || '').trim()).filter(Boolean))].slice(0, 10);
  const message = String(payload.message || '').trim().slice(0, 500);
  if (!names.length) return { ok: false, msg: '先勾选要发送的 HR' };
  if (!message) return { ok: false, msg: '先填写要发送的自定义消息' };
  const delay = clampNum(payload.delaySec, 3, 120, 10);

  BATCH.running = true;
  BATCH.stop = false;
  const results = [];
  try {
    const cdp = await ensureCdp();
    await ensureChatTarget(cdp, true);
    AI(`批量发送开始：${names.length} 位 HR，单条间隔 ${delay}~${delay + 7} 秒；已在界面二次确认`);
    for (let i = 0; i < names.length; i++) {
      if (BATCH.stop) { AI('收到停止请求，批量发送中止'); break; }
      const name = names[i];
      AI(`批量 ${i + 1}/${names.length}：打开「${name}」`);
      const opened = await openConv(cdp, name);
      if (!opened.ok) {
        results.push({ name, ok: false, why: opened.why });
        AI(`「${name}」打开失败（${opened.why}），跳过`);
        continue;
      }
      const conv = await waitConvReady(cdp, name);
      const who = String((conv && (conv.selectedName || conv.topName)) || '');
      if (who && !nameMatch(who, name)) {
        results.push({ name, ok: false, why: 'WRONG_CONV' });
        AI(`「${name}」会话没切过去（当前「${who}」），为免发错人跳过`);
        continue;
      }
      AI(`批量 ${i + 1}/${names.length}：给「${name}」发送自定义消息`);
      const s = await sendByInput(cdp, message);
      if (!s.ok) {
        results.push({ name, ok: false, why: s.why });
        AI(`「${name}」发送失败（${s.why}）`);
        continue;
      }
      const ok = await confirmSent(cdp, message);
      results.push({ name, ok, why: ok ? '' : 'NOT_CONFIRMED' });
      AI(ok ? `已发送给「${name}」` : `「${name}」点了发送但没在会话里确认到，本条记为失败`);
      if (i < names.length - 1 && !BATCH.stop) {
        const wait = randomInt(delay, delay + 7);
        AI(`等待 ${wait} 秒后发给下一位…`);
        for (let t = 0; t < wait; t += 5) {
          if (BATCH.stop) break;
          await ENV.sleep(Math.min(5, wait - t) * 1000);
        }
      }
    }
  } catch (e) {
    AI('批量发送出错：' + e.message);
    return { ok: false, msg: e.message, results };
  } finally {
    BATCH.running = false;
  }
  const sent = results.filter(r => r.ok).length;
  AI(`批量发送结束：成功 ${sent} / ${results.length}${BATCH.stop ? '（已手动停止）' : ''}`);
  return { ok: true, results, sent, failed: results.length - sent, stopped: BATCH.stop };
}

export function agentBatchStop() {
  if (!BATCH.running) return { ok: true, msg: '当前没有批量发送任务' };
  BATCH.stop = true;
  AI('收到停止请求：当前这一条处理完就停，不再发给下一位');
  return { ok: true, msg: '已请求停止' };
}

export function agentWatchStatus() {
  return { running: WATCH.running, lastScan: WATCH.lastScan, lastError: WATCH.lastError, stats: { ...WATCH.stats } };
}

// 仅供自测脚本（tools/watch-selftest.mjs）调用，界面逻辑不依赖它
export const __watchTest = {
  openConv, waitConvReady, readConv, scanOnce, sweepNewGreets, prepConv: (cdp, name, hint) => evalInChat(cdp, PREP_CONV_JS(name, hint), true),
  sendByInput, agreeResume, ensureChatTarget,
  composeReply, composeReplyEx, parseConfirmReply, cfgLoad, processConv, confirmSent,
  pendingLoad, pendingSave, agentPendingSend, agentPendingReply, agentPendingDismiss, agentLearnNow, recordDialogue, composeReplyFromIdea,
  memoryLoad, memoryAdd, memoryRemove, correctionsLoad, summarizeMemories, agentMemoryList, agentMemoryAdd, agentMemoryDel, agentRecentReplies, agentCorrectReply, buildSystemPrompt,
  findResumeTextAsk, sendResumeByButton, sendResumeWithPick, readChooser, closeChooser, waitChooser, countResumeSent,
  pickResumeForJob, generateKeywords, agentBatchConvs,
  BATCH_RESET_JS, BATCH_STEP_JS, BATCH_RESULT_JS, RESUME_BTN_JS, RESUME_STATE_JS,
};
