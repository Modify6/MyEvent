// 记录分类的生效规则(0.9.29):记录自己单独设过 → 用自己的;否则跟随所属线索;都没有 = 未分类('')
// 空 = 跟随,是为了旧数据不用迁移、平时不用逐条选分类
import { ref } from 'vue';

export const CATEGORY_FOLLOW = '';

export function effectiveCategoryId(record, event) {
  return record?.categoryId || event?.categoryId || '';
}

// 列表多选状态
export function useBulk() {
  const on = ref(false);
  const ids = ref([]);
  const has = (id) => ids.value.includes(id);
  const toggle = (id) => {
    ids.value = has(id) ? ids.value.filter((x) => x !== id) : [...ids.value, id];
  };
  const setAll = (allIds, onAll) => {
    ids.value = onAll ? [...new Set(allIds)] : [];
  };
  // 进入多选(已在多选中则退出)
  const toggleMode = () => {
    if (on.value) exit();
    else {
      on.value = true;
      ids.value = [];
    }
  };
  const exit = () => {
    on.value = false;
    ids.value = [];
  };
  return { on, ids, has, toggle, setAll, toggleMode, exit };
}

// 记录列表(记录流 / 线索详情)的批量操作:改分类 / 改挂线索 / 删除。三个动作都留痕
import { showConfirmDialog, showSuccessToast } from 'vant';
import { useEventStore } from '../stores/event.js';
import { useThoughtStore } from '../stores/thought.js';

export function useRecordBulk() {
  const bulk = useBulk();
  const eventStore = useEventStore();
  const thoughtStore = useThoughtStore();
  const showCat = ref(false);
  const showMove = ref(false);
  // 选中的 id 拆成过程记录 / 随手记两组
  const split = () => {
    const entryIds = new Set(eventStore.entries.map((x) => x.id));
    const e = [];
    const t = [];
    for (const id of bulk.ids.value) (entryIds.has(id) ? e : t).push(id);
    return { e, t };
  };
  async function setCategory(cat) {
    const { e, t } = split();
    const n = (await eventStore.setEntryCategory(e, cat)) + (await thoughtStore.setCategory(t, cat));
    showSuccessToast(n ? `已更新 ${n} 条的分类` : '分类没有变化');
    bulk.exit();
  }
  async function moveTo(eventId) {
    if (!eventId) return;
    const { e, t } = split();
    const n = (await eventStore.moveEntries(e, eventId)) + (await thoughtStore.moveToEvent(t, eventId));
    showSuccessToast(`已移动 ${n} 条记录`);
    bulk.exit();
  }
  async function remove() {
    const { e, t } = split();
    const n = e.length + t.length;
    try {
      await showConfirmDialog({ title: `删除选中的 ${n} 条记录?`, message: '记录会进回收站,可以恢复。' });
    } catch {
      return;
    }
    for (const id of e) await eventStore.removeEntry(id);
    for (const id of t) await thoughtStore.remove(id);
    showSuccessToast(`已删除 ${n} 条记录`);
    bulk.exit();
  }
  function onAction(key) {
    if (key === 'category') showCat.value = true;
    else if (key === 'move') showMove.value = true;
    else if (key === 'remove') remove();
  }
  return { bulk, showCat, showMove, setCategory, moveTo, remove, onAction };
}
