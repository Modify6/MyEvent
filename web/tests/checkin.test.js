// 每日签到测试:按天 upsert / 趋势填充 / 空值校验 + AI 盘点生活基线(fake-indexeddb)
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { createPinia, setActivePinia } from 'pinia';
import { db } from '../src/db/schema.js';
import { useCheckinStore } from '../src/stores/checkin.js';
import { buildPeriodPrompt } from '../src/lib/ai-prompt.js';

let checkinStore;

beforeEach(async () => {
  setActivePinia(createPinia());
  await Promise.all(db.tables.map((t) => t.clear()));
  checkinStore = useCheckinStore();
  checkinStore.watch();
  await checkinStore.load();
});

describe('每日签到(checkin store)', () => {
  it('签到/改签:同一天 upsert,不产生第二天记录', async () => {
    await checkinStore.save({ sleepMin: 420, mood: '🙂', note: '还行' });
    expect(checkinStore.active).toHaveLength(1);
    await checkinStore.save({ sleepMin: 300, mood: '😫', note: '熬夜了' });
    expect(checkinStore.active).toHaveLength(1);
    const t = checkinStore.today;
    expect(t.sleepMin).toBe(300);
    expect(t.mood).toBe('😫');
    expect(t.note).toBe('熬夜了');
  });

  it('today/lastNDays:无签到日期补空位', async () => {
    await checkinStore.save({ sleepMin: 420, mood: '😐' });
    const days = checkinStore.lastNDays(14);
    expect(days).toHaveLength(14);
    const filled = days.filter((d) => d.sleepMin);
    expect(filled).toHaveLength(1);
    expect(days[days.length - 1].sleepMin).toBe(420); // 今天在末位
  });

  it('校验:睡眠时长必填;removeToday 清当日', async () => {
    await checkinStore.save({ sleepMin: 420, mood: '😐' });
    await expect(checkinStore.save({ sleepMin: 0, mood: '🙂' })).rejects.toThrow('请填写睡眠时长');
    await checkinStore.removeToday();
    expect(checkinStore.today).toBeUndefined();
  });
});

describe('AI 盘点生活基线(buildPeriodPrompt + checkins)', () => {
  it('签到数据注入生活基线段:均值/情绪分布', () => {
    const today = new Date();
    const d = (i) => new Date(today.getTime() - i * 86400000).toLocaleString('sv').slice(0, 10);
    const p = buildPeriodPrompt('本月', {
      thoughts: [], entries: [], events: [],
      checkins: [
        { date: d(0), sleepMin: 360, mood: '😫', note: '' },
        { date: d(1), sleepMin: 420, mood: '😄', note: '' },
        { date: d(2), sleepMin: 300, mood: '😫', note: '' },
      ],
    });
    expect(p).toContain('## 生活基线(每日签到,3 天)');
    expect(p).toContain('平均睡眠: 6.0h');
    expect(p).toContain('😫×2');
    expect(p).toContain('睡眠与情绪如何影响这段时期的工作产出');
  });

  it('无签到不出现生活基线段', () => {
    const p = buildPeriodPrompt('本月', { thoughts: [], entries: [], events: [], checkins: [] });
    expect(p).not.toContain('生活基线');
  });
});
