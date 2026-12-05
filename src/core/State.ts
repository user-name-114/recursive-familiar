export type AppState = 'boot' | 'flight' | 'idle' | 'debug';

export interface StateStore {
  get(): AppState;
  set(next: AppState): void;
  subscribe(listener: (state: AppState) => void): () => void;
}

/** 极简状态仓库：Boot → Flight → Idle（+ 调试态）。S7 接入飞行与 idle。 */
export function createStateStore(initial: AppState): StateStore {
  let state = initial;
  const listeners = new Set<(state: AppState) => void>();
  return {
    get: () => state,
    set(next) {
      if (next === state) return;
      state = next;
      listeners.forEach((fn) => fn(state));
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
