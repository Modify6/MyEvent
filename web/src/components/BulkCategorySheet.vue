<script setup>
// 批量/单条改分类的选择弹层(0.9.29):「跟随线索」或某个分类
import { computed, ref, watch } from 'vue';
import { useCatalogStore } from '../stores/catalog.js';
import { CATEGORY_FOLLOW } from '../lib/bulk.js';

const props = defineProps({
  show: { type: Boolean, default: false },
  allowFollow: { type: Boolean, default: true }, // 记录可选「跟随」;线索本身不跟随任何东西
  current: { type: String, default: undefined }, // 当前生效值(undefined = 不标)
});
const emit = defineEmits(['update:show', 'pick']);
const catalog = useCatalogStore();
const q = ref('');
const list = computed(() => catalog.active.filter((c) => !q.value.trim() || c.name.includes(q.value.trim())));
watch(() => props.show, (v) => { if (v) q.value = ''; });
function pick(id) {
  emit('pick', id);
  emit('update:show', false);
}
</script>

<template>
  <van-popup :show="show" position="bottom" round style="max-height: 76vh" @update:show="emit('update:show', $event)">
    <div class="popup-safe cat-sheet">
      <div class="cat-head">
        <span>选择分类</span>
        <van-button size="small" plain round @click="emit('update:show', false)">关闭</van-button>
      </div>
      <van-search v-model="q" placeholder="搜分类" shape="round" background="transparent" />
      <div class="cat-list">
        <div v-if="allowFollow" class="cat-row" :class="{ on: current === CATEGORY_FOLLOW }" @click="pick(CATEGORY_FOLLOW)">
          <i class="dot follow" /><span class="lb">跟随线索</span><span class="muted">线索改了分类,记录跟着变</span>
        </div>
        <div v-for="c in list" :key="c.id" class="cat-row" :class="{ on: current === c.id }" @click="pick(c.id)">
          <i class="dot" :style="{ background: c.color }" /><span class="lb">{{ c.name }}</span>
        </div>
        <div v-if="!list.length" class="empty-tip">{{ q ? '没有匹配的分类' : '还没有分类 —— 在设置里新建' }}</div>
      </div>
    </div>
  </van-popup>
</template>

<style scoped>
.cat-sheet { padding: 16px 14px 8px; display: flex; flex-direction: column; max-height: 76vh; }
.cat-head { display: flex; align-items: center; justify-content: space-between; font-size: 16px; font-weight: 700; margin-bottom: 10px; }
.cat-list { overflow-y: auto; min-height: 0; }
.cat-row { display: flex; align-items: center; gap: 10px; padding: 12px 6px; border-bottom: 1px solid var(--line); font-size: 14px; }
.cat-row.on { color: var(--brand); font-weight: 600; }
.dot { width: 12px; height: 12px; border-radius: 4px; flex: none; }
.dot.follow { background: repeating-linear-gradient(45deg, var(--line) 0 3px, transparent 3px 6px); border: 1px solid var(--line); }
.lb { flex: 1; min-width: 0; }
.muted { font-size: 11px; color: var(--text-3); }
</style>
