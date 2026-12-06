<script setup>
// 应用外壳:预载全部领域 store + 5 主入口 tabbar(记录/事件/对象/经验/回顾)
// 0.3.0 过程记录驱动:无待办徽标、无催促 —— 预判入口收进对象页与回顾页
import { onMounted, onUnmounted, watch } from 'vue';

// 合并自愈(0.9.30):另一台设备在合并后、同步前往已合并的源里写了记录,同步过来后改挂到目标
// 防抖 + 防重入:自愈本身也会写库,修完即停(第二次检查为 0)
let healTimer = null;
let healing = false;
function healAfterSync() {
  clearTimeout(healTimer);
  healTimer = setTimeout(async () => {
    if (healing) return;
    healing = true;
    try {
      await healMerged(); // 有修正时各行已进 outbox 并触发 store 重载
    } catch (e) {
      console.warn('[merge] 自愈失败', e);
    } finally {
      healing = false;
    }
  }, 1200);
}

import { useEventStore } from './stores/event.js';
import { useThoughtStore } from './stores/thought.js';
import { usePredictionStore } from './stores/prediction.js';
import { useSubjectStore } from './stores/subject.js';
import { useRuleStore } from './stores/rule.js';
import { useCatalogStore } from './stores/catalog.js';
import { useFolderStore } from './stores/folder.js';
import { useSyncStore } from './stores/sync.js';
import { isNative } from './lib/native.js';
import { useVocabStore } from './stores/vocab.js';
import { useImageStore } from './stores/image.js';
import { useCheckinStore } from './stores/checkin.js';
import { isLoggedIn } from './auth/local.js';
import { ensureSeed } from './db/schema.js';
import { healMerged } from './lib/merge.js';

const eventStore = useEventStore();
const thoughtStore = useThoughtStore();
const predictionStore = usePredictionStore();
const subjectStore = useSubjectStore();
const ruleStore = useRuleStore();
const catalog = useCatalogStore();
const folderStore = useFolderStore();
const sync = useSyncStore();
const vocabStore = useVocabStore();
const imageStore = useImageStore();
const checkinStore = useCheckinStore();

let unsubs = [];

onMounted(async () => {
  unsubs = [
    eventStore.watch(),
    thoughtStore.watch(),
    predictionStore.watch(),
    subjectStore.watch(),
    ruleStore.watch(),
    catalog.watch(),
    folderStore.watch(),
    vocabStore.watch(),
    imageStore.watch(),
    checkinStore.watch(),
  ];
  await ensureSeed();
  await Promise.all([
    eventStore.load(),
    thoughtStore.load(),
    predictionStore.load(),
    subjectStore.load(),
    ruleStore.load(),
    catalog.load(),
    folderStore.load(),
    vocabStore.load(),
    imageStore.load(),
    checkinStore.load(),
  ]);
  if (isLoggedIn()) sync.setup();
  await healAfterSync();
  watch(
    () => [eventStore.entries.length, thoughtStore.thoughts.length, eventStore.events.length, subjectStore.subjects.length, predictionStore.predictions.length],
    () => healAfterSync()
  );
  // 原生前台恢复 → 立即同步
  window.Capacitor?.Plugins?.App?.addListener?.('resume', () => sync.trigger());
});
onUnmounted(() => unsubs.forEach((u) => u?.()));
</script>

<template>
  <!-- 状态栏安全垫:内容滚动时不再穿透到透明状态栏底下(高度=系统安全区+APK 注入值) -->
  <div v-if="!isNative" class="safe-top-spacer" aria-hidden="true"></div>
  <router-view />
  <van-tabbar route safe-area-inset-bottom>
    <van-tabbar-item to="/" icon="edit">记录</van-tabbar-item>
    <van-tabbar-item to="/events" icon="orders-o">事件</van-tabbar-item>
    <van-tabbar-item to="/subjects" icon="apps-o">对象</van-tabbar-item>
    <van-tabbar-item to="/rules" icon="bookmark-o">经验</van-tabbar-item>
    <van-tabbar-item to="/review" icon="chart-trending-o">回顾</van-tabbar-item>
  </van-tabbar>
</template>

<style>
.safe-top-spacer {
  position: fixed;
  top: 0;
  left: 0;
  right: 0;
  height: calc(env(safe-area-inset-top, 0px) + var(--safe-top, 0px));
  background: var(--bg);
  z-index: 5;
  pointer-events: none;
}
</style>
