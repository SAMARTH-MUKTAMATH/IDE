import { createStore } from 'zustand/vanilla';

interface Node { name: string; type: 'file' | 'dir'; children?: Node[]; }

export const fileStore = createStore<{ tree: Node[]; set: (t: Node[]) => void }>(set => ({
  tree: [],
  set: (tree) => set({ tree })
}));
