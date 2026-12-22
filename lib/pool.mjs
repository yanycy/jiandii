/**
 * 简递 · 岗位池
 *
 * 一份全局岗位池（pool.json）：采集入库、批次记录（batches.json）、
 * 公司舆情缓存（reputation.json），以及评估 / 开场白 / 状态的读写。
 * 纯本地 JSON，不依赖任何第三方库。
 */
import fs from 'node:fs';
import path from 'node:path';

const POOL_LIMIT = 2000;      // 池子上限，超出时先清已投递 / 失效的最旧记录
const BATCH_LIMIT = 100;
const JD_MAX = 2600;

let DIR = '';
let POOL_FILE = '';
let BATCH_FILE = '';
let REP_FILE = '';

export function initPool(dataDir) {
  DIR = String(dataDir || '');
  POOL_FILE = path.join(DIR, 'pool.json');
  BATCH_FILE = path.join(DIR, 'batches.json');
  REP_FILE = path.join(DIR, 'reputation.json');
  try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
}

function ensure() {
  if (!DIR) throw new Error('pool 未初始化（缺少数据目录）');
  try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
}

const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n);

function readJson(file, def) {
  try {
    const raw = fs.readFileSync(file, 'utf8');
    if (!raw.trim()) return def;
    const j = JSON.parse(raw);
    return j == null ? def : j;
  } catch { return def; }
}

function writeJson(file, obj) {
  ensure();
  const text = JSON.stringify(obj, null, 2);
  const tmp = file + '.tmp';
  try {
    fs.writeFileSync(tmp, text, 'utf8');
    fs.renameSync(tmp, file);
  } catch {
    try { fs.writeFileSync(file, text, 'utf8'); } catch {}
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function pad2(n) { return String(n).padStart(2, '0'); }
function stamp(d = new Date()) {
  return `${d.getFullYear()}${pad2(d.getMonth() + 1)}${pad2(d.getDate())}-${pad2(d.getHours())}${pad2(d.getMinutes())}${pad2(d.getSeconds())}`;
}

// ------------------------------------------------------------------ pool.json
export function loadPool() {
  ensure();
  let raw = null;
  try {
    const text = fs.existsSync(POOL_FILE) ? fs.readFileSync(POOL_FILE, 'utf8') : '';
    if (text.trim()) raw = JSON.parse(text);
  } catch {
    // 文件损坏：先备份一份再重建，避免把旧数据直接覆盖没了
    try { fs.copyFileSync(POOL_FILE, POOL_FILE + '.corrupt-' + Date.now()); } catch {}
    raw = null;
  }
  if (!raw || typeof raw !== 'object' || !raw.jobs || typeof raw.jobs !== 'object') {
    raw = { version: 1, updatedAt: 0, jobs: {} };
  }
  for (const k of Object.keys(raw.jobs)) {
    const r = raw.jobs[k];
    if (!r || typeof r !== 'object' || !r.id) delete raw.jobs[k];
    else if (!r.platform) r.platform = 'boss';
  }
  return raw;
}

export function savePool(pool) {
  ensure();
  pool.version = pool.version || 1;
  pool.updatedAt = Date.now();
  writeJson(POOL_FILE, pool);
  return pool;
}

function poolStats(all) {
  const st = { total: all.length, new: 0, applied: 0, expired: 0, failed: 0, skipped: 0, byCity: {}, byPlatform: {} };
  for (const j of all) {
    if (j.status === 'new') st.new++;
    else if (j.status === 'applied') st.applied++;
    else if (j.status === 'expired') st.expired++;
    else if (j.status === 'failed') st.failed++;
    else if (j.status === 'skipped') st.skipped++;
    if (j.city) st.byCity[j.city] = (st.byCity[j.city] || 0) + 1;
    const pf = j.platform || 'boss';
    st.byPlatform[pf] = (st.byPlatform[pf] || 0) + 1;
  }
  return st;
}

export function stats() {
  const pool = loadPool();
  return poolStats(Object.values(pool.jobs));
}

function prune(pool) {
  const ids = Object.keys(pool.jobs);
  if (ids.length <= POOL_LIMIT) return 0;
  const all = Object.values(pool.jobs);
  // 先清「已投递 / 失效 / 失败 / 跳过」的最旧记录，未投的新岗位不动
  const dead = all.filter(j => j.status && j.status !== 'new').sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  const alive = all.filter(j => !j.status || j.status === 'new').sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
  let removed = 0;
  const need = ids.length - POOL_LIMIT;
  for (const j of [...dead, ...alive]) {
    if (removed >= need) break;
    delete pool.jobs[j.id]; removed++;
  }
  return removed;
}

// ------------------------------------------------------------------ 批次
export function loadBatches() {
  ensure();
  const b = readJson(BATCH_FILE, []);
  return Array.isArray(b) ? b : [];
}

function saveBatches(list) {
  writeJson(BATCH_FILE, list.slice(0, BATCH_LIMIT));
}

// ------------------------------------------------------------------ 入库
/**
 * 把采集到的岗位写入池子（按 id 去重）
 * @param {Array} jobs 采到的岗位（含 id/title/co/sal/city/.../jd）
 * @param {object} info 批次信息 { city, keywords, type, label, mode }
 * @param {object} opts { appliedIds?: 已投递 id 集合/数组, batchId?: 指定批次号 }
 * @returns {{batchId:string, added:number, updated:number, total:number, applied:number}}
 */
export function ingestBatch(jobs, info = {}, opts = {}) {
  const pool = loadPool();
  const now = Date.now();
  const batchId = opts.batchId || ('b-' + stamp());
  const appliedIds = opts.appliedIds ? new Set([...opts.appliedIds].map(String)) : null;
  let added = 0, updated = 0;

  for (const j of (jobs || [])) {
    if (!j || !j.id) continue;
    const id = String(j.id);
    const jd = (j.jd && String(j.jd).trim().length >= 60) ? s(j.jd, JD_MAX) : '';
    const base = {
      platform: s(j.platform || 'boss', 8),
      title: s(j.title, 100), co: s(j.co, 60), sal: s(j.sal, 30), city: s(j.city, 20),
      exp: s(j.exp || j.wt, 20), edu: s(j.edu, 20), area: s(j.area, 20),
      isIntern: !!j.isIntern, kw: s(j.kw, 40), href: s(j.href, 400),
    };
    const ex = pool.jobs[id];
    if (ex) {
      // 已存在：补空缺字段、更新 JD，不覆盖评估 / 舆情 / 开场白 / 状态
      for (const [k, v] of Object.entries(base)) {
        if (v === '' || v == null) continue;
        if (k === 'isIntern' && v === false && ex.isIntern) continue;
        ex[k] = v;
      }
      if (jd && (!ex.jd || String(ex.jd).length < 60)) { ex.jd = jd; ex.jdAt = now; }
      if (!ex.addedAt) ex.addedAt = ex.updatedAt || now;
      ex.updatedAt = now;
      updated++;
    } else {
      pool.jobs[id] = {
        id, ...base,
        jd, jdAt: jd ? now : 0,
        batchId,
        status: 'new', appliedAt: 0, reason: '',
        addedAt: now, updatedAt: now,
      };
      added++;
    }
  }

  if (appliedIds) {
    for (const id of appliedIds) {
      const r = pool.jobs[id];
      if (r && r.status !== 'applied') { r.status = 'applied'; r.appliedAt = r.appliedAt || now; }
    }
  }

  // 清理超限的旧记录
  prune(pool);
  savePool(pool);

  // 批次记录（added 为 0 也记一条，方便看「这批采过什么」）
  const batches = loadBatches();
  batches.unshift({
    id: batchId, at: now,
    city: s(info.city, 20),
    keywords: Array.isArray(info.keywords) ? info.keywords.slice(0, 20).map(x => s(x, 40)) : [],
    type: s(info.type, 12), label: s(info.label, 12),
    mode: s(info.mode || 'collect', 10),
    platform: s(info.platform || 'boss', 8),
    added, updated,
  });
  saveBatches(batches);

  const all = Object.values(pool.jobs);
  return { batchId, added, updated, total: all.length, applied: poolStats(all).applied };
}

// ------------------------------------------------------------------ 查询
/** 列表（默认隐藏「已投递」；showApplied=true 时显示出来） */
export function listPool(filter = {}) {
  const pool = loadPool();
  const q = String(filter.query || '').trim().toLowerCase();
  const city = String(filter.city || '').trim();
  const showApplied = !!filter.showApplied;
  const plat = String(filter.platform || '').trim();
  const all = Object.values(pool.jobs);
  const jobs = all.filter(j => {
    if (!showApplied && j.status === 'applied') return false;
    if (plat && (j.platform || 'boss') !== plat) return false;
    if (city && j.city !== city) return false;
    if (filter.onlyJd && !(j.jd && String(j.jd).length >= 60)) return false;
    if (q) {
      const hay = ((j.title || '') + ' ' + (j.co || '')).toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  jobs.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  return { jobs, batches: loadBatches(), stats: poolStats(all) };
}

export function getJob(id) {
  const pool = loadPool();
  return pool.jobs[String(id)] || null;
}

/** 合并更新某个岗位，返回更新后的记录 */
export function patchJob(id, patch = {}) {
  const pool = loadPool();
  const j = pool.jobs[String(id)];
  if (!j) return null;
  Object.assign(j, patch, { updatedAt: Date.now() });
  savePool(pool);
  return j;
}

export function setStatus(id, status, extra = {}) {
  const patch = { status, ...extra };
  if (status === 'applied' && !patch.appliedAt) patch.appliedAt = Date.now();
  if (status === 'new') { patch.appliedAt = 0; patch.reason = ''; }
  return patchJob(id, patch);
}

export function setStatusMany(ids, status, extra = {}) {
  const pool = loadPool();
  const now = Date.now();
  let n = 0;
  for (const id of (ids || [])) {
    const j = pool.jobs[String(id)];
    if (!j) continue;
    j.status = status;
    Object.assign(j, extra);
    if (status === 'applied') j.appliedAt = j.appliedAt || now;
    j.updatedAt = now; n++;
  }
  savePool(pool);
  return n;
}

export function saveEval(id, ev) {
  return patchJob(id, { eval: ev });
}

export function saveGreeting(id, text, edited = false) {
  return patchJob(id, { greeting: { text: s(text, 600), edited: !!edited, at: Date.now() } });
}

export function saveRep(id, rep) {
  return patchJob(id, { rep });
}

export function removeJobs(ids) {
  const pool = loadPool();
  let n = 0;
  for (const id of (ids || [])) { if (pool.jobs[String(id)]) { delete pool.jobs[String(id)]; n++; } }
  if (n) savePool(pool);
  return n;
}

// ------------------------------------------------------------------ 舆情缓存（按公司）
export function loadRepCache() {
  ensure();
  const c = readJson(REP_FILE, {});
  return c && typeof c === 'object' && !Array.isArray(c) ? c : {};
}

export function saveRepCache(cache) {
  writeJson(REP_FILE, cache || {});
}

export const REP_TTL = 24 * 3600 * 1000;

export function repCacheGet(key) {
  const c = loadRepCache();
  const hit = c[key];
  if (!hit || !hit.checkedAt) return null;
  if (Date.now() - hit.checkedAt > REP_TTL) return null;
  return hit;
}

export function repCacheSet(key, rec) {
  const c = loadRepCache();
  c[key] = rec;
  // 只留最近 500 家公司，防止文件无限涨
  const keys = Object.keys(c);
  if (keys.length > 500) {
    keys.sort((a, b) => (c[a].checkedAt || 0) - (c[b].checkedAt || 0));
    for (const k of keys.slice(0, keys.length - 500)) delete c[k];
  }
  saveRepCache(c);
  return rec;
}
