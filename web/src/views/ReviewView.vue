<script setup>
// 回顾页(P0 简化周报):本周新增/待办/场景频次/预判校准 —— 统计只服务于校准,不制造焦虑
import { computed, ref } from 'vue';
import { useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { useEventStore } from '../stores/event.js';
import { useThoughtStore } from '../stores/thought.js';
import { usePredictionStore } from '../stores/prediction.js';
import { useCatalogStore } from '../stores/catalog.js';
import { useCheckinStore, MOODS } from '../stores/checkin.js';
import { useImageStore } from '../stores/image.js';
import { calibrationBuckets, PREDICTION_VERIFIED, PREDICTION_KINDS } from '../lib/domain.js';
import { TRIGGER_ICON } from '../lib/display.js';
import { rangeFor, shiftCursor, weekRange, fmtDate } from '../lib/time.js';
import AiInventory from '../components/AiInventory.vue';

const router = useRouter();
const eventStore = useEventStore();
const thoughtStore = useThoughtStore();
const predictionStore = usePredictionStore();
const catalog = useCatalogStore();
const checkinStore = useCheckinStore();
const imageStore = useImageStore();

// 周/月视图:可左右切换;月视图额外给出与上月的对比
const period = ref('week');
const cursor = ref(Date.now());
const showAi = ref(false);
const range = computed(() => rangeFor(period.value, cursor.value));
const prevRange = computed(() => rangeFor(period.value, shiftCursor(period.value, cursor.value, -1)));
const weekLabel = computed(() => {
  if (period.value === 'month') return dayjs(cursor.value).format('M月');
  const { start, end } = range.value;
  const sameMonth = dayjs(start).month() === dayjs(end).month();
  return `${dayjs(start).format('M月D日')} ~ ${dayjs(end).format(sameMonth ? 'D日' : 'M月D日')}`;
});
function shiftWeek(dir) {
  cursor.value = shiftCursor(period.value, cursor.value, dir);
}
const inRange = (t) => t >= range.value.start && t < range.value.end;

const weekEvents = computed(() => eventStore.active.filter((e) => inRange(e.startAt)));
const weekThoughts = computed(() => thoughtStore.active.filter((t) => inRange(t.at || t.createdAt)));
const weekEntries = computed(() => eventStore.entries.filter((en) => !en.deleted && inRange(en.at)));
const weekPredictions = computed(() => predictionStore.active.filter((p) => inRange(p.madeAt || p.createdAt)));
const weekVerified = computed(() => predictionStore.active.filter((p) => p.verifiedAt && inRange(p.verifiedAt)));
const weekReviewed = computed(() => weekEvents.value.filter((e) => e.status === 'reviewed'));
// 每日签到趋势(近 14 天)
const checkinDays = computed(() => checkinStore.lastNDays(14));
const sleepAvg = computed(() => {
  const xs = checkinDays.value.filter((x) => x.sleepMin);
  return xs.length ? (xs.reduce((s, x) => s + x.sleepMin, 0) / xs.length / 60).toFixed(1) : null;
});
const moodDist = computed(() => {
  const c = {};
  for (const x of checkinDays.value) if (x.mood) c[x.mood] = (c[x.mood] || 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]);
});
const barH = (min) => Math.max(4, Math.round(((min || 0) / 720) * 42));
// 月度盘点引导:每月前 7 天且上月有记录
const showMonthNudge = computed(() => {
  if (new Date().getDate() > 7) return 0;
  const ms = dayjs().startOf('month').valueOf();
  const me = dayjs().startOf('month').subtract(1, 'month').valueOf();
  const c = (x) => x >= me && x < ms;
  return thoughtStore.active.filter((t) => c(t.at || t.createdAt)).length +
    eventStore.entries.filter((en) => !en.deleted && c(en.at)).length;
});

// 校准统计(全部历史,不限于本周 —— 分桶需要足够样本)
const buckets = computed(() => calibrationBuckets(predictionStore.active));
const byKind = computed(() =>
  PREDICTION_KINDS.map((k) => {
    const done = predictionStore.active.filter((p) => p.kind === k && PREDICTION_VERIFIED.includes(p.status));
    const score = done.reduce((s, p) => s + (p.status === 'hit' ? 1 : p.status === 'partial' ? 0.5 : 0), 0);
    return { kind: k, n: done.length, rate: done.length ? Math.round((score / done.length) * 100) : null };
  }).filter((x) => x.n > 0)
);

// 本周场景标签频次
const sceneFreq = computed(() => {
  const map = new Map();
  for (const e of weekEvents.value) {
    if (!e.categoryId) continue;
    map.set(e.categoryId, (map.get(e.categoryId) || 0) + 1);
  }
  const max = Math.max(1, ...map.values());
  return [...map.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([id, n]) => ({ name: catalog.catName(id), n, pct: Math.round((n / max) * 100), color: catalog.catColor(id) }));
});

// 本周触发源分布:什么最容易引发记录(想法 source 与线索过程记录合并统计)
const triggerStats = computed(() => {
  const counts = new Map();
  const bump = (k) => { const key = k || '无触发源'; counts.set(key, (counts.get(key) || 0) + 1); };
  for (const t of weekThoughts.value) {
    const m = String(t.source || '').match(/^由(.+?)触发/);
    bump(m ? m[1] : (t.source ? '其他来源' : ''));
  }
  for (const en of weekEntries.value) bump(en.triggerKind || (en.triggerNote ? '其他来源' : ''));
  const total = [...counts.values()].reduce((a, b) => a + b, 0) || 1;
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k, n]) => ({ k, n, pct: Math.round((n / total) * 100), icon: TRIGGER_ICON[k] || (k === '无触发源' ? '○' : '💭') }));
});

// 月视图环比:本期 vs 上期记录量(想法 + 过程记录)
const periodCompare = computed(() => {
  if (period.value !== 'month') return null;
  const cnt = (r) =>
    thoughtStore.active.filter((t) => (t.at || t.createdAt) >= r.start && (t.at || t.createdAt) < r.end).length
    + eventStore.entries.filter((en) => !en.deleted && en.at >= r.start && en.at < r.end).length;
  const cur = cnt(range.value);
  const prev = cnt(prevRange.value);
  return { cur, prev, diff: cur - prev };
});

// 近 12 周记录密度热力格(想法 + 过程记录;点某周跳转该周明细)
const heatWeeks = computed(() => {
  const thisWeek = weekRange(Date.now());
  const out = [];
  for (let i = 11; i >= 0; i--) {
    const start = thisWeek.start - i * 7 * 86_400_000;
    const end = start + 7 * 86_400_000;
    const n = thoughtStore.active.filter((t) => (t.at || t.createdAt) >= start && (t.at || t.createdAt) < end).length
      + eventStore.entries.filter((en) => !en.deleted && en.at >= start && en.at < end).length;
    out.push({ start, n, label: dayjs(start).format('M/D') + ' 周 · ' + n + ' 条' });
  }
  return out;
});
const heatLevel = (n) => (n === 0 ? 0 : n <= 2 ? 1 : n <= 4 ? 2 : n <= 7 ? 3 : 4);
function pickWeek(w) {
  cursor.value = w.start;
  period.value = 'week';
}

const todos = computed(() => [
  { label: '本周记录', n: weekThoughts.value.length + weekEntries.value.length, to: '/' },
  { label: '活跃线索', n: eventStore.threads.filter((e) => e.updatedAt >= range.value.start || (eventStore.entriesOf(e.id)[0]?.at ?? 0) >= range.value.start).length, to: '/events' },
  { label: '待验证预判', n: predictionStore.due.length, to: '/predictions' },
]);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <h1>回顾</h1>
      <div class="head-actions-ai">
        <van-button size="small" plain round type="warning" icon="smile-o" @click="showAi = true">AI 盘点</van-button>
        <div class="week-nav">
          <van-icon name="arrow-left" @click="shiftWeek(-1)" />
          <span class="week-label" @click="cursor = Date.now()">{{ weekLabel }}</span>
          <van-icon name="arrow" @click="shiftWeek(1)" />
        </div>
      </div>
    </div>
    <div class="seg" style="margin-bottom: 10px">
      <button :class="{ active: period === 'week' }" @click="period = 'week'">周</button>
      <button :class="{ active: period === 'month' }" @click="period = 'month'">月</button>
    </div>

    <!-- 月度盘点引导:每月前 7 天 -->
    <div class="card nudge-card" v-if="showMonthNudge">
      <div>🌙 新的一月 — 上月有 {{ showMonthNudge }} 条记录可以盘点了</div>
      <van-button size="small" plain round type="primary" style="margin-top: 8px" @click="showAi = true">开始 AI 盘点</van-button>
    </div>

    <div class="card" v-if="heatWeeks.some((w) => w.n > 0)">
      <div class="section-title" style="margin-top: 0">近 12 周记录密度<span class="muted" style="font-weight: 400"> · 点某周跳转明细</span></div>
      <div class="heat-row">
        <div v-for="w in heatWeeks" :key="w.start" class="heat-cell" :class="'lv' + heatLevel(w.n)" :title="w.label" @click="pickWeek(w)">
          <span v-if="w.n" class="heat-n">{{ w.n }}</span>
        </div>
      </div>
    </div>

    <!-- 每日签到趋势(近 14 天) -->
    <div class="card" v-if="checkinDays.some((d) => d.sleepMin)">
      <div class="section-title" style="margin-top: 0">睡眠与状态 · 近 14 天签到<span class="muted" style="font-weight: 400"> · 均值 {{ sleepAvg }}h</span></div>
      <div class="sleep-row">
        <div v-for="d in checkinDays" :key="d.date" class="sleep-day" :title="d.date + (d.sleepMin ? ' ' + (d.sleepMin / 60).toFixed(1) + 'h' : '')">
          <div class="sleep-bar" :style="{ height: barH(d.sleepMin) + 'px' }" :class="{ none: !d.sleepMin }">{{ d.sleepMin ? '' : '·' }}</div>
          <span class="sleep-mood">{{ d.mood || '' }}</span>
        </div>
      </div>
      <div v-if="moodDist.length" class="muted" style="font-size: 11px; margin-top: 6px">情绪:{{ moodDist.map(([m, n]) => m + '×' + n).join(' ') }}</div>
    </div>

    <div class="card">
      <div class="section-title" style="margin-top: 0">{{ period === 'month' ? '本月概览' : '本周概览' }}</div>
      <div v-if="periodCompare" class="muted" style="margin-bottom: 8px">较上月:{{ periodCompare.diff >= 0 ? '+' : '' }}{{ periodCompare.diff }} 条(上月 {{ periodCompare.prev }},本月 {{ periodCompare.cur }})</div>
      <div class="stat-grid">
        <div class="cell"><div class="num">{{ weekEvents.length }}</div><div class="lab">新事件</div></div>
        <div class="cell"><div class="num">{{ weekThoughts.length }}</div><div class="lab">新想法</div></div>
        <div class="cell"><div class="num">{{ weekPredictions.length }}</div><div class="lab">新预判</div></div>
        <div class="cell"><div class="num">{{ weekReviewed.length }}/{{ weekEvents.length }}</div><div class="lab">已复盘</div></div>
      </div>
    </div>

    <div class="card">
      <div class="section-title" style="margin-top: 0">{{ period === 'month' ? '本月动态' : '本周动态' }}</div>
      <div v-for="t in todos" :key="t.label" class="todo-line" @click="router.push(t.to)">
        <span>{{ t.label }}</span>
        <span class="todo-right" :class="{ hot: t.label === '待验证预判' && t.n > 0 }">{{ t.n }} {{ t.label === '待验证预判' ? '条 ›' : '›' }}</span>
      </div>
      <div v-if="weekVerified.length" class="muted" style="margin-top: 8px">本周完成验证 {{ weekVerified.length }} 条预判</div>
    </div>

    <div class="card" v-if="triggerStats.length">
      <div class="section-title" style="margin-top: 0">{{ period === 'month' ? '本月触发源' : '本周触发源' }} · 什么最容易引发记录</div>
      <div v-for="t in triggerStats" :key="t.k" class="bar-row">
        <span class="name">{{ t.icon }} {{ t.k }}</span>
        <div class="track"><div class="fill" :style="{ width: t.pct + '%', '--c': 'var(--brand)' }"></div></div>
        <span class="val">{{ t.n }} 次</span>
      </div>
    </div>

    <div class="card" v-if="sceneFreq.length">
      <div class="section-title" style="margin-top: 0">{{ period === 'month' ? '本月高频场景' : '本周高频场景' }}</div>
      <div v-for="s in sceneFreq" :key="s.name" class="bar-row">
        <span class="name">{{ s.name }}</span>
        <div class="track"><div class="fill" :style="{ width: s.pct + '%', '--c': s.color }"></div></div>
        <span class="val">{{ s.n }} 次</span>
      </div>
    </div>

    <div class="card">
      <div class="section-title" style="margin-top: 0">置信度校准 · 全部历史<span class="muted">我说的 70% 真的是 70% 吗</span></div>
      <template v-if="buckets.some((b) => b.n > 0)">
        <div v-for="b in buckets" :key="b.label" class="bar-row">
          <span class="name">{{ b.label }}</span>
          <div class="track">
            <div class="fill" :style="{ width: (b.rate ?? 0) + '%' }"></div>
            <div class="ideal" :style="{ left: b.ideal + '%' }"></div>
          </div>
          <span class="val">{{ b.rate == null ? '—' : b.rate + '%' }}<span class="muted"> / {{ b.n }}条</span></span>
        </div>
        <div class="muted" style="margin-top: 6px">竖线 = 完美校准位置:实际命中率(条)越接近它,你的置信度越准。</div>
</template>
      <div v-else class="empty-tip">还没有已验证的预判 —— 锁定几条预判并等窗口到期,校准曲线会出现在这里</div>
    </div>

    <div class="card" v-if="byKind.length">
      <div class="section-title" style="margin-top: 0">按类型命中率 · 我擅长哪种判断</div>
      <div v-for="k in byKind" :key="k.kind" class="bar-row">
        <span class="name">{{ k.kind }}</span>
        <div class="track"><div class="fill" :style="{ width: k.rate + '%' }"></div></div>
        <span class="val">{{ k.rate }}% / {{ k.n }}条</span>
      </div>
    </div>
  </div>
  <AiInventory v-model:show="showAi" scope="period" />
</template>

<style scoped>
.heat-row { display: flex; gap: 5px; }
.heat-cell { flex: 1; aspect-ratio: 1; border-radius: 6px; background: var(--track); display: flex; align-items: center; justify-content: center; cursor: pointer; }
.heat-cell.lv1 { background: color-mix(in srgb, var(--brand) 18%, var(--card)); }
.heat-cell.lv2 { background: color-mix(in srgb, var(--brand) 38%, var(--card)); }
.heat-cell.lv3 { background: color-mix(in srgb, var(--brand) 62%, var(--card)); }
.heat-cell.lv4 { background: color-mix(in srgb, var(--brand) 88%, var(--card)); }
.heat-n { font-size: 10px; font-weight: 600; color: var(--text-2); }
.heat-cell.lv3 .heat-n, .heat-cell.lv4 .heat-n { color: #fff; }
.week-nav { display: flex; align-items: center; gap: 12px; color: var(--text-2); font-size: 13px; cursor: pointer; }
.week-label { min-width: 110px; text-align: center; }
.todo-line { display: flex; align-items: center; justify-content: space-between; padding: 9px 0; border-bottom: 1px solid var(--line); font-size: 14px; cursor: pointer; }
.todo-line:last-child { border-bottom: 0; }
.todo-right { font-size: 13px; color: var(--text-3); }
.todo-right.hot { color: #f5a623; font-weight: 600; }
.bar-row .track { position: relative; }
.ideal { position: absolute; top: -2px; bottom: -2px; width: 1.5px; background: var(--text-3); opacity: 0.5; }
.sleep-row { display: flex; gap: 4px; align-items: flex-end; }
.sleep-day { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 3px; }
.sleep-bar { width: 100%; max-width: 20px; background: var(--brand); border-radius: 4px 4px 0 0; opacity: 0.75; }
.sleep-bar.none { background: var(--track); height: 4px !important; }
.sleep-mood { font-size: 12px; line-height: 1.2; }
.nudge-card { border-left: 3px solid var(--brand); }
</style>
