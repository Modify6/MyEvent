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
    if (en.deleted) continue;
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
export function resolveRange(kind, records = [], now = Date.now()) {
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
export function rankBy(records, dim, { events = [], subjects = [] } = {}) {
  const evName = new Map(events.map((e) => [e.id, e.title]));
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
