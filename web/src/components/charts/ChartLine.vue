<script setup>
// 折线/面积图(手写 SVG,无图表依赖):点按或拖动查看某一点的数值
import { computed, ref } from 'vue';

let uid = 0;
const props = defineProps({
  data: { type: Array, default: () => [] },
  labels: { type: Array, default: () => [] },
  color: { type: String, default: '#4f6ef7' },
  name: { type: String, default: '' },
  height: { type: Number, default: 140 },
});
const gid = `cl-${++uid}`;
const n = computed(() => props.data.length);
const W = computed(() => Math.max(300, n.value * 14));
const P = { t: 16, r: 10, b: 20, l: 30 };
const maxV = computed(() => Math.max(1, ...props.data));
// 纵轴取整刻度(1/2/5×10^k)
const tick = computed(() => {
  const raw = maxV.value / 2;
  const p = 10 ** Math.floor(Math.log10(raw || 1));
  return [1, 2, 5, 10].map((m) => m * p).find((v) => v >= raw) || raw;
});
const topV = computed(() => tick.value * 2);
const iw = computed(() => W.value - P.l - P.r);
const ih = computed(() => props.height - P.t - P.b);
const px = (i) => P.l + (n.value > 1 ? (i / (n.value - 1)) * iw.value : iw.value / 2);
const py = (v) => P.t + (1 - v / topV.value) * ih.value;
const pts = computed(() => props.data.map((v, i) => ({ x: px(i), y: py(v) })));
const linePath = computed(() => pts.value.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(''));
const areaPath = computed(() => (pts.value.length ? `${linePath.value}L${px(n.value - 1).toFixed(1)},${(P.t + ih.value).toFixed(1)}L${px(0).toFixed(1)},${(P.t + ih.value).toFixed(1)}Z` : ''));
// 横轴标签:最多约 7 个,末位必显示
const shown = (i) => {
  const step = Math.max(1, Math.ceil(n.value / 7));
  return i % step === 0 || i === n.value - 1;
};
const sel = ref(-1);
const svgRef = ref(null);
function pick(e) {
  const r = svgRef.value.getBoundingClientRect();
  const x = ((e.clientX - r.left) / r.width) * W.value;
  if (n.value < 2) return;
  sel.value = Math.round(((x - P.l) / iw.value) * (n.value - 1));
  sel.value = Math.min(n.value - 1, Math.max(0, sel.value));
}
</script>

<template>
  <div class="ch-scroll">
    <svg
      ref="svgRef"
      :width="W"
      :height="height"
      class="ch-line"
      @pointerdown.prevent="pick"
      @pointermove="($event.buttons || $event.pressure > 0) && pick($event)"
      @pointerup="sel = -1"
      @pointercancel="sel = -1"
    >
      <defs>
        <linearGradient :id="gid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" :stop-color="color" stop-opacity="0.28" />
          <stop offset="100%" :stop-color="color" stop-opacity="0.02" />
        </linearGradient>
      </defs>
      <line v-for="k in 3" :key="k" :x1="P.l" :x2="W - P.r" :y1="py((topV / 2) * (k - 1))" :y2="py((topV / 2) * (k - 1))" class="grid" />
      <text v-for="k in 3" :key="'t' + k" :x="P.l - 5" :y="py((topV / 2) * (k - 1)) + 3" class="tick ty">{{ (topV / 2) * (k - 1) }}</text>
      <text v-for="(l, i) in labels" :key="'l' + i" v-show="shown(i)" :x="px(i)" :y="height - 6" class="tick">{{ l }}</text>
      <path :d="areaPath" :fill="`url(#${gid})`" />
      <path :d="linePath" fill="none" :stroke="color" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
      <template v-if="sel >= 0 && pts[sel]">
        <line :x1="pts[sel].x" :x2="pts[sel].x" :y1="P.t" :y2="P.t + ih" class="cursor" />
        <circle :cx="pts[sel].x" :cy="pts[sel].y" r="4" :fill="color" class="dot" />
        <text :x="Math.min(Math.max(pts[sel].x, P.l + 34), W - P.r - 34)" y="11" class="tip">{{ labels[sel] }} · {{ data[sel] }}</text>
      </template>
      <text v-if="sel < 0 && n" :x="P.l" y="11" class="tip muted">{{ name }}</text>
    </svg>
  </div>
</template>

<style scoped>
.ch-scroll { overflow-x: auto; -webkit-overflow-scrolling: touch; touch-action: pan-x; }
.ch-line { display: block; }
.grid { stroke: var(--line); stroke-width: 1; }
.tick { fill: var(--text-3); font-size: 9px; text-anchor: middle; }
.ty { text-anchor: end; }
.cursor { stroke: var(--text-3); stroke-dasharray: 3 3; }
.dot { stroke: var(--card); stroke-width: 2; }
.tip { fill: var(--text); font-size: 11px; font-weight: 600; text-anchor: middle; }
.tip.muted { fill: var(--text-3); font-weight: 400; text-anchor: start; }
</style>
