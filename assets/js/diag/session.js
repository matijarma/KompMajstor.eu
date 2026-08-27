const STORAGE_KEY = "km-diag-session-v1";

const initialState = () => ({
  context: { x: null, y: null },
  stack: { selected: [], dontKnow: false, note: "" },
  pains: { ratings: {}, note: "" },
  timecost: { years: null, chips: [] },
  wish: "",
  clarify: null,
  startedAt: Date.now(),
});

let state = load();

function load() {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return initialState();
    const parsed = JSON.parse(raw);
    return { ...initialState(), ...parsed };
  } catch {
    return initialState();
  }
}

function persist() {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch { /* sessionStorage may be unavailable; fail silently */ }
}

export function get() {
  return state;
}

export function update(slice, value) {
  state[slice] = { ...state[slice], ...value };
  persist();
}

export function set(slice, value) {
  state[slice] = value;
  persist();
}

export function reset() {
  state = initialState();
  try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
}

export function summary() {
  return {
    context: state.context,
    stack: state.stack,
    pains: state.pains,
    timecost: state.timecost,
    wish: state.wish,
    durationMs: Date.now() - state.startedAt,
  };
}
