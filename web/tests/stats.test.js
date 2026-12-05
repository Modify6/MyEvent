// 事件统计(0.9.26)计算层测试
import { describe, expect, it } from 'vitest';
import dayjs from 'dayjs';
import {
  buildRecords, scopeEvents, statusTimeline, resolveRange, makeBuckets, buildTrend, statusAt, timeDist, dailyCounts, rankBy, delta, DAY,
  aging, durationSummary, handleDurations, durationBy, fmtDays, openThreadAges, weekdayHourMatrix, compareSeries,
  kindStatus, reflection, checkinCorrelation, trendCsv,
} from '../src/lib/stats.js';

const d = (s, h = 10) => dayjs(s).hour(h).minute(0).second(0).valueOf();
const d0 = (s) => dayjs(s).startOf('day').valueOf();
const ev1 = { id: 'e1', title: '线索一', subjectIds: ['s1'], startAt: d('2026-11-01'), createdAt: d('2026-11-01') };
const ev2 = { id: 'e2', title: '线索二', subjectIds: [], startAt: d('2026-11-20'), createdAt: d('2026-11-20') };
const events = [ev1, ev2, { id: 'e3', title: '已删', subjectIds: [], deleted: 1 }];
const entries = [
  { id: 'a', eventId: 'e1', kind: 'record', content: '甲', at: d('2026-11-02', 8), createdAt: d('2026-11-02', 8), handleStatus: 'pending' },
  { id: 'b', eventId: 'e1', kind: 'summary', content: '乙', at: d('2026-11-03', 22), createdAt: d('2026-11-03', 22), handleStatus: 'done', handledAt: d('2026-11-05'), statusHistory: [{ at: d('2026-11-05'), from: 'pending', to: 'done' }] },
  // 有问题 → 重开回未处理
  { id: 'c', eventId: 'e2', kind: 'record', content: '丙', at: d('2026-11-04', 10), createdAt: d('2026-11-04', 10), handleStatus: 'pending', statusHistory: [
    { at: d('2026-11-04', 12), from: 'pending', to: 'issue' }, { at: d('2026-11-06'), from: 'issue', to: 'pending' }] },
  // 旧数据:无留痕,回落 handledAt
  { id: 'x', eventId: 'e1', kind: 'record', content: '旧', at: d('2026-11-01', 6), createdAt: d('2026-11-01', 6), handleStatus: 'done', handledAt: d('2026-11-02', 9) },
  { id: 'z', eventId: 'e1', kind: 'record', content: '删', deleted: 1, at: d('2026-11-02'), createdAt: d('2026-11-02') },
];
const thoughts = [
  { id: 't1', content: '想', subjectId: 's1', kind: '想法', source: '由会议触发:周会', at: d('2026-11-07', 23), createdAt: d('2026-11-07', 23), handleStatus: 'pending' },
  { id: 't2', content: '关联线索', relatedEventId: 'e2', kind: '疑问', source: '', at: d('2026-11-08', 23), createdAt: d('2026-11-08', 23), handleStatus: 'pending' },
];
const all = { events, entries, thoughts };

describe('buildRecords', () => {
  it('全部:过程记录 ∪ 随手记,不含已删除,倒序', () => {
    const r = buildRecords(all);
    expect(r.map((x) => x.id)).toEqual(['t2', 't1', 'c', 'b', 'a', 'x']);
  });
  it('按事件过滤:含挂到该线索的随手记', () => {
    expect(buildRecords(all, { type: 'event', id: 'e2' }).map((x) => x.id)).toEqual(['t2', 'c']);
  });
  it('按对象过滤:线索挂的对象 + 随手记直接挂的对象', () => {
    expect(buildRecords(all, { type: 'subject', id: 's1' }).map((x) => x.id).sort()).toEqual(['a', 'b', 't1', 'x']);
  });
  it('随手记触发源从 source 解析;小结单独成类型', () => {
    const r = buildRecords(all);
    expect(r.find((x) => x.id === 't1').triggerKind).toBe('会议');
    expect(r.find((x) => x.id === 'b').kind).toBe('小结');
  });
});

describe('scopeEvents', () => {
  it('排除已删除,按对象取挂了该对象的线索', () => {
    expect(scopeEvents(events).map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(scopeEvents(events, { type: 'subject', id: 's1' }).map((e) => e.id)).toEqual(['e1']);
  });
});

describe('statusTimeline / 存量', () => {
  it('无留痕的旧数据回落到 handledAt', () => {
    const tl = statusTimeline(buildRecords(all).find((x) => x.id === 'x'));
    expect(tl.map((x) => x.to)).toEqual(['pending', 'done']);
    expect(tl[1].at).toBe(d('2026-11-02', 9));
  });
  it('逐日:新增 / 处理 / 有问题 / 重开后的未处理存量', () => {
    const r = buildRecords(all, { type: 'all' });
    const range = { start: d0('2026-11-02'), end: d0('2026-11-08') };
    const t = buildTrend(r, scopeEvents(events), makeBuckets(range));
    const day = (s) => t.find((x) => dayjs(x.start).format('D') === String(s));
    expect(t.length).toBe(6);
    expect(day(2)).toMatchObject({ added: 1, done: 1, issue: 0, pending: 1 }); // 仅 a 未处理(c 尚未建;x 当天 9 点处理)
    expect(day(3).added).toBe(1);
    expect(day(4)).toMatchObject({ added: 1, issue: 1, pending: 2 }); // a、b 未处理;c 标记有问题
    expect(day(5)).toMatchObject({ done: 1, newEvents: 0 });
    expect(day(6).pending).toBe(2); // c 重开
    expect(day(7)).toMatchObject({ added: 1, pending: 3 });
  });
  it('新开线索按 startAt 落桶', () => {
    const range = { start: d('2026-11-01'), end: d('2026-12-01') };
    const t = buildTrend(buildRecords(all), scopeEvents(events), makeBuckets(range));
    expect(t.reduce((s, x) => s + x.newEvents, 0)).toBe(2);
  });
});

describe('statusAt', () => {
  it('回放到指定时刻的状态分布', () => {
    const r = buildRecords(all, { type: 'all' });
    expect(statusAt(r, d('2026-11-03', 23))).toEqual({ pending: 2, done: 1, issue: 0 });
    expect(statusAt(r, d('2026-11-04', 13))).toEqual({ pending: 2, done: 1, issue: 1 }); // a、b 未处理
    expect(statusAt(r, d('2026-11-09'))).toEqual({ pending: 4, done: 2, issue: 0 });
  });
});

describe('范围与分桶', () => {
  it('近 N 天 / 今年 / 全部(取最早记录当天)', () => {
    const now = d('2026-11-10', 15);
    expect(resolveRange('7d', [], now).end - resolveRange('7d', [], now).start).toBe(7 * DAY);
    expect(resolveRange('year', [], now).start).toBe(d0('2026-01-01'));
    const r = buildRecords(all);
    expect(resolveRange('all', r, now).start).toBe(d0('2026-11-01'));
    expect(resolveRange('all', [], now).start).toBe(d0('2026-10-12'));
  });
  it('自定义区间:含首尾两天;只选同一天也可用', () => {
    const c = { start: d0('2026-11-03'), end: d0('2026-11-05') };
    const r = resolveRange('custom', [], d('2026-11-10'), c);
    expect(r).toEqual({ start: d0('2026-11-03'), end: d0('2026-11-06') });
    expect(resolveRange('custom', [], d('2026-11-10'), { start: d0('2026-11-05'), end: d0('2026-11-05') })).toEqual({ start: d0('2026-11-05'), end: d0('2026-11-06') });
    // 没选完整则回落到默认规则(等同「全部」)
    expect(resolveRange('custom', [], d('2026-11-10'), null).start).toBe(d0('2026-10-12'));
  });
  it('≤92 天按日,更长按月', () => {
    expect(makeBuckets({ start: d('2026-11-01'), end: d('2026-11-08') }).length).toBe(7);
    const m = makeBuckets({ start: d0('2026-01-15'), end: d0('2026-06-01') });
    expect(m.length).toBe(5);
    expect(m[0].label).toBe('2026年1月');
  });
});

describe('时间分布 / 排行', () => {
  it('小时 24 桶、星期周一起始', () => {
    const { hours, weekdays } = timeDist(buildRecords(all));
    expect(hours.length).toBe(24);
    expect(hours[23]).toBe(2);
    expect(hours[6]).toBe(1);
    expect(weekdays.length).toBe(7);
    expect(weekdays.reduce((s, x) => s + x, 0)).toBe(6);
    // 2026-11-02 是周一
    expect(weekdays[0]).toBe(1);
    expect(weekdays[6]).toBe(2); // x 与 t2 在周日
  });
  it('每日计数', () => {
    const m = dailyCounts(buildRecords(all));
    expect(Object.values(m).reduce((s, x) => s + x, 0)).toBe(6);
  });
  it('排行:事件 / 对象(未关联归入「未关联对象」)/ 类型 / 触发源', () => {
    const r = buildRecords(all);
    const subjects = [{ id: 's1', name: '张三' }];
    expect(rankBy(r, 'event', { events }).map((x) => [x.label, x.count])).toEqual([['线索一', 3], ['线索二', 2]]);
    const sj = rankBy(r, 'subject', { subjects });
    expect(sj.find((x) => x.label === '张三')).toMatchObject({ count: 4, pending: 2 });
    expect(sj.find((x) => x.label === '未关联对象').count).toBe(2);
    expect(rankBy(r, 'kind')[0].label).toBe('过程记录');
    expect(rankBy(r, 'trigger')).toEqual([{ id: '会议', label: '会议', count: 1, pending: 1 }]);
  });
  it('环比', () => {
    expect(delta(12, 10)).toEqual({ diff: 2, pct: 20 });
    expect(delta(3, 0).pct).toBeNull();
  });
});

describe('0.9.27 处理效率', () => {
  const r = buildRecords(all);
  it('账龄:时刻 t 仍未处理的按放了多久分档', () => {
    const t = d0('2026-11-10');
    const a = aging(r, t);
    // 期末未处理:a(11-02)、c(11-04)、t1(11-07)、t2(11-08);b、x 已处理
    // a 放了 7.67 天 → 落入 8~30 天档;各档互斥不累计
    expect(a.map((x) => [x.key, x.count])).toEqual([['d3', 2], ['d7', 1], ['d30', 1], ['over', 0]]);
    expect(aging(r, d0('2026-12-20')).find((x) => x.key === 'over').count).toBe(4);
  });
  it('处理耗时:b 2 天多、x 1 天;小结/分布/7 天内占比', () => {
    const s = durationSummary(r);
    expect(s.n).toBe(2);
    // 中位数:x 1.125 天、b 1.5 天 → 平均 1.3125
    expect(s.median).toBeCloseTo(1.3125, 5);
    expect(s.within7Pct).toBe(100);
    expect(s.dist.map((x) => x.count)).toEqual([0, 2, 0, 0, 0]); // 各档互斥
    expect(fmtDays(0.3)).toBe('7 小时');
    expect(fmtDays(2.5)).toBe('2.5 天');
    expect(fmtDays(null)).toBe('—');
  });
  it('重开后再次处理会各计一次', () => {
    const rec = { id: 'q', at: d0('2026-11-01') + 3600000, createdAt: d0('2026-11-01') + 3600000, status: 'done', statusHistory: [], handledAt: null, updatedAt: null, eventId: 'e2', subjectIds: [], kind: '过程记录', triggerKind: '' };
    rec.statusHistory = [
      { at: d0('2026-11-02'), from: 'pending', to: 'done' }, { at: d0('2026-11-03'), from: 'done', to: 'pending' }, { at: d0('2026-11-07'), from: 'pending', to: 'done' },
    ];
    expect(handleDurations([rec]).map((x) => Math.round(x))).toEqual([1, 4]);
  });
  it('各事件的处理耗时中位数,不足 2 次不列,从快到慢', () => {
    const by = durationBy(r, 'event', { events });
    expect(by.map((x) => [x.label, x.n])).toEqual([['线索一', 2]]);
    expect(durationBy(r, 'subject', { subjects: [{ id: 's1', name: '张三' }] })).toEqual([{ id: 's1', label: '张三', median: 1.3125, n: 2 }]);
  });
  it('进行中线索的年龄:开了多久、多久没记录', () => {
    const evs = [
      { id: 'e1', title: '老', startAt: d0('2026-09-01'), updatedAt: d0('2026-09-01') },
      { id: 'e2', title: '新', startAt: d0('2026-11-05'), updatedAt: d0('2026-11-05'), threadState: 'done' },
      { id: 'e3', title: '中', startAt: d0('2026-10-20'), updatedAt: d0('2026-11-08') },
    ];
    const ens = [{ eventId: 'e1', at: d0('2026-09-03') }, { eventId: 'e2', at: d0('2026-11-06') }];
    const a = openThreadAges(evs, ens, d0('2026-11-10'));
    expect(a.list.map((x) => x.title)).toEqual(['老', '中']);
    expect(a.list[0]).toMatchObject({ age: 70, idle: 68 });
    expect(a.list[1]).toMatchObject({ age: 21, idle: 2 });
    expect(a).toMatchObject({ median: 45.5, over30: 1, idle14: 1 });
  });
  it('星期 × 小时热力', () => {
    const m = weekdayHourMatrix(r);
    expect(m.length).toBe(7);
    expect(m.flat().reduce((s, x) => s + x, 0)).toBe(6);
    expect(m[0][8]).toBe(1); // a:周一 8 点
    expect(m[6][6]).toBe(1); // x:周日 6 点
  });
  it('多线对比:各序列每桶新增数', () => {
    const b = makeBuckets({ start: d0('2026-11-02'), end: d0('2026-11-08') });
    const cs = compareSeries(r, b, 'event', ['e2'], { events });
    expect(cs).toEqual([{ id: 'e2', label: '线索二', values: [0, 0, 1, 0, 0, 0] }]); // t2 在 11-08,范围外
  });
});

describe('0.9.28 统计扩展', () => {
  const r = buildRecords(all);
  it('排行:文件夹 / 分类(线索没归类归入「未放入文件夹」「未分类」)', () => {
    const evs = [...events, { id: 'e9', title: '带归类', subjectIds: [], folderId: 'f1', categoryId: 'c1', startAt: d('2026-11-05'), createdAt: d('2026-11-05') }];
    const ens = [...entries, { id: 'f', eventId: 'e9', kind: 'record', content: '归', at: d('2026-11-05'), createdAt: d('2026-11-05'), handleStatus: 'pending' }];
    const rr = buildRecords({ events: evs, entries: ens, thoughts });
    const opts = { events: evs, folders: [{ id: 'f1', name: '工作' }], categories: [{ id: 'c1', name: '研发' }] };
    expect(rankBy(rr, 'folder', opts).map((x) => [x.label, x.count])).toEqual([['未放入文件夹', 6], ['工作', 1]]); // 6 条的线索都没放文件夹
    expect(rankBy(rr, 'category', opts).map((x) => [x.label, x.count])).toEqual([['未分类', 6], ['研发', 1]]);
  });
  it('类型 × 状态', () => {
    expect(kindStatus(r)).toEqual([
      { label: '过程记录', pending: 2, done: 1, issue: 0, count: 3 },
      // 数量相同的按首次出现顺序(记录集按时间倒序)
      { label: '疑问', pending: 1, done: 0, issue: 0, count: 1 },
      { label: '想法', pending: 1, done: 0, issue: 0, count: 1 },
      { label: '小结', pending: 0, done: 1, issue: 0, count: 1 },
    ]);
  });
  it('小结与修改:每条线索的记录/小结/修改,没写过小结的另列', () => {
    const rf = reflection(scopeEvents(events), entries, r);
    expect(rf.totals).toEqual({ events: 2, withSummary: 1, summaries: 1, edits: 0, records: 4 });
    expect(rf.list.map((x) => [x.title, x.count, x.summary])).toEqual([['线索一', 3, 1], ['线索二', 1, 0]]);
    expect(rf.noSummary.map((x) => x.title)).toEqual(['线索二']);
  });
  it('与签到对照:按情绪 / 睡眠的日均记录数', () => {
    const cs = [
      { date: '2026-11-02', mood: '😐', sleepMin: 420 },
      { date: '2026-11-09', mood: '😄', sleepMin: 500 },
    ];
    const c = checkinCorrelation(r, cs);
    expect(c.days).toBe(2);
    expect(c.mood.map((x) => [x.label, x.count, x.total, x.days])).toEqual([['😐', 1, 1, 1], ['😄', 0, 0, 1]]);
    expect(c.sleep.map((x) => [x.label, x.count])).toEqual([['7~8 小时', 1], ['8 小时以上', 0]]); // 420 分钟 = 7 小时
  });
  it('CSV:带 BOM、表头、每桶一行,含逗号的值加引号', () => {
    const tr = buildTrend(r, scopeEvents(events), makeBuckets({ start: d0('2026-11-02'), end: d0('2026-11-04') }));
    const csv = trendCsv([{ ...tr[0], label: 'a,b' }, tr[1]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv.slice(1).split(String.fromCharCode(13, 10))).toEqual(['时间,新增记录,已处理,标记有问题,新开线索,期末未处理存量', '"a,b",1,1,0,0,1', '11/3,1,0,0,0,2']);
  });
});
