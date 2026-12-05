<script setup>
// 事件统计页(0.9.26):全部 / 单个事件 / 单个对象 的数量变化、未处理存量变化、时间分布
// 图表全部手写 SVG(components/charts),无外部依赖;计算在 lib/stats.js
import { computed, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { useEventStore } from '../stores/event.js';
import { useThoughtStore } from '../stores/thought.js';
import { useSubjectStore } from '../stores/subject.js';
import {
  buildRecords, scopeEvents, resolveRange, makeBuckets, buildTrend, statusAt, timeDist, dailyCounts, rankBy, delta, sum,
  STATS_COLORS, RANGES, DAY,
  aging, durationSummary, durationBy, fmtDays, openThreadAges, weekdayHourMatrix, compareSeries,
} from '../lib/stats.js';
import { THREAD_STATES, THREAD_STATE_META } from '../lib/domain.js';
import ChartLine from '../components/charts/ChartLine.vue';
import ChartBars from '../components/charts/ChartBars.vue';
import ChartHBars from '../components/charts/ChartHBars.vue';
import ChartDonut from '../components/charts/ChartDonut.vue';
import HeatCalendar from '../components/charts/HeatCalendar.vue';
import HeatGrid from '../components/charts/HeatGrid.vue';
import ChartLines from '../components/charts/ChartLines.vue';
import ChartStackBars from '../components/charts/ChartStackBars.vue';
import { useFolderStore } from '../stores/folder.js';
import { useCatalogStore } from '../stores/catalog.js';
import { useCheckinStore } from '../stores/checkin.js';
import { kindStatus, reflection, checkinCorrelation, trendCsv } from '../lib/stats.js';
import { copyText } from '../lib/clipboard.js';
import { showToast } from 'vant';

const folderStore = useFolderStore();
const catalog = useCatalogStore();
const checkinStore = useCheckinStore();

// —— 0.9.28 ——
const HANDLE_PARTS = [
  { key: 'pending', label: '未处理', color: STATS_COLORS.pending },
  { key: 'done', label: '已处理', color: STATS_COLORS.done },
  { key: 'issue', label: '有问题', color: STATS_COLORS.issue },
];
// 自定义日期区间
const showCal = ref(false);
const customRange = ref(null);
const minCalDate = new Date(Date.now() - 3 * 365 * DAY);
const rangeOpts = computed(() => [...RANGES, { key: 'custom', label: customRange.value ? '自定义 ✓' : '自定义' }]);
function pickRange(k) {
  selDay.value = null;
  if (k === 'custom') showCal.value = true;
  else rangeKey.value = k;
}
function onCalConfirm(v) {
  showCal.value = false;
  customRange.value = { start: v[0].getTime(), end: v[1].getTime() };
  rangeKey.value = 'custom';
}
// 类型 × 状态
const kindSt = computed(() => kindStatus(curRecords.value));
// 反思深度:小结与修改
const refl = computed(() => reflection(events.value, eventStore.entries, records.value));
// 与每日签到关联(只看范围内有签到的日子)
const corr = computed(() => {
  const cs = checkinStore.active.filter((c) => {
    const t = dayjs(c.date).valueOf();
    return t >= range.value.start && t < range.value.end;
  });
  return { ...checkinCorrelation(records.value, cs), inRange: cs.length };
});
// 导出趋势明细 CSV:优先系统分享,不支持则下载
async function exportCsv() {
  const csv = trendCsv(trend.value);
  const name = `myevent-统计-${scopeName.value}-${labels.value[0]}_${labels.value[labels.value.length - 1]}.csv`.replace(/[\\/:*?"<>|]/g, '_');
  const file = new File([csv], name, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: 'MyEvent 统计' });
      return;
    } catch (e) {
      if (e?.name === 'AbortError') return;
    }
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  showToast('已导出 CSV');
}
// AI 解读:把统计摘要做成提示词,复制后发给任意 AI(与线索页 AI 盘点同一套用法)
const showAi = ref(false);
const aiAnswer = ref('');
const aiPrompt = computed(() => {
  const t = refl.value.totals;
  const ag = ageData.value.map((x) => `${x.label} ${x.count}`).join('、');
  const top = (list, n = 5) => (list.length ? list.slice(0, n).map((x) => `${x.label}(${x.count})`).join('、') : '无');
  return [
    `# 我的记录统计解读请求`,
    `范围:${scopeName.value},${labels.value[0]} ~ ${labels.value[labels.value.length - 1]}。统计对象是我在一个个人记录 App 里记下的「过程记录」和「随手记」,每条可以标记为未处理/已处理/有问题。`,
    `## 总量`,
    `- 期内新增记录 ${added.value} 条,已处理 ${done.value} 次,标记有问题 ${issue.value} 次;新开线索 ${newEvents.value} 条,日均 ${avgPerDay.value} 条,${activeDays.value}/${days.value} 天有记录`,
    `- 期末未处理存量 ${statusNow.value.pending} 条(期初 ${statusStart.value.pending} 条);账龄:${ag}`,
    `- 处理耗时中位数 ${fmtDays(dur.value.median)},平均 ${fmtDays(dur.value.avg)},7 天内处理占 ${dur.value.within7Pct ?? '—'}%`,
    `- 进行中线索 ${threadAge.value.list.length} 条,已开中位数 ${fmtDays(threadAge.value.median)},开了超 30 天 ${threadAge.value.over30} 条,14 天没动静 ${threadAge.value.idle14} 条`,
    `## 分布`,
    `- 记录最多的事件:${top(rankBy(curRecords.value, 'event', { events: eventStore.events }))}`,
    `- 记录最多的对象:${top(rankBy(curRecords.value, 'subject', { subjects: subjectStore.subjects }))}`,
    `- 类型分布:${top(kindDist.value)}`,
    `- 触发源:${top(rankBy(curRecords.value, 'trigger'))}`,
    `- 最活跃时段:${peakHour.value >= 0 ? peakHour.value + ' 时' : '—'},最活跃星期:${peakWd.value >= 0 ? WD[peakWd.value] : '—'}`,
    `- 反思情况:${t.events} 条线索有记录,其中 ${t.withSummary} 条写过小结(共 ${t.summaries} 篇),记录被修改过 ${t.edits} 次;没写过小结、记录最多的:${top(refl.value.noSummary, 5)}`,
    corr.value.inRange ? `- 每日签到(${corr.value.inRange} 天)——按情绪的日均记录:${corr.value.mood.map((x) => `${x.label} ${x.count} 条/天(${x.days} 天)`).join('、')};按睡眠:${corr.value.sleep.map((x) => `${x.label} ${x.count} 条/天(${x.days} 天)`).join('、')}` : `- (这段时间没有每日签到数据)`,
    `## 请你做`,
    `1. 指出 3 个最值得注意的模式或问题(例如某类记录持续积压、某些线索只记流水从不小结、状态与记录量的关系),要引用上面的数字`,
    `2. 给出 3 条具体可执行的下一步建议,不要泛泛而谈`,
    `3. 用简洁的中文分点回答,总长不超过 400 字`,
  ].join('\n');
});
async function copyPrompt() {
  await copyText(aiPrompt.value);
}

const route = useRoute();
const router = useRouter();
const eventStore = useEventStore();
const thoughtStore = useThoughtStore();
const subjectStore = useSubjectStore();

// —— 范围:全部 / 某事件 / 某对象(可由 ?event= / ?subject= 带入) ——
const scopeType = ref(route.query.event ? 'event' : route.query.subject ? 'subject' : 'all');
const scopeId = ref(String(route.query.event || route.query.subject || ''));
const scope = computed(() => (scopeType.value === 'all' ? { type: 'all' } : { type: scopeType.value, id: scopeId.value }));
const scopeName = computed(() =>
  scopeType.value === 'event' ? eventStore.byId(scopeId.value)?.title || '' : scopeType.value === 'subject' ? subjectStore.nameOf(scopeId.value) : '全部'
);
const rangeKey = ref('30d');

// —— 选择器 ——
const showPicker = ref(false);
const pickerType = ref('event');
const pickQ = ref('');
function openPicker(t) {
  if (t === scopeType.value && scopeId.value) {
    clearScope();
    return;
  }
  pickerType.value = t;
  pickQ.value = '';
  showPicker.value = true;
}
function pick(id) {
  scopeType.value = pickerType.value;
  scopeId.value = id;
  showPicker.value = false;
}
function clearScope() {
  scopeType.value = 'all';
  scopeId.value = '';
}
// 各事件/对象的记录数(选择器里展示)
const countOfEvent = computed(() => {
  const m = {};
  for (const r of allRecords.value) if (r.eventId) m[r.eventId] = (m[r.eventId] || 0) + 1;
  return m;
});
const countOfSubject = computed(() => {
  const m = {};
  for (const r of allRecords.value) for (const s of r.subjectIds) m[s] = (m[s] || 0) + 1;
  return m;
});
const pickList = computed(() => {
  const q = pickQ.value.trim();
  if (pickerType.value === 'event') {
    return eventStore.threads
      .filter((e) => !q || e.title.includes(q))
      .map((e) => ({ id: e.id, label: e.title, count: countOfEvent.value[e.id] || 0 }))
      .sort((a, b) => b.count - a.count);
  }
  return subjectStore.active
    .filter((s) => !q || s.name.includes(q))
    .map((s) => ({ id: s.id, label: s.name, count: countOfSubject.value[s.id] || 0 }))
    .sort((a, b) => b.count - a.count);
});

// —— 数据集 ——
const allRecords = computed(() => buildRecords({ events: eventStore.events, entries: eventStore.entries, thoughts: thoughtStore.thoughts }));
const records = computed(() => buildRecords({ events: eventStore.events, entries: eventStore.entries, thoughts: thoughtStore.thoughts }, scope.value));
const events = computed(() => scopeEvents(eventStore.events, scope.value));

const range = computed(() => resolveRange(rangeKey.value, records.value, Date.now(), customRange.value));
const prevRange = computed(() => {
  const { start, end } = range.value;
  const span = end - start;
  if (rangeKey.value === 'year') return { start: dayjs(start).subtract(1, 'year').valueOf(), end: start };
  if (rangeKey.value === 'all' || !records.value.length) return null;
  return { start: start - span, end: start };
});
const days = computed(() => Math.max(1, Math.round((range.value.end - range.value.start) / DAY)));
const inRec = (list, r) => list.filter((x) => x.at >= r.start && x.at < r.end);
const curRecords = computed(() => inRec(records.value, range.value));
const prevRecords = computed(() => (prevRange.value ? inRec(records.value, prevRange.value) : []));

const buckets = computed(() => makeBuckets(range.value));
const trend = computed(() => buildTrend(records.value, events.value, buckets.value));
const labels = computed(() => trend.value.map((x) => x.label));

// —— KPI ——
const added = computed(() => sum(trend.value, (x) => x.added));
const done = computed(() => sum(trend.value, (x) => x.done));
const issue = computed(() => sum(trend.value, (x) => x.issue));
const newEvents = computed(() => sum(trend.value, (x) => x.newEvents));
const prevTrend = computed(() => (prevRange.value ? buildTrend(records.value, events.value, makeBuckets(prevRange.value)) : null));
const prevAdded = computed(() => sum(prevTrend.value || [], (x) => x.added));
const prevDone = computed(() => sum(prevTrend.value || [], (x) => x.done));
const statusNow = computed(() => statusAt(records.value, range.value.end - 1));
const statusStart = computed(() => statusAt(records.value, range.value.start - 1));
const avgPerDay = computed(() => (added.value / Math.min(days.value, activeDays.value || days.value)).toFixed(1));
const dlt = (a, b) => {
  const d = delta(a, b);
  if (b === 0) return a > 0 ? `上期 0` : '持平';
  return d.diff === 0 ? '持平' : `${d.diff > 0 ? '↑' : '↓'}${Math.abs(d.pct)}%`;
};

// —— 时间分布 ——
const dist = computed(() => timeDist(curRecords.value));
const hourLabels = Array.from({ length: 24 }, (_, i) => `${i}时`);
const WD = ['周一', '周二', '周三', '周四', '周五', '周六', '周日'];
const peakHour = computed(() => dist.value.hours.indexOf(Math.max(...dist.value.hours)));
const peakWd = computed(() => dist.value.weekdays.indexOf(Math.max(...dist.value.weekdays)));
const daily = computed(() => dailyCounts(records.value));
const activeDays = computed(() => Object.keys(daily.value).filter((k) => +k >= range.value.start && +k < range.value.end).length);
const selDay = ref(null);
const dayRecords = computed(() =>
  selDay.value == null ? [] : records.value.filter((r) => r.at >= selDay.value && r.at < selDay.value + DAY).slice(0, 30)
);

// —— 排行 / 构成 ——
const rankDim = ref('event');
const rankOpts = [
  { key: 'event', label: '事件' },
  { key: 'subject', label: '对象' },
  { key: 'kind', label: '类型' },
  { key: 'trigger', label: '触发源' },
  { key: 'folder', label: '文件夹' },
  { key: 'category', label: '分类' },
];
const rankData = computed(() =>
  rankBy(curRecords.value, rankDim.value, { events: eventStore.events, subjects: subjectStore.subjects, folders: folderStore.folders, categories: catalog.categories }).slice(0, ['event', 'subject', 'folder', 'category'].includes(rankDim.value) ? 10 : 8)
);
const rankDrill = { event: '/events/', subject: '/subjects/', folder: '/events/', category: '/events/' };
function onRankSelect(x) {
  if (!x.id || !(rankDim.value in rankDrill)) return;
  // 文件夹/分类下钻到事件页(事件页自带按文件夹/分类筛选)
  router.push(rankDim.value === 'event' ? `/events/${x.id}` : rankDim.value === 'subject' ? `/subjects/${x.id}` : '/events');
}
const handleDist = computed(() =>
  ['pending', 'done', 'issue'].map((k) => ({ label: k === 'pending' ? '未处理' : k === 'done' ? '已处理' : '有问题', count: statusNow.value[k] || 0, color: STATS_COLORS[k] }))
);
const STATE_COLORS = ['#4f6ef7', '#22c55e', '#f59e0b', '#ef4444'];
const threadDist = computed(() =>
  THREAD_STATES.map((k, i) => ({ label: THREAD_STATE_META[k].label, count: events.value.filter((e) => (e.threadState || 'open') === k).length, color: STATE_COLORS[i] }))
);
const barSeries = computed(() => [
  { key: 'added', name: '新增', color: STATS_COLORS.added, values: trend.value.map((x) => x.added) },
  { key: 'done', name: '已处理', color: STATS_COLORS.done, values: trend.value.map((x) => x.done) },
  { key: 'issue', name: '有问题', color: STATS_COLORS.issue, values: trend.value.map((x) => x.issue) },
]);
const pendingSeries = computed(() => trend.value.map((x) => x.pending));
const kindDist = computed(() => rankBy(curRecords.value, 'kind'));

// —— 0.9.27 处理效率 ——
// 未处理账龄(期末仍未处理的,按放了多久分档)
const ageData = computed(() => aging(records.value, range.value.end - 1));
const ageTotal = computed(() => sum(ageData.value, (x) => x.count));
// 处理耗时(范围内全部已处理记录,不限于期内处理)
const dur = computed(() => durationSummary(records.value));
const durByDim = ref('subject');
const durBy = computed(() => durationBy(records.value, durByDim.value, { events: eventStore.events, subjects: subjectStore.subjects }));
// 进行中线索的年龄
const threadAge = computed(() => openThreadAges(events.value, eventStore.entries));
const ageText = (d) => (d < 1 ? '当天' : d < 10 ? `${d.toFixed(1)} 天` : `${Math.round(d)} 天`);
// 星期 × 小时热力
const matrix = computed(() => weekdayHourMatrix(curRecords.value));
// 多线对比:默认取期内记录最多的 2 个,最多 3 个
const CMP_COLORS = ['#4f6ef7', '#f59e0b', '#22c55e'];
const cmpDim = ref('subject');
const cmpIds = ref([]);
const cmpCandidates = computed(() => rankBy(curRecords.value, cmpDim.value, { events: eventStore.events, subjects: subjectStore.subjects }).filter((x) => x.id).slice(0, 8));
// 候选变化(数据加载完 / 切范围 / 切维度)时补齐默认选择:保留仍有效的,不足 2 个按记录数补到 2 个
watch(
  [cmpDim, scopeType, scopeId, () => curRecords.value.length],
  () => {
    const ids = cmpCandidates.value.map((x) => x.id);
    const keep = cmpIds.value.filter((id) => ids.includes(id));
    for (const id of ids) {
      if (keep.length >= 2) break;
      if (!keep.includes(id)) keep.push(id);
    }
    cmpIds.value = keep.slice(0, 3);
  },
  { immediate: true }
);
function toggleCmp(id) {
  const i = cmpIds.value.indexOf(id);
  if (i >= 0) cmpIds.value = cmpIds.value.filter((x) => x !== id);
  else if (cmpIds.value.length < 3) cmpIds.value = [...cmpIds.value, id];
}
const cmpSeries = computed(() =>
  compareSeries(records.value, buckets.value, cmpDim.value, cmpIds.value, { events: eventStore.events, subjects: subjectStore.subjects }).map((s, i) => ({ ...s, color: CMP_COLORS[cmpIds.value.indexOf(s.id) % 3] }))
);
</script>

<template>
  <div class="page">
    <div class="page-head">
      <span class="back" @click="router.back()">‹ 返回</span>
      <h1>统计</h1>
      <van-button size="small" plain round icon="down" @click="exportCsv">导出</van-button>
      <van-button size="small" plain round icon="smile-o" @click="showAi = true">AI 解读</van-button>
    </div>
    <div class="page-sub">{{ scopeName }} · {{ curRecords.length }} 条记录 · {{ labels.length ? (labels.length > 1 ? labels[0] + ' ~ ' + labels[labels.length - 1] : labels[0]) : '' }}</div>

    <!-- 范围:全部 / 事件 / 对象 -->
    <div class="seg scope-seg">
      <button :class="{ active: scopeType === 'all' }" @click="clearScope">全部</button>
      <button :class="{ active: scopeType === 'event' }" @click="openPicker('event')">{{ scopeType === 'event' ? '事件 ✓' : '按事件' }}</button>
      <button :class="{ active: scopeType === 'subject' }" @click="openPicker('subject')">{{ scopeType === 'subject' ? '对象 ✓' : '按对象' }}</button>
    </div>
    <div class="seg">
      <button v-for="r in rangeOpts" :key="r.key" :class="{ active: rangeKey === r.key }" @click="pickRange(r.key)">{{ r.label }}</button>
    </div>

    <!-- KPI -->
    <div class="kpi">
      <div class="k">
        <b>{{ added }}</b><span>新增记录</span>
        <i v-if="prevTrend" :class="{ up: added > prevAdded }">{{ dlt(added, prevAdded) }}</i>
      </div>
      <div class="k">
        <b>{{ done }}</b><span>已处理</span>
        <i v-if="prevTrend" :class="{ up: done > prevDone }">{{ dlt(done, prevDone) }}</i>
      </div>
      <div class="k">
        <b>{{ issue }}</b><span>标记有问题</span>
        <i class="flat">期内</i>
      </div>
      <div class="k">
        <b class="warn">{{ statusNow.pending }}</b><span>未处理存量</span>
        <i>{{ statusNow.pending === statusStart.pending ? '期内持平' : (statusNow.pending > statusStart.pending ? '+' : '') + (statusNow.pending - statusStart.pending) + ' 期内' }}</i>
      </div>
      <div class="k">
        <b>{{ newEvents }}</b><span>新开线索</span>
        <i class="flat">共 {{ events.length }} 条</i>
      </div>
      <div class="k">
        <b>{{ avgPerDay }}</b><span>日均记录</span>
        <i class="flat">{{ activeDays }}/{{ days }} 天有记录</i>
      </div>
    </div>

    <div v-if="!records.length" class="card"><div class="empty-tip">{{ scopeType === 'all' ? '还没有记录 —— 去记一笔再来看统计' : '这个范围内还没有记录' }}</div></div>

    <template v-else>
      <!-- 数量变化 -->
      <div class="card">
        <div class="section-title"><span>数量变化</span><span class="muted">{{ buckets.length > 60 ? '按月' : '按日' }} · 点柱看明细</span></div>
        <ChartBars :series="barSeries" :labels="labels" />
      </div>
      <div class="card">
        <div class="section-title"><span>未处理存量变化</span><span class="muted">按住曲线看数值</span></div>
        <ChartLine :data="pendingSeries" :labels="labels" :color="STATS_COLORS.pending" name="未处理" />
        <div class="muted foot">期初 {{ statusStart.pending }} → 期末 {{ statusNow.pending }}:存量{{ statusNow.pending > statusStart.pending ? '在累积' : statusNow.pending < statusStart.pending ? '在消化' : '持平' }}</div>
      </div>

      <!-- 处理效率 -->
      <div class="card">
        <div class="section-title"><span>处理效率</span><span class="muted">未处理的放了多久 · 记下到处理要多久</span></div>
        <div class="sub-label">未处理账龄 <span class="muted">共 {{ ageTotal }} 条</span></div>
        <template v-if="ageTotal">
          <div class="age-bar">
            <i v-for="a in ageData" :key="a.key" :style="{ width: (a.count / ageTotal) * 100 + '%', background: a.color }" />
          </div>
          <div class="age-lg">
            <div v-for="a in ageData" :key="a.key"><i :style="{ background: a.color }" /><b>{{ a.count }}</b><span>{{ a.label }}</span><em>{{ Math.round((a.count / ageTotal) * 100) }}%</em></div>
          </div>
        </template>
        <div v-else class="muted foot">没有未处理的记录</div>
        <div class="sub-label">处理耗时 <span class="muted">已处理 {{ dur.n }} 次</span></div>
        <template v-if="dur.n">
          <div class="peaks">
            <div><b>{{ fmtDays(dur.median) }}</b><span>中位数</span></div>
            <div><b>{{ fmtDays(dur.avg) }}</b><span>平均</span></div>
            <div><b>{{ dur.within7Pct == null ? '—' : dur.within7Pct + '%' }}</b><span>7 天内处理</span></div>
          </div>
          <ChartBars :series="[{ key: 'd', name: '处理次数', color: '#7c4dff', values: dur.dist.map((x) => x.count) }]" :labels="dur.dist.map((x) => x.label)" :height="110" />
          <div class="seg mini">
            <button :class="{ active: durByDim === 'subject' }" @click="durByDim = 'subject'">按对象</button>
            <button :class="{ active: durByDim === 'event' }" @click="durByDim = 'event'">按事件</button>
          </div>
          <template v-if="durBy.length">
            <div v-for="x in durBy" :key="x.id" class="age-row" @click="router.push(durByDim === 'event' ? `/events/${x.id}` : `/subjects/${x.id}`)">
              <span class="lb">{{ x.label }}</span><span class="muted">{{ x.n }} 次</span><b>{{ fmtDays(x.median) }}</b>
            </div>
            <div class="muted foot">处理耗时中位数(至少处理过 2 次),从快到慢 · 点可进详情</div>
          </template>
          <div v-else class="muted foot">还没有哪个{{ durByDim === 'event' ? '事件' : '对象' }}处理过 2 次以上</div>
        </template>
        <div v-else class="muted foot">还没有处理完成的记录</div>
      </div>

      <!-- 进行中的线索 -->
      <div class="card">
        <div class="section-title"><span>进行中的线索</span><span class="muted">开了多久 · 多久没新记录</span></div>
        <template v-if="threadAge.list.length">
          <div class="peaks">
            <div><b>{{ threadAge.list.length }}</b><span>进行中</span></div>
            <div><b>{{ fmtDays(threadAge.median) }}</b><span>已开中位数</span></div>
            <div><b class="warn-num">{{ threadAge.over30 }}</b><span>开了超 30 天</span></div>
            <div><b class="warn-num">{{ threadAge.idle14 }}</b><span>14 天没动静</span></div>
          </div>
          <div v-for="t in threadAge.list.slice(0, 8)" :key="t.id" class="age-row" @click="router.push(`/events/${t.id}`)">
            <span class="lb">{{ t.title }}</span>
            <span class="muted">开了 {{ ageText(t.age) }}<template v-if="t.idle >= 14"> · <em>{{ ageText(t.idle) }}没记录</em></template></span>
          </div>
          <div class="muted foot">{{ threadAge.list.length > 8 ? `仅显示开得最久的 8 条,共 ${threadAge.list.length} 条 · ` : '' }}点可进详情</div>
        </template>
        <div v-else class="muted foot">没有进行中的线索</div>
      </div>

      <!-- 趋势对比 -->
      <div class="card" v-if="cmpCandidates.length >= 2">
        <div class="section-title"><span>趋势对比</span><span class="muted">最多选 3 个 · 期内新增</span></div>
        <div class="seg mini">
          <button :class="{ active: cmpDim === 'subject' }" @click="cmpDim = 'subject'">按对象</button>
          <button :class="{ active: cmpDim === 'event' }" @click="cmpDim = 'event'">按事件</button>
        </div>
        <div class="cmp-chips">
          <button
            v-for="(c, i) in cmpCandidates"
            :key="c.id"
            class="tag-chip"
            :class="{ active: cmpIds.includes(c.id), full: !cmpIds.includes(c.id) && cmpIds.length >= 3 }"
            :style="cmpIds.includes(c.id) ? { borderColor: CMP_COLORS[cmpIds.indexOf(c.id)], color: CMP_COLORS[cmpIds.indexOf(c.id)] } : {}"
            @click="toggleCmp(c.id)"
          >{{ c.label }}</button>
        </div>
        <ChartLines v-if="cmpSeries.length" :series="cmpSeries" :labels="labels" />
        <div v-else class="muted foot">选 1 到 3 个来对比</div>
      </div>

      <!-- 时间分布 -->
      <div class="card">
        <div class="section-title"><span>时间分布</span><span class="muted">近 {{ curRecords.length }} 条 · 期内</span></div>
        <HeatCalendar v-model:selected="selDay" :counts="daily" />
        <div class="peaks">
          <div><b>{{ peakHour >= 0 ? peakHour + ' 时' : '—' }}</b><span>最活跃时段</span></div>
          <div><b>{{ peakWd >= 0 ? WD[peakWd] : '—' }}</b><span>最活跃星期</span></div>
          <div><b>{{ activeDays }}</b><span>有记录天数</span></div>
        </div>
        <div class="sub-label">按小时</div>
        <ChartBars :series="[{ key: 'h', name: '记录数', color: STATS_COLORS.added, values: dist.hours }]" :labels="hourLabels" :height="110" />
        <div class="sub-label">星期 × 小时</div>
        <HeatGrid :matrix="matrix" />
        <div class="sub-label">按星期</div>
        <ChartHBars :items="WD.map((w, i) => ({ id: w, label: w, count: dist.weekdays[i], pending: 0 }))" :limit="7" />
        <div v-if="selDay != null" class="day-detail">
          <div class="sub-label">{{ dayjs(selDay).format('M月D日') }} · {{ dayRecords.length }} 条</div>
          <div v-for="r in dayRecords" :key="r.id" class="day-row">
            <span class="t">{{ dayjs(r.at).format('HH:mm') }}</span><span class="k" :class="r.status">{{ r.kind }}</span><span class="x">{{ r.text }}</span>
          </div>
        </div>
      </div>

      <!-- 排行 -->
      <div class="card">
        <div class="section-title"><span>排行</span><span class="muted">深色段 = 未处理</span></div>
        <div class="seg mini">
          <button v-for="o in rankOpts" :key="o.key" :class="{ active: rankDim === o.key }" @click="rankDim = o.key">{{ o.label }}</button>
        </div>
        <ChartHBars :items="rankData" :limit="10" @select="onRankSelect" />
        <div class="muted foot">{{ rankDim === 'folder' || rankDim === 'category' ? '按线索所在的文件夹 / 分类归属' : rankDrill[rankDim] ? '点一项可进入详情' : '' }}</div>
      </div>

      <!-- 类型 × 状态 -->
      <div class="card">
        <div class="section-title"><span>类型 × 处理状态</span><span class="muted">哪种记录最容易积压</span></div>
        <ChartStackBars :items="kindSt" :parts="HANDLE_PARTS" note="x" :limit="8" />
      </div>

      <!-- 反思深度 -->
      <div class="card">
        <div class="section-title"><span>小结与修改</span><span class="muted">线索有没有回头看过</span></div>
        <template v-if="refl.totals.events">
          <div class="peaks">
            <div><b>{{ refl.totals.withSummary }}/{{ refl.totals.events }}</b><span>写过小结的线索</span></div>
            <div><b>{{ refl.totals.summaries }}</b><span>小结篇数</span></div>
            <div><b>{{ refl.totals.edits }}</b><span>记录修改次数</span></div>
          </div>
          <div class="sub-label">记录最多的线索 <span class="muted">记录 / 小结 / 修改</span></div>
          <div v-for="x in refl.list.slice(0, 6)" :key="x.id" class="age-row" @click="router.push(`/events/${x.id}`)">
            <span class="lb">{{ x.title }}</span>
            <span class="muted num">{{ x.count }} / <em v-if="!x.summary">{{ x.summary }}</em><template v-else>{{ x.summary }}</template> / {{ x.edits }}</span>
          </div>
          <div v-if="refl.noSummary.length" class="muted foot">有记录但没写过小结的线索共 {{ refl.noSummary.length }} 条 · 点可进详情</div>
        </template>
        <div v-else class="muted foot">这个范围内还没有线索记录</div>
      </div>

      <!-- 与每日签到 -->
      <div class="card" v-if="corr.inRange">
        <div class="section-title"><span>状态与记录</span><span class="muted">按每日签到对照</span></div>
        <div class="sub-label">按情绪 <span class="muted">日均记录数 · 有签到 {{ corr.inRange }} 天</span></div>
        <ChartHBars :items="corr.mood" :limit="5" color="#7c4dff" />
        <div class="notes-line">
          <span v-for="x in corr.mood" :key="x.label">{{ x.label }} {{ x.count }} 条/天 · {{ x.days }} 天{{ x.issue ? ` · 有问题 ${x.issue} 次` : '' }}</span>
        </div>
        <template v-if="corr.sleep.length">
          <div class="sub-label">按睡眠时长</div>
          <ChartHBars :items="corr.sleep" :limit="4" color="#4f6ef7" />
          <div class="notes-line">
            <span v-for="x in corr.sleep" :key="x.label">{{ x.label }} {{ x.count }} 条/天 · {{ x.days }} 天</span>
          </div>
        </template>
        <div class="muted foot">样本少时波动大,仅作参考;这里只看相关,不代表因果</div>
      </div>

      <!-- 构成 -->
      <div class="card">
        <div class="section-title"><span>构成</span><span class="muted">期末状态</span></div>
        <div class="sub-label">记录处理状态</div>
        <ChartDonut :items="handleDist" center="记录" />
        <div class="sub-label">线索状态</div>
        <ChartDonut :items="threadDist" center="线索" />
        <div class="sub-label">记录类型</div>
        <ChartHBars :items="kindDist" :limit="8" color="#7c4dff" />
      </div>
    </template>

    <!-- 自定义日期区间 -->
    <van-calendar v-model:show="showCal" type="range" allow-same-day :min-date="minCalDate" color="#4f6ef7" @confirm="onCalConfirm" />

    <!-- AI 解读 -->
    <van-popup :show="showAi" position="bottom" round style="height: 86vh; overflow: auto" @update:show="showAi = $event">
      <div class="popup-safe picker">
        <div class="pop-head">
          <span>🤖 AI 统计解读</span>
          <van-button size="small" plain round @click="showAi = false">关闭</van-button>
        </div>
        <div class="step">① 提示词已按当前统计生成(可改)——复制后发给任意 AI</div>
        <van-field v-model="aiPrompt" type="textarea" rows="8" autosize class="mono" />
        <van-button type="primary" size="small" round icon="records" block style="margin-top: 8px" @click="copyPrompt">复制提示词</van-button>
        <div class="step">② 把 AI 的回答粘贴到下面,可复制留存</div>
        <van-field v-model="aiAnswer" type="textarea" rows="6" autosize placeholder="粘贴 AI 的解读…" />
        <van-button v-if="aiAnswer.trim()" plain round block icon="description" @click="copyText(aiAnswer, { silent: false })">复制回答</van-button>
      </div>
    </van-popup>

    <!-- 范围选择弹层 -->
    <van-popup :show="showPicker" position="bottom" round style="max-height: 76vh" @update:show="showPicker = $event">
      <div class="popup-safe picker">
        <div class="pop-head">
          <span>选择{{ pickerType === 'event' ? '事件' : '对象' }}</span>
          <van-button size="small" plain round @click="showPicker = false">关闭</van-button>
        </div>
        <van-search v-model="pickQ" :placeholder="pickerType === 'event' ? '搜事件标题' : '搜对象名称'" shape="round" background="transparent" />
        <div class="pk-list">
          <div v-for="x in pickList" :key="x.id" class="pk-row" :class="{ on: x.id === scopeId }" @click="pick(x.id)">
            <span class="lb">{{ x.label }}</span><b>{{ x.count }}</b>
          </div>
          <div v-if="!pickList.length" class="empty-tip">没有匹配的{{ pickerType === 'event' ? '事件' : '对象' }}</div>
        </div>
      </div>
    </van-popup>
  </div>
</template>

<style scoped>
.back { font-size: 22px; color: var(--text-2); line-height: 1; padding-right: 10px; }
.page-head { justify-content: flex-start; gap: 4px; flex-wrap: wrap; }
.page-head h1 { flex: 1; }
.scope-seg button.on { color: var(--brand); }
.kpi { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-bottom: 12px; }
.k { background: var(--card); border-radius: var(--radius); padding: 10px 10px 9px; display: flex; flex-direction: column; box-shadow: 0 1px 2px rgba(20, 30, 60, 0.04); }
.k b { font-size: 22px; font-weight: 700; letter-spacing: -0.5px; font-variant-numeric: tabular-nums; line-height: 1.2; }
.k b.warn { color: #f59e0b; }
.k span { font-size: 11px; color: var(--text-3); margin-top: 1px; }
.k i { font-style: normal; font-size: 10px; color: var(--text-3); margin-top: 5px; font-variant-numeric: tabular-nums; }
.k i.up { color: #22c55e; }
.muted { color: var(--text-3); font-weight: 400; font-size: 11px; }
.foot { font-size: 11px; margin-top: 6px; }
.sub-label { font-size: 12px; color: var(--text-2); margin: 12px 2px 8px; font-weight: 600; }
.peaks { display: flex; gap: 8px; margin-top: 10px; }
.peaks > div { flex: 1; background: var(--card-2); border-radius: 10px; padding: 8px 4px; text-align: center; display: flex; flex-direction: column; }
.peaks b { font-size: 15px; font-weight: 700; }
.peaks span { font-size: 10px; color: var(--text-3); margin-top: 2px; }
.seg.mini { margin-bottom: 6px; }
.seg.mini button { padding: 4px 10px; font-size: 12px; }
.day-detail { margin-top: 10px; background: var(--card-2); border-radius: 10px; padding: 4px 10px 8px; }
.day-detail .sub-label { margin-top: 8px; }
.day-row { display: flex; gap: 8px; align-items: baseline; font-size: 12px; padding: 4px 0; border-bottom: 1px dashed var(--line); }
.day-row:last-child { border-bottom: 0; }
.day-row .t { color: var(--text-3); font-variant-numeric: tabular-nums; flex: none; }
.day-row .k { flex: none; font-size: 10px; padding: 1px 6px; border-radius: 999px; background: var(--card-3); color: var(--text-2); }
.day-row .x { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
.picker { padding: 16px 14px 8px; display: flex; flex-direction: column; max-height: 76vh; }
.age-bar { display: flex; height: 12px; border-radius: 6px; overflow: hidden; background: var(--card-3); }
.age-bar i { display: block; height: 100%; }
.age-lg { display: grid; grid-template-columns: 1fr 1fr; gap: 4px 12px; margin-top: 8px; }
.age-lg > div { display: flex; align-items: center; gap: 6px; font-size: 12px; font-variant-numeric: tabular-nums; }
.age-lg i { width: 9px; height: 9px; border-radius: 3px; flex: none; }
.age-lg b { min-width: 20px; }
.age-lg span { color: var(--text-2); flex: 1; }
.age-lg em { font-style: normal; color: var(--text-3); font-size: 11px; }
.age-row { display: flex; align-items: center; gap: 8px; font-size: 12px; padding: 7px 0; border-bottom: 1px dashed var(--line); }
.age-row:last-of-type { border-bottom: 0; }
.age-row .lb { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
.age-row b { font-variant-numeric: tabular-nums; flex: none; }
.age-row em { font-style: normal; color: #ef4444; }
.warn-num { color: #ef4444; }
.peaks > div { min-width: 0; }
.num { font-variant-numeric: tabular-nums; flex: none; }
.step { font-size: 12px; color: var(--text-2); margin: 10px 2px 6px; }
.mono :deep(.van-field__control) { font-size: 12px; line-height: 1.6; }
.notes-line { display: flex; flex-wrap: wrap; gap: 2px 12px; font-size: 11px; color: var(--text-3); margin-top: 4px; }
.cmp-chips { display: flex; flex-wrap: wrap; gap: 8px; margin: 8px 0 10px; }
.tag-chip { border: 1px solid var(--line); background: var(--card); border-radius: 999px; padding: 5px 12px; font-size: 12px; color: var(--text-2); max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tag-chip.active { font-weight: 600; background: color-mix(in srgb, var(--brand) 8%, transparent); }
.tag-chip.full { opacity: 0.55; }
.pop-head { display: flex; align-items: center; justify-content: space-between; font-size: 16px; font-weight: 700; margin-bottom: 10px; }
.pk-list { overflow-y: auto; min-height: 0; }
.pk-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 11px 6px; border-bottom: 1px solid var(--line); font-size: 14px; }
.pk-row .lb { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pk-row b { color: var(--text-3); font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; }
.pk-row.on { color: var(--brand); font-weight: 600; }
</style>
