// At each DOM level the more specific kit styles win over their base class.
export const DESIGN_TARGETS = {
  'btn-primary': '.btn.primary',
  'btn': '.btn',
  'icon-btn': '.icon-btn',
  'link': '.link, .linkbtn',
  'inp': '.inp',
  'sw': '.sw',
  'seg': '.seg',
  'card': '.ssk-card',   // Übersicht-Blöcke (.locks.ov-card) sind Kästen, keine Karten – sonst bekommen sie den Akzent-Rand der Karten
  'locks': '.locks',
  'dialog': '.dlg, .ask-box',
  'bar': '.bar, .flowbar, .look-panel',
  'aside': '.home aside, .snav, .pf-nav',
  'tag': '.srcb, .ag-tag',
  'err': '.err',
};

export const ELEMENT_FONT_OPTIONS = ['inherit', 'body', 'display', 'mono'];
export const ELEMENT_FONTS = ['btn-primary', 'btn', 'link', 'inp', 'seg', 'tag'];

export function designTarget(node) {
  for (let element = node; element?.matches; element = element.parentElement) {
    const match = Object.entries(DESIGN_TARGETS).find(([, selector]) => element.matches(selector));
    if (match) return { id: match[0], element };
  }
  return null;
}
