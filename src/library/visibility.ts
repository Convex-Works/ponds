// One IntersectionObserver for every block, instead of one each.

type Listener = (visible: boolean) => void;

const listeners = new WeakMap<Element, Listener>();
let observer: IntersectionObserver | undefined;

function shared(): IntersectionObserver {
  observer ??= new IntersectionObserver(
    (entries) => {
      for (const entry of entries) listeners.get(entry.target)?.(entry.isIntersecting);
    },
    // Start loading a screen and a half ahead; let go once well out of view.
    { rootMargin: '150% 0px 150% 0px' },
  );
  return observer;
}

/** Svelte attachment: calls `listener` as `node` comes near the viewport and leaves it. */
export function nearViewport(listener: Listener) {
  return (node: Element) => {
    listeners.set(node, listener);
    shared().observe(node);
    return () => {
      shared().unobserve(node);
      listeners.delete(node);
    };
  };
}
