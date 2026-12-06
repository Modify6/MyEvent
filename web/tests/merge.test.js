// 合并测试(0.9.30):线索/对象合并的字段规则、多源合并、备份与撤销、同步自愈(fake-indexeddb)
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/db/schema.js';
import { applyMerge, undoMerge, healMerged, planEventMerge, planSubjectMerge, reverseEventTarget } from '../src/lib/merge.js';

const base = { fact: '', note: '', location: '', endAt: null, threadState: 'open', subjectIds: [], deleted: 0, edits: [] };
const ev = (id, extra = {}) => ({ ...base, id, title: '线索' + id, startAt: 100, createdAt: 1, updatedAt: 1, ...extra });
const en = (id, eventId, extra = {}) => ({ id, eventId, kind: 'record', content: '记录' + id, triggerKind: '', triggerNote: '', at: 10, handleStatus: 'pending', edits: [], createdAt: 1, updatedAt: 1, deleted: 0, ...extra });
const th = (id, extra = {}) => ({ id, subjectId: '', relatedEventId: '', content: '随手记' + id, kind: '想法', at: 10, source: '', edits: [], createdAt: 1, updatedAt: 1, deleted: 0, ...extra });
const put = async (table, ...rows) => db.table(table).bulkPut(rows);
const all = (table) => db.table(table).toArray();
const one = async (table, id) => (await db.table(table).get(id)) || {};
const CHILD = async () => ({ entries: await all('eventEntries'), thoughts: await all('thoughts'), events: await all('events'), predictions: await all('predictions') });

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
});

describe('线索合并规划', () => {
  it('关联对象取并集、开始时间取较早、分类/文件夹目标有则保留', () => {
    const p = planEventMerge(
      [ev('a', { subjectIds: ['s1'], startAt: 50, categoryId: 'c2', folderId: 'f2' }), ev('b', { subjectIds: ['s2'], startAt: 80, categoryId: 'c2' })],
      ev('t', { subjectIds: ['s1', 's3'], startAt: 100, categoryId: 'c1' })
    );
    expect(p.subjectIds).toEqual(['s1', 's3', 's2']);
    expect(p.startAt).toBe(50);
    expect(p.categoryId).toBe('c1');
    expect(p.folderId).toBe('f2');
    expect(p.aliases).toEqual(['线索a', '线索b']);
    expect(p.warns).toEqual(['分类不同,保留目标的分类']);
  });
  it('目标没有分类/文件夹就用源的;一句话事实去重拼接;状态不同给提醒', () => {
    const p = planEventMerge([ev('a', { fact: '事实一', threadState: 'done' }), ev('b', { fact: '事实一' })], ev('t', { fact: '目标事实' }));
    expect(p.fact).toBe('目标事实\n事实一');
    expect(p.warns).toEqual(['状态不同,合并后以目标为准', '两边都有「一句话事实」,会拼接在一起']);
    expect(planEventMerge([ev('a', { folderId: 'f1' })], ev('t')).folderId).toBe('f1');
  });
  it('对象合并:源名称进曾用名', () => {
    expect(planSubjectMerge([{ name: '甲', currentView: 'x' }], { name: '乙', aliases: [], currentView: 'y' })).toEqual({ aliases: ['甲'], warns: ['两边都有「当前观点」,保留目标的'] });
  });
});

describe('线索合并执行', () => {
  it('记录改挂目标并留痕;目标字段按规则更新;源软删除并标记合并去向;写备份和合并说明', async () => {
    await put('events', ev('a', { fact: '源事实', startAt: 60 }), ev('t', { startAt: 100 }));
    await put('eventEntries', en('1', 'a'), en('2', 't'), en('3', 'a', { deleted: 1 }));
    await put('thoughts', th('x', { relatedEventId: 'a' }), th('y', { relatedEventId: 't' }));
    const src = await one('events', 'a');
    const tgt = await one('events', 't');
    const logs = await applyMerge('event', [src], tgt, await CHILD(), { now: 500 });
    expect(logs).toHaveLength(1);
    expect(await one('eventEntries', '1')).toMatchObject({ eventId: 't' });
    expect((await one('eventEntries', '1')).edits.at(-1)).toMatchObject({ mergedFrom: 'a' });
    expect(await one('eventEntries', '2')).toMatchObject({ eventId: 't' });
    expect((await one('eventEntries', '2')).edits).toHaveLength(0);
    expect((await one('eventEntries', '3')).deleted).toBe(1); // 已删除的不动
    expect(await one('thoughts', 'x')).toMatchObject({ relatedEventId: 't' });
    const t2 = await one('events', 't');
    expect(t2).toMatchObject({ fact: '源事实', startAt: 60, aliases: ['线索a'] });
    expect(t2.warns).toBeUndefined();
    expect(await one('events', 'a')).toMatchObject({ deleted: 1, mergedInto: 't' });
    const log = await one('mergeLogs', logs[0].id);
    expect(log).toMatchObject({ kind: 'event', sourceId: 'a', targetId: 't', movedIds: { entries: ['1'], thoughts: ['x'], events: [], predictions: [] } });
    expect(log.sourceRow).toMatchObject({ id: 'a', deleted: 0, fact: '源事实' });
    expect(log.targetRow).toMatchObject({ id: 't', fact: '' });
    const note = await one('eventEntries', log.noteId);
    expect(note).toMatchObject({ eventId: 't', system: 'merge', mergeLogId: log.id });
    expect(note.content).toBe('由「线索a」合并而来');
  });
  it('多个源逐个并入同一目标,每个源一份备份', async () => {
    await put('events', ev('a'), ev('b', { categoryId: 'c1' }), ev('t'));
    await put('eventEntries', en('1', 'a'), en('2', 'b'));
    const logs = await applyMerge('event', [await one('events', 'a'), await one('events', 'b')], await one('events', 't'), await CHILD(), { now: 500 });
    expect(logs).toHaveLength(2);
    const t = await one('events', 't');
    expect(t).toMatchObject({ aliases: ['线索a', '线索b'], categoryId: 'c1' }); // 目标没分类 → 补上源的
    expect((await all('eventEntries')).filter((x) => x.eventId === 't' && !x.system).length).toBe(2);
  });
  it('源不能是目标自己;目标不能已删除', async () => {
    const t = ev('t');
    await expect(applyMerge('event', [t], t, {})).rejects.toThrow('合并目标无效');
    await expect(applyMerge('event', [], t, {})).rejects.toThrow('没有要合并的源');
  });
});

describe('撤销合并', () => {
  const setup = async () => {
    await put('events', ev('a', { fact: '源事实', subjectIds: ['s2'] }), ev('t', { subjectIds: ['s1'] }));
    await put('eventEntries', en('1', 'a'), en('2', 'a'), en('9', 't'));
    await put('thoughts', th('x', { relatedEventId: 'a' }));
    return applyMerge('event', [await one('events', 'a')], await one('events', 't'), await CHILD(), { now: 500 });
  };
  it('记录挪回源、源恢复、目标回到合并前、合并说明撤掉', async () => {
    const [log] = await setup();
    const r = await undoMerge(log.id, { now: 900 });
    expect(r).toEqual({ restored: 3, skipped: 0 });
    expect(await one('eventEntries', '1')).toMatchObject({ eventId: 'a' });
    expect((await one('eventEntries', '1')).edits.at(-1)).toMatchObject({ mergeUndone: log.id });
    expect(await one('eventEntries', '2')).toMatchObject({ eventId: 'a' });
    expect(await one('eventEntries', '9')).toMatchObject({ eventId: 't' }); // 目标自己的记录不动
    expect(await one('thoughts', 'x')).toMatchObject({ relatedEventId: 'a' });
    const src = await one('events', 'a');
    expect(src).toMatchObject({ deleted: 0, mergedInto: '', fact: '源事实' });
    expect(await one('events', 't')).toMatchObject({ fact: '', subjectIds: ['s1'], aliases: [] });
    expect((await one('eventEntries', log.noteId)).deleted).toBe(1);
    expect((await one('mergeLogs', log.id)).undoneAt).toBe(900);
    // 记录上原来的「由 a 合并而来」痕迹保留
    expect((await one('eventEntries', '1')).edits.some((e) => e.mergedFrom === 'a')).toBe(true);
  });
  it('合并后对目标的新修改保留(改标题、改状态、新记的内容)', async () => {
    const [log] = await setup();
    const t = await one('events', 't');
    await db.events.put({ ...t, title: '新标题', threadState: 'done' });
    await put('eventEntries', en('new', 't', { content: '合并后新记' }));
    await undoMerge(log.id);
    expect(await one('events', 't')).toMatchObject({ title: '新标题', threadState: 'done', fact: '' });
    expect(await one('eventEntries', 'new')).toMatchObject({ eventId: 't' });
  });
  it('合并后被删除的记录保持删除,其余照常挪回', async () => {
    const [log] = await setup();
    await db.eventEntries.put({ ...(await one('eventEntries', '2')), deleted: 1 });
    expect(await undoMerge(log.id)).toEqual({ restored: 2, skipped: 1 });
    expect(await one('eventEntries', '2')).toMatchObject({ eventId: 't', deleted: 1 });
  });
  it('不能重复撤销;目标已删除不能撤销', async () => {
    const [log] = await setup();
    await undoMerge(log.id);
    await expect(undoMerge(log.id)).rejects.toThrow('已经撤销过了');
    const [log2] = await applyMerge('event', [await one('events', 'a')], await one('events', 't'), await CHILD());
    await db.events.put({ ...(await one('events', 't')), deleted: 1 });
    await expect(undoMerge(log2.id)).rejects.toThrow('目标已被删除');
  });
  it('同一目标合并过多次,必须先撤销最近的', async () => {
    await put('events', ev('a'), ev('b'), ev('t'));
    const [l1] = await applyMerge('event', [await one('events', 'a')], await one('events', 't'), await CHILD(), { now: 100 });
    const [l2] = await applyMerge('event', [await one('events', 'b')], await one('events', 't'), await CHILD(), { now: 200 });
    await expect(undoMerge(l1.id)).rejects.toThrow('请先撤销最近的那一次');
    await undoMerge(l2.id);
    await undoMerge(l1.id);
    expect((await one('events', 't')).aliases).toEqual([]);
    expect(await one('events', 'a')).toMatchObject({ deleted: 0 });
    expect(await one('events', 'b')).toMatchObject({ deleted: 0 });
  });
  it('反转目标字段:只还原合并带来的变化', () => {
    const before = ev('t', { subjectIds: ['s1'], startAt: 100 });
    const source = ev('a', { subjectIds: ['s2'], startAt: 60, categoryId: 'c2', fact: '源事实' });
    const cur = { ...before, ...planEventMerge([source], before) };
    expect(reverseEventTarget(cur, before, source)).toMatchObject({ subjectIds: ['s1'], startAt: 100, categoryId: '', fact: '', aliases: [] });
  });
});

describe('对象合并与撤销', () => {
  it('线索的关联对象、随手记、预判改挂目标;撤销后还原', async () => {
    await put('subjects', { id: 'sa', name: '甲', type: '主题', tags: [], createdAt: 1, updatedAt: 1, deleted: 0 }, { id: 'st', name: '乙', type: '主题', tags: [], aliases: [], createdAt: 1, updatedAt: 1, deleted: 0 });
    await put('events', ev('e1', { subjectIds: ['sa'] }), ev('e2', { subjectIds: ['sa', 'st'] }));
    await put('thoughts', th('t1', { subjectId: 'sa' }));
    await put('predictions', { id: 'p1', subjectId: 'sa', deleted: 0, createdAt: 1, updatedAt: 1 });
    const [log] = await applyMerge('subject', [await one('subjects', 'sa')], await one('subjects', 'st'), await CHILD(), { now: 500 });
    expect(await one('events', 'e1')).toMatchObject({ subjectIds: ['st'] });
    expect(await one('events', 'e2')).toMatchObject({ subjectIds: ['st'] }); // 已挂目标的不重复
    expect(await one('thoughts', 't1')).toMatchObject({ subjectId: 'st' });
    expect(await one('predictions', 'p1')).toMatchObject({ subjectId: 'st' });
    expect(await one('subjects', 'st')).toMatchObject({ aliases: ['甲'] });
    expect(await one('subjects', 'sa')).toMatchObject({ deleted: 1, mergedInto: 'st' });
    expect(log.noteId).toBeNull();
    const r = await undoMerge(log.id, { now: 900 });
    expect(r.restored).toBe(4);
    expect(await one('events', 'e2')).toMatchObject({ subjectIds: ['sa', 'st'] });
    expect(await one('subjects', 'st')).toMatchObject({ aliases: [] });
    expect(await one('subjects', 'sa')).toMatchObject({ deleted: 0 });
  });
});

describe('同步自愈', () => {
  it('指向已合并线索的记录自动改挂目标;普通删除的不动;重复执行不重复处理', async () => {
    await put('events', ev('a', { deleted: 1, mergedInto: 't' }), ev('t'), ev('gone', { deleted: 1 }));
    await put('eventEntries', en('1', 'a'), en('2', 'gone'), en('3', 'a', { deleted: 1 }));
    await put('thoughts', th('x', { relatedEventId: 'a' }));
    expect(await healMerged({ now: 700 })).toBe(2);
    expect(await one('eventEntries', '1')).toMatchObject({ eventId: 't' });
    expect((await one('eventEntries', '1')).edits.at(-1)).toMatchObject({ mergedFrom: 'a', synced: true });
    expect(await one('thoughts', 'x')).toMatchObject({ relatedEventId: 't' });
    expect(await one('eventEntries', '2')).toMatchObject({ eventId: 'gone' }); // 普通删除的线索:不挪
    expect(await one('eventEntries', '3')).toMatchObject({ eventId: 'a' }); // 记录自身已删除:不挪
    expect(await healMerged({ now: 800 })).toBe(0);
  });
  it('对象被合并后,离线写到旧对象下的随手记和预判改挂目标', async () => {
    await put('subjects', { id: 'sa', deleted: 1, mergedInto: 'st' }, { id: 'st', deleted: 0 });
    await put('events', ev('e1', { subjectIds: ['sa', 'so'] }));
    await put('thoughts', th('t1', { subjectId: 'sa' }));
    await put('predictions', { id: 'p1', subjectId: 'sa', deleted: 0 });
    expect(await healMerged({ now: 700 })).toBe(3);
    expect(await one('events', 'e1')).toMatchObject({ subjectIds: ['st', 'so'] });
    expect(await one('thoughts', 't1')).toMatchObject({ subjectId: 'st' });
    expect(await one('predictions', 'p1')).toMatchObject({ subjectId: 'st' });
  });
});
