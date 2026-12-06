// 分类调整与批量操作测试(0.9.29):记录分类「跟随/覆盖」、批量改分类与改挂、留痕(fake-indexeddb)
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db/schema.js';
import { useThoughtStore } from '../src/stores/thought.js';
import { useEventStore } from '../src/stores/event.js';
import { effectiveCategoryId, useBulk } from '../src/lib/bulk.js';
import { rankBy, buildRecords } from '../src/lib/stats.js';

let thoughtStore;
let eventStore;

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all(db.tables.map((t) => t.clear()));
  thoughtStore = useThoughtStore();
  eventStore = useEventStore();
  thoughtStore.watch();
  eventStore.watch();
  await thoughtStore.load();
  await eventStore.load();
});

describe('分类生效规则', () => {
  it('记录自己设了用自己的;没设跟随线索;都没有为空', () => {
    expect(effectiveCategoryId({ categoryId: 'c2' }, { categoryId: 'c1' })).toBe('c2');
    expect(effectiveCategoryId({ categoryId: '' }, { categoryId: 'c1' })).toBe('c1');
    expect(effectiveCategoryId({}, { categoryId: '' })).toBe('');
    expect(effectiveCategoryId({}, undefined)).toBe('');
  });
  it('统计的分类排行:单独设过的按自己的,其余跟随线索', async () => {
    const ev = await eventStore.capture({ title: '线索', categoryId: 'c1' });
    await eventStore.addEntry({ eventId: ev.id, content: '跟随的' });
    const own = await eventStore.addEntry({ eventId: ev.id, content: '单独的' });
    await eventStore.setEntryCategory([own.id], 'c2');
    await eventStore.load();
    const r = rankBy(buildRecords({ events: eventStore.events, entries: eventStore.entries, thoughts: [] }), 'category', { events: eventStore.events });
    expect(r.map((x) => [x.id, x.count]).sort()).toEqual([['c1', 1], ['c2', 1]]);
  });
});

describe('线索分类', () => {
  it('批量改分类;分类相同的跳过不写;旧值进修订记录', async () => {
    const a = await eventStore.capture({ title: 'A', categoryId: 'c1' });
    const b = await eventStore.capture({ title: 'B' });
    const n = await eventStore.setCategory([a.id, b.id, '不存在'], 'c1');
    expect(n).toBe(1); // a 已经是 c1
    await eventStore.load();
    expect(eventStore.byId(a.id).categoryId).toBe('c1');
    expect(eventStore.byId(b.id).categoryId).toBe('c1');
    expect(eventStore.byId(b.id).edits.at(-1)).toMatchObject({ categoryId: '' });
  });
});

describe('过程记录分类与改挂', () => {
  it('新记录默认跟随(分类为空);单独设分类并留痕;设回空即恢复跟随', async () => {
    const ev = await eventStore.capture({ title: '线索', categoryId: 'c1' });
    const en = await eventStore.addEntry({ eventId: ev.id, content: '一条' });
    expect(effectiveCategoryId(en, ev)).toBe('c1');
    expect(await eventStore.setEntryCategory([en.id], 'c2')).toBe(1);
    await eventStore.load();
    expect(eventStore.entries.find((x) => x.id === en.id).edits.at(-1).categoryId).toBe('');
    // 没变化不写
    expect(await eventStore.setEntryCategory([en.id], 'c2')).toBe(0);
    expect(await eventStore.setEntryCategory([en.id], '')).toBe(1);
    await eventStore.load();
    const row = eventStore.entries.find((x) => x.id === en.id);
    expect(row.categoryId).toBe('');
    expect(row.edits.at(-1).categoryId).toBe('c2');
  });
  it('编辑时可单独设分类;不传则保持原值', async () => {
    const ev = await eventStore.capture({ title: '线索' });
    const en = await eventStore.addEntry({ eventId: ev.id, content: '原文' });
    await eventStore.editEntry(en.id, { content: '改了', categoryId: 'c9' });
    await eventStore.load();
    const id = en.id;
    expect(eventStore.entries.find((x) => x.id === id).categoryId).toBe('c9');
    await eventStore.editEntry(id, { content: '再改' });
    await eventStore.load();
    expect(eventStore.entries.find((x) => x.id === id).categoryId).toBe('c9');
  });
  it('批量改挂线索:已在目标的不重复,其余留痕 movedFrom', async () => {
    const a = await eventStore.capture({ title: '源' });
    const b = await eventStore.capture({ title: '目标' });
    const e1 = await eventStore.addEntry({ eventId: a.id, content: '1' });
    const e2 = await eventStore.addEntry({ eventId: a.id, content: '2' });
    const stay = await eventStore.addEntry({ eventId: b.id, content: '本来就在' });
    const n = await eventStore.moveEntries([e1.id, e2.id, stay.id], b.id);
    expect(n).toBe(3);
    await eventStore.load();
    const all = eventStore.entries;
    expect(all.find((x) => x.id === e1.id)).toMatchObject({ eventId: b.id });
    expect(all.find((x) => x.id === e1.id).edits.at(-1)).toMatchObject({ movedFrom: a.id });
    expect(all.find((x) => x.id === stay.id).edits || []).toHaveLength(0); // 没动过,无修订记录
    await expect(eventStore.moveEntries([e1.id], '不存在')).rejects.toThrow('目标线索不存在');
  });
});

describe('随手记分类与改挂', () => {
  it('单独设分类并留痕;批量改挂线索', async () => {
    const t1 = await thoughtStore.quickAdd({ content: '一' });
    const t2 = await thoughtStore.quickAdd({ content: '二' });
    expect(await thoughtStore.setCategory([t1.id, t2.id], 'c1')).toBe(2);
    await thoughtStore.load();
    expect(thoughtStore.byId(t1.id).edits.at(-1)).toMatchObject({ categoryId: '' });
    const ev = await eventStore.capture({ title: '线索' });
    expect(await thoughtStore.moveToEvent([t1.id], ev.id)).toBe(1);
    expect(await thoughtStore.moveToEvent([t1.id], ev.id)).toBe(0);
    await thoughtStore.load();
    expect(thoughtStore.byId(t1.id)).toMatchObject({ relatedEventId: ev.id });
    expect(thoughtStore.byId(t1.id).edits.at(-1)).toMatchObject({ movedFrom: '' });
  });
  it('编辑时分类不传保持原值', async () => {
    const t = await thoughtStore.quickAdd({ content: '一' });
    await thoughtStore.edit(t.id, { content: '改', categoryId: 'c3' });
    await thoughtStore.edit(t.id, { content: '再改' });
    expect(thoughtStore.byId(t.id).categoryId).toBe('c3');
  });
});

describe('多选状态', () => {
  it('进入/勾选/取消/全选/退出', () => {
    const b = useBulk();
    expect(b.on.value).toBe(false);
    b.toggleMode();
    expect(b.on.value).toBe(true);
    b.toggle('a');
    b.toggle('b');
    b.toggle('a');
    expect(b.ids.value).toEqual(['b']);
    b.setAll(['a', 'b', 'c'], true);
    expect(b.ids.value).toEqual(['a', 'b', 'c']);
    expect(b.has('c')).toBe(true);
    b.exit();
    expect(b.on.value).toBe(false);
    expect(b.ids.value).toEqual([]);
  });
});
