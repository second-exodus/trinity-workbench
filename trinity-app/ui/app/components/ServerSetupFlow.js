import { reactive, computed, watch } from 'vue';
import { t } from '../core/i18n.js';
import { api } from '../core/api.js';
import { platform, inBrowser } from '../core/platform.js';
import { sv, stepOf, closeFlow, loadServerSetup, count, withTrinity, reportWhere, readyChat, inInstaller, INSTALLER_STEPS } from '../core/server-setup.js';
import { chat, usableConn, accessTag } from '../core/chat.js';
import { openSettingsFrom } from '../core/store.js';

/**
 * Server einrichten as a guided flow (contract 1.64, design trinity-design/screens/anmeldung/server-einrichten.html v2):
 * the slides of the project setup (screens/Setup.js: .screen.s3 › .frame.concept.s3-frame › .slide with .ill-wrap and
 * .slide-text; the footer like FlowFooter.js), laid over trinity-internal — the same in the workbench and in the browser.
 * Start · Prüfen · the open steps (mail, backup, repo; address, turn, db only show what to put into the configuration) ·
 * Fertig. A step is done when the server says so; „Weiter“ waits for it, „Später“ goes on without.
 * Passwords and keys go into the server's vault (PUT /admin/secrets): they never come back, only where one is.
 * Mit Trinity (design server-mit-trinity.html v2): after the start a slide like the setup's „Einrichtungsmodus wählen“,
 * Selbst or Mit Trinity (with the connection there is, else „Noch keine KI“). Mit Trinity opens the existing mini chat
 * (ChatWindow, bottom right) and moves the slides to the left; the chat is told the open slide and what is open
 * (core/server-setup.js contextLine). Her tool trinity_server prefill fills the open slide's fields — green until the
 * person saves; she never saves and never takes a secret (lib/server-assist.js).
 * In the Installer on the server (T-IB1K, design installer.html, screens/Installer.js) the slides Adresse, Datenbank and
 * Anmeldung have fields instead of lines to copy: they go into plattform.config.json and the server starts again
 * (engine/lib/bench.js restart); the last slide's „Fertig“ ends the Installer (F2: the subscription signs out).
 */
const MARK = { ok: '✓', no: '–', warn: '!' };
const ORDER = ['run', 'address', 'db', 'auth', 'mail', 'turn', 'backup', 'repo', 'log'];
const SECURITY = ['starttls', 'tls', 'none'];
// what goes into the configuration for the steps that cannot be set while the server runs
const CFG = {
  address: { file: 'server.override.yml', lines: ['PLATTFORM_PUBLIC_URL: https://internal.firma.example', 'PLATTFORM_TRUST_PROXY: "1"'] },
  turn: { file: 'server.override.yml · .env', lines: ['PLATTFORM_TURN_URLS: turn:internal.firma.example:3478', 'PLATTFORM_TURN_SECRET=…   # in die .env'] },
  db: { file: 'server.override.yml', lines: ['PLATTFORM_DB: postgres'] },
};

export default {
  setup() {
    const f = reactive({ cfg: { publicUrl: '', trustProxy: true }, pick: 'self', filled: [], kind: '', mail: { host: '', port: '', security: 'starttls', user: '', from: '' }, pw: '', to: (platform.me && platform.me.email) || '', settings: null, busy: false, msg: '', bad: false, sent: false, dir: '', check: null, key: '' });
    const list = computed(() => sv.flow.list);
    const total = computed(() => list.value.length + 4);   // start, Modus, Prüfen, the steps, Fertig
    const key = computed(() => (sv.flow.i === 0 ? 'start' : sv.flow.i === 1 ? 'mode' : sv.flow.i === 2 ? 'check' : sv.flow.i >= total.value - 1 ? 'done' : list.value[sv.flow.i - 3]));
    const step = computed(() => stepOf(key.value));
    const facts = id => (stepOf(id) || {}).facts || {};
    const rows = computed(() => ORDER.map(id => stepOf(id)).filter(Boolean));
    const counts = computed(() => ({ n: rows.value.length, ok: rows.value.filter(s => s.state === 'ok').length, no: rows.value.filter(s => s.state === 'no').length, warn: rows.value.filter(s => s.state === 'warn').length }));
    const openN = computed(() => list.value.length);

    async function loadSettings() {
      const r = await api.platformSettings().catch(() => ({ ok: false }));
      if (r.ok) { f.settings = r.settings; Object.assign(f.mail, { host: '', port: '', security: 'starttls', user: '', from: '', ...(r.settings.mail || {}) }); if (!f.mail.port) f.mail.port = ''; }
    }
    watch(key, k => {
      f.msg = ''; f.bad = false; f.filled = [];
      if (k === 'mail' && !f.settings) loadSettings(); if (k === 'backup') f.dir = facts('backup').copy || '';
      if (k === 'address') f.cfg = { publicUrl: facts('address').publicUrl || '', trustProxy: facts('address').publicUrl ? !!facts('address').trustProxy : true };
      // the KI there is for her: the workbench's connection, in the browser the Internal's (1.65)
      if (k === 'mode') readyChat();
      // her tool fills only the slide that is open (engine/ui.js /api/server-setup/where)
      reportWhere(['mail', 'backup', 'repo', 'address', 'turn', 'db'].includes(k) ? k : '');
    }, { immediate: true });
    // Mit Trinity: her proposal for the open slide (trinity_server prefill) — into the fields, green until saved
    watch(() => sv.prefill && sv.prefill.n, () => {
      const p = sv.prefill;
      if (!p || p.step !== key.value) return;
      if (p.step === 'mail') for (const [k, v] of Object.entries(p.fields)) { if (k in f.mail) { f.mail[k] = v; if (!f.filled.includes(k)) f.filled.push(k); } }
      if (p.step === 'backup' && typeof p.fields.dir === 'string') { f.dir = p.fields.dir; f.filled = ['dir']; }
    });
    // the connection Trinity would use (Einstellungen › Trinity › Verbindungen), shown on the card „Mit Trinity“
    const conn = computed(() => usableConn());
    const connLabel = computed(() => (conn.value ? (conn.value.name + accessTag(conn.value)).toUpperCase() : t('sv.mode.none')));
    // without a KI: the workbench's connections; in the browser the page where the admin chooses Trinity's KI there
    // (Admin › Trinity, 1.39); which KI sources the browser gets is still open (docs/server-einrichten.md)
    const addConn = async () => { if (!inBrowser()) return openSettingsFrom(t('sv.nav'), 'ai'); await closeFlow(); platform.settings = 'trinity'; };
    const green = k => f.filled.includes(k);

    const done = id => (stepOf(id) || {}).state === 'ok';
    // Weiter waits until the server says the step is done; mail until the test mail went through (design v2)
    const canNext = computed(() => key.value === 'start' || key.value === 'mode' || key.value === 'check' || key.value === 'done' || (key.value === 'mail' ? done('mail') && f.sent : done(key.value)) || (key.value === 'backup' && !!facts('backup').copyOk));
    // what the last action said: ok, a note (saved, but it does not protect yet) or bad (did not work)
    const say = (text, bad = false, warn = false) => { f.msg = text; f.bad = bad; f.kind = bad ? 'bad' : warn ? 'warn' : 'ok'; };

    async function saveMail() {
      f.busy = true; say('');
      try {
        if (!f.settings) await loadSettings();
        const b = f.settings || {};
        const r = await api.platformSaveSettings({ name: b.name, company: b.company, allowedRepos: b.allowedRepos || [], mail: { ...f.mail, port: Number(f.mail.port) || 0 } });
        if (!r.ok) return say(t('cn.setup.err.' + (r.error || 'server')), true);
        if (f.pw.trim()) { const s = await api.platformServerSecret('mail.password', f.pw); if (!s.ok) return say(t('cn.setup.err.' + (s.error || 'server')), true); f.pw = ''; }
        await loadServerSetup();
        f.filled = []; say(t('cn.setup.saved'));
      } catch { say(t('cn.setup.err.unreachable'), true); } finally { f.busy = false; }
    }
    async function testMail() {
      f.busy = true; say('');
      try {
        const r = await api.redenTestMail(f.to);
        if (r.ok) { f.sent = true; say(t('rd.mail.test.ok', { to: f.to })); } else say(t('rd.mail.test.err.' + (['not-set-up', 'invalid', 'mail'].includes(r.error) ? r.error : 'server')) + (r.detail ? ' · ' + r.detail : ''), true);
      } catch { say(t('rd.mail.test.err.server'), true); } finally { f.busy = false; }
    }
    async function saveBackup() {
      f.busy = true; say('');
      try {
        const r = await api.platformBackupCopy(f.dir.trim());
        if (!r.ok) return say(t('sv.backup.err.' + (['missing', 'not-a-folder', 'not-writable', 'not-absolute'].includes(r.error) ? r.error : 'server')), true);
        await loadServerSetup();
        f.filled = [];
        say(r.sameDisk ? t('sv.backup.same', { dir: r.dir }) : t('sv.backup.ok', { dir: r.dir }), false, r.sameDisk);
      } catch { say(t('cn.setup.err.unreachable'), true); } finally { f.busy = false; }
    }
    async function saveKey() {
      f.busy = true; say('');
      try {
        const r = await api.platformServerSecret('repo.read', f.key);
        if (!r.ok) return say(t('cn.setup.err.' + (r.error || 'server')), true);
        f.key = ''; await loadServerSetup(); say(t('cn.setup.saved'));
      } catch { say(t('cn.setup.err.unreachable'), true); } finally { f.busy = false; }
    }
    async function again() { f.busy = true; await loadServerSetup(); f.busy = false; say(done(key.value) ? t('sv.cfg.ok') : t('sv.cfg.still'), !done(key.value)); }

    // ── the Installer: what only it can do — into the server's config file, then a restart (contract 1.67) ──
    const inst = computed(() => inInstaller() && INSTALLER_STEPS.includes(key.value));
    const cfgChanges = computed(() => (key.value === 'address' ? { publicUrl: f.cfg.publicUrl.trim(), trustProxy: !!f.cfg.trustProxy }
      : key.value === 'db' ? { db: { adapter: 'postgres', url: '' } } : { auth: { adapter: 'invite' } }));
    const cfgOk = computed(() => key.value !== 'address' || /^https?:\/\/[^\s/]+/.test(f.cfg.publicUrl.trim()));
    async function saveCfg() {
      const k = key.value;
      f.busy = true; say('');
      try {
        const w = await api.benchConfigSave(cfgChanges.value);
        if (!w.ok) return say(t('inst.cfg.err.save'), true);
        say(t('inst.cfg.restarting'), false, true);
        const r = await api.benchRestart();
        if (!r.ok) return say(t(r.error === 'server-old' ? 'inst.cfg.err.old' : 'inst.cfg.err.restart'), true);
        await loadServerSetup();
        say(done(k) ? t('inst.cfg.ok') : t('inst.cfg.env'), !done(k));
      } catch { say(t('cn.setup.err.unreachable'), true); } finally { f.busy = false; }
    }
    // the last slide in the Installer: „Fertig“ ends it (the page then shows only the end, screens/Installer.js)
    async function finish() {
      f.busy = true;
      try { const r = await api.benchFinish(); sv.ended = { url: (r && r.url) || '' }; sv.flow.on = false; }
      catch { say(t('cn.setup.err.unreachable'), true); } finally { f.busy = false; }
    }
    const installer = computed(() => inInstaller());

    // „Zur Übersicht“ on the last slide: the flow closes into Einstellungen › Server einrichten
    async function next() {
      if (key.value === 'mode' && f.pick === 'tri') withTrinity();
      if (sv.flow.i < total.value - 1) { sv.flow.i++; return; }
      if (installer.value) return finish();
      await closeFlow(); platform.settings = 'server';
    }
    function back() { if (sv.flow.i > 0) sv.flow.i--; }
    const pwPh = computed(() => (facts('mail').password === 'env' ? t('sv.pw.env') : facts('mail').password === 'file' ? t('sv.pw.file') : ''));
    const keyPh = computed(() => (facts('repo').key === 'env' ? t('sv.pw.env') : facts('repo').key === 'file' ? t('sv.pw.file') : 'github_pat_…'));
    return { chat, conn, connLabel, addConn, green, t, count, sv, f, key, step, facts, rows, counts, openN, total, MARK, SECURITY, CFG, canNext, next, back, closeFlow, saveMail, testMail, saveBackup, saveKey, again, pwPh, keyPh, platform, inst, installer, cfgChanges, cfgOk, saveCfg };
  },
  template: `
  <div class="sv-layer" :class="{ 'sv-with-chat': sv.flow.trinity && chat.mini }" role="dialog" :aria-label="t('sv.nav')">
    <div class="sv-top"><span class="step-label">{{ t('sv.flow.of', { i: sv.flow.i + 1, n: total }) }}</span><button type="button" class="icon-btn" :aria-label="t('sv.close')" :title="t('sv.close')" @click="closeFlow">✕</button></div>
    <section class="screen s3 sv-flow">
      <div class="frame concept s3-frame">
        <Transition name="sl" mode="out-in">
        <!-- Start: a title page like the setup's -->
        <div v-if="key === 'start'" key="start" class="slide intro">
          <div class="ill-wrap"><svg class="sv-iso" viewBox="0 0 330 270" aria-hidden="true"><g v-for="k in 3" :key="k"><polygon :points="'165,' + (112 - (k - 1) * 48) + ' 285,' + (172 - (k - 1) * 48) + ' 165,' + (232 - (k - 1) * 48) + ' 45,' + (172 - (k - 1) * 48)" :class="k === 3 ? 'top' : 'mid'"/><polygon :points="'45,' + (172 - (k - 1) * 48) + ' 165,' + (232 - (k - 1) * 48) + ' 165,' + (262 - (k - 1) * 48) + ' 45,' + (202 - (k - 1) * 48)" class="left"/><polygon :points="'165,' + (232 - (k - 1) * 48) + ' 285,' + (172 - (k - 1) * 48) + ' 285,' + (202 - (k - 1) * 48) + ' 165,' + (262 - (k - 1) * 48)" class="right"/></g></svg></div>
          <div class="slide-text">
            <h3 class="slide-h intro-h">{{ t('sv.start.h') }}</h3>
            <div class="sv-phases"><span>01 <b>{{ t('sv.phase.check') }}</b></span><span>02 <b>{{ t('sv.phase.do') }}</b></span><span>03 <b>{{ t('sv.phase.done') }}</b></span></div>
            <p class="slide-p">{{ t('sv.start.p') }}</p>
          </div>
        </div>

        <!-- Modus: like the setup's „Einrichtungsmodus wählen“ (screens/Setup.js .choices) -->
        <div v-else-if="key === 'mode'" key="mode" class="slide">
          <div class="ill-wrap s3-panelwrap"><div class="s3-panel"><div class="s3-ck-g"><b>{{ t('sv.panel.server') }}</b>
            <div v-for="s in rows" :key="s.id" class="s3-ck" :class="s.state"><span class="s3-ck-m">{{ MARK[s.state] }}</span><span class="s3-ck-l">{{ t('sv.step.' + s.id) }}</span><span class="s3-ck-d">{{ t('sv.state.' + s.state) }}</span></div>
          </div></div></div>
          <div class="slide-text">
            <div class="eyebrow">{{ t('sv.mode.eb') }}</div>
            <h3 class="slide-h">{{ t('sv.mode.h') }}</h3>
            <p class="slide-p">{{ t('sv.mode.p') }}</p>
            <div class="go s3-go">
              <div class="choices" role="radiogroup" :aria-label="t('sv.mode.eb')">
                <button class="choice" type="button" role="radio" :aria-checked="String(f.pick === 'self')" @click="f.pick = 'self'"><span class="ic">S</span><b>{{ t('sv.mode.self') }}</b><span class="d">{{ t('sv.mode.self.d') }}</span></button>
                <button class="choice" type="button" role="radio" :aria-checked="String(f.pick === 'tri')" @click="f.pick = 'tri'"><span class="ic">KI</span><b>{{ t('sv.mode.tri') }}<span class="tagv">{{ connLabel }}</span></b><span class="d">{{ t('sv.mode.tri.d') }}</span></button>
              </div>
              <button v-if="f.pick === 'tri' && !conn" type="button" class="link accent" @click="addConn">{{ t('sv.mode.add') }}</button>
            </div>
          </div>
        </div>

        <div v-else class="slide" :key="key">
          <div class="ill-wrap s3-panelwrap">
            <!-- Prüfen and Fertig: what the server says, every step -->
            <div v-if="key === 'check' || key === 'done'" class="s3-panel">
              <div class="s3-ck-g"><b>{{ t('sv.panel.server') }}</b>
                <div v-for="s in rows" :key="s.id" class="s3-ck" :class="s.state"><span class="s3-ck-m">{{ MARK[s.state] }}</span><span class="s3-ck-l">{{ t('sv.step.' + s.id) }}</span><span class="s3-ck-d">{{ t('sv.state.' + s.state) }}</span></div>
              </div>
            </div>
            <!-- Mail: the test mail as it will look -->
            <div v-else-if="key === 'mail'" class="sv-pv"><div class="sv-card"><header><b>{{ t('sv.mail.card') }}</b></header><div class="sv-card-in">
              <label class="field"><span class="sr-only">{{ t('rd.mail.test.to') }}</span><input v-model="f.to" class="sv-to" type="email" :placeholder="t('rd.mail.test.to')"></label>
              <span>{{ t('sv.mail.from', { from: f.mail.from || '…' }) }}</span><span>{{ t('sv.mail.via', { host: f.mail.host || '…' }) }}</span>
              <div class="row sv-card-row"><span class="sv-tag" :class="{ ok: f.sent }">{{ f.sent ? t('sv.mail.sent') : t('sv.mail.unsent') }}</span><button type="button" class="btn sm" :disabled="f.busy || !f.to.trim() || !(step && step.state === 'ok')" @click="testMail">{{ t('sv.mail.test') }}</button></div></div></div></div>
            <!-- Sicherung: where it goes -->
            <div v-else-if="key === 'backup'" class="sv-pv"><div class="sv-disk">
              <div class="sv-d"><b>{{ t('sv.backup.data') }}</b><span class="mono">{{ facts('backup').dir }}</span></div><span class="sv-arr" aria-hidden="true">→</span>
              <div class="sv-d" :class="{ on: facts('backup').copyOk && !facts('backup').sameDisk }"><b>{{ t('sv.backup.copy') }}</b><span class="mono">{{ facts('backup').copy || '—' }}</span><small>{{ facts('backup').copy ? (facts('backup').sameDisk ? t('sv.backup.samedisk') : t('sv.backup.otherdisk')) : t('sv.backup.samedisk') }}</small></div>
            </div></div>
            <!-- Repo lesen: the projects -->
            <div v-else-if="key === 'repo'" class="sv-pv"><div class="sv-card"><header><b>{{ t('sv.repo.card') }}</b></header><div class="sv-card-in">
              <span>{{ t('sv.repo.n', { n: facts('run').projects || 0 }) }}</span><span class="sv-tag" :class="{ ok: step && step.state === 'ok' }">{{ step && step.state === 'ok' ? t('sv.repo.readable') : t('sv.repo.not') }}</span></div></div></div>
            <!-- the Installer: the server's config file as it will look -->
            <div v-else-if="inst" class="sv-pv"><div class="sv-card"><header><b class="mono">plattform.config.json</b></header><pre class="sv-code">{{ JSON.stringify(cfgChanges, null, 2) }}</pre></div></div>
            <!-- only in the configuration: the lines to copy -->
            <div v-else class="sv-pv"><div class="sv-card"><header><b class="mono">{{ CFG[key] && CFG[key].file }}</b></header><pre class="sv-code">{{ CFG[key] && CFG[key].lines.join('\\n') }}</pre></div></div>
          </div>

          <div class="slide-text">
            <div class="eyebrow">{{ key === 'check' ? '1 · ' + t('sv.phase.check') : key === 'done' ? t('sv.phase.done') : (sv.flow.i) + ' · ' + t('sv.step.' + key) }}</div>
            <h3 class="slide-h">{{ t('sv.' + key + '.h' + (key === 'done' && openN ? '.open' : '')) }}</h3>
            <p class="slide-p">{{ key === 'backup' ? t('sv.backup.p', { at: facts('backup').at, keep: facts('backup').keep }) : key === 'done' ? t('sv.done.p', counts) : t('sv.' + key + '.p') }}</p>
            <div class="go s3-go">
              <template v-if="key === 'check'">
                <span class="s3-verdict" :class="openN ? 'warn' : 'yes'"><i></i>{{ openN ? t(openN === 1 ? 'sv.check.open.one' : 'sv.check.open', { n: openN }) : t('sv.check.none') }}</span>
                <div class="s3-rows"><div><b>{{ t('sv.check.result') }}</b><span>{{ t('sv.check.res', counts) }}</span></div><div v-if="openN"><b>{{ t('sv.check.next') }}</b><span>{{ t('sv.step.' + sv.flow.list[0]) }}</span></div></div>
              </template>
              <template v-else-if="key === 'mail'">
                <div class="sv-two"><div class="field"><label for="sv-host">{{ t('rd.mail.host') }}</label><input id="sv-host" v-model="f.mail.host" :class="{ 'sv-filled': green('host') }" type="text" spellcheck="false" autocomplete="off"></div>
                  <div class="field"><label for="sv-port">{{ t('rd.mail.port') }}</label><input id="sv-port" v-model="f.mail.port" :class="{ 'sv-filled': green('port') }" type="text" inputmode="numeric" :placeholder="t('rd.mail.port.ph')"></div></div>
                <div class="sv-two"><div class="field"><label for="sv-sec">{{ t('rd.mail.security') }}</label><select id="sv-sec" v-model="f.mail.security" :class="{ 'sv-filled': green('security') }"><option v-for="s in SECURITY" :key="s" :value="s">{{ t('rd.mail.sec.' + s) }}</option></select></div>
                  <div class="field"><label for="sv-user">{{ t('rd.mail.user') }}</label><input id="sv-user" v-model="f.mail.user" :class="{ 'sv-filled': green('user') }" type="text" spellcheck="false" autocomplete="off"></div></div>
                <div class="field"><label for="sv-from">{{ t('rd.mail.from') }}</label><input id="sv-from" v-model="f.mail.from" :class="{ 'sv-filled': green('from') }" type="text" spellcheck="false" :placeholder="t('rd.mail.from.ph')"></div>
                <div class="field"><label for="sv-pw">{{ t('sv.pw') }}</label><input id="sv-pw" v-model="f.pw" type="password" autocomplete="new-password" :placeholder="pwPh"><small class="hintline">{{ facts('mail').password ? t('sv.pw.set') : t('sv.pw.hint') }}</small></div>
                <div class="row"><button type="button" class="btn primary" :disabled="f.busy || !f.mail.host.trim() || !f.mail.from.trim()" @click="saveMail">{{ t('cn.setup.save') }}</button></div>
              </template>
              <template v-else-if="key === 'backup'">
                <div class="field"><label for="sv-dir">{{ t('sv.backup.place') }}</label><input id="sv-dir" v-model="f.dir" :class="{ 'sv-filled': green('dir') }" type="text" spellcheck="false" placeholder="/mnt/sicherung"><small class="hintline">{{ t('sv.backup.hint') }}</small></div>
                <small class="hintline">{{ t('sv.backup.docker') }}</small><code class="sv-line mono">- /mnt/sicherung:/mnt/sicherung</code>
                <button type="button" class="btn primary" :disabled="f.busy" @click="saveBackup">{{ t('sv.backup.check') }}</button>
              </template>
              <template v-else-if="key === 'repo'">
                <div class="field"><label for="sv-key">{{ t('sv.repo.key') }}</label><input id="sv-key" v-model="f.key" type="password" autocomplete="new-password" :placeholder="keyPh"><small class="hintline">{{ t('sv.repo.hint') }}</small></div>
                <button type="button" class="btn primary" :disabled="f.busy || !f.key.trim()" @click="saveKey">{{ t('cn.setup.save') }}</button>
              </template>
              <template v-else-if="key === 'done'">
                <p v-if="facts('log').problems" class="hintline">{{ count('sv.done.log', facts('log').problems) }}</p>
                <p v-if="installer" class="hintline">{{ t('inst.done.hint') }}</p>
              </template>
              <template v-else-if="inst">
                <template v-if="key === 'address'">
                  <div class="field"><label for="sv-pub">{{ t('inst.address.url') }}</label><input id="sv-pub" v-model="f.cfg.publicUrl" type="url" spellcheck="false" autocomplete="off" placeholder="https://internal.firma.example"></div>
                  <label class="sv-check"><input v-model="f.cfg.trustProxy" type="checkbox"> <span>{{ t('inst.address.proxy') }}</span></label>
                </template>
                <small class="hintline">{{ t('inst.cfg.how') }}</small>
                <button type="button" class="btn primary" :disabled="f.busy || !cfgOk" @click="saveCfg">{{ t('inst.cfg.go.' + key) }}</button>
              </template>
              <template v-else>
                <small class="hintline">{{ t('sv.cfg.how', { file: CFG[key].file }) }}</small>
                <button type="button" class="btn" :disabled="f.busy" @click="again">{{ t('sv.cfg.again') }}</button>
              </template>
              <p v-if="f.msg" :class="f.kind === 'bad' ? 'err' : f.kind === 'warn' ? 'sv-warnline' : 'note'" role="status">{{ f.msg }}</p>
            </div>
          </div>
        </div>
        </Transition>
      </div>
    </section>
    <footer class="flowbar"><div class="flowbar-in">
      <button class="btn" type="button" :style="{ visibility: sv.flow.i === 0 ? 'hidden' : 'visible' }" @click="back">{{ t('nav.back') }}</button>
      <div class="dots" aria-hidden="true"><i v-for="n in total" :key="n" :class="{ on: n - 1 === sv.flow.i }"></i></div>
      <div class="row">
        <button v-if="key !== 'start' && key !== 'mode' && key !== 'check' && key !== 'done' && !canNext" class="link" type="button" @click="next">{{ t('sv.later') }}</button>
        <button class="btn primary" type="button" :disabled="!canNext || (key === 'done' && f.busy)" @click="next">{{ key === 'start' ? t('sv.start.go') : key === 'done' ? t(installer ? 'inst.finish' : 'sv.done.go') : key === 'mode' && f.pick === 'tri' ? t('sv.tri.go') : t('nav.next') }}</button>
      </div>
    </div></footer>
  </div>`,
};
