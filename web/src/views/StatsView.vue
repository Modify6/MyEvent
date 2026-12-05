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

const range = computed(() => resolveRange(rangeKey.value, records.value));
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
];
const rankData = computed(() =>
  rankBy(curRecords.value, rankDim.value, { events: eventStore.events, subjects: subjectStore.subjects }).slice(0, rankDim.value === 'event' || rankDim.value === 'subject' ? 10 : 8)
);
function onRankSelect(x) {
  if (!x.id) return;
  router.push(rankDim.value === 'event' ? `/events/${x.id}` : `/subjects/${x.id}`);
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
      <van-button size="small" plain round icon="replay" @click="clearScope">重置</van-button>
    </div>
    <div class="page-sub">{{ scopeName }} · {{ curRecords.length }} 条记录 · {{ labels.length > 1 ? labels[0] + ' ~ ' + labels[labels.length - 1] : '' }}</div>

    <!-- 范围:全部 / 事件 / 对象 -->
    <div class="seg scope-seg">
      <button :class="{ active: scopeType === 'all' }" @click="clearScope">全部</button>
      <button :class="{ active: scopeType === 'event' }" @click="openPicker('event')">{{ scopeType === 'event' ? '事件 ✓' : '按事件' }}</button>
      <button :class="{ active: scopeType === 'subject' }" @click="openPicker('subject')">{{ scopeType === 'subject' ? '对象 ✓' : '按对象' }}</button>
    </div>
    <div class="seg">
      <button v-for="r in RANGES" :key="r.key" :class="{ active: rangeKey === r.key }" @click="rangeKey = r.key; selDay = null">{{ r.label }}</button>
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
        <div class="muted foot">{{ rankDim === 'event' || rankDim === 'subject' ? '点一项可进入详情' : '' }}</div>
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
.page-head { justify-content: flex-start; gap: 4px; }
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
