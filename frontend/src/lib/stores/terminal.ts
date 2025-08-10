import { writable } from 'svelte/store';

export const terminalStore = writable({
  isCollapsed: false,
  height: 400
});
