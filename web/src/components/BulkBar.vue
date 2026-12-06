<script setup>
// 多选操作栏(0.9.29):固定在底部标签栏上方;动作由使用方按场景传入
import { computed } from 'vue';

const props = defineProps({
  count: { type: Number, default: 0 },
  allSelected: { type: Boolean, default: false },
  hasItems: { type: Boolean, default: true },
  // [{ key, label, icon, danger?, disabled? }]
  actions: { type: Array, default: () => [] },
  label: { type: String, default: '条' },
});
const emit = defineEmits(['action', 'select-all', 'exit']);
const enabled = computed(() => props.actions.map((a) => ({ ...a, disabled: a.disabled || !props.count })));
</script>

<template>
  <div class="bulk-bar">
    <div class="bb-top">
      <span class="bb-count">已选 <b>{{ count }}</b> {{ label }}</span>
      <span class="bb-link" @click="emit('select-all')">{{ allSelected ? '全不选' : '全选' }}</span>
      <span class="bb-exit" @click="emit('exit')">退出多选</span>
    </div>
    <div class="bb-actions">
      <button v-for="a in enabled" :key="a.key" class="bb-btn" :class="{ danger: a.danger }" :disabled="a.disabled" @click="emit('action', a.key)">
        <van-icon :name="a.icon" />{{ a.label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.bulk-bar { position: fixed; left: 0; right: 0; bottom: calc(50px + var(--safe-bottom, 0px) + env(safe-area-inset-bottom, 0px)); z-index: 20; background: var(--card); box-shadow: 0 -4px 16px rgba(20, 30, 60, 0.12); padding: 8px 12px 10px; border-radius: 16px 16px 0 0; }
.bb-top { display: flex; align-items: center; gap: 14px; font-size: 12px; color: var(--text-2); }
.bb-count b { color: var(--brand); font-size: 15px; margin: 0 2px; font-variant-numeric: tabular-nums; }
.bb-link { color: var(--brand); }
.bb-exit { margin-left: auto; color: var(--text-3); }
.bb-actions { display: flex; gap: 8px; margin-top: 8px; overflow-x: auto; }
.bb-btn { flex: none; display: inline-flex; align-items: center; gap: 5px; border: 1px solid var(--line); background: var(--card-2); color: var(--text); border-radius: 999px; padding: 7px 14px; font-size: 13px; }
.bb-btn.danger { color: var(--danger); }
.bb-btn:disabled { opacity: 0.45; }
.bb-btn:active:not(:disabled) { background: var(--card-3); }
</style>
