'use strict';

/**
 * pruefen.js — checks answers against the platform contract (openapi.json), without a library.
 *
 * Used by the workbench tests for the mock today and by the server tests later: both answer
 * the same requests, both must pass the same checks. Covers the part of JSON Schema the
 * contract uses — type (also as a list with "null"), required, properties, items, enum,
 * pattern, minLength, minimum, format date-time, allOf, $ref. With strict, a field the contract does
 * not name is an error: new data go into the contract first, then into examples and mock.
 *
 * PFLICHT is the core list K1–K6 as operations. It sits here and not in the contract, so
 * removing an operation from the contract makes the check fail instead of quietly passing.
 */

const fs = require('node:fs');
const path = require('node:path');

const FILE = path.join(__dirname, '..', 'openapi.json');

const PFLICHT = {
  K1: ['getAbout', 'listProjects', 'getProject', 'reportProject', 'removeProject'],
  K2: ['submitVersion', 'listSubmissions', 'decideSubmission'],
  K3: ['listItems', 'getItem', 'listTopics'],
  K4: ['getBundle', 'reportEvent'],
  K5: ['getMe', 'listPeople', 'getPerson'],
  K6: ['listNews', 'streamNews'],
};

const METHODS = ['get', 'put', 'post', 'delete', 'patch'];

function contract() {
  return JSON.parse(fs.readFileSync(FILE, 'utf8'));
}

/** Every operation as { id, method, path, kern, stand, op }. */
function operations(c = contract()) {
  const out = [];
  for (const [p, item] of Object.entries(c.paths || {})) {
    for (const m of METHODS) {
      const op = item[m];
      if (op) out.push({ id: op.operationId, method: m.toUpperCase(), path: p, kern: op['x-kern'], stand: op['x-stand'], op });
    }
  }
  return out;
}

/** What is missing from the core list, or carries the wrong K: an empty list means all there. */
function pflicht(c = contract()) {
  const ops = new Map(operations(c).map(o => [o.id, o]));
  const missing = [];
  for (const [k, ids] of Object.entries(PFLICHT)) {
    for (const id of ids) {
      const o = ops.get(id);
      if (!o) missing.push(`${k} ${id}: fehlt`);
      else if (o.kern !== k) missing.push(`${k} ${id}: steht unter ${o.kern || 'keinem K'}`);
      else if (!['fest', 'geruest'].includes(o.stand)) missing.push(`${k} ${id}: x-stand fehlt`);
    }
  }
  return missing;
}

function resolve(c, ref) {
  if (!ref.startsWith('#/')) throw new Error('Nur lokale $ref: ' + ref);
  return ref.slice(2).split('/').reduce((o, k) => (o ? o[k] : undefined), c);
}

const typeOf = v => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
const fits = (t, v) => t === typeOf(v) || (t === 'number' && typeOf(v) === 'integer');

// the property names a schema allows, through $ref and allOf — for strict
function known(c, s, seen = new Set()) {
  if (!s) return seen;
  if (s.$ref) return known(c, resolve(c, s.$ref), seen);
  for (const k of Object.keys(s.properties || {})) seen.add(k);
  for (const part of s.allOf || []) known(c, part, seen);
  return seen;
}

/** Errors of value against schema, as "where: what". strict: fields the contract does not name. */
function validate(value, schema, { strict = false, c = contract() } = {}) {
  const errors = [];
  // skip: inside an allOf part, where the whole (all parts together) does the strict check
  const walk = (v, s, at, skip = false) => {
    if (!s) return;
    if (s.$ref) return walk(v, resolve(c, s.$ref), at, skip);
    for (const part of s.allOf || []) walk(v, part, at, true);
    if (s.type) {
      const types = [].concat(s.type);
      if (!types.some(t => fits(t, v))) { errors.push(`${at}: ${typeOf(v)} statt ${types.join('|')}`); return; }
    }
    if (v === null) return;
    if (s.enum && !s.enum.includes(v)) errors.push(`${at}: ${JSON.stringify(v)} nicht in ${s.enum.join(', ')}`);
    if (typeof v === 'string') {
      if (s.minLength !== undefined && v.length < s.minLength) errors.push(`${at}: kürzer als ${s.minLength}`);
      if (s.pattern && !new RegExp(s.pattern).test(v)) errors.push(`${at}: "${v}" passt nicht zu ${s.pattern}`);
      if (s.format === 'date-time' && (!/^\d{4}-\d\d-\d\dT/.test(v) || isNaN(Date.parse(v)))) errors.push(`${at}: "${v}" ist kein Zeitpunkt`);
    }
    if (typeof v === 'number' && s.minimum !== undefined && v < s.minimum) errors.push(`${at}: ${v} < ${s.minimum}`);
    if (Array.isArray(v) && s.items) v.forEach((x, i) => walk(x, s.items, `${at}[${i}]`));
    if (typeOf(v) === 'object') {
      for (const r of s.required || []) if (!(r in v)) errors.push(`${at}: ${r} fehlt`);
      for (const [k, sub] of Object.entries(s.properties || {})) if (k in v) walk(v[k], sub, `${at}.${k}`);
      // additionalProperties: true says more is allowed (1.38: what the workbench keeps with a chat message)
      if (strict && !skip && s.additionalProperties !== true && (s.properties || s.allOf)) {
        const allowed = known(c, s);
        for (const k of Object.keys(v)) if (!allowed.has(k)) errors.push(`${at}: ${k} steht nicht im Vertrag`);
      }
    }
  };
  walk(value, schema, '$');
  return errors;
}

/** The schema of an operation's answer for a status, or of its request body. */
function responseSchema(c, opId, status, type = 'application/json') {
  const o = operations(c).find(x => x.id === opId);
  if (!o) throw new Error('Unbekannte Operation ' + opId);
  let r = o.op.responses[String(status)];
  if (!r) return undefined;
  if (r.$ref) r = resolve(c, r.$ref);
  return r.content && r.content[type] ? r.content[type].schema : null;
}

function requestSchema(c, opId, type = 'application/json') {
  const o = operations(c).find(x => x.id === opId);
  if (!o) throw new Error('Unbekannte Operation ' + opId);
  const b = o.op.requestBody;
  return b && b.content[type] ? b.content[type].schema : undefined;
}

module.exports = { contract, operations, pflicht, validate, responseSchema, requestSchema, PFLICHT, FILE };
