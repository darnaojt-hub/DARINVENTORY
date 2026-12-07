import { get } from './api.js';

export const state = { session: null };

export async function loadSession() {
  state.session = await get('/api/session');
  return state.session;
}
