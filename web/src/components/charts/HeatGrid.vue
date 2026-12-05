<script setup>
// 星期 × 小时热力图:颜色深浅 = 该时段记录数;点格子看数值
import { computed, ref } from 'vue';

const props = defineProps({
  matrix: { type: Array, default: () => [] }, // 7 × 24
});
const WD = ['一', '二', '三', '四', '五', '六', '日'];
const maxV = computed(() => Math.max(1, ...(props.matrix || []).flat()));
const level = (v) => (v === 0 ? 0 : Math.min(4, 1 + Math.floor(((v - 1) / maxV.value) * 3.999)));
const sel = ref(null);
function pick(d, h, v) {
  sel.value = v ? `周${WD[d]} ${h} 时 · ${v} 条` : null;
}
</script>

<template>
  <div class="hg">
    <div class="hours"><span v-for="h in 24" :key="h">{{ (h - 1) % 3 === 0 ? h - 1 : '' }}</span></div>
    <div v-for="(row, d) in matrix" :key="d" class="row">
      <span class="wd">{{ WD[d] }}</span>
      <i v-for="(v, h) in row" :key="h" :class="['cell', 'lv' + level(v)]" @click="pick(d, h, v)" />
    </div>
    <div class="foot">
      <span>少</span><i class="cell lv0" /><i class="cell lv1" /><i class="cell lv2" /><i class="cell lv3" /><i class="cell lv4" /><span>多</span>
      <span class="sel">{{ sel || '点有记录的格子看数值' }}</span>
    </div>
  </div>
</template>

<style scoped>
.hg { overflow-x: auto; }
.hours { display: flex; gap: 2px; padding-left: 20px; margin-bottom: 2px; }
.hours span { width: 10px; font-size: 8px; color: var(--text-3); text-align: center; white-space: nowrap; overflow: visible; }
.row { display: flex; gap: 2px; margin-bottom: 2px; align-items: center; }
.wd { width: 18px; font-size: 10px; color: var(--text-3); flex: none; }
.cell { width: 10px; height: 14px; border-radius: 2px; display: block; background: var(--card-3); flex: none; }
.lv1 { background: color-mix(in srgb, #4f6ef7 30%, var(--card-3)); }
.lv2 { background: color-mix(in srgb, #4f6ef7 55%, var(--card-3)); }
.lv3 { background: color-mix(in srgb, #4f6ef7 78%, var(--card-3)); }
.lv4 { background: #4f6ef7; }
.foot { display: flex; align-items: center; gap: 4px; font-size: 10px; color: var(--text-3); margin-top: 8px; }
.foot .cell { width: 10px; height: 10px; }
.sel { margin-left: 8px; color: var(--text-2); }
</style>
