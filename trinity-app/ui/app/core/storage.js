// Personal settings live in the browser only (never committed). Storage can be
// missing or blocked; then everything still works, it just is not remembered.
export function load(key, fallback = null) {
  try { const v = localStorage.getItem(key); return v === null ? fallback : JSON.parse(v); } catch { return fallback; }
}
export function store(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not remembered, still works */ }
}
