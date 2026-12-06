// 领域 store:想法/随手记录(Thought)——过程记录驱动的核心实体
// 0.3.0:记录即完成,直接归档(收件箱概念移除);可挂对象/事件;可带触发源
import { defineStore } from 'pinia';
import { putRow, softDelete, getAllThoughts, onChange } from '../db/repo.js';
import { uuid, upsertById } from '../lib/util.js';
import { logInfo } from '../lib/logger.js';
import { HANDLE_STATUSES, clampPct } from '../lib/domain.js';

export const useThoughtStore = defineStore('thought', {
  state: () => ({ thoughts: [], loaded: false }),
  getters: {
    active: (s) => s.thoughts.filter((t) => !t.deleted),
    byId: (s) => (id) => s.thoughts.find((t) => t.id === id),
    ofSubject: (s) => (sid) => s.thoughts.filter((t) => !t.deleted && t.subjectId === sid).sort((a, b) => b.at - a.at),
    ofEvent: (s) => (eid) => s.thoughts.filter((t) => !t.deleted && t.relatedEventId === eid).sort((a, b) => b.at - a.at),
  },
  actions: {
    async load() {
      this.thoughts = await getAllThoughts();
      this.loaded = true;
    },
    watch() {
      return onChange(() => this.load());
    },
    // 随手记:内容必填,其余全可选 —— 3 秒记完即入库归档
    async quickAdd({ content, kind = '想法', subjectId = '', relatedEventId = '', confidence = null, source = '', basis = '', counter = '', at }) {
      const text = String(content || '').trim();
      if (!text) throw new Error('想记点什么？先写一句');
      const row = {
        id: uuid(),
        subjectId: subjectId || '',
        relatedEventId: relatedEventId || '',
        content: text,
        // 0.9.0:类型不再限内置白名单——自定义词表(vocab)的任意非空类型都入库,旧数据原样展示
        kind: String(kind || '').trim() || '想法',
        at: at || Date.now(),
        source: source || '',
        confidence: clampPct(confidence),
        basis: basis || '',
        counter: counter || '',
        parentThoughtId: null,
        relation: '',
        state: 'archived',
        handleStatus: 'pending',
        createdAt: Date.now(),
      };
      await putRow('thoughts', row);
      // 同步进内存状态:onChange→load 是异步的,紧随其后的读写(如标记处理)不等它
      upsertById(this.thoughts, row);
      logInfo('thought', `随手记一条(${row.kind})`);
      return row;
    },
    // 二次修改:新值生效,旧值存入 edits 修订历史(改变要有记录)
    // categoryId(0.9.29):传 undefined 不动;传 '' 恢复跟随;传某分类 id 则单独设
    async edit(id, { content, kind, at, subjectId, relatedEventId, source, categoryId }) {
      const t = this.byId(id);
      if (!t) throw new Error('记录不存在');
      const text = String(content ?? t.content).trim();
      if (!text) throw new Error('内容不能为空');
      const next = {
        ...t,
        content: text,
        kind: kind ? String(kind).trim() || t.kind : t.kind,
        at: at ?? t.at,
        subjectId: subjectId !== undefined ? subjectId : t.subjectId,
        relatedEventId: relatedEventId !== undefined ? relatedEventId : t.relatedEventId,
        source: source !== undefined ? source : t.source,
        categoryId: categoryId !== undefined ? categoryId : t.categoryId || '',
        edits: [...(t.edits || []), { at: Date.now(), content: t.content, kind: t.kind, source: t.source || '' }],
      };
      await putRow('thoughts', next);
      const i = this.thoughts.findIndex((x) => x.id === id);
      if (i >= 0) this.thoughts[i] = next;
      logInfo('thought', '修改一条记录(已留痕)');
      return next;
    },
    // 批量改分类(0.9.29):随手记可单独设分类,'' = 恢复跟随;无变化的不写库
    async setCategory(ids, categoryId) {
      const want = categoryId || '';
      let n = 0;
      for (const id of ids) {
        const t = this.byId(id);
        if (!t || (t.categoryId || '') === want) continue;
        const next = { ...t, categoryId: want, edits: [...(t.edits || []), { at: Date.now(), content: t.content, kind: t.kind, source: t.source || '', categoryId: t.categoryId || '' }] };
        await putRow('thoughts', next);
        const i = this.thoughts.findIndex((x) => x.id === id);
        if (i >= 0) this.thoughts[i] = next;
        n++;
      }
      if (n) logInfo('thought', `批量改记录分类 ×${n}(已留痕)`);
      return n;
    },
    // 批量改挂线索(随手记 → 关联到某条线索)
    async moveToEvent(ids, eventId) {
      let n = 0;
      for (const id of ids) {
        const t = this.byId(id);
        if (!t || (t.relatedEventId || '') === eventId) continue;
        const next = { ...t, relatedEventId: eventId, edits: [...(t.edits || []), { at: Date.now(), content: t.content, kind: t.kind, source: t.source || '', movedFrom: t.relatedEventId || '' }] };
        await putRow('thoughts', next);
        const i = this.thoughts.findIndex((x) => x.id === id);
        if (i >= 0) this.thoughts[i] = next;
        n++;
      }
      if (n) logInfo('thought', `批量改挂线索 ×${n}(已留痕)`);
      return n;
    },
    // 标记处理状态:未处理/已处理/有问题 + 结果说明
    // 无变化不写库不留痕(查看后直接保存不再刷历史);状态真变才追加 statusHistory,仅改说明只更新备注
    async setHandle(id, status, note = '') {
      const t = this.byId(id);
      if (!t) throw new Error('记录不存在');
      if (!HANDLE_STATUSES.includes(status)) throw new Error('未知的处理状态');
      const text = String(note || '').trim();
      const from = t.handleStatus || 'pending';
      const statusChanged = from !== status;
      if (!statusChanged && (t.handleNote || '') === text) {
        return t; // 什么都没改:不写库、不留痕
      }
      const next = {
        ...t,
        handleStatus: status,
        handleNote: text,
        handledAt: status === 'pending' ? null : (statusChanged ? Date.now() : t.handledAt || Date.now()),
        statusHistory: statusChanged ? [...(t.statusHistory || []), { at: Date.now(), from, to: status, note: text }] : (t.statusHistory || []),
      };
      await putRow('thoughts', next);
      const i = this.thoughts.findIndex((x) => x.id === id);
      if (i >= 0) this.thoughts[i] = next;
      logInfo('thought', statusChanged ? `处理状态 → ${status}${text ? `:${text.slice(0, 20)}` : ''}` : '处理说明已更新(状态未变,不留痕)');
      return next;
    },
    async remove(id) {
      await softDelete('thoughts', id);
    },
  },
});
