import { reactive } from 'vue';
import { api } from './api.js';
import { decodeModel } from '../face/face.js';

/**
 * The face's settings for the whole page (Einstellungen › Trinity › Gesicht changes them, the chat shows
 * them) and the face models, each fetched and decoded once, when first shown.
 */
// error: the last load failed (the settings page says so and offers „Nochmal“)
export const faceStore = reactive({ ready: false, error: false, settings: {}, models: [], swatches: [], phases: [], expressions: [], working: [], window: {}, name: '', path: '' });

let loading = null;
export function loadFace() {
  if (!loading) loading = api.face().then(r => { Object.assign(faceStore, { settings: r.settings || {}, models: r.models || [], swatches: r.swatches || [], phases: r.phases || [], expressions: r.expressions || [], working: r.working || [], window: r.window || {}, name: r.name || '', path: r.path || '', ready: true, error: false }); })
    .catch(() => { loading = null; faceStore.error = true; });
  return loading;
}

let timer = null;
/** Change settings now (the faces on screen follow at once), save a moment later. */
export function setFace(patch) {
  Object.assign(faceStore.settings, patch);
  clearTimeout(timer);
  timer = setTimeout(() => api.faceSave(faceStore.settings).catch(() => {}), 400);
}
export async function resetFace() {
  clearTimeout(timer);
  const r = await api.faceSave({});
  Object.assign(faceStore, { settings: r.settings || {} });
}

const cache = new Map();
/** Fetch her settings and model ahead (during the first setup, so Trinity erwacht starts without a dark wait). */
export function warmFace() {
  loadFace().then(() => { if (faceStore.settings.on !== false) return faceModel(faceStore.settings.model); }).catch(() => {});
}
/** A model's decoded data, by id from setup/face/defaults.json. */
export function faceModel(id) {
  const m = faceStore.models.find(x => x.id === id) || faceStore.models[0];
  if (!m) return Promise.reject(new Error('no face model'));
  if (!cache.has(m.id)) cache.set(m.id, fetch('face/models/' + encodeURIComponent(m.file)).then(r => { if (!r.ok) throw new Error(r.status); return r.json(); }).then(decodeModel)
    .catch(e => { cache.delete(m.id); throw e; }));
  return cache.get(m.id);
}
