<script setup>
// 多线对比图(手写 SVG):若干序列叠在同一坐标系;点按看各序列当日数值
import { computed, ref } from 'vue';

const props = defineProps({
  series: { type: Array, default: () => [] }, // [{ id, label, color, values:[] }]
  labels: { type: Array, default: () => [] },
  height: { type: Number, default: 160 },
});
const n = computed(() => props.labels.length);
const W = computed(() => Math.max(300, n.value * 14));
const P = { t: 16, r: 10, b: 20, l: 28 };
const topV = computed(() => {
  const raw = Math.max(1, ...props.series.flatMap((s) => s.values));
  const p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 4, 5, 10].map((m) => m * p).find((v) => v >= raw) || raw;
});
const ih = computed(() => props.height - P.t - P.b);
const px = (i) => P.l + (n.value > 1 ? (i / (n.value - 1)) * (W.value - P.l - P.r) : (W.value - P.l - P.r) / 2);
const py = (v) => P.t + (1 - v / topV.value) * ih.value;
const paths = computed(() =>
  props.series.map((s) => ({
    ...s,
    d: s.values.map((v, i) => `${i ? 'L' : 'M'}${px(i).toFixed(1)},${py(v).toFixed(1)}`).join(''),
  }))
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
  sel.value = Math.min(n.value - 1, Math.max(0, Math.round(((x - P.l) / (W.value - P.l - P.r)) * (n.value - 1))));
}
const detail = computed(() =>
  sel.value >= 0 ? props.series.map((s) => ({ label: s.label, color: s.color, v: s.values[sel.value] || 0 })).sort((a, b) => b.v - a.v) : null
);
</script>

<template>
  <div>
    <div class="ch-scroll">
      <svg ref="svgRef" :width="W" :height="height" @pointerdown.prevent="pick" @pointermove="($event.buttons || $event.pressure > 0) && pick($event)">
        <line v-for="k in 3" :key="k" :x1="P.l" :x2="W - P.r" :y1="py((topV / 2) * (k - 1))" :y2="py((topV / 2) * (k - 1))" class="grid" />
        <text v-for="k in 3" :key="'t' + k" :x="P.l - 5" :y="py((topV / 2) * (k - 1)) + 3" class="tick ty">{{ (topV / 2) * (k - 1) }}</text>
        <text v-for="(l, i) in labels" :key="'l' + i" v-show="shown(i)" :x="px(i)" :y="height - 6" class="tick">{{ l }}</text>
        <line v-if="sel >= 0" :x1="px(sel)" :x2="px(sel)" :y1="P.t" :y2="P.t + ih" class="cursor" />
        <g v-for="s in paths" :key="s.id">
          <path :d="s.d" fill="none" :stroke="s.color" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
          <circle v-if="sel >= 0" :cx="px(sel)" :cy="py(s.values[sel] || 0)" r="3.5" :fill="s.color" class="dot" />
        </g>
      </svg>
    </div>
    <div v-if="detail" class="ch-detail"><b>{{ labels[sel] }}</b><span v-for="p in detail" :key="p.label"><i :style="{ background: p.color }" />{{ p.label }} {{ p.v }}</span></div>
    <div v-else class="muted tip">点按曲线看各条数值</div>
  </div>
</template>

<style scoped>
.ch-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; touch-action: pan-x; }
svg { display: block; }
.grid { stroke: var(--line); }
.tick { fill: var(--text-3); font-size: 9px; text-anchor: middle; }
.ty { text-anchor: end; }
.cursor { stroke: var(--text-3); stroke-dasharray: 3 3; }
.dot { stroke: var(--card); stroke-width: 2; }
.ch-detail { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; margin-top: 8px; padding: 7px 10px; border-radius: 8px; background: var(--card-2); font-variant-numeric: tabular-nums; }
.ch-detail span { display: inline-flex; align-items: center; gap: 5px; max-width: 46%; overflow: hidden; white-space: nowrap; }
.ch-detail i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; flex: none; }
.muted { color: var(--text-3); font-size: 11px; }
.tip { margin-top: 6px; }
</style>
