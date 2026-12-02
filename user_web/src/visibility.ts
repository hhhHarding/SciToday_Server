/**
 * 只在页面可见时运行的定时器：标签页切到后台时停止，回到前台时先立即执行一次再继续计时。
 * 返回停止函数。用于各种轮询，避免后台标签页持续请求服务器。
 */
export function visibleInterval(fn: () => void, ms: number): () => void {
  let timer = 0;
  const start = () => {
    if (!timer) timer = window.setInterval(fn, ms);
  };
  const stop = () => {
    window.clearInterval(timer);
    timer = 0;
  };
  const onChange = () => {
    if (document.hidden) {
      stop();
    } else if (!timer) {
      fn();
      start();
    }
  };
  document.addEventListener("visibilitychange", onChange);
  if (!document.hidden) start();
  return () => {
    stop();
    document.removeEventListener("visibilitychange", onChange);
  };
}
