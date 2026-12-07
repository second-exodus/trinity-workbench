'use strict';

/**
 * platform-access — Zugang und Freigabe in the workbench (A7, contract 1.12; design entwicklung/design/
 * platform-projects-v2.html, teilen-v3.html "Zugang und Freigabe").
 *
 *   get(root, id)                     { access, members, myRole?, mayChange, groups, roleNames, grants } or { error }
 *   setAccess(root, id, access)       { visibility, groups, join }
 *   setMember(root, id, person, role) take in, change a role, accept a request
 *   removeMember(root, id, person)    take out, decline a request, leave
 *   join(root, id)                    { state: member | requested }
 *   setGrant(root, itemId, grant)     company | groups | team
 *   setRelease(root, id, rule)        1.57: who publishes what the project shares: { mode: now | operator | team, fourEyes }
 *
 * "local" is this project, under the id it reports with. Without a server the examples answer for reading; changing
 * needs a server. Every change answers { ok, …, error? } with the server's word for why not.
 */

const platform = require('./platform');

const PID = /^[a-z0-9][a-z0-9-]*$/;
const failed = r => (r.status === 0 ? 'unreachable' : r.status === 401 ? 'sign-in' : r.status === 403 ? ((r.body && r.body.error) || 'not-operator') : r.status === 404 ? 'missing' : r.status === 409 ? ((r.body && r.body.error) || 'conflict') : r.status === 400 ? 'invalid' : 'server');
const idOf = (root, id) => (id === 'local' ? platform.projectId(platform.local(root).repo) : String(id || ''));

async function get(root, id) {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { error: 'missing' };
  const r = await platform.ask(root, `/projects/${pid}/access`);
  return r.status === 200 && r.body ? { source: r.source, id: pid, ...r.body } : { error: failed(r) };
}

async function change(root, method, p, body) {
  if (!platform.connection(root).url) return { ok: false, error: 'not-connected' };
  const r = await platform.callAs(root, method, p, body);
  return r.status >= 200 && r.status < 300 ? { ok: true, ...(r.body && typeof r.body === 'object' ? r.body : {}) } : { ok: false, error: failed(r) };
}

const setAccess = (root, id, a = {}) => {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { ok: false, error: 'missing' };
  return change(root, 'PUT', `/projects/${pid}/access`, { visibility: a.visibility, groups: Array.isArray(a.groups) ? a.groups.map(String) : [], join: a.join });
};
const setMember = (root, id, person, role) => {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { ok: false, error: 'missing' };
  return change(root, 'POST', `/projects/${pid}/members`, { person: String(person || ''), role: String(role || '') });
};
const removeMember = (root, id, person) => {
  const pid = idOf(root, id);
  if (!PID.test(pid) || !/^[A-Za-z0-9_-]{1,80}$/.test(String(person))) return { ok: false, error: 'missing' };
  return change(root, 'DELETE', `/projects/${pid}/members/${person}`);
};
const join = (root, id) => {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { ok: false, error: 'missing' };
  return change(root, 'POST', `/projects/${pid}/join`);
};
const setGrant = (root, itemId, grant) => {
  if (!/^[a-z][a-z-]*\/[a-z0-9][a-z0-9-]*$/.test(String(itemId))) return { ok: false, error: 'missing' };
  return change(root, 'PUT', `/items/${itemId}/grant`, { grant: String(grant || '') });
};

const MODES = ['now', 'operator', 'team'];
const setRelease = (root, id, rule = {}) => {
  const pid = idOf(root, id);
  if (!PID.test(pid)) return { ok: false, error: 'missing' };
  if (!MODES.includes(rule.mode)) return { ok: false, error: 'invalid' };
  return change(root, 'PUT', `/projects/${pid}/release`, { mode: rule.mode, fourEyes: rule.fourEyes === true });
};

module.exports = { get, setAccess, setMember, removeMember, join, setGrant, setRelease, MODES };
