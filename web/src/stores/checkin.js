// 领域 store:每日签到(Checkin)——睡眠/情绪/一句话的结构化自我观察
// 每天一条(date 唯一,当日可改);数据供回顾页趋势与 AI 盘点生活基线使用
import { defineStore } from 'pinia';
import { putRow, softDelete, getAllCheckins, onChange } from '../db/repo.js';
import { uuid, upsertById } from '../lib/util.js';
import { logInfo } from '../lib/logger.js';

export const MOODS = ['😫', '😕', '😐', '🙂', '😄'];

export const useCheckinStore = defineStore('checkin', {
  state: () => ({ checkins: [], loaded: false }),
  getters: {
    active: (s) => s.checkins.filter((x) => !x.deleted).sort((a, b) => (b.date || '').localeCompare(a.date || '')),
    byId: (s) => (id) => s.checkins.find((x) => x.id === id),
    byDate() {
      return (date) => this.active.find((x) => x.date === date);
    },
    today() {
      const d = new Date().toLocaleString('sv').slice(0, 10);
      return this.byDate(d);
    },
    // 近 N 天(升序,供趋势图);无签到的日期不在列,由调用方补空
    lastNDays() {
      return (n = 14) => {
        const days = [];
        for (let i = n - 1; i >= 0; i--) {
          const d = new Date(Date.now() - i * 86400000).toLocaleString('sv').slice(0, 10);
          days.push(this.byDate(d) || { date: d, sleepMin: null, mood: null, note: '' });
        }
        return days;
      };
    },
  },
  actions: {
    async load() {
      this.checkins = await getAllCheckins();
      this.loaded = true;
    },
    watch() {
      return onChange(() => this.load());
    },
    // 签到/改签:按 date upsert(一天一条)
    async save({ sleepMin, mood, note = '' }) {
      const date = new Date().toLocaleString('sv').slice(0, 10);
      if (!(Number(sleepMin) > 0)) throw new Error('请填写睡眠时长');
      const exists = this.byDate(date);
      const row = {
        id: exists?.id || uuid(),
        date,
        sleepMin: Math.round(Number(sleepMin)),
        mood: String(mood || '').slice(0, 4),
        note: String(note || '').trim(),
        createdAt: exists?.createdAt || Date.now(),
      };
      await putRow('checkins', row);
      upsertById(this.checkins, row);
      logInfo('checkin', `签到(${(row.sleepMin / 60).toFixed(1)}h)`);
      return row;
    },
    async removeToday() {
      const t = this.today;
      if (!t) return;
      await softDelete('checkins', t.id);
      this.checkins = this.checkins.filter((x) => x.id !== t.id);
    },
  },
});
