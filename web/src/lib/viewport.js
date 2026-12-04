// 软键盘感知:把可视视口(visualViewport)尺寸写进 CSS 变量 --vvh / --vv-bottom。
// Android 15+ 强制全面屏后,系统不再因软键盘缩小 WebView(Capacitor 的边距处理也只管系统栏),
// 键盘直接盖住屏幕下部——底部弹层最底端的保存按钮会被压在键盘底下点不到。
// 全局样式据此让底部弹层落在可视视口内(main.css 的 .van-popup--bottom)。

// 纯计算:键盘遮挡高度 = 布局视口高 - 可视视口高(不含可视视口自身滚动偏移)
export function computeViewportVars(innerHeight, vv) {
  const h = vv?.height || innerHeight;
  const top = vv?.offsetTop || 0;
  return { vvh: Math.round(h), vvBottom: Math.max(0, Math.round(innerHeight - top - h)) };
}

export function installViewportVars(win = window, doc = document) {
  const vv = win.visualViewport;
  const apply = () => {
    const { vvh, vvBottom } = computeViewportVars(win.innerHeight, vv);
    const s = doc.documentElement.style;
    s.setProperty('--vvh', `${vvh}px`);
    s.setProperty('--vv-bottom', `${vvBottom}px`);
  };
  let raf = 0;
  const schedule = () => {
    cancelAnimationFrame(raf);
    raf = win.requestAnimationFrame(apply);
  };
  vv?.addEventListener?.('resize', schedule);
  vv?.addEventListener?.('scroll', schedule);
  win.addEventListener('resize', schedule);
  win.addEventListener('orientationchange', schedule);
  apply();
  return () => {
    cancelAnimationFrame(raf);
    vv?.removeEventListener?.('resize', schedule);
    vv?.removeEventListener?.('scroll', schedule);
    win.removeEventListener('resize', schedule);
    win.removeEventListener('orientationchange', schedule);
  };
}
