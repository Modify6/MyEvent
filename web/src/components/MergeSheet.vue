<script setup>
// 合并弹层(0.9.30):在选中的几条里点一条作为目标 → 预览会怎么处理 → 确认后才写入
// kind='event' 线索合并 / kind='subject' 对象合并
import { computed, ref, watch } from 'vue';
import { useEventStore } from '../stores/event.js';
import { useThoughtStore } from '../stores/thought.js';
import { usePredictionStore } from '../stores/prediction.js';
import { useCatalogStore } from '../stores/catalog.js';
import { useFolderStore } from '../stores/folder.js';
import { planEventMerge, planSubjectMerge } from '../lib/merge.js';
import { fmtDate } from '../lib/time.js';

const props = defineProps({
  show: { type: Boolean, default: false },
  kind: { type: String, default: 'event' },
  items: { type: Array, default: () => [] }, // 选中的线索 / 对象行
});
const emit = defineEmits(['update:show', 'confirm']);

const eventStore = useEventStore();
const thoughtStore = useThoughtStore();
const predictionStore = usePredictionStore();
const catalog = useCatalogStore();
const folderStore = useFolderStore();

const targetId = ref('');
watch(
  () => props.show,
  (v) => {
    if (v) targetId.value = props.items[0]?.id || '';
  }
);
const isEvent = computed(() => props.kind === 'event');
const target = computed(() => props.items.find((x) => x.id === targetId.value));
const sources = computed(() => props.items.filter((x) => x.id !== targetId.value));
const nameOf = (x) => (isEvent.value ? x.title : x.name);

// 每个源下面有多少东西会被挪走
const countsOf = (src) =>
  isEvent.value
    ? {
        entries: eventStore.entries.filter((en) => !en.deleted && en.eventId === src.id).length,
        thoughts: thoughtStore.thoughts.filter((t) => !t.deleted && t.relatedEventId === src.id).length,
      }
    : {
        events: eventStore.events.filter((e) => !e.deleted && (e.subjectIds || []).includes(src.id)).length,
        thoughts: thoughtStore.thoughts.filter((t) => !t.deleted && t.subjectId === src.id).length,
        predictions: predictionStore.predictions.filter((p) => !p.deleted && p.subjectId === src.id).length,
      };
const plan = computed(() => (target.value ? (isEvent.value ? planEventMerge(sources.value, target.value) : planSubjectMerge(sources.value, target.value)) : null));
const labelOf = (t) => (t === 'open' ? '进行中' : t === 'done' ? '已完结' : t === 'shelved' ? '已搁置' : '有问题');

function confirm() {
  if (!target.value || !sources.value.length) return;
  emit('confirm', { targetId: target.value.id, sourceIds: sources.value.map((x) => x.id) });
  emit('update:show', false);
}
</script>

<template>
  <van-popup :show="show" position="bottom" round style="height: 82vh; overflow: auto" @update:show="emit('update:show', $event)">
    <div class="popup-safe mg-wrap">
      <div class="mg-head">
        <span>{{ isEvent ? '合并线索' : '合并对象' }}</span>
        <van-button size="small" plain round @click="emit('update:show', false)">关闭</van-button>
      </div>

      <div class="step">① 点一条作为<b>保留</b>的那条,其余都会并进来</div>
      <div
        v-for="x in items"
        :key="x.id"
        class="mg-item"
        :class="{ on: x.id === targetId }"
        @click="targetId = x.id"
      >
        <van-icon :name="x.id === targetId ? 'checked' : 'circle'" :color="x.id === targetId ? 'var(--brand)' : 'var(--text-3)'" />
        <div class="mg-main">
          <div class="mg-title">{{ nameOf(x) }}<span v-if="x.id === targetId" class="keep">保留</span></div>
          <div v-if="isEvent" class="muted">
            {{ fmtDate(x.startAt) }} 开始 · {{ eventStore.entryCountOf(x.id) }} 条记录 · {{ labelOf(x.threadState || 'open') }}
            <template v-if="x.categoryId"> · {{ catalog.catName(x.categoryId) }}</template>
          </div>
          <div v-else class="muted">{{ x.type }}<template v-if="x.currentView"> · 有当前观点</template></div>
        </div>
      </div>

      <template v-if="plan">
        <div class="step">② 合并后的结果</div>
        <template v-if="isEvent">
          <div v-for="warn in plan.warns" :key="warn" class="warn">⚠ {{ warn }}</div>
          <div class="kv"><span>关联对象</span><b>{{ plan.subjectIds.length }} 个</b></div>
          <div class="kv"><span>开始时间</span><b>{{ fmtDate(plan.startAt) }}</b></div>
          <div class="kv"><span>分类</span><b>{{ plan.categoryId ? catalog.catName(plan.categoryId) : '未分类' }}</b></div>
          <div class="kv"><span>文件夹</span><b>{{ plan.folderId ? folderStore.byId(plan.folderId)?.name || '已删除' : '不放入' }}</b></div>
          <div class="kv"><span>一句话事实</span><b>{{ plan.fact ? (plan.fact.includes('\n') ? '两边拼接' : '保留') : '无' }}</b></div>
          <div class="step">③ 会挪过来的记录</div>
          <div v-for="s in sources" :key="s.id" class="kv">
            <span class="ell">{{ nameOf(s) }}</span>
            <b>{{ countsOf(s).entries }} 条记录<template v-if="countsOf(s).thoughts"> · {{ countsOf(s).thoughts }} 条随手记</template></b>
          </div>
          <div class="muted note">源线索会进回收站并标记「已合并到 {{ nameOf(target) }}」,名称留作曾用名;可随时撤销。</div>
        </template>
        <template v-else>
          <div v-for="warn in plan.warns" :key="warn" class="warn">⚠ {{ warn }}</div>
          <div v-for="s in sources" :key="s.id" class="mg-src">
            <div class="kv">
              <span class="ell">{{ nameOf(s) }}</span>
              <b>{{ countsOf(s).events }} 线索 · {{ countsOf(s).thoughts }} 记录<template v-if="countsOf(s).predictions"> · {{ countsOf(s).predictions }} 预判</template></b>
            </div>
            <div v-if="s.currentView" class="view-box">源的观点(不并入,仅查看):{{ s.currentView }}</div>
          </div>
          <div class="muted note">源对象会进回收站并标记「已合并到 {{ nameOf(target) }}」;目标的观点快照保持不变;可随时撤销。</div>
        </template>
        <van-button type="primary" round block :disabled="!sources.length" @click="confirm">确认合并 {{ sources.length }} 条到「{{ nameOf(target) }}」</van-button>
      </template>
      <div v-else class="muted note">至少选 2 条才能合并。</div>
    </div>
  </van-popup>
</template>

<style scoped>
.mg-wrap { padding: 16px 14px 8px; display: flex; flex-direction: column; }
.mg-head { display: flex; align-items: center; justify-content: space-between; font-size: 16px; font-weight: 700; margin-bottom: 10px; }
.step { font-size: 12px; color: var(--text-2); margin: 12px 2px 6px; font-weight: 600; }
.step b { color: var(--brand); }
.mg-item { display: flex; gap: 10px; align-items: flex-start; padding: 10px 8px; border: 1px solid var(--line); border-radius: 10px; margin-bottom: 8px; }
.mg-item.on { border-color: var(--brand); background: color-mix(in srgb, var(--brand) 6%, transparent); }
.mg-main { flex: 1; min-width: 0; }
.mg-title { font-size: 14px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.keep { font-size: 10px; color: var(--brand); border: 1px solid var(--brand); border-radius: 4px; padding: 0 4px; margin-left: 6px; }
.muted { font-size: 11px; color: var(--text-3); }
.warn { font-size: 12px; color: #b45309; background: rgba(245, 158, 11, 0.12); border-radius: 8px; padding: 6px 10px; margin-bottom: 6px; }
.kv { display: flex; justify-content: space-between; gap: 12px; font-size: 12px; padding: 4px 2px; }
.kv span { color: var(--text-3); flex: none; max-width: 46%; }
.kv b { font-weight: 500; color: var(--text); text-align: right; font-variant-numeric: tabular-nums; }
.ell { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mg-src { margin-bottom: 4px; }
.view-box { font-size: 11px; color: var(--text-2); background: var(--card-2); border-radius: 8px; padding: 6px 10px; margin: 0 0 6px; }
.note { margin: 8px 2px 10px; line-height: 1.5; }
</style>
