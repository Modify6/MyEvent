// 事件统计(0.9.26):纯计算层,UI 只消费。无外部图表依赖。
// 记录集 = 过程记录(含小结) ∪ 随手记,统一为 record;「待处理」= handleStatus 为 pending
import dayjs from 'dayjs';

export const DAY = 86_400_000;
export const STATS_COLORS = { added: '#4f6ef7', done: '#22c55e', issue: '#ef4444', pending: '#f59e0b' };
export const HANDLE_LABEL = { pending: '未处理', done: '已处理', issue: '有问题' };
export const RANGES = [
  { key: '7d', label: '近7天', days: 7 },
  { key: '30d', label: '近30天', days: 30 },
  { key: '90d', label: '近90天', days: 90 },
  { key: 'year', label: '今年' },
  { key: 'all', label: '全部' },
];

const parseTrigger = (src) => {
  const m = String(src || '').match(/^由(.+?)触发(?::([\s\S]*))?$/);
  return m ? m[1] : '';
};

// 统一记录集 + 范围过滤:scope = { type:'all'|'event'|'subject', id }
export function buildRecords({ events, entries, thoughts }, scope = { type: 'all' }) {
  const evOf = new Map(events.filter((e) => !e.deleted).map((e) => [e.id, e]));
  const inScope = (eventId, subjectIds) => {
    if (!scope?.type || scope.type === 'all') return true;
    if (scope.type === 'event') return eventId === scope.id;
    return (subjectIds || []).includes(scope.id);
  };
  const recs = [];
  for (const en of entries) {
    if (en.deleted || en.system === 'merge') continue; // 合并说明是系统记录,不计入统计
    const ev = evOf.get(en.eventId);
    const subjectIds = ev?.subjectIds || [];
    if (!inScope(en.eventId, subjectIds)) continue;
    recs.push({
      id: en.id,
      type: 'entry',
      at: en.at || en.createdAt,
      createdAt: en.createdAt || en.at,
      status: en.handleStatus || 'pending',
      statusHistory: en.statusHistory || [],
      handledAt: en.handledAt || null,
      updatedAt: en.updatedAt || null,
      eventId: en.eventId,
      subjectIds,
      kind: en.kind === 'summary' ? '小结' : '过程记录',
      text: String(en.content || ''),
      editCount: (en.edits || []).length,
      categoryId: en.categoryId || '',
      triggerKind: en.triggerKind || '',
    });
  }
  for (const t of thoughts) {
    if (t.deleted) continue;
    const ev = evOf.get(t.relatedEventId);
    const subjectIds = [...(t.subjectId ? [t.subjectId] : []), ...(ev?.subjectIds || [])];
    if (!inScope(t.relatedEventId, subjectIds)) continue;
    recs.push({
      id: t.id,
      type: 'thought',
      at: t.at || t.createdAt,
      createdAt: t.createdAt || t.at,
      status: t.handleStatus || 'pending',
      statusHistory: t.statusHistory || [],
      handledAt: t.handledAt || null,
      updatedAt: t.updatedAt || null,
      eventId: t.relatedEventId || '',
      subjectIds,
      kind: t.kind || '想法',
      triggerKind: parseTrigger(t.source),
      text: String(t.content || ''),
      editCount: (t.edits || []).length,
      categoryId: t.categoryId || '',
    });
  }
  return recs.sort((a, b) => b.at - a.at);
}

// 范围内的线索(对象维度:线索挂了该对象)
export function scopeEvents(events, scope = { type: 'all' }) {
  return events.filter((e) => {
    if (e.deleted) return false;
    if (!scope?.type || scope.type === 'all') return true;
    if (scope.type === 'event') return e.id === scope.id;
    return (e.subjectIds || []).includes(scope.id);
  });
}

// 状态流转时间线:创建即未处理;无留痕的旧数据回落到 handledAt/updatedAt
export function statusTimeline(rec) {
  const tl = [{ at: rec.createdAt, from: null, to: 'pending' }];
  const h = rec.statusHistory || [];
  if (h.length) {
    for (const x of h) tl.push({ at: x.at, from: x.from || 'pending', to: x.to });
  } else if (rec.status !== 'pending') {
    tl.push({ at: rec.handledAt || rec.updatedAt || rec.createdAt, from: 'pending', to: rec.status });
  }
  return tl.sort((a, b) => a.at - b.at);
}

// 时间范围 [start, end):「全部」取最早记录当天(无记录则近 30 天)
export function resolveRange(kind, records = [], now = Date.now(), custom = null) {
  if (kind === 'custom' && custom?.start && custom?.end && custom.end >= custom.start) return { start: dayjs(custom.start).startOf('day').valueOf(), end: dayjs(custom.end).startOf('day').add(1, 'day').valueOf() };
  const end = dayjs(now).add(1, 'day').startOf('day').valueOf();
  const byDays = { '7d': 7, '30d': 30, '90d': 90 };
  if (byDays[kind]) return { start: end - byDays[kind] * DAY, end };
  if (kind === 'year') return { start: dayjs(now).startOf('year').valueOf(), end };
  let earliest = Infinity;
  for (const r of records) earliest = Math.min(earliest, r.at || r.createdAt);
  if (!Number.isFinite(earliest)) return { start: end - 30 * DAY, end };
  return { start: dayjs(earliest).startOf('day').valueOf(), end };
}

// 分桶:≤92 天按日,更长按月
export function makeBuckets(range) {
  const days = Math.round((range.end - range.start) / DAY);
  const out = [];
  if (days <= 92) {
    for (let t = range.start; t < range.end; t += DAY) out.push({ start: t, end: t + DAY, label: dayjs(t).format('M/D') });
  } else {
    let t = dayjs(range.start).startOf('month').valueOf();
    while (t < range.end) {
      const e = dayjs(t).add(1, 'month').valueOf();
      out.push({ start: t, end: e, label: dayjs(t).format('YYYY年M月') });
      t = e;
    }
  }
  return out;
}

// 每桶:新增 / 处理完成 / 标记有问题 / 新开线索 / 期末未处理存量
export function buildTrend(records, events, buckets) {
  // 每条记录的状态增量:进入 pending +1,离开 pending -1
  const deltas = records.map((r) =>
    statusTimeline(r)
      .map((x) => ({ at: x.at, to: x.to, from: x.from }))
      .filter((x) => (x.to === 'pending') !== (x.from === 'pending'))
      .map((x) => ({ at: x.at, d: x.to === 'pending' ? 1 : -1 }))
      .sort((a, b) => a.at - b.at)
  );
  const trans = records.flatMap((r) => statusTimeline(r).filter((x) => x.from !== null && (x.to === 'done' || x.to === 'issue'))).sort((a, b) => a.at - b.at);
  const recsAt = records.map((r) => r.at).sort((a, b) => a - b);
  const evAt = events.map((e) => e.startAt || e.createdAt).sort((a, b) => a - b);
  // 二分:≤t 的个数
  const le = (arr, t) => {
    let lo = 0, hi = arr.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] <= t) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const flat = deltas.flat().sort((a, b) => a.at - b.at);
  const stockAt = (t) => {
    let s = 0;
    for (const x of flat) {
      if (x.at > t) break;
      s += x.d;
    }
    return s;
  };
  return buckets.map((b) => ({
    label: b.label,
    start: b.start,
    end: b.end,
    added: le(recsAt, b.end - 1) - le(recsAt, b.start - 1),
    done: trans.filter((x) => x.at >= b.start && x.at < b.end && x.to === 'done').length,
    issue: trans.filter((x) => x.at >= b.start && x.at < b.end && x.to === 'issue').length,
    newEvents: le(evAt, b.end - 1) - le(evAt, b.start - 1),
    pending: Math.max(0, stockAt(b.end - 1)),
  }));
}

// 期末状态分布(按当时状态回放)
export function statusAt(records, t) {
  const c = { pending: 0, done: 0, issue: 0 };
  for (const r of records) {
    if ((r.createdAt || 0) > t) continue;
    let s = 'pending';
    for (const x of statusTimeline(r)) {
      if (x.at <= t) s = x.to;
      else break;
    }
    c[s] = (c[s] || 0) + 1;
  }
  return c;
}

// 时间分布:小时(24) / 星期(周一为 0)
export function timeDist(records) {
  const hours = Array(24).fill(0);
  const weekdays = Array(7).fill(0);
  for (const r of records) {
    const d = dayjs(r.at);
    hours[d.hour()]++;
    weekdays[(d.day() + 6) % 7]++;
  }
  return { hours, weekdays };
}

// 每日计数(热力日历用,key = 当天 0 点毫秒)
export function dailyCounts(records) {
  const m = {};
  for (const r of records) {
    const k = dayjs(r.at).startOf('day').valueOf();
    m[k] = (m[k] || 0) + 1;
  }
  return m;
}

// 维度排行:事件 / 对象 / 类型 / 触发源
export function rankBy(records, dim, { events = [], subjects = [], folders = [], categories = [] } = {}) {
  const evName = new Map(events.map((e) => [e.id, e.title]));
  const evOf = new Map(events.map((e) => [e.id, e]));
  const optName = (list, id) => list.find((x) => x.id === id)?.name || '(已删除)';
  const sjName = new Map(subjects.map((s) => [s.id, s.name]));
  const map = new Map();
  const add = (id, label, r) => {
    const cur = map.get(id) || { id, label, count: 0, pending: 0 };
    cur.count++;
    if (r.status === 'pending') cur.pending++;
    map.set(id, cur);
  };
  for (const r of records) {
    if (dim === 'event') {
      if (r.eventId) add(r.eventId, evName.get(r.eventId) || '(已删除)', r);
    } else if (dim === 'subject') {
      for (const sid of r.subjectIds) add(sid, sjName.get(sid) || '(已删除)', r);
      if (!r.subjectIds.length) add('', '未关联对象', r);
    } else if (dim === 'folder' || dim === 'category') {
      // 文件夹/分类挂在线索上:一条记录的线索没归类时归入「未分类」
      const ev = evOf.get(r.eventId);
      // 分类:记录单独设过用自己的,否则跟随线索
      const id = dim === 'category' && r.categoryId ? r.categoryId : ev ? (dim === 'folder' ? ev.folderId : ev.categoryId) || '' : '';
      const name = dim === 'folder' ? '未放入文件夹' : '未分类';
      add(id, id ? optName(dim === 'folder' ? folders : categories, id) : name, r);
    } else if (dim === 'kind') add(r.kind, r.kind, r);
    else if (r.triggerKind) add(r.triggerKind, r.triggerKind, r);
  }
  return [...map.values()].sort((a, b) => b.count - a.count);
}

// 环比:a 本期 b 上期
export function delta(a, b) {
  const diff = a - b;
  return { diff, pct: b > 0 ? Math.round((diff / b) * 100) : null };
}

export const sum = (arr, f = (x) => x) => arr.reduce((s, x) => s + f(x), 0);

// —— 0.9.27 处理效率 ——
// 某条记录在时刻 t 的状态
export function stateOf(rec, t) {
  if ((rec.createdAt || 0) > t) return null;
  let s = 'pending';
  for (const x of statusTimeline(rec)) {
    if (x.at <= t) s = x.to;
    else break;
  }
  return s;
}

// 未处理账龄:时刻 t 仍未处理的记录,按「放了多久」分档
export const AGE_BUCKETS = [
  { key: 'd3', label: '3 天内', max: 3, color: '#22c55e' },
  { key: 'd7', label: '4~7 天', max: 7, color: '#f59e0b' },
  { key: 'd30', label: '8~30 天', max: 30, color: '#f97316' },
  { key: 'over', label: '超过 30 天', max: Infinity, color: '#ef4444' },
];
export function aging(records, t) {
  const n = { d3: 0, d7: 0, d30: 0, over: 0 };
  for (const r of records) {
    if (stateOf(r, t) !== 'pending') continue;
    const age = (t - r.createdAt) / DAY;
    n[age <= 3 ? 'd3' : age <= 7 ? 'd7' : age <= 30 ? 'd30' : 'over']++;
  }
  return AGE_BUCKETS.map((b) => ({ key: b.key, label: b.label, color: b.color, count: n[b.key] }));
}

// 处理耗时:每次「进入未处理 → 处理完成」的时长(天);旧数据回落 创建→handledAt
export function handleDurations(records) {
  const out = [];
  for (const r of records) {
    const tl = statusTimeline(r);
    if (tl.length === 1) {
      if (r.status === 'done') out.push(Math.max(0, ((r.handledAt || r.updatedAt || r.createdAt) - r.createdAt) / DAY));
      continue;
    }
    let since = r.createdAt;
    for (const x of tl) {
      if (x.to === 'done') {
        out.push(Math.max(0, (x.at - since) / DAY));
        since = null;
      } else if (x.to === 'pending') since = x.at;
    }
  }
  return out;
}
const DUR_BUCKETS = [
  { label: '当天', max: 1 },
  { label: '1~3 天', max: 3 },
  { label: '3~7 天', max: 7 },
  { label: '7~30 天', max: 30 },
  { label: '超 30 天', max: Infinity },
];
const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : null);
// 中位数:偶数个取中间两值的平均
const median = (sorted) => (sorted.length ? (sorted.length % 2 ? sorted[sorted.length >> 1] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : null);
export const fmtDays = (d) => (d == null ? '—' : d < 1 ? `${Math.max(1, Math.round(d * 24))} 小时` : `${d < 10 ? d.toFixed(1) : Math.round(d)} 天`);
// 汇总:中位数 / 平均 / 分布 / 7 天内处理占比
export function durationSummary(records) {
  const list = handleDurations(records).sort((a, b) => a - b);
  const within7 = list.filter((d) => d <= 7).length;
  return {
    n: list.length,
    median: median(list),
    avg: list.length ? sum(list) / list.length : null,
    p90: quantile(list, 0.9),
    within7Pct: list.length ? Math.round((within7 / list.length) * 100) : null,
    // 各档互斥:每段耗时只落进第一个满足的档
    dist: DUR_BUCKETS.map((b, i) => ({ label: b.label, count: list.filter((d) => d <= b.max && (i === 0 || d > DUR_BUCKETS[i - 1].max)).length })),
  };
}

// 各事件/对象的处理耗时中位数(至少 2 次处理才列出)
export function durationBy(records, dim, { events = [], subjects = [] } = {}) {
  const groups = new Map();
  for (const r of records) {
    const keys = dim === 'event' ? (r.eventId ? [r.eventId] : []) : r.subjectIds;
    for (const k of keys) groups.set(k, [...(groups.get(k) || []), r]);
  }
  const nameOf = (id) => (dim === 'event' ? events.find((e) => e.id === id)?.title : subjects.find((s) => s.id === id)?.name) || '(已删除)';
  return [...groups.entries()]
    .map(([id, rs]) => {
      const s = durationSummary(rs);
      return { id, label: nameOf(id), median: s.median, n: s.n };
    })
    .filter((x) => x.n >= 2 && x.median != null)
    .sort((a, b) => a.median - b.median)
    .slice(0, 8);
}

// 进行中线索的年龄:开了多久、多久没新记录
export function openThreadAges(events, entries, now = Date.now()) {
  const lastOf = {};
  for (const en of entries) {
    if (en.deleted || en.system === 'merge') continue; // 合并说明是系统记录,不计入统计
    lastOf[en.eventId] = Math.max(lastOf[en.eventId] || 0, en.at || 0);
  }
  const list = events
    .filter((e) => (e.threadState || 'open') === 'open')
    .map((e) => ({
      id: e.id,
      title: e.title,
      age: Math.max(0, (now - (e.startAt || e.createdAt)) / DAY),
      idle: Math.max(0, (now - Math.max(lastOf[e.id] || 0, e.updatedAt || 0, e.startAt || 0)) / DAY),
    }))
    .sort((a, b) => b.age - a.age);
  const ages = list.map((x) => x.age).sort((a, b) => a - b);
  return { list, median: median(ages), over30: ages.filter((a) => a > 30).length, idle14: list.filter((x) => x.idle >= 14).length };
}

// 星期 × 小时热力(周一起始)
export function weekdayHourMatrix(records) {
  const m = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const r of records) {
    const d = dayjs(r.at);
    m[(d.day() + 6) % 7][d.hour()]++;
  }
  return m;
}

// 多线对比:若干事件/对象各自每桶的新增数
export function compareSeries(records, buckets, dim, ids, { events = [], subjects = [] } = {}) {
  return ids.map((id) => {
    const rs = records.filter((r) => (dim === 'event' ? r.eventId === id : r.subjectIds.includes(id)));
    return {
      id,
      label: (dim === 'event' ? events.find((e) => e.id === id)?.title : subjects.find((s) => s.id === id)?.name) || '(已删除)',
      values: buckets.map((b) => rs.filter((r) => r.at >= b.start && r.at < b.end).length),
    };
  });
}

// —— 0.9.28 ——
// 类型 × 状态:每种记录的未处理/已处理/有问题(按当前状态)
export function kindStatus(records) {
  const map = new Map();
  for (const r of records) {
    const cur = map.get(r.kind) || { label: r.kind, pending: 0, done: 0, issue: 0 };
    cur[r.status] = (cur[r.status] || 0) + 1;
    map.set(r.kind, cur);
  }
  return [...map.values()].map((x) => ({ ...x, count: x.pending + x.done + x.issue })).sort((a, b) => b.count - a.count);
}

// 反思深度:每条线索的记录数 / 小结数 / 修改次数
export function reflection(events, entries, allRecords) {
  const list = events.map((e) => {
    const rs = allRecords.filter((r) => r.type === 'entry' && r.eventId === e.id);
    return { id: e.id, title: e.title, count: rs.length, summary: rs.filter((r) => r.kind === '小结').length, edits: sum(rs, (r) => r.editCount || 0) };
  });
  const withRecords = list.filter((x) => x.count > 0);
  const totals = {
    events: withRecords.length,
    withSummary: withRecords.filter((x) => x.summary > 0).length,
    summaries: sum(withRecords, (x) => x.summary),
    edits: sum(withRecords, (x) => x.edits),
    records: sum(withRecords, (x) => x.count),
  };
  const noSummary = withRecords.filter((x) => x.summary === 0).sort((a, b) => b.count - a.count);
  return { list: withRecords.sort((a, b) => b.count - a.count), totals, noSummary };
}

// 与每日签到关联:按情绪 / 按睡眠分档,看当天的记录数与「标记有问题」次数
export const MOOD_ORDER = ['😫', '😕', '😐', '🙂', '😄'];
export function checkinCorrelation(records, checkins) {
  const dayKey = (t) => dayjs(t).format('YYYY-MM-DD');
  const byDay = {};
  const day = (t) => (byDay[dayKey(t)] = byDay[dayKey(t)] || { n: 0, issue: 0 });
  for (const r of records) day(r.at).n++;
  for (const r of records) for (const x of statusTimeline(r)) if (x.to === 'issue') day(x.at).issue++;
  // count = 日均记录数(条形长度);total = 记录总数
  const mk = (label, list) => {
    const days = list.length;
    const n = sum(list, (c) => byDay[c.date]?.n || 0);
    const issue = sum(list, (c) => byDay[c.date]?.issue || 0);
    return { id: label, label, days, total: n, issue, count: days ? +(n / days).toFixed(1) : 0 };
  };
  const sleepOf = (c) => (c.sleepMin ? c.sleepMin / 60 : null);
  return {
    days: checkins.length,
    mood: MOOD_ORDER.map((m) => mk(m, checkins.filter((c) => c.mood === m))).filter((x) => x.days > 0),
    sleep: [
      mk('不足 6 小时', checkins.filter((c) => sleepOf(c) != null && sleepOf(c) < 6)),
      mk('6~7 小时', checkins.filter((c) => sleepOf(c) != null && sleepOf(c) >= 6 && sleepOf(c) < 7)),
      mk('7~8 小时', checkins.filter((c) => sleepOf(c) != null && sleepOf(c) >= 7 && sleepOf(c) < 8)),
      mk('8 小时以上', checkins.filter((c) => sleepOf(c) != null && sleepOf(c) >= 8)),
    ].filter((x) => x.days > 0),
  };
}

// 趋势明细导出为 CSV(带 BOM,Excel 可直接打开)
export function trendCsv(trend) {
  const esc = (v) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const rows = [['时间', '新增记录', '已处理', '标记有问题', '新开线索', '期末未处理存量'], ...trend.map((x) => [x.label, x.added, x.done, x.issue, x.newEvents, x.pending])];
  return '\ufeff' + rows.map((r) => r.map(esc).join(',')).join('\r\n');
}
