import { reactive } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { projectCoverUrl } from '../core/platform.js';
import DialogShell from './DialogShell.js';

/**
 * internal › Projekt › Übersicht › „Bearbeiten“ of this project (design entwicklung/design/bereiche-v5-entwurf.html part
 * 4, 2026-11-24): name, the sentence below it, „Worum es geht“ and the picture. The texts are kept where the page reads
 * them, in Memory › Dokumentation › Projekt › Projektbeschreibung (engine/lib/project-docs.js setHead, saved and
 * committed as Memory › Projekt saves); the picture as before (api.platformCoverSet, not committed). After a change the
 * page loads the projects again (emit changed).
 */
export default {
  name: 'PlatformProjectEdit',
  components: { DialogShell },
  props: { project: { type: Object, required: true } },
  emits: ['close', 'changed'],
  setup(props, { emit }) {
    const p = props.project;
    const st = reactive({ name: p.name || '', sentence: p.sentence || '', about: p.description || '', busy: false, err: '', picBusy: false, picErr: false });
    async function save() {
      st.busy = true; st.err = '';
      const body = {};
      if (st.name.trim() !== (p.name || '')) body.name = st.name;
      if (st.sentence.trim() !== (p.sentence || '')) body.sentence = st.sentence;
      if (st.about.trim() !== (p.description || '')) body.about = st.about;
      try {
        if (Object.keys(body).length) {
          const r = await api.projectHeadSave(body);
          if (!r || !r.ok) { st.err = r && r.error === 'plain' ? 'plain' : 'x'; return; }
          emit('changed');
        }
        emit('close');
      } catch { st.err = 'x'; } finally { st.busy = false; }
    }
    async function pickPic(e) {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      st.picBusy = true; st.picErr = false;
      try {
        const data = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(f); });
        const r = await api.platformCoverSet({ mime: f.type, data });
        if (r.ok) emit('changed'); else st.picErr = true;
      } catch { st.picErr = true; } finally { st.picBusy = false; }
    }
    async function removePic() {
      st.picBusy = true; st.picErr = false;
      try { const r = await api.platformCoverSet({ remove: true }); if (r.ok) emit('changed'); else st.picErr = true; } catch { st.picErr = true; } finally { st.picBusy = false; }
    }
    const cover = () => (props.project.cover ? { src: projectCoverUrl(props.project), video: props.project.cover.mime.startsWith('video/') } : null);
    return { st, t, save, pickPic, removePic, cover, emit };
  },
  template: `
  <DialogShell :title="t('pfx.ov.edit.h')" size="md" @close="emit('close')">
    <form class="pfo-edit" id="pfo-edit" @submit.prevent="save">
      <label class="field"><span>{{ t('pfx.ov.edit.name') }}</span><input v-model="st.name" maxlength="80" required></label>
      <label class="field"><span>{{ t('pfx.ov.edit.sentence') }}</span><textarea v-model="st.sentence" rows="2"></textarea></label>
      <label class="field"><span>{{ t('pfx.about') }}</span><textarea v-model="st.about" rows="4"></textarea></label>
      <small class="pfo-where">{{ t('pfx.ov.edit.where') }}</small>
      <div class="field">
        <span>{{ t('pfx.ov.edit.pic') }}</span>
        <div class="pfo-pic">
          <template v-if="cover()"><video v-if="cover().video" :src="cover().src + '#t=0.1'" muted preload="metadata" tabindex="-1"></video><img v-else :src="cover().src" alt=""></template>
          <label class="btn sm pfx-picbtn" :class="{ busy: st.picBusy }">{{ t(project.cover ? 'pfc.change' : 'pfc.add') }}<input type="file" accept="image/png,image/jpeg,image/webp,video/mp4,video/webm" :disabled="st.picBusy" @change="pickPic"></label>
          <button v-if="project.cover" type="button" class="link" :disabled="st.picBusy" @click="removePic">{{ t('pfc.remove') }}</button>
        </div>
        <small>{{ t('pfc.where', { path: 'trinity-memory/project/media/cover' }) }}</small>
        <p v-if="st.picErr" class="err" role="alert">{{ t('pfc.err') }}</p>
      </div>
      <p v-if="st.err" class="err" role="alert">{{ t(st.err === 'plain' ? 'pfx.ov.edit.err.plain' : 'pfx.ov.edit.err') }}</p>
    </form>
    <template #foot>
      <button type="button" class="btn" @click="emit('close')">{{ t('ssk.cancel') }}</button>
      <button type="submit" form="pfo-edit" class="btn primary" :disabled="st.busy || !st.name.trim()">{{ t('pfx.ov.edit.save') }}</button>
    </template>
  </DialogShell>`,
};
