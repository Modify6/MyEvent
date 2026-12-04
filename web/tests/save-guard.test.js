// 0.9.24 保存保护测试:软键盘遮挡计算 + 关闭前脏检测
import { describe, expect, it, vi } from 'vitest';
import { computeViewportVars } from '../src/lib/viewport.js';
import { confirmDiscard } from '../src/lib/dirty-guard.js';

describe('computeViewportVars', () => {
  it('无键盘(可视视口=布局视口):不遮挡', () => {
    expect(computeViewportVars(844, { height: 844, offsetTop: 0 })).toEqual({ vvh: 844, vvBottom: 0 });
  });
  it('键盘弹出:底部被遮挡的高度 = 布局视口 - 可视视口', () => {
    expect(computeViewportVars(844, { height: 520, offsetTop: 0 })).toEqual({ vvh: 520, vvBottom: 324 });
  });
  it('不支持 visualViewport:按布局视口兜底', () => {
    expect(computeViewportVars(600, undefined)).toEqual({ vvh: 600, vvBottom: 0 });
  });
  it('浮点误差/可视视口大于布局视口时不产生负遮挡', () => {
    expect(computeViewportVars(800, { height: 800.4, offsetTop: 0 }).vvBottom).toBe(0);
  });
});

describe('confirmDiscard', () => {
  it('无改动:直接放行,不弹确认', async () => {
    const confirm = vi.fn();
    expect(await confirmDiscard(() => false, { confirm })).toBe(true);
    expect(confirm).not.toHaveBeenCalled();
  });
  it('有改动且用户确认放弃:放行', async () => {
    const confirm = vi.fn().mockResolvedValue(undefined);
    expect(await confirmDiscard(() => true, { confirm })).toBe(true);
    expect(confirm).toHaveBeenCalledTimes(1);
  });
  it('有改动且用户取消:阻止关闭', async () => {
    const confirm = vi.fn().mockRejectedValue(new Error('cancel'));
    expect(await confirmDiscard(() => true, { confirm })).toBe(false);
  });
});
