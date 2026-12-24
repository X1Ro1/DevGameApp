// Single-style strict geometric SVG icon set (sharp 1.85px stroke, zero emojis)

export const LOGO_MARK_SVG = `
<svg class="brand-crest" width="48" height="48" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" style="display:block;width:100%;height:100%;max-width:96px;max-height:96px;" aria-hidden="true">
  <rect x="3" y="3" width="58" height="58" rx="14" fill="#09090b" stroke="#f4d000" stroke-width="3"/>
  <path d="M54 15.5c-3.1 1.1-5.8 1.5-8.4 1.2 2.2-2.1 3.7-4.6 4.2-7.5-3 1.7-6.1 2.6-9.4 2.8-4.5-3.5-11.1-3.1-15.1 1-2.5 2.6-3.7 6.3-3.1 10.1-7.4-.9-13.9-4.5-18.3-10.3-.9 5 .8 10.3 4.8 13.8-1.9-.1-3.7-.6-5.4-1.5 1.1 5.1 4.9 9.1 10 10.3-1.8.4-3.7.5-5.6.2 2.4 4.1 6.7 6.8 11.6 7.1-4.1 2.7-9 4-14.1 3.9 5.5 3.1 11.8 4.6 18.2 4.3 15.3-.6 26.8-13.1 27.1-28.4 2.1-1.8 3.9-4.1 5.3-6.7l-1.8-.3z" fill="#f4d000"/>
  <path d="M18 39c6.5-4.8 15-8.8 25-11.2-3.4 5-8.8 9.2-16 12.1-3.2 1.3-6.2 1.9-9 1.9V39z" fill="#f3f1ea"/>
  <path d="M8.5 46.8c5-.3 9.7-1.6 13.8-3.8 1.5-.8 3-1.7 4.4-2.8-3.1 4.8-7.9 8.2-14.2 9.4-2.3.4-4.1.2-5.4-.5l1.4-2.3z" fill="#ff4c1f"/>
  <path d="M39.5 19.6l4.6-1.4-2.2 3.2-2.4-1.8z" fill="#09090b"/>
</svg>`.trim();

export const ICON_PATHS = {
  // Navigation & actions
  arrowRight: '<path d="M4 12h15M13 6l6 6-6 6"/>',
  arrowLeft: '<path d="M20 12H5M11 6l-6 6 6 6"/>',
  arrowDown: '<path d="M12 4v15M6 13l6 6 6-6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  check: '<path d="M4 12.5l5 5L20 6.5"/>',
  play: '<polygon points="7,5 19,12 7,19" fill="currentColor" stroke="none"/>',
  pause: '<path d="M8 5v14M16 5v14" stroke-width="2.6"/>',
  skip: '<polygon points="5,6 13,12 5,18" fill="currentColor" stroke="none"/><path d="M17 6v12" stroke-width="2.2"/>',
  refresh: '<path d="M19 8A8 8 0 1 0 20 12"/><path d="M19 4v4h-4"/>',
  copy: '<rect x="9" y="9" width="11" height="11"/><path d="M5 15H4V4h11v1"/>',
  home: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',

  // UI controls
  book: '<path d="M4 4h6a2 2 0 0 1 2 2v14a2 2 0 0 0-2-2H4z"/><path d="M20 4h-6a2 2 0 0 0-2 2v14a2 2 0 0 1 2-2h6z"/>',
  help: '<rect x="3" y="3" width="18" height="18"/><path d="M9.5 9.2a2.5 2.5 0 1 1 3.7 2.2c-.8.4-1.2 1-1.2 2v.4"/><path d="M12 17h.01" stroke-width="2.4"/>',
  volumeOn: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M18.8 5.8a9 9 0 0 1 0 12.4"/>',
  volumeOff: '<path d="M11 5L6 9H3v6h3l5 4z"/><path d="M16 9l5 6M21 9l-5 6"/>',
  music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
  musicOff: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/><path d="M3 3l18 18"/>',
  film: '<rect x="3" y="5" width="18" height="14"/><path d="M7 5v14M17 5v14M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  link: '<path d="M10 14l4-4"/><path d="M8.5 16.5L6.8 18.2a3.2 3.2 0 0 1-4.5-4.5L4 12"/><path d="M15.5 7.5l1.7-1.7a3.2 3.2 0 0 1 4.5 4.5L20 12"/>',
  swords: '<path d="M4 20l5-5M15 9l5-5M14 4h6v6M4 14l6 6M9 9L4 4h5v1"/><path d="M20 20l-6-6"/>',
  clash: '<path d="M4 20L18 6M14 6h4v4"/><path d="M20 20L6 6M6 10V6h4"/>',
  user: '<rect x="8.5" y="4" width="7" height="7"/><path d="M4.5 20v-2.5L7.5 14h9l3 3.5V20"/>',
  users: '<rect x="5.5" y="5" width="5.5" height="5.5"/><path d="M2.5 19v-2L5 14h6l2.5 3v2"/><rect x="14" y="6" width="4.5" height="4.5"/><path d="M14.5 14h4l3 3v2"/>',
  userX: '<rect x="4.5" y="4.5" width="6.5" height="6.5"/><path d="M2 20v-2.5L5 14h6l2.5 3v3"/><path d="M16.5 9.5l5 5M21.5 9.5l-5 5"/>',
  globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18"/><path d="M12 3c2.8 2.8 4 6 4 9s-1.2 6.2-4 9c-2.8-2.8-4-6-4-9s1.2-6.2 4-9z"/>',
  lock: '<rect x="5" y="11" width="14" height="10"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.8 9.8 0 0 1 12 6c5.2 0 9.4 4.2 10 6-.3.9-1.1 2.2-2.4 3.4M6.6 8.3C4.5 9.8 3.2 11.4 2 12c.6 1.8 4.8 6 10 6 1.2 0 2.4-.2 3.5-.6"/>',

  // Categories (8 stats, clear silhouettes at small sizes)
  str: '<path d="M5 19l9-9"/><path d="M11 4l9 9-2.8 2.8-9-9z"/><path d="M3.5 16.5l4 4"/>',
  spd: '<polygon points="13,2 4,13 11,13 10,22 20,10 13,10"/>',
  agi: '<path d="M3 8h11l3-3M3 12h15l2 2M3 16h9l3 3"/>',
  abl: '<polygon points="12,2 14.8,9.2 22,12 14.8,14.8 12,22 9.2,14.8 2,12 9.2,9.2"/>',
  iq: '<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.6 10.8c.7.6 1.1 1.3 1.1 2.2h5c0-.9.4-1.6 1.1-2.2A6 6 0 0 0 12 3z"/>',
  sta: '<path d="M12 3L4 6.5V12c0 5 3.6 7.8 8 9 4.4-1.2 8-4 8-9V6.5z"/><path d="M12 8v8M8 12h8"/>',
  lck: '<rect x="4" y="4" width="16" height="16"/><rect x="7.5" y="7.5" width="2.3" height="2.3" fill="currentColor" stroke="none"/><rect x="14.2" y="7.5" width="2.3" height="2.3" fill="currentColor" stroke="none"/><rect x="10.85" y="10.85" width="2.3" height="2.3" fill="currentColor" stroke="none"/><rect x="7.5" y="14.2" width="2.3" height="2.3" fill="currentColor" stroke="none"/><rect x="14.2" y="14.2" width="2.3" height="2.3" fill="currentColor" stroke="none"/>',
  wil: '<path d="M12 2l3 6 4 1-1.5 5.5C16.5 18.5 14.6 21 12 22c-2.6-1-4.5-3.5-5.5-7.5L5 9l4-1 3-6z"/><path d="M12 9l1.8 4.2L12 17l-1.8-3.8L12 9z" fill="currentColor" stroke="none"/>',

  // Reactions & battle badges
  fire: '<path d="M12 2l3 5.5 3.5 1.5c1 4-1.5 11-6.5 13-5-2-7.5-9-6.5-13L9 7.5z"/><path d="M12 13l1.8 3.2c-.3 1.2-1 2.2-1.8 2.8-.8-.6-1.5-1.6-1.8-2.8z"/>',
  shock: '<polygon points="12,2.5 21.5,12 12,21.5 2.5,12"/><path d="M12 7.5v5.5M12 16v.2" stroke-width="2.4"/>',
  skull: '<path d="M6 17V9l3-4h6l3 4v8h-2.5v3h-7v-3z"/><rect x="8.5" y="10.5" width="2.4" height="2.4" fill="currentColor" stroke="none"/><rect x="13.1" y="10.5" width="2.4" height="2.4" fill="currentColor" stroke="none"/><path d="M10.5 17v3M13.5 17v3"/>',
  crown: '<path d="M3 17L5 7l4.5 4L12 5l2.5 6L19 7l2 10z"/><path d="M3 20h18"/>',
  bolt: '<polygon points="13,2 4,13 11,13 10,22 20,10 13,10"/>',
  shield: '<path d="M12 3L4 6.5V12c0 5 3.6 7.8 8 9 4.4-1.2 8-4 8-9V6.5z"/>',
  heal: '<path d="M12 5v14M5 12h14" stroke-width="2.4"/>',
  alert: '<polygon points="12,3 22,20 2,20"/><path d="M12 9.5v4.5M12 17v.2" stroke-width="2.3"/>',
  burst: '<polygon points="12,2 14.5,8.5 21,6.5 16.5,12 21,17.5 14.5,15.5 12,22 9.5,15.5 3,17.5 7.5,12 3,6.5 9.5,8.5"/>',
  gg: '<text x="12" y="15.5" text-anchor="middle" font-family="Oswald, sans-serif" font-size="11.5" font-weight="700" fill="currentColor" stroke="none" letter-spacing="0.06em">GG</text>'
};

export function iconSvg(name, cls = '') {
  const body = ICON_PATHS[name] || ICON_PATHS.abl;
  const classAttr = cls ? ` class="ui-icon ${cls}"` : ' class="ui-icon"';
  return `<svg${classAttr} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true">${body}</svg>`;
}

export function hydrateIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => {
    const name = el.getAttribute('data-icon');
    el.innerHTML = ICON_PATHS[name] || ICON_PATHS.abl;
    el.setAttribute('viewBox', '0 0 24 24');
    el.setAttribute('fill', 'none');
    el.setAttribute('stroke', 'currentColor');
    el.setAttribute('stroke-width', '1.85');
    el.setAttribute('stroke-linecap', 'square');
    el.setAttribute('stroke-linejoin', 'miter');
    el.setAttribute('aria-hidden', 'true');
    el.classList.add('ui-icon');
  });
  root.querySelectorAll('[data-logo-mark]').forEach((el) => {
    el.innerHTML = LOGO_MARK_SVG;
  });
}

export const CATEGORY_ICON_NAME = {
  str: 'str',
  spd: 'spd',
  agi: 'agi',
  abl: 'abl',
  iq: 'iq',
  sta: 'sta',
  lck: 'lck',
  wil: 'wil'
};

export const REACTION_META = {
  fire: { icon: 'fire', label: 'ОГОНЬ' },
  shock: { icon: 'shock', label: 'ШОК' },
  skull: { icon: 'skull', label: 'ФИНИШ' },
  mind: { icon: 'iq', label: 'РАСЧЁТ' },
  crown: { icon: 'crown', label: 'КОРОЛЬ' },
  bolt: { icon: 'bolt', label: 'МОЛНИЯ' },
  gg: { icon: 'gg', label: 'GG' }
};
