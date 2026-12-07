/**
 * The example runners of the page „Runner“ (design trinity-design/runner-seite, version 4): while no runner is signed
 * up, the page shows three made-up ones — working, free, off — with every part a real card has, marked as an example.
 * Shaped like GET /runners (contract 1.51 A16), the same names as the example without a connection
 * (engine/lib/platform-mock.js RUNNERS).
 */
export function exampleRunners(now = Date.now()) {
  const ago = min => new Date(now - min * 60000).toISOString();
  const can = (programs, mcp, keys) => ({ programs, mcp, keys });
  return {
    runners: [
      { id: 'ex-r1', name: 'team-rechner-01', group: 'support', owner: 'Server im Büro', can: can(['claude', 'codex'], ['mail'], ['AZDO_TOKEN']), state: 'busy', seen: ago(0), run: 'ex-run', created: ago(9000), usedBy: [] },
      { id: 'ex-r2', name: 'team-rechner-02', group: 'support', owner: 'Server im Büro', can: can(['claude'], ['mail'], []), state: 'free', seen: ago(0), created: ago(9000), usedBy: [] },
      { id: 'ex-r3', name: 'build-agent-03', group: 'tests', owner: 'CI-Maschine', can: can(['claude'], ['playwright'], []), state: 'off', seen: ago(180), created: ago(20000), usedBy: [] },
    ],
    runs: [{ id: 'ex-run', agent: 'support-fehler', project: 'kundenportal', status: 'running', started: ago(2), ranOn: 'team-rechner-01', target: { group: 'support' } }],
  };
}
