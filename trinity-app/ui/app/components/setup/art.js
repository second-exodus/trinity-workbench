/**
 * The pictures of the setup slides (Setup v3), drawn with the explanation's picture parts (app.css
 * "explanation pictures": i-frame, i-row, i-soft, a-slide, a-in, draw-l …). Every function returns
 * { viewBox, html } for <svg class="ill art">. Texts come in already translated.
 */

const FOLDER = 'M1 3.5A1.5 1.5 0 0 1 2.5 2h4l1.6 2H15.5A1.5 1.5 0 0 1 17 5.5v7A1.5 1.5 0 0 1 15.5 14h-13A1.5 1.5 0 0 1 1 12.5z';
const FILE = 'M3 1.5h7l4 4v9a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z M10 1.5v4h4';
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
const tick = (x, y, d) => `<g class="a-in" style="--d:${d}"><circle cx="${x}" cy="${y}" r="7.5" class="i-acc"/><path d="M${x - 3.5} ${y} l2.4 2.4 l4.4 -4.6" class="i-on"/></g>`;

/** A folder with rows: [kind 'folder'|'file', name, note, { acc, cls, d, mark }] */
export function folder(name, rows, { x = 40, y = 30, w = 280, scan = false } = {}) {
  const h = 58 + rows.length * 42;
  let s = `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="14" class="i-frame"/>` +
    `<path transform="translate(${x + 18} ${y + 12})" class="i-icon" d="${FOLDER}"/><text x="${x + 42}" y="${y + 24}" class="i-t">${esc(name)}</text>` +
    `<path d="M${x} ${y + 40} H${x + w}" class="i-line"/>`;
  rows.forEach(([k, n, note, o = {}], i) => {
    const ry = y + 50 + i * 42;
    s += `<g class="${o.cls || ''}" style="--d:${o.d ?? 0}"><rect x="${x + 14}" y="${ry}" width="${w - 28}" height="34" rx="8" class="${o.acc ? 'i-soft' : 'i-row'}"/>` +
      `<path transform="translate(${x + 26} ${ry + 9})" class="${o.acc ? 'i-icon-acc' : 'i-icon'}" d="${k === 'folder' ? FOLDER : FILE}"/>` +
      `<text x="${x + 50}" y="${ry + 22}" class="i-m">${esc(n)}</text>${note ? `<text x="${x + w - 26}" y="${ry + 22}" text-anchor="end" class="i-s">${esc(note)}</text>` : ''}</g>`;
    if (o.mark) s += tick(x + w + 18, ry + 17, o.mark);
  });
  if (scan) s += `<rect x="${x + 14}" y="${y + 48}" width="${w - 28}" height="2" rx="1" class="i-acc s3-scan"/>`;
  return { viewBox: `0 0 380 ${Math.max(240, y + h + 30)}`, html: s };
}

/** Rows that slide in one after the other, each marked as found. */
export function look(name, rows) {
  return folder(name, rows.map((r, i) => [r[0], r[1], r[2], { cls: 'a-slide', d: .3 + i * .3, mark: r[3] ? 2.2 + i * .25 : 0 }]), { scan: true });
}

/** A titled list that fills with ticks. */
export function checklist(title, items) {
  return { viewBox: `0 0 380 ${70 + items.length * 36}`, html: `<rect x="40" y="14" width="300" height="${40 + items.length * 36}" rx="14" class="i-frame"/><text x="62" y="44" class="i-h">${esc(title)}</text>` +
    items.map((t, i) => `<g><circle cx="74" cy="${74 + i * 36}" r="7" class="i-ring"/>${tick(74, 74 + i * 36, .4 + i * .5)}<text x="92" y="${78 + i * 36}" class="i-t a-in" style="--d:${.4 + i * .5}">${esc(t)}</text></g>`).join('') };
}

/** Projekt: the file the description lands in. */
export function projectArt(name, sentence) {
  return { viewBox: '0 0 380 260', html: '<g class="a-in" style="--d:.2"><rect x="40" y="40" width="300" height="180" rx="14" class="i-frame"/>' +
    `<path transform="translate(58 52)" class="i-icon-acc" d="${FILE}"/><text x="82" y="64" class="i-t">PROJECT.md</text><path d="M40 80 H340" class="i-line"/></g>` +
    `<g class="a-slide" style="--d:.9"><rect x="58" y="96" width="264" height="44" rx="9" class="i-soft"/><text x="72" y="114" class="i-h">${esc((name || '').slice(0, 30))}</text><text x="72" y="130" class="i-s">${esc((sentence || '').slice(0, 44))}</text></g>` };
}

/**
 * Puzzles explained: your files on the left stay where they are, lines link them to the puzzles of
 * Brain (shareable) and Memory (this project). files: [[name, slotIndex]]; labels from the setup's texts.
 */
export function explainArt({ files, slots, brain, memory, brainNote, memoryNote, linked, missing, created, stay, yours, empty }) {
  // each slot: the name, its state on a line of its own below (side by side they ran into each other)
  const ys = [38, 78, 118, 158, 248, 288, 328], SH = 34;
  const linkedSet = new Set(files.map(f => f[1]));
  let s = `<g class="a-in" style="--d:.1"><rect x="186" y="6" width="188" height="${ys[3] + SH + 10 - 6}" rx="14" class="i-frame"/><text x="202" y="26" class="i-h">${esc(brain)}</text><text x="360" y="26" text-anchor="end" class="i-s">${esc(brainNote)}</text></g>`;
  s += `<g class="a-in" style="--d:.3"><rect x="186" y="216" width="188" height="${ys[6] + SH + 10 - 216}" rx="14" class="i-frame"/><text x="202" y="236" class="i-h">${esc(memory)}</text><text x="360" y="236" text-anchor="end" class="i-s">${esc(memoryNote)}</text></g>`;
  slots.forEach((n, i) => {
    const on = linkedSet.has(i), y = ys[i];
    s += `<g class="a-slide" style="--d:${.4 + i * .12}"><rect x="198" y="${y}" width="164" height="${SH}" rx="8" class="${on ? 'i-frame s3-glow' : 'i-row s3-gap'}" style="--d:${2 + i * .3}"/><text x="210" y="${y + 15}" class="i-t" style="font-size:11px">${esc(n)}</text><text x="210" y="${y + 27}" class="i-s" style="font-size:9px">${esc(on ? linked : empty ? created : missing)}</text></g>`;
  });
  s += `<text x="6" y="24" class="i-h quiet">${esc(yours)}</text>`;
  files.forEach(([n, si], i) => {
    const y = 44 + i * 52, ty = ys[si] + SH / 2;
    s += `<g class="a-slide" style="--d:${.6 + i * .15}"><rect x="6" y="${y}" width="140" height="32" rx="8" class="i-frame"/><path transform="translate(16 ${y + 8})" class="i-icon" d="${FILE}"/><text x="36" y="${y + 20}" class="i-m" style="font-size:10px">${esc(n.slice(0, 18))}</text></g>`;
    s += `<path d="M146 ${y + 16} C170 ${y + 16} 170 ${ty} 198 ${ty}" class="i-line-acc s3-draw" style="--d:${1.4 + i * .3}"/>`;
  });
  if (files.length) s += `<text x="76" y="370" text-anchor="middle" class="i-s a-in" style="--d:3.4">${esc(stay)}</text>`;
  return { viewBox: '0 0 380 384', html: s };
}
