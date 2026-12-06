<script setup>
// 线索详情:头部信息 + [记一笔][写小结] + 过程时间线(过程记录 ∪ 挂靠想法,倒序;小结高亮)
// 小结 = kind='summary' 的过程记录,自由文本、可多次、随时 —— 总结水到渠成,不设完成标准
import { computed, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import dayjs from 'dayjs';
import { showConfirmDialog, showFailToast, showSuccessToast } from 'vant';
import { undoMerge } from '../lib/merge.js';
import { useEventStore } from '../stores/event.js';
import { useThoughtStore } from '../stores/thought.js';
import { useSubjectStore } from '../stores/subject.js';
import { useImageStore } from '../stores/image.js';
import { useVocabStore } from '../stores/vocab.js';
import { useCatalogStore } from '../stores/catalog.js';
import NoteComposer from '../components/NoteComposer.vue';
import NoteEditor from '../components/NoteEditor.vue';
import ThreadEditor from '../components/ThreadEditor.vue';
import HandleStatusSheet from '../components/HandleStatusSheet.vue';
import AiInventory from '../components/AiInventory.vue';
import ImgPreviewOverlay from '../components/ImgPreviewOverlay.vue';
import StatusTag from '../components/StatusTag.vue';
import { kindMeta, parseTrigger, avatarColor } from '../lib/display.js';
import { fmtDate, fmtTime } from '../lib/time.js';
import { copyText } from '../lib/clipboard.js';
import { useRecordBulk } from '../lib/bulk.js';
import BulkBar from '../components/BulkBar.vue';
import BulkCategorySheet from '../components/BulkCategorySheet.vue';
import BulkMoveSheet from '../components/BulkMoveSheet.vue';

const route = useRoute();
const router = useRouter();
const eventStore = useEventStore();
const thoughtStore = useThoughtStore();
const subjectStore = useSubjectStore();
const vocabStore = useVocabStore();
const imageStore = useImageStore();
const catalog = useCatalogStore();

const eid = computed(() => route.params.id);
const ev = computed(() => eventStore.byId(eid.value));

// 过程时间线:过程记录(含小结) + 挂靠本线索的随手记,倒序;行带处理状态(thought/entry 都可标)
const timeline = computed(() => {
  const items = [];
  for (const en of eventStore.entriesOf(eid.value)) {
    items.push({
      key: 'en:' + en.id, type: 'e', raw: en, kind: en.kind === 'summary' ? '小结' : '记录', summary: en.kind === 'summary',
      content: en.content, at: en.at, edited: (en.edits || []).length > 0,
      trigger: en.triggerKind ? `由${en.triggerKind}触发${en.triggerNote ? ':' + en.triggerNote : ''}` : (en.triggerNote || ''),
      handleStatus: en.handleStatus || 'pending', handleNote: en.handleNote || '',
      images: imageStore.byOwner('eventEntries', en.id),
    });
  }
  for (const t of thoughtStore.ofEvent(eid.value)) {
    items.push({
      key: 't:' + t.id, type: 't', raw: t, kind: t.kind + ' · 挂记', summary: false,
      content: t.content, at: t.at, edited: (t.edits || []).length > 0,
      trigger: t.source || '',
      handleStatus: t.handleStatus || 'pending', handleNote: t.handleNote || '',
      images: imageStore.byOwner('thoughts', t.id),
    });
  }
  return items.sort((a, b) => b.at - a.at);
});

// 二次修改:点击=编辑,长按=操作菜单(编辑/删除);旧值自动存入修订历史
const showEditor = ref(false);
const editItem = ref(null);
const showActions = ref(false);
// 合并说明(系统记录)与撤销(0.9.30)
const sheetActions = computed(() =>
  editItem.value?.raw?.system === 'merge'
    ? [{ name: '撤销合并', key: 'undoMerge' }, { name: '删除', key: 'remove', color: 'var(--danger)' }]
    : [
        { name: '编辑', key: 'edit' },
        { name: '标记处理', key: 'handle' },
        { name: '删除', key: 'remove', color: 'var(--danger)' },
      ]
);
async function doUndoMerge(it) {
  try {
    const r = await undoMerge(it.raw.mergeLogId);
    showSuccessToast(`已撤销合并,${r.restored} 条记录已挪回${r.skipped ? `(${r.skipped} 条期间已删除,保持删除)` : ''}`);
  } catch (e) {
    showFailToast(e.message);
  }
}
// 多选模式(0.9.29):对本线索下的记录批量改分类 / 移到别的线索 / 删除
const { bulk, showCat, showMove, setCategory, moveTo, onAction } = useRecordBulk();
const visibleIds = computed(() => tlShown.value.map((it) => it.raw.id));
const allSel = computed(() => visibleIds.value.length > 0 && visibleIds.value.every((id) => bulk.has(id)));let pressTimer = null;
let pressFired = false;
function openEdit(it) {
  editItem.value = it;
  showEditor.value = true;
}
function startPress(it) {
  if (bulk.on.value) return; // 多选时长按不弹菜单
  pressFired = false;
  clearTimeout(pressTimer);
  pressTimer = setTimeout(() => {
    pressFired = true;
    editItem.value = it;
    showActions.value = true;
  }, 550);
}
function cancelPress() {
  clearTimeout(pressTimer);
}
function onItemClick(e, it) {
  if (bulk.on.value) {
    bulk.toggle(it.raw.id);
    return;
  }
  // 合并说明是系统记录:不进编辑,直接给「撤销合并」菜单
  if (it.raw?.system === 'merge') {
    editItem.value = it;
    showActions.value = true;
    return;
  }
  if (pressFired) {
    pressFired = false;
    return;
  }
  // 行侧边「更多操作」触发器的点击归 popover 管,不进编辑
  if (e?.target?.closest?.('.van-popover__wrapper')) return;
  openEdit(it);
}
async function removeItem(it) {
  if (it.type === 't') await thoughtStore.remove(it.raw.id);
  else await eventStore.removeEntry(it.raw.id);
}
// 视觉映射:类型色标签(挂记取 · 前的原始类型)/触发源图标
const kindStyle = (k) => {
  const m = vocabStore.kindMetaOf(k.split(' · ')[0]);
  return { color: m.color, borderColor: m.color + '59', background: m.color + '1f' };
};
const kindIcon = (k) => vocabStore.kindMetaOf(k.split(' · ')[0]).icon;
const trig = (src) => parseTrigger(src);

// 时间线过滤:全部 / 只看想法(挂记) / 只看小结 —— 看判断变化时聚焦
const tlFilter = ref('all');
const timelineFiltered = computed(() => {
  if (tlFilter.value === 'idea') return timeline.value.filter((it) => it.type === 't');
  if (tlFilter.value === 'summary') return timeline.value.filter((it) => it.summary);
  return timeline.value;
});
const showThreadEditor = ref(false);
// 分页渲染:线索记录也可能越积越多
const PAGE_SIZE = 50;
const limit = ref(PAGE_SIZE);
const tlShown = computed(() => timelineFiltered.value.slice(0, limit.value));
const hasMore = computed(() => timelineFiltered.value.length > limit.value);

// 软收尾:完结/搁置/有问题/重新打开(纯手动标记,过程全保留;状态变更统一走标记处理弹层,可填结果说明)
import { THREAD_STATE_META, HANDLE_STATUS_META } from '../lib/domain.js';
const stateOf = (e) => e?.threadState || 'open';
// 标记处理:弹层选状态+填结果说明(完结/有问题且填了说明会自动落一条过程记录)
const showHandle = ref(false);
const presetState = ref('');
function openHandle(state) {
  presetState.value = state || '';
  showHandle.value = true;
}
// 时间线行的记录级标记:thought/entry 各自标处理状态(与线索级互不影响)
const showRowHandle = ref(false);
const rowHandleItem = ref(null);
const rowHandleType = computed(() => (rowHandleItem.value?.type === 'e' ? 'entry' : 'thought'));
function openRowHandle(it) {
  rowHandleItem.value = it;
  showRowHandle.value = true;
}
// 线索导出 Markdown:完整时间线(含触发源/小结)存成可读文档
function exportMd() {
  const lines = [
    `# ${ev.value.title}`,
    '',
    `- 开始: ${fmtDate(ev.value.startAt)} · 状态: ${THREAD_STATE_META[stateOf(ev.value)].label} · ${timeline.value.length} 条记录`,
  ];
  if (ev.value.subjectIds?.length) lines.push(`- 挂靠: ${ev.value.subjectIds.map((id) => '@ ' + subjectStore.nameOf(id)).join('、')}`);
  if (ev.value.fact) lines.push(`> ${ev.value.fact}`);
  lines.push('', '## 时间线', '');
  for (const it of [...timeline.value].reverse()) {
    const d = dayjs(it.at).format('YYYY-MM-DD HH:mm');
    lines.push(`- [${d}] ${it.kind}${it.trigger ? `(${it.trigger})` : ''}: ${it.content}`);
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `${ev.value.title}.md`;
  a.click();
  URL.revokeObjectURL(a.href);
  showSuccessToast('已导出 Markdown');
}
// 一键复制全文:头部/事实/挂靠/时间线拼纯文本(与导出 Markdown 同结构,直接可粘贴)
function copyAll() {
  const lines = [
    `# ${ev.value.title}`,
    `- 开始: ${fmtDate(ev.value.startAt)} · 状态: ${THREAD_STATE_META[stateOf(ev.value)].label} · ${timeline.value.length} 条记录`,
  ];
  if (ev.value.subjectIds?.length) lines.push(`- 挂靠: ${ev.value.subjectIds.map((id) => '@ ' + subjectStore.nameOf(id)).join('、')}`);
  if (ev.value.fact) lines.push(`> ${ev.value.fact}`);
  lines.push('', '## 时间线', '');
  for (const it of [...timeline.value].reverse()) {
    const d = dayjs(it.at).format('YYYY-MM-DD HH:mm');
    lines.push(`- [${d}] ${it.kind}${it.trigger ? `(${it.trigger})` : ''}: ${it.content}`);
  }
  copyText(lines.join('\n'));
}
const copyRow = (it) => copyText(it.content);
// 缩略图点击 → 全屏预览整组图
// 全屏预览(自研 overlay)
const previewState = ref(null);
function previewImages(imgs, idx) {
  previewState.value = { images: imgs.map((x) => x.data), start: idx };
}

// 行侧边操作菜单:带文字说明(解决裸按钮提示弱的问题),单按钮不占行宽
const popoverKey = ref('');
const popoverPlace = ref('top-end');
// 位置智能选边:按钮在屏幕下半 → 菜单朝上(右对齐),上半 → 朝下,避免盖住正文
function setPopoverPlace(e) {
  const r = e.currentTarget.getBoundingClientRect();
  popoverPlace.value = r.top > window.innerHeight / 2 ? 'top-end' : 'bottom-end';
}
const rowActions = (it) => {
  const a = [];
  if (it.type === 't' && it.raw.subjectId) {
    const sid = it.raw.subjectId;
    const c = avatarColor(sid);
    a.push({ key: 'subject', icon: 'contact', color: c, title: '进入对象', sub: subjectStore.nameOf(sid) });
  }
  a.push({ key: 'handle', icon: 'todo-list-o', color: '#f5a623', title: '标记处理', sub: '状态与结果说明' });
  a.push({ key: 'sep' });
  a.push({ key: 'copy', icon: 'records', color: '#8f9bb3', title: '复制这条' });
  return a;
};
function onRowAction(a, it) {
  if (a.key === 'subject') router.push(`/subjects/${it.raw.subjectId}`);
  else if (a.key === 'handle') openRowHandle(it);
  else if (a.key === 'copy') copyRow(it);
}
const loadMore = () => { limit.value += PAGE_SIZE; };

const showNote = ref(false);
const showSummary = ref(false);
const showAi = ref(false);

async function removeThread() {
  try {
    await showConfirmDialog({ title: '删除这条线索?', message: `「${ev.value?.title}」及其过程记录将移入回收状态(软删)。`, confirmButtonText: '删除' });
    await eventStore.remove(eid.value);
    router.back();
  } catch {}
}
</script>

<template>
  <div class="page" v-if="ev" :class="{ 'bulk-mode': bulk.on.value }">
    <div class="page-head">
      <h1 class="head-name">
        <van-icon name="arrow-left" size="20" @click="router.back()" />{{ ev.title }}
      </h1>
      <span class="head-actions">
        <van-button size="small" plain round icon="records" @click="copyAll">复制全文</van-button>
        <van-button size="small" plain round @click="showThreadEditor = true">编辑</van-button>
        <van-icon name="delete-o" size="20" color="var(--text-3)" @click="removeThread" />
      </span>
    </div>

    <div class="card">
      <div class="meta-row">
        <van-tag :type="THREAD_STATE_META[stateOf(ev)].type" plain round size="medium">{{ THREAD_STATE_META[stateOf(ev)].label }}</van-tag>
        <span class="muted">开始于 {{ fmtDate(ev.startAt) }}</span>
        <span class="muted">· {{ timeline.length }} 条记录</span>
      </div>
      <div class="chips-row">
        <span v-if="ev.categoryId" class="chip" :style="{ '--c': catalog.catColor(ev.categoryId) }">{{ catalog.catName(ev.categoryId) }}</span>
        <span v-for="sid in ev.subjectIds" :key="sid" class="chip" :style="{ '--c': avatarColor(sid) }" @click="router.push(`/subjects/${sid}`)">@ {{ subjectStore.nameOf(sid) }}</span>
      </div>
      <div v-if="ev.fact" class="fact">{{ ev.fact }}</div>
      <div v-if="ev.aliases?.length" class="muted alias-line">曾用名:{{ ev.aliases.join('、') }}</div>
      <div class="btn-row">
        <van-button type="primary" size="small" round icon="edit" @click="showNote = true">记一笔</van-button>
        <van-button plain type="primary" size="small" round icon="notes-o" @click="showSummary = true">写小结</van-button>
        <van-button plain size="small" round icon="chart-trending-o" @click="router.push(`/stats?event=${eid}`)">统计</van-button>
        <van-button plain size="small" round icon="description" @click="exportMd">导出</van-button>
        <van-button plain type="warning" size="small" round icon="smile-o" @click="showAi = true">AI 盘点</van-button>
      </div>
      <div class="btn-row">
        <template v-if="stateOf(ev) === 'open'">
          <van-button plain size="small" round type="success" @click="openHandle('done')">完结</van-button>
          <van-button plain size="small" round type="warning" @click="openHandle('shelved')">搁置</van-button>
          <van-button plain size="small" round type="danger" @click="openHandle('issue')">有问题</van-button>
        </template>
        <template v-else>
          <van-button plain size="small" round type="primary" @click="openHandle('open')">重新打开</van-button>
          <van-button plain size="small" round @click="openHandle(stateOf(ev))">改结果</van-button>
        </template>
        <van-button plain size="small" round :icon="bulk.on.value ? 'success' : 'checked'" @click="bulk.toggleMode()">{{ bulk.on.value ? '完成' : '多选' }}</van-button>
      </div>
      <div class="hint-line">记一笔 = 过程中的一个点 · 写小结 = 阶段性回顾 · 完结/搁置/有问题都是标记,随时可改;填了说明会自动记进时间线</div>
    </div>

    <div class="section-title">过程时间线</div>
    <div class="tl-legend">记录 = 过程中的一个点 · 小结会高亮 · 挂记 = 从记录流挂过来的想法</div>
    <div class="seg" v-if="timeline.length" style="margin-bottom: 10px">
      <button :class="{ active: tlFilter === 'all' }" @click="tlFilter = 'all'">全部</button>
      <button :class="{ active: tlFilter === 'idea' }" @click="tlFilter = 'idea'">只看想法</button>
      <button :class="{ active: tlFilter === 'summary' }" @click="tlFilter = 'summary'">只看小结</button>
    </div>
    <div class="card rail" v-if="tlShown.length">
      <div v-for="it in tlShown" :key="it.key">
        <div
          class="tl-item"
          :class="{ summary: it.summary, handled: it.handleStatus === 'done', issue: it.handleStatus === 'issue' }"
          @click="onItemClick($event, it)"
          @touchstart.passive="startPress(it)"
          @touchmove.passive="cancelPress"
          @touchend="cancelPress"
          @contextmenu.prevent
        >
<van-checkbox v-if="bulk.on.value" :model-value="bulk.has(it.raw.id)" class="bulk-ck" @click.stop="bulk.toggle(it.raw.id)" />
          <div class="tl-kind" :style="kindStyle(it.kind)">{{ kindIcon(it.kind) }}</div>
          <div class="row-main">
            <div class="tl-text">{{ it.content }}</div>
            <div v-if="it.images?.length" class="th-row">
              <img v-for="(im, i) in it.images" :key="im.id" :src="im.data" class="th-img" alt="" @click.stop="previewImages(it.images, i)" />
            </div>
            <div v-if="it.handleStatus !== 'pending' && it.handleNote" class="handle-note">{{ HANDLE_STATUS_META[it.handleStatus].label }}:{{ it.handleNote }}</div>
            <div class="muted">
              {{ it.kind }} · {{ fmtDate(it.at) }} {{ fmtTime(it.at) }}
              <template v-if="it.edited"> · ✎ 已编辑</template>
              <template v-if="trig(it.trigger)"> · <span class="trig">{{ trig(it.trigger).icon }} {{ trig(it.trigger).text }}</span></template>
            </div>
            <div class="feed-chips">
              <!-- 未处理是默认态:详情内只在状态有变化时显示标签,消除噪音 -->
              <span v-if="it.handleStatus !== 'pending'" class="handle-tag" title="标记处理" @click.stop="openRowHandle(it)">
                <StatusTag kind="handle" :status="it.handleStatus" />
              </span>
            </div>
          </div>
          <!-- 行侧边操作:单按钮弹出菜单(带文字说明,不占行宽) -->
          <van-popover
            :show="popoverKey === it.key"
            :placement="popoverPlace"
            @update:show="(v) => (popoverKey = v ? it.key : '')"
          >
            <template #reference>
              <van-icon name="ellipsis" class="row-more" title="更多操作" @click="setPopoverPlace($event)" />
            </template>
            <div class="row-menu">
              <template v-for="a in rowActions(it)" :key="a.key">
                <div v-if="a.key === 'sep'" class="row-menu-sep" />
                <div v-else class="row-menu-item" @click.stop="onRowAction(a, it)">
                  <span class="row-menu-ic" :style="{ background: a.color + '1f', color: a.color }"><van-icon :name="a.icon" /></span>
                  <span class="row-menu-txt">
                    <b>{{ a.title }}</b>
                    <i v-if="a.sub">{{ a.sub }}</i>
                  </span>
                </div>
              </template>
            </div>
          </van-popover>
        </div>
      </div>
    </div>
    <div v-if="hasMore" class="row-center" style="margin: 4px 0 8px">
      <van-button plain round size="small" @click="loadMore">还有 {{ timelineFiltered.length - limit }} 条 · 加载更多</van-button>
    </div>
    <div v-else-if="!timelineFiltered.length" class="card"><div class="empty-tip">{{ timeline.length ? '这个过滤下没有记录' : '还没有过程记录 —— 点「记一笔」开始记录变化过程' }}</div></div>

    <ImgPreviewOverlay :show="!!previewState" :images="previewState?.images || []" :start="previewState?.start || 0" @close="previewState = null" />
        <BulkBar v-if="bulk.on.value" :count="bulk.ids.value.length" :all-selected="allSel" label="条记录" :actions="[{ key: 'category', label: '改分类', icon: 'label-o' }, { key: 'move', label: '移动', icon: 'exchange' }, { key: 'remove', label: '删除', icon: 'delete-o', danger: true }]" @action="onAction" @select-all="bulk.setAll(visibleIds, !allSel)" @exit="bulk.exit()" />
    <BulkCategorySheet v-model:show="showCat" @pick="setCategory" />
    <BulkMoveSheet v-model:show="showMove" mode="event" :exclude-id="eid" @pick="moveTo" />
<NoteComposer v-model:show="showNote" :event-id="eid" />
    <NoteComposer v-model:show="showSummary" :event-id="eid" summary-mode />
    <NoteEditor v-model:show="showEditor" :thought="editItem?.type === 't' ? editItem.raw : null" :entry="editItem?.type === 'e' ? editItem.raw : null" @saved="editItem = null" />
    <ThreadEditor v-model:show="showThreadEditor" :thread="ev" />
    <AiInventory v-model:show="showAi" scope="event" :event="ev" @saved="showAi = false" />
    <HandleStatusSheet v-model:show="showHandle" type="event" :target="ev" :preset="presetState" @saved="presetState = ''" />
    <HandleStatusSheet v-model:show="showRowHandle" :type="rowHandleType" :target="rowHandleItem?.raw || null" @saved="rowHandleItem = null" />

    <van-action-sheet
      v-model:show="showActions"
      :actions="sheetActions"
      cancel-text="取消"
      close-on-click-action
      @select="(a) => (a.key === 'edit' ? openEdit(editItem) : a.key === 'handle' ? openRowHandle(editItem) : a.key === 'undoMerge' ? doUndoMerge(editItem) : removeItem(editItem))"
    />
  </div>
  <div v-else class="page"><div class="card"><div class="empty-tip">线索不存在或已删除</div></div></div>
</template>

<style scoped>
.head-name { display: flex; align-items: center; gap: 10px; }
.head-name .van-icon { color: var(--text-2); cursor: pointer; }
.head-actions { display: flex; align-items: center; gap: 12px; }
.meta-row { display: flex; gap: 6px; }
.chips-row { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 8px; }
.chips-row .chip { cursor: pointer; }
.fact { font-size: 13px; color: var(--text-2); margin-top: 8px; line-height: 1.6; }
.btn-row { display: flex; gap: 10px; margin-top: 12px; }
.btn-row .van-button { white-space: nowrap; }
.hint-line { font-size: 11px; color: var(--text-3); margin: 8px 2px 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tl-legend { font-size: 11px; color: var(--text-3); font-weight: 400; margin: -6px 2px 8px; }
.tl-item { display: flex; gap: 10px; padding: 10px 0; border-bottom: 1px solid var(--line); align-items: flex-start; }
.tl-item:last-child { border-bottom: 0; }
.card.rail { position: relative; }
.card.rail::before { content: ''; position: absolute; left: 26px; top: 16px; bottom: 16px; width: 2px; border-radius: 1px; background: var(--line); }
.tl-item.summary { background: color-mix(in srgb, var(--brand) 5%, transparent); border-left: 3px solid var(--brand); border-radius: 8px; padding: 10px 8px; margin: 4px 0; border-bottom: 0; }
@media (prefers-color-scheme: dark) {
  .tl-item.summary { background: color-mix(in srgb, var(--brand) 14%, transparent); }
  .handle-note { color: var(--text); background: color-mix(in srgb, var(--text) 8%, transparent); }
}
@media (prefers-color-scheme: dark) {
  .tl-item.summary { background: color-mix(in srgb, var(--brand) 16%, transparent); }
}
.chips-row .chip { color: var(--c, var(--text-2)); background: color-mix(in srgb, var(--c, #90a4ae) 12%, transparent); }
.tl-kind { flex: none; width: 26px; height: 26px; border: 1px solid transparent; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 13px; margin-top: 1px; }
.trig { color: var(--text-2); }
.row-main { flex: 1; min-width: 0; }
.tl-text { font-size: 14px; line-height: 1.6; white-space: pre-wrap; word-break: break-word; }
.tl-item .van-icon { cursor: pointer; margin-top: 3px; flex: none; }
.row-more { color: var(--text-3); font-size: 16px; margin-top: 3px; flex: none; cursor: pointer; padding: 0 4px; }
.th-row { display: flex; gap: 6px; margin-top: 6px; overflow-x: auto; }
.th-img { width: 56px; height: 56px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line); cursor: pointer; flex: none; }
.tl-item.handled .tl-text { color: var(--text-3); }
.tl-item.issue .tl-text { color: var(--text-2); }
.handle-note { font-size: 12px; margin-top: 3px; color: var(--text-2); background: var(--card-2); border-radius: 6px; padding: 4px 8px; white-space: pre-wrap; word-break: break-word; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
.tl-item.issue .handle-note { color: var(--danger); background: color-mix(in srgb, var(--danger) 8%, transparent); }
.feed-chips { margin-top: 4px; display: flex; gap: 6px; flex-wrap: wrap; }
.handle-tag { cursor: pointer; display: inline-flex; }
.tl-item { cursor: pointer; -webkit-user-select: none; user-select: none; }
.alias-line { font-size: 12px; margin: -2px 2px 6px; }
</style>

<style>
/* 行侧边弹出菜单(popover 内容挂 body,须用全局样式) */
.row-menu { min-width: 178px; padding: 6px; }
.row-menu-item { display: flex; align-items: center; gap: 10px; padding: 9px 10px; border-radius: 10px; cursor: pointer; }
.row-menu-item:active { background: color-mix(in srgb, var(--text) 7%, transparent); }
.row-menu-ic { width: 30px; height: 30px; border-radius: 9px; display: flex; align-items: center; justify-content: center; font-size: 15px; flex: none; }
.row-menu-txt { display: flex; flex-direction: column; line-height: 1.25; min-width: 0; }
.row-menu-txt b { font-size: 13.5px; font-weight: 600; color: var(--text); }
.row-menu-txt i { font-style: normal; font-size: 11.5px; color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 158px; }
.row-menu-sep { height: 1px; background: var(--line); margin: 4px 6px; }
.row-more { border-radius: 8px; transition: background 0.15s, color 0.15s; }
.row-more:active { background: color-mix(in srgb, var(--text) 10%, transparent); color: var(--brand); }
.alias-line { font-size: 12px; margin: -2px 2px 6px; }
</style>
