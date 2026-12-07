'use strict';

/**
 * Meldet Framework-Ereignisse an das AI Dashboard, ohne je auf es zu warten.
 * Den Vertrag (Pfad, Felder, Ereignistypen) beschreibt trinity-app/docs/dashboard-api.md.
 *
 * Aufruf aus einem anderen Script:
 *   const emitter = require('./dashboard-emit'); await emitter.emit({ ... })
 *   emit({
 *     skill: 'trinity-coverage-gap',
 *     eventType: 'coverage_gap_completed',
 *     summary: { coverage: { covered: 12, partial: 3, uncovered: 5, coveragePercent: 60 } },
 *     artifacts: [{ type: 'coverage-gap-report', path: 'trinity-memory/skill-output/...' }],
 *   });
 *
 * Aufruf von der Kommandozeile:
 *   node trinity-app/engine/dashboard-emit.js --skill <name> --event <typ> \
 *        [--summary '<json>'] [--artifact <typ>=<pfad>]... [--debug]
 *
 * Spielregeln:
 *   - Ziel und Projektname kommen aus trinity-memory/project/config.json
 *     (`dashboardUrl`, `projectName`, optional `dashboardSource`). Fehlt etwas davon,
 *     passiert nichts – das ist kein Fehler, sondern "Dashboard nicht eingerichtet".
 *   - Gesendet wird ein POST an /api/projects/<projectName>/events mit 2 s Zeitlimit.
 *   - Kein Fehler (Netz, HTTP-Status, kaputte Konfiguration) erreicht den Aufrufer;
 *     emit() liefert stattdessen ein Ergebnisobjekt { ok, reason?, status?, message? }.
 *   - DASHBOARD_EMIT_DEBUG=1 oder --debug schreibt Diagnose nach stderr.
 *   - Als CLI endet das Script immer mit Exit-Code 0.
 */

const fs = require('node:fs');
const path = require('node:path');

const { findProjectRoot } = require('./lib/project-root.js');

const SETTINGS_PATH = path.join(findProjectRoot(), 'trinity-memory', 'project', 'config.json');
const DEADLINE_MS = 2000;
const SCHEMA_VERSION = 1;
const DEFAULT_SOURCE = 'trinity';
const DEFAULT_EVENT = 'skill_run_completed';

const debugging = () => Boolean(process.env.DASHBOARD_EMIT_DEBUG);

function trace(...parts) {
  if (debugging()) console.error('[dashboard-emit]', ...parts);
}

function readSettings() {
  let raw;
  try { raw = fs.readFileSync(SETTINGS_PATH, 'utf8'); } catch { return null; }
  try {
    return JSON.parse(raw);
  } catch (err) {
    trace('config.json nicht lesbar:', err.message);
    return null;
  }
}

// Eindeutig genug für Idempotenz auf Empfängerseite: Zeitpunkt, Skill, vier Zufallszeichen.
function freshEventId(skill) {
  const suffix = Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  return [new Date().toISOString(), skill || 'unknown', suffix].join('-');
}

function sourceName(settings) {
  const configured = settings.dashboardSource;
  if (typeof configured !== 'string') return DEFAULT_SOURCE;
  return configured.trim() || DEFAULT_SOURCE;
}

/** Baut den Request-Body nach Schema 1. `summary` und `artifacts` nur, wenn angegeben. */
function buildPayload(input, settings) {
  const origin = input.skill || 'unknown';
  // field order is part of the visible JSON, so it is fixed here
  const body = {};
  body.schemaVersion = SCHEMA_VERSION;
  body.eventId = input.eventId || freshEventId(origin);
  body.projectName = settings.projectName;
  body.source = sourceName(settings);
  body.skill = origin;
  body.eventType = input.eventType || DEFAULT_EVENT;
  body.createdAt = input.createdAt || new Date().toISOString();
  for (const optional of ['summary', 'artifacts']) {
    if (input[optional]) body[optional] = input[optional];
  }
  return body;
}

function eventsUrl(base, projectName) {
  return new URL(`/api/projects/${encodeURIComponent(projectName)}/events`, base);
}

async function send(event, base) {
  let target;
  try {
    target = eventsUrl(base, event.projectName);
  } catch (err) {
    trace('dashboardUrl ist keine gültige Adresse:', base, err.message);
    return { ok: false, reason: 'invalid-url' };
  }

  const stopper = new AbortController();
  const timer = setTimeout(() => stopper.abort(), DEADLINE_MS);
  try {
    const res = await fetch(target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(event),
      signal: stopper.signal,
    });
    // Antworttext interessiert nicht, wird aber gelesen, damit die Verbindung frei wird
    await res.arrayBuffer().catch(() => null);
    trace('gesendet an', target.href, '→ HTTP', res.status);
    return { ok: res.ok, status: res.status };
  } catch (err) {
    if (stopper.signal.aborted) {
      trace('Zeitlimit überschritten bei', target.href);
      return { ok: false, reason: 'timeout' };
    }
    const detail = err.cause?.message || err.message;
    trace('Senden fehlgeschlagen:', target.href, detail);
    return { ok: false, reason: 'network', message: detail };
  } finally {
    clearTimeout(timer);
  }
}

// Gibt den Grund zurück, warum nicht gesendet wird, oder null, wenn alles da ist.
function missingSetting(settings) {
  if (!settings) return 'no-config';
  if (!settings.dashboardUrl) return 'no-url';
  if (!settings.projectName) return 'no-project';
  return null;
}

/** Sendet ein Ereignis. Wirft nie; das Ergebnis dient Tests und der Diagnose. */
async function emit(eventInput) {
  const input = eventInput;
  try {
    const settings = readSettings();
    const skip = missingSetting(settings);
    if (skip) {
      trace('übersprungen:', skip);
      return { ok: false, reason: skip };
    }
    return await send(buildPayload(input || {}, settings), settings.dashboardUrl);
  } catch (err) {
    trace('unerwarteter Fehler:', err.message);
    return { ok: false, reason: 'unexpected', message: err.message };
  }
}

// ── Kommandozeile ─────────────────────────────────────────────

function readArgs(args) {
  const input = {};
  const artifacts = [];
  const queue = [...args];
  while (queue.length) {
    const flag = queue.shift();
    if (flag === '--debug') {
      process.env.DASHBOARD_EMIT_DEBUG = '1';
      continue;
    }
    if (!['--skill', '--event', '--summary', '--artifact'].includes(flag)) continue;
    const value = queue.shift();
    if (flag === '--skill') input.skill = value;
    else if (flag === '--event') input.eventType = value;
    else if (flag === '--summary') {
      try { input.summary = JSON.parse(value); } catch { trace('--summary ist kein JSON, wird ignoriert'); }
    } else {
      const text = value || '';
      const cut = text.indexOf('=');
      if (cut > 0) artifacts.push({ type: text.slice(0, cut), path: text.slice(cut + 1) });
    }
  }
  if (artifacts.length) input.artifacts = artifacts;
  return input;
}

if (module === require.main) {
  emit(readArgs(process.argv.slice(2))).then(outcome => {
    trace('Ergebnis:', JSON.stringify(outcome));
    process.exit(0);
  });
}

module.exports = { buildPayload, emit };
