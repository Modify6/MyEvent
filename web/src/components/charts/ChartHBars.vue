<script setup>
// 排行条(横向):长度=数量,深色段=其中未处理;点按可下钻
import { computed } from 'vue';

const props = defineProps({
  items: { type: Array, default: () => [] }, // [{ id, label, count, pending }]
  color: { type: String, default: '#4f6ef7' },
  limit: { type: Number, default: 10 },
  total: { type: Number, default: 0 },
});
const emit = defineEmits(['select']);
const rows = computed(() => props.items.slice(0, props.limit));
const maxV = computed(() => Math.max(1, ...props.items.map((x) => x.count)));
const w = (v) => `${Math.max(v > 0 ? 3 : 0, (v / maxV.value) * 100)}%`;
const pw = (x) => (x.count ? (x.pending / x.count) * 100 : 0);
</script>

<template>
  <div>
    <div v-for="(x, i) in rows" :key="x.id || x.label" class="hrow" @click="emit('select', x)">
      <span class="rk">{{ i + 1 }}</span>
      <span class="lb">{{ x.label }}</span>
      <span class="bar"><i :style="{ width: w(x.count), background: color }" /><i v-if="x.pending" class="pd" :style="{ width: pw(x) + '%' }" /></span>
      <b>{{ x.count }}</b>
    </div>
    <div v-if="!rows.length" class="muted" style="font-size: 12px; padding: 6px 2px">暂无数据</div>
    <div v-else-if="items.length > limit" class="muted more">仅显示前 {{ limit }} 项,共 {{ items.length }} 项</div>
  </div>
</template>

<style scoped>
.hrow { display: flex; align-items: center; gap: 8px; padding: 5px 0; font-size: 12px; }
.rk { width: 14px; color: var(--text-3); font-variant-numeric: tabular-nums; text-align: right; flex: none; }
.lb { width: 84px; flex: none; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
.bar { flex: 1; height: 12px; border-radius: 6px; background: var(--card-3); position: relative; overflow: hidden; }
.bar i { position: absolute; left: 0; top: 0; bottom: 0; border-radius: 6px; }
.bar .pd { background: rgba(0, 0, 0, 0.28); }
:root.van-theme-dark .bar .pd, .van-theme-dark .bar .pd { background: rgba(255, 255, 255, 0.35); }
.hrow b { width: 30px; text-align: right; font-variant-numeric: tabular-nums; flex: none; }
.muted { color: var(--text-3); }
.more { font-size: 11px; padding: 6px 2px 0; }
</style>
