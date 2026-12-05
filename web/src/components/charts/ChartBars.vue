<script setup>
// (堆叠)柱状图(手写 SVG):series 每项一条色带;点按某根柱看明细
import { computed, ref } from 'vue';

const props = defineProps({
  series: { type: Array, default: () => [] }, // [{ key, name, color, values:[] }]
  labels: { type: Array, default: () => [] },
  height: { type: Number, default: 140 },
});
const n = computed(() => props.labels.length);
// 柱距随数量收窄:24 根(按小时)一屏放下,更长的时间范围横向滚动
const slot = computed(() => (n.value <= 16 ? 16 : n.value <= 31 ? 12 : 10));
const W = computed(() => Math.max(300, n.value * slot.value));
const P = { t: 16, r: 8, b: 20, l: 28 };
const totals = computed(() => props.labels.map((_, i) => props.series.reduce((s, sr) => s + (sr.values[i] || 0), 0)));
const topV = computed(() => {
  const raw = Math.max(1, ...totals.value);
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map((m) => m * p).find((v) => v >= raw) || raw;
});
const ih = computed(() => props.height - P.t - P.b);
const barW = computed(() => slot.value * 0.62);
const x0 = (i) => P.l + i * ((W.value - P.l - P.r) / Math.max(1, n.value)) + ((W.value - P.l - P.r) / Math.max(1, n.value) - barW.value) / 2;
const yOf = (v) => P.t + (1 - v / topV.value) * ih.value;
// 每根柱各色带的 y/h(自下而上堆叠)
const stacks = computed(() =>
  props.labels.map((_, i) => {
    let acc = 0;
    return props.series.map((sr) => {
      const v = sr.values[i] || 0;
      const y1 = yOf(acc);
      acc += v;
      const y2 = yOf(acc);
      return { key: sr.key, color: sr.color, v, y: y2, h: Math.max(0, y1 - y2 - (v ? 0.5 : 0)) };
    });
  })
);
const shown = (i) => {
  const step = Math.max(1, Math.ceil(n.value / 7));
  return i % step === 0 || i === n.value - 1;
};
const sel = ref(-1);
const svgRef = ref(null);
function pick(e) {
  const r = svgRef.value.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * W.value;
  sel.value = Math.min(n.value - 1, Math.max(0, Math.floor((x - P.l) / ((W.value - P.l - P.r) / Math.max(1, n.value)))));
}
const detail = computed(() => (sel.value >= 0 ? { label: props.labels[sel.value], parts: props.series.map((sr) => ({ name: sr.name, color: sr.color, v: sr.values[sel.value] || 0 })) } : null));
</script>

<template>
  <div>
    <div class="ch-scroll">
      <svg ref="svgRef" :width="W" :height="height" class="ch-bars" @pointerdown.prevent="pick" @pointermove="($event.buttons || $event.pressure > 0) && pick($event)">
        <line v-for="k in 3" :key="k" :x1="P.l" :x2="W - P.r" :y1="yOf((topV / 2) * (k - 1))" :y2="yOf((topV / 2) * (k - 1))" class="grid" />
        <text v-for="k in 3" :key="'t' + k" :x="P.l - 5" :y="yOf((topV / 2) * (k - 1)) + 3" class="tick ty">{{ (topV / 2) * (k - 1) }}</text>
        <g v-for="(st, i) in stacks" :key="i">
          <rect v-for="s in st" :key="s.key" :x="x0(i)" :y="s.y" :width="barW" :height="s.h" :fill="s.color" rx="1.5" />
          <rect :x="x0(i) - 2" :y="P.t" :width="barW + 4" :height="ih" fill="transparent" :class="{ dim: sel >= 0 && sel !== i }" />
          <text v-show="shown(i)" :x="x0(i) + barW / 2" :y="height - 6" class="tick">{{ labels[i] }}</text>
        </g>
      </svg>
    </div>
    <div class="ch-legend">
      <span v-for="sr in series" :key="sr.key"><i :style="{ background: sr.color }" />{{ sr.name }}</span>
    </div>
    <div v-if="detail" class="ch-detail">
      <b>{{ detail.label }}</b>
      <span v-for="p in detail.parts" :key="p.name"><i :style="{ background: p.color }" />{{ p.name }} {{ p.v }}</span>
    </div>
  </div>
</template>

<style scoped>
.ch-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; touch-action: pan-x; }
.ch-bars { display: block; }
.grid { stroke: var(--line); }
.tick { fill: var(--text-3); font-size: 9px; text-anchor: middle; }
.ty { text-anchor: end; }
.dim { fill: rgba(255, 255, 255, 0.45); }
:root.van-theme-dark .dim, .van-theme-dark .dim { fill: rgba(15, 18, 24, 0.5); }
.ch-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 11px; color: var(--text-2); margin-top: 4px; }
.ch-legend span, .ch-detail span { display: inline-flex; align-items: center; gap: 5px; }
.ch-legend i, .ch-detail i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
.ch-detail { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; margin-top: 8px; padding: 7px 10px; border-radius: 8px; background: var(--card-2); font-variant-numeric: tabular-nums; }
</style>
