// 合并(0.9.30):对象合并 / 线索合并 + 合并前备份 + 撤销 + 同步自愈
// 设计见 docs/DESIGN-classify-merge.md 第 7 节。一次合并 = 若干源逐个并到一条目标,每个源存一份备份(mergeLogs)
import { putRow } from '../db/repo.js';
import { uuid } from './util.js';

const now0 = () => Date.now();
const snap = (row) => JSON.parse(JSON.stringify(row));
const tableOf = (kind) => (kind === 'event' ? 'events' : 'subjects');

// —— 规划(纯函数,供预览与测试) ——
// 线索合并后目标长什么样,以及有哪些需要提醒的差异
export function planEventMerge(sources, target) {
  const cats = [...new Set(sources.map((s) => s.categoryId).filter(Boolean))];
  const states = [...new Set([...sources, target].map((x) => x.threadState || 'open'))];
  const merged = {
    subjectIds: [...new Set([...(target.subjectIds || []), ...sources.flatMap((s) => s.subjectIds || [])])],
    startAt: Math.min(...[target, ...sources].map((x) => x.startAt ?? Infinity)),
    categoryId: target.categoryId || cats[0] || '',
    folderId: target.folderId || [...new Set(sources.map((s) => s.folderId).filter(Boolean))][0] || '',
    // 一句话事实:目标没有用源的;都有则目标在前、源的换行接在后(去重)
    fact: [target.fact, ...sources.map((s) => s.fact)].map((x) => String(x || '').trim()).filter((x, i, a) => x && a.indexOf(x) === i).join('\n'),
    aliases: [...(target.aliases || []), ...sources.map((s) => s.title)],
  };
  const warns = [];
  if (states.length > 1) warns.push('状态不同,合并后以目标为准');
  if (target.categoryId && cats.some((c) => c !== target.categoryId)) warns.push('分类不同,保留目标的分类');
  if (target.fact && sources.some((s) => s.fact)) warns.push('两边都有「一句话事实」,会拼接在一起');
  return { ...merged, warns };
}

export function planSubjectMerge(sources, target) {
  const warns = [];
  if (target.currentView && sources.some((s) => s.currentView)) warns.push('两边都有「当前观点」,保留目标的');
  return { aliases: [...(target.aliases || []), ...sources.map((s) => s.name)], warns };
}

// —— 执行 ——
// kind='event'  :children = { entries, thoughts }   (记录按 eventId / relatedEventId 改挂目标)
// kind='subject':children = { events, thoughts, predictions }
// 返回本次生成的 mergeLogs 行(每个源一条)
export async function applyMerge(kind, sources, target, children, { now = now0() } = {}) {
  if (!sources.length) throw new Error('没有要合并的源');
  if (!target || target.deleted || sources.some((s) => s.id === target.id)) throw new Error('合并目标无效');
  const table = tableOf(kind);
  const logs = [];
  let cur = { ...target };
  for (const src of sources) {
    const targetBefore = snap(cur);
    const moved = { entries: [], thoughts: [], events: [], predictions: [] };
    // 对象合并:线索原来的关联对象(撤销时原样还原;一条线索可能同时挂了源和目标)
    const origSubjects = {};
    if (kind === 'event') {
      for (const en of children.entries) {
        if (en.deleted || en.eventId !== src.id) continue;
        await putRow('eventEntries', {
          ...en,
          eventId: target.id,
          edits: [...(en.edits || []), { at: now, content: en.content, triggerKind: en.triggerKind || '', triggerNote: en.triggerNote || '', mergedFrom: src.id }],
        });
        moved.entries.push(en.id);
      }
      for (const t of children.thoughts) {
        if (t.deleted || t.relatedEventId !== src.id) continue;
        await putRow('thoughts', { ...t, relatedEventId: target.id, edits: [...(t.edits || []), { at: now, content: t.content, kind: t.kind, source: t.source || '', mergedFrom: src.id }] });
        moved.thoughts.push(t.id);
      }
      const { warns, ...merged } = planEventMerge([src], cur); // warns 只给预览用,不落库
      cur = { ...cur, ...merged };
    } else {
      for (const ev of children.events) {
        if (ev.deleted || !(ev.subjectIds || []).includes(src.id)) continue;
        // 已挂了目标的线索去重,不重复
        origSubjects[ev.id] = ev.subjectIds;
        await putRow('events', { ...ev, subjectIds: [...new Set(ev.subjectIds.map((id) => (id === src.id ? target.id : id)))] });
        moved.events.push(ev.id);
      }
      for (const t of children.thoughts) {
        if (t.deleted || t.subjectId !== src.id) continue;
        await putRow('thoughts', { ...t, subjectId: target.id, edits: [...(t.edits || []), { at: now, content: t.content, kind: t.kind, source: t.source || '', mergedFromSubject: src.id }] });
        moved.thoughts.push(t.id);
      }
      for (const p of children.predictions) {
        if (p.deleted || p.subjectId !== src.id) continue;
        await putRow('predictions', { ...p, subjectId: target.id });
        moved.predictions.push(p.id);
      }
      const { warns, ...merged } = planSubjectMerge([src], cur);
      cur = { ...cur, ...merged };
    }
    await putRow(table, cur);
    const log = {
      id: uuid(),
      kind,
      sourceId: src.id,
      targetId: target.id,
      sourceRow: snap(src), // 源整行改前的样子
      targetRow: targetBefore, // 目标在并入这个源之前的样子
      movedIds: moved, // 只存被挪走的记录 id
      origSubjects: kind === 'subject' ? origSubjects : undefined, // 线索原来的关联对象(仅对象合并)
      noteId: null,
      undoneAt: null,
      createdAt: now,
    };
    if (kind === 'event') {
      // 合并说明:进目标时间线,可从这里撤销
      log.noteId = uuid();
      await putRow('eventEntries', {
        id: log.noteId,
        eventId: target.id,
        kind: 'record',
        content: `由「${src.title}」合并而来`,
        triggerKind: '',
        triggerNote: '',
        at: now,
        handleStatus: 'done',
        edits: [],
        system: 'merge',
        mergeLogId: log.id,
        createdAt: now,
      });
    }
    await putRow('mergeLogs', log);
    await putRow(table, { ...src, deleted: 1, mergedInto: target.id });
    logs.push(log);
  }
  // 备份保留策略:同一目标只留最近 MERGE_LOG_KEEP 次未撤销的备份(超出的只是不能再撤销,不影响数据)
  const { db } = await import('../db/schema.js');
  const kept = (await db.mergeLogs.toArray()).filter((x) => !x.undoneAt && !x.deleted && x.targetId === target.id).sort((a, b) => b.createdAt - a.createdAt);
  for (const old of kept.slice(MERGE_LOG_KEEP)) await putRow('mergeLogs', { ...old, deleted: 1 });
  return logs;
}

// —— 撤销 ——
// 只反转合并改动的字段;合并之后对目标的其它修改(改标题、改状态、新记的内容)保留
export function reverseEventTarget(cur, before, source) {
  const next = { ...cur };
  next.aliases = (cur.aliases || []).filter((a) => a !== source.title);
  const own = new Set(before.subjectIds || []);
  next.subjectIds = (cur.subjectIds || []).filter((id) => own.has(id) || !(source.subjectIds || []).includes(id));
  if (source.startAt != null && cur.startAt === Math.min(before.startAt ?? Infinity, source.startAt)) next.startAt = before.startAt;
  if (!before.categoryId && cur.categoryId === source.categoryId) next.categoryId = '';
  if (!before.folderId && cur.folderId === source.folderId) next.folderId = '';
  if (String(source.fact || '').trim() && cur.fact === planEventMerge([source], before).fact) next.fact = before.fact || '';
  return next;
}
export function reverseSubjectTarget(cur, before, source) {
  return { ...cur, aliases: (cur.aliases || []).filter((a) => a !== source.name) };
}

// 撤销一次合并。返回 { restored, skipped }:挪回的条数、期间已被删除而保持删除的条数
export async function undoMerge(logId, { now = now0() } = {}) {
  const { db } = await import('../db/schema.js');
  const log = await db.mergeLogs.get(logId);
  if (!log) throw new Error('找不到这次合并的备份');
  if (log.undoneAt) throw new Error('这次合并已经撤销过了');
  const table = tableOf(log.kind);
  const target = await db.table(table).get(log.targetId);
  if (!target || target.deleted) throw new Error('目标已被删除,无法撤销');
  if (target.mergedInto) throw new Error('目标已被合并到别处,请先撤销那一次合并');
  // 同一目标上之后还有未撤销的合并:必须按倒序撤销
  const later = (await db.mergeLogs.toArray()).filter((x) => x.id !== log.id && !x.undoneAt && x.targetId === log.targetId && x.createdAt > log.createdAt);
  if (later.length) throw new Error(`这条线索之后又合并过别的线索,请先撤销最近的那一次`);
  const before = log.targetRow;
  const source = { ...log.sourceRow, deleted: 0, mergedInto: '' };
  let restored = 0;
  let skipped = 0;
  const trace = (extra) => ({ at: now, mergeUndone: log.id, ...extra });
  const m = log.movedIds || {};
  if (log.kind === 'event') {
    for (const id of m.entries || []) {
      const en = await db.eventEntries.get(id);
      if (!en || en.eventId !== log.targetId) continue;
      if (en.deleted) {
        skipped++;
        continue;
      }
      await putRow('eventEntries', { ...en, eventId: log.sourceId, edits: [...(en.edits || []), trace({ content: en.content, triggerKind: en.triggerKind || '', triggerNote: en.triggerNote || '' })] });
      restored++;
    }
    for (const id of m.thoughts || []) {
      const t = await db.thoughts.get(id);
      if (!t || t.relatedEventId !== log.targetId) continue;
      if (t.deleted) {
        skipped++;
        continue;
      }
      await putRow('thoughts', { ...t, relatedEventId: log.sourceId, edits: [...(t.edits || []), trace({ content: t.content, kind: t.kind, source: t.source || '' })] });
      restored++;
    }
    await putRow(table, reverseEventTarget(target, before, log.sourceRow));
  } else {
    for (const id of m.events || []) {
      const ev = await db.events.get(id);
      if (!ev || !(ev.subjectIds || []).includes(log.targetId)) continue;
      if (ev.deleted) {
        skipped++;
        continue;
      }
      // 原来的关联对象原样还原;合并后关联对象又被改过(和合并结果对不上)则只把目标换回源
      const orig = log.origSubjects?.[ev.id];
      const merged = orig ? [...new Set(orig.map((x) => (x === log.sourceId ? log.targetId : x)))] : null;
      const same = merged && merged.length === ev.subjectIds.length && merged.every((x) => ev.subjectIds.includes(x));
      await putRow('events', { ...ev, subjectIds: same ? orig : ev.subjectIds.map((x) => (x === log.targetId ? log.sourceId : x)) });
      restored++;
    }
    for (const id of m.thoughts || []) {
      const t = await db.thoughts.get(id);
      if (!t || t.subjectId !== log.targetId) continue;
      if (t.deleted) {
        skipped++;
        continue;
      }
      await putRow('thoughts', { ...t, subjectId: log.sourceId, edits: [...(t.edits || []), trace({ content: t.content, kind: t.kind, source: t.source || '' })] });
      restored++;
    }
    for (const id of m.predictions || []) {
      const p = await db.predictions.get(id);
      if (!p || p.subjectId !== log.targetId || p.deleted) continue;
      await putRow('predictions', { ...p, subjectId: log.sourceId });
      restored++;
    }
    await putRow(table, reverseSubjectTarget(target, before, log.sourceRow));
  }
  await putRow(table, source);
  if (log.noteId) {
    const note = await db.eventEntries.get(log.noteId);
    if (note && !note.deleted) await putRow('eventEntries', { ...note, deleted: 1 });
  }
  await putRow('mergeLogs', { ...log, undoneAt: now });
  return { restored, skipped };
}

// —— 同步自愈 ——
// 另一台设备在合并之后、同步之前,往「已被合并的源」里写了记录:同步过来后这些记录指向一条
// 已删除的线索/对象。这里按 mergedInto 把它们改挂到目标。只认 mergedInto,不认普通删除。
export async function healMerged({ now = now0() } = {}) {
  const { db } = await import('../db/schema.js');
  const evTo = new Map();
  for (const e of await db.events.toArray()) if (e.deleted && e.mergedInto) evTo.set(e.id, e.mergedInto);
  const sjTo = new Map();
  for (const s of await db.subjects.toArray()) if (s.deleted && s.mergedInto) sjTo.set(s.id, s.mergedInto);
  let fixed = 0;
  if (evTo.size) {
    for (const en of await db.eventEntries.toArray()) {
      const to = evTo.get(en.eventId);
      if (en.deleted || !to) continue;
      await putRow('eventEntries', { ...en, eventId: to, edits: [...(en.edits || []), { at: now, content: en.content, triggerKind: en.triggerKind || '', triggerNote: en.triggerNote || '', mergedFrom: en.eventId, synced: true }] });
      fixed++;
    }
    for (const t of await db.thoughts.toArray()) {
      const to = evTo.get(t.relatedEventId);
      if (t.deleted || !to) continue;
      await putRow('thoughts', { ...t, relatedEventId: to, edits: [...(t.edits || []), { at: now, content: t.content, kind: t.kind, source: t.source || '', mergedFrom: t.relatedEventId, synced: true }] });
      fixed++;
    }
  }
  if (sjTo.size) {
    for (const ev of await db.events.toArray()) {
      if (ev.deleted || !(ev.subjectIds || []).some((id) => sjTo.has(id))) continue;
      await putRow('events', { ...ev, subjectIds: ev.subjectIds.map((id) => sjTo.get(id) || id) });
      fixed++;
    }
    for (const t of await db.thoughts.toArray()) {
      const to = sjTo.get(t.subjectId);
      if (t.deleted || !to) continue;
      await putRow('thoughts', { ...t, subjectId: to, edits: [...(t.edits || []), { at: now, content: t.content, kind: t.kind, source: t.source || '', mergedFromSubject: t.subjectId, synced: true }] });
      fixed++;
    }
    for (const p of await db.predictions.toArray()) {
      const to = sjTo.get(p.subjectId);
      if (p.deleted || !to) continue;
      await putRow('predictions', { ...p, subjectId: to });
      fixed++;
    }
  }
  return fixed;
}

// 备份保留策略:每个目标只留最近 50 次未撤销的合并(超过的只是不能再撤销,不影响数据)
export const MERGE_LOG_KEEP = 50;
