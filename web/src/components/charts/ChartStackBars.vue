<script setup>
// 多段横向条(手写):每行按若干分段着色堆叠,如 类型 × 处理状态
import { computed } from 'vue';

const props = defineProps({
  items: { type: Array, default: () => [] }, // [{ id, label, ...各分段计数 }]
  parts: { type: Array, default: () => [] }, // [{ key, label, color }]
  limit: { type: Number, default: 8 },
  note: { type: String, default: '' }, // 行尾附加说明的字段名
});
const emit = defineEmits(['select']);
const rows = computed(() => props.items.slice(0, props.limit));
const maxV = computed(() => Math.max(1, ...props.items.map((x) => props.parts.reduce((s, p) => s + (x[p.key] || 0), 0))));
const width = (x, p) => `${((x[p.key] || 0) / maxV.value) * 100}%`;
const total = (x) => props.parts.reduce((s, p) => s + (x[p.key] || 0), 0);
</script>

<template>
  <div>
    <div class="lg">
      <span v-for="p in parts" :key="p.key"><i :style="{ background: p.color }" />{{ p.label }}</span>
    </div>
    <div v-for="(x, i) in rows" :key="x.id || x.label" class="row" @click="emit('select', x)">
      <span class="lb">{{ x.label }}</span>
      <span class="bar">
        <i v-for="p in parts" :key="p.key" :style="{ width: width(x, p), background: x[p.key] ? p.color : 'transparent' }" />
      </span>
      <b>{{ total(x) }}</b>
    </div>
    <div v-if="note" class="notes">
      <span v-for="x in rows" :key="'n' + (x.id || x.label)" class="nt">{{ x.label }} <template v-for="p in parts" :key="p.key"><em v-if="x[p.key]" :style="{ color: p.color }">{{ p.label }} {{ x[p.key] }}</em></template></span>
    </div>
    <div v-if="!rows.length" class="muted">暂无数据</div>
  </div>
</template>

<style scoped>
.lg { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 11px; color: var(--text-2); margin-bottom: 4px; }
.lg span { display: inline-flex; align-items: center; gap: 5px; }
.lg i { width: 8px; height: 8px; border-radius: 2px; display: inline-block; }
.row { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 12px; }
.lb { width: 72px; flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
.bar { flex: 1; height: 12px; border-radius: 6px; background: var(--card-3); display: flex; overflow: hidden; }
.bar i { height: 100%; }
.row b { width: 26px; text-align: right; font-variant-numeric: tabular-nums; flex: none; }
.notes { margin-top: 6px; padding-top: 8px; border-top: 1px dashed var(--line); }
.nt { display: flex; flex-wrap: wrap; gap: 3px 10px; font-size: 11px; padding: 2px 0; color: var(--text-2); }
.nt em { font-style: normal; font-variant-numeric: tabular-nums; }
.muted { color: var(--text-3); font-size: 12px; padding: 6px 2px; }
</style>
