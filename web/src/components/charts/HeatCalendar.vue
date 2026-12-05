<script setup>
// 热力日历(近 N 周):颜色深浅 = 当天记录数;周一起始
import { computed } from 'vue';
import dayjs from 'dayjs';

const props = defineProps({
  counts: { type: Object, default: () => {} }, // key = 当天 0 点毫秒
  weeks: { type: Number, default: 15 },
});
const DAY = 86_400_000;
// 最右列 = 本周;用日历运算避开夏令时偏差
const thisMonday = dayjs().subtract((dayjs().day() + 6) % 7, 'day').startOf('day');
const start = thisMonday.subtract(props.weeks - 1, 'week');
const cols = computed(() =>
  Array.from({ length: props.weeks }, (_, w) => ({
    month: dayjs(start).add(w, 'week').date() <= 7 ? dayjs(start).add(w, 'week').format('M月') : '',
    days: Array.from({ length: 7 }, (_, d) => {
      const t = dayjs(start).add(w, 'week').add(d, 'day');
      return { t: t.valueOf(), future: t.isAfter(dayjs()), count: props.counts[t.valueOf()] || 0 };
    }),
  }))
);
const maxV = computed(() => Math.max(1, ...Object.values(props.counts)));
const level = (c) => (c === 0 ? 0 : Math.min(4, 1 + Math.floor(((c - 1) / maxV.value) * 3.999)));
const sel = defineModel('selected', { type: Number, default: null });
</script>

<template>
  <div class="hm-wrap">
    <div class="hm">
      <div class="wd">
        <span v-for="(d, i) in ['一', '', '三', '', '五', '', '日']" :key="i">{{ d }}</span>
      </div>
      <div class="grid">
        <div v-for="(c, w) in cols" :key="w" class="col">
          <span class="mo">{{ c.month }}</span>
          <i
            v-for="d in c.days"
            :key="d.t"
            :class="['cell', 'lv' + level(d.count), { fut: d.future, on: sel === d.t }]"
            :title="`${dayjs(d.t).format('M月D日')} · ${d.count} 条`"
            @click="sel = d.count ? d.t : null"
          />
        </div>
      </div>
    </div>
    <div class="hm-foot">
      <span>少</span><i class="cell lv0" /><i class="cell lv1" /><i class="cell lv2" /><i class="cell lv3" /><i class="cell lv4" /><span>多</span>
      <span class="muted">点有记录的日期查看当天</span>
    </div>
  </div>
</template>

<style scoped>
.hm-wrap { overflow-x: auto; }
.hm { display: inline-flex; gap: 4px; }
.wd { display: grid; grid-template-rows: repeat(7, 13px); gap: 3px; padding-top: 13px; font-size: 9px; color: var(--text-3); text-align: right; }
.grid { display: flex; gap: 3px; }
.col { display: flex; flex-direction: column; gap: 3px; }
.mo { height: 13px; font-size: 9px; color: var(--text-3); white-space: nowrap; }
.cell { width: 13px; height: 13px; border-radius: 3px; display: block; background: var(--card-3); }
.lv1 { background: color-mix(in srgb, #4f6ef7 30%, var(--card-3)); }
.lv2 { background: color-mix(in srgb, #4f6ef7 55%, var(--card-3)); }
.lv3 { background: color-mix(in srgb, #4f6ef7 78%, var(--card-3)); }
.lv4 { background: #4f6ef7; }
.fut { opacity: 0.35; }
.on { outline: 2px solid var(--brand); outline-offset: 1px; }
.hm-foot { display: flex; align-items: center; gap: 4px; font-size: 10px; color: var(--text-3); margin-top: 8px; }
.muted { margin-left: 6px; }
</style>
