// 关闭前脏检测:有未保存内容时先确认,避免写了一大堆结果没记上。
// resolve true = 可以关闭(无改动,或用户确认放弃);false = 取消关闭
export async function confirmDiscard(isDirty, { confirm, title = '有未保存的内容', message = '关闭后这次写的内容会丢失。确定不保存就关闭?', confirmButtonText = '放弃' } = {}) {
  if (!isDirty()) return true;
  try {
    await confirm({ title, message, confirmButtonText });
    return true;
  } catch {
    return false;
  }
}
