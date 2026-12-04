import { useEffect, useState } from 'react';

// Height of the fixed top bar (NavBar, incl. the iPhone safe area), so a
// sticky block can sit directly below it (v26: client header + tabs in the chat).
// `ready`: pass false while the page still shows its loader without the NavBar;
// the bar is measured once it is there.
export function useTopBarHeight(ready = true) {
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!ready) return undefined;
    const top = document.querySelector('[data-top-bar]');
    if (!top) return undefined;
    const update = () => setHeight(top.getBoundingClientRect().height);
    update();
    window.addEventListener('resize', update);
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(update) : null;
    ro?.observe(top);
    return () => {
      window.removeEventListener('resize', update);
      ro?.disconnect();
    };
  }, [ready]);
  return height;
}
