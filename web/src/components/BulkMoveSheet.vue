<script setup>
// 批量移动的选择弹层(0.9.29):
//  mode='event'  记录 → 改挂到某条线索
//  mode='folder' 线索 → 移到某个文件夹('' = 不放入)
import { computed, ref, watch } from 'vue';
import { useEventStore } from '../stores/event.js';
import { useFolderStore } from '../stores/folder.js';

const props = defineProps({
  show: { type: Boolean, default: false },
  mode: { type: String, default: 'event' },
  excludeId: { type: String, default: '' }, // 记录移动时排除当前所在线索(在线索页内移动时无意义)
});
const emit = defineEmits(['update:show', 'pick']);
const eventStore = useEventStore();
const folderStore = useFolderStore();
const q = ref('');
watch(() => props.show, (v) => { if (v) q.value = ''; });
const events = computed(() => {
  const s = q.value.trim();
  return eventStore.threads.filter((e) => e.id !== props.excludeId && (!s || e.title.includes(s)));
});
const folders = computed(() => {
  const s = q.value.trim();
  return folderStore.byScope('event').filter((f) => !s || f.name.includes(s));
});
function pick(id) {
  emit('pick', id);
  emit('update:show', false);
}
</script>

<template>
  <van-popup :show="show" position="bottom" round style="max-height: 76vh" @update:show="emit('update:show', $event)">
    <div class="popup-safe mv-sheet">
      <div class="mv-head">
        <span>{{ mode === 'event' ? '移到线索' : '移到文件夹' }}</span>
        <van-button size="small" plain round @click="emit('update:show', false)">关闭</van-button>
      </div>
      <van-search v-model="q" :placeholder="mode === 'event' ? '搜线索标题' : '搜文件夹'" shape="round" background="transparent" />
      <div class="mv-list">
        <template v-if="mode === 'folder'">
          <div class="mv-row" @click="pick('')"><span class="lb muted">不放入文件夹</span></div>
          <div v-for="f in folders" :key="f.id" class="mv-row" @click="pick(f.id)">
            <i class="dot" :style="{ background: f.color || '#98a2b3' }" /><span class="lb">{{ f.name }}</span>
          </div>
          <div v-if="!folders.length" class="empty-tip">还没有文件夹 —— 在事件页「管理」里新建</div>
        </template>
        <template v-else>
          <div v-for="e in events" :key="e.id" class="mv-row" @click="pick(e.id)">
            <span class="lb">{{ e.title }}</span><b>{{ eventStore.entryCountOf(e.id) }} 条</b>
          </div>
          <div v-if="!events.length" class="empty-tip">没有匹配的线索</div>
        </template>
      </div>
    </div>
  </van-popup>
</template>

<style scoped>
.mv-sheet { padding: 16px 14px 8px; display: flex; flex-direction: column; max-height: 76vh; }
.mv-head { display: flex; align-items: center; justify-content: space-between; font-size: 16px; font-weight: 700; margin-bottom: 10px; }
.mv-list { overflow-y: auto; min-height: 0; }
.mv-row { display: flex; align-items: center; gap: 10px; padding: 12px 6px; border-bottom: 1px solid var(--line); font-size: 14px; }
.mv-row .lb { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mv-row b { color: var(--text-3); font-size: 12px; font-weight: 500; font-variant-numeric: tabular-nums; }
.dot { width: 12px; height: 12px; border-radius: 4px; flex: none; }
.muted { color: var(--text-3); }
</style>
