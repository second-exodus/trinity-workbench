import { reactive } from 'vue';
import { api } from './api.js';

/**
 * The Abgleich (components/AbgleichView.js) outside its page: how many spots are open (the sign in the header), and the
 * decisions a person made but did not write yet (choice and note per spot).
 */
export const abgleich = reactive({ n: 0, choice: {}, note: {} });

let at = 0;
/** At most once a minute: the comparison reads every copy. */
export async function refreshAbgleich() {
  if (Date.now() - at < 60000) return;
  at = Date.now();
  try { abgleich.n = (await api.aiCompareCount()).n; } catch { /* the sign stays as it is */ }
}
