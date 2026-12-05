<script setup>
// 环形图(手写 SVG):分段弧 + 中心合计 + 图例占比
import { computed } from 'vue';

const props = defineProps({
  items: { type: Array, default: () => [] }, // [{ label, count, color }]
  center: { type: String, default: '' },
});
const total = computed(() => props.items.reduce((s, x) => s + x.count, 0));
const C = 2 * Math.PI * 40;
const segs = computed(() => {
  let acc = 0;
  return props.items.filter((x) => x.count > 0).map((x) => {
    const frac = x.count / (total.value || 1);
    const seg = { ...x, pct: Math.round(frac * 100), dash: `${frac * C} ${C}`, offset: -((acc / (total.value || 1)) * C) };
    acc += x.count;
    return seg;
  });
});
</script>

<template>
  <div class="donut">
    <svg viewBox="0 0 104 104" width="104" height="104">
      <circle cx="52" cy="52" r="40" fill="none" stroke="var(--line)" stroke-width="13" />
      <circle
        v-for="s in segs"
        :key="s.label"
        cx="52"
        cy="52"
        r="40"
        fill="none"
        :stroke="s.color"
        stroke-width="13"
        :stroke-dasharray="s.dash"
        :stroke-dashoffset="s.offset"
        transform="rotate(-90 52 52)"
      />
      <text x="52" y="50" class="c-num">{{ total }}</text>
      <text x="52" y="65" class="c-lab">{{ center }}</text>
    </svg>
    <div class="lg">
      <div v-for="s in segs" :key="s.label" class="lg-row">
        <i :style="{ background: s.color }" /><span class="lb">{{ s.label }}</span><span class="pc">{{ s.pct }}%</span><b>{{ s.count }}</b>
      </div>
      <div v-if="!total" class="lg-row muted">暂无数据</div>
    </div>
  </div>
</template>

<style scoped>
.donut { display: flex; align-items: center; gap: 14px; }
svg { flex: none; }
.c-num { fill: var(--text); font-size: 19px; font-weight: 700; text-anchor: middle; }
.c-lab { fill: var(--text-3); font-size: 9px; text-anchor: middle; }
.lg { flex: 1; min-width: 0; }
.lg-row { display: flex; align-items: center; gap: 7px; font-size: 12px; padding: 3px 0; font-variant-numeric: tabular-nums; }
.lg-row i { width: 9px; height: 9px; border-radius: 3px; flex: none; }
.lb { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
.pc { color: var(--text-3); min-width: 30px; text-align: right; }
.lg-row b { min-width: 24px; text-align: right; }
.muted { color: var(--text-3); }
</style>
