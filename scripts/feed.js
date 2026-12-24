/** A change feed: `on(fn)` returns the function that stops it; a listener that breaks never fails a change. */
export function createFeed() {
  const listeners = new Set();
  return {
    on(fn) { const own = () => fn(); listeners.add(own); return () => { listeners.delete(own); }; },
    emit() { for (const fn of [...listeners]) try { fn(); } catch (err) { console.error("intermission: a listener failed", err); } },
  };
}
