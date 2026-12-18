// Tiny DOM helpers. Text always goes in as text nodes, so song titles can never inject markup.
export function h(tag, props = {}, ...children) {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name || 'div');
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k in el && k !== 'list' && k !== 'role') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat(3).filter((c) => c != null && c !== false));
  return el;
}

const ICONS = {
  back: 'M15 5l-7 7 7 7', pause: 'M8 5v14M16 5v14', play: 'M7 4.5v15l12-7.5z', close: 'M6 6l12 12M18 6L6 18', plus: 'M12 5v14M5 12h14',
  journey: 'M5 19c0-6 14-4 14-10a3 3 0 0 0-3-3M5 19a2 2 0 1 0 0 .01M13 6a2 2 0 1 0 0 .01', songs: 'M9 18V6l11-2v12M9 18a3 2.4 0 1 1-6 0 3 2.4 0 0 1 6 0zM20 16a3 2.4 0 1 1-6 0 3 2.4 0 0 1 6 0z',
  progress: 'M5 20v-7M12 20V5M19 20v-11', settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 7m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0M9 17m-2 0a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  lock: 'M6 11h12v9H6zM8.500 11V8a3.500 3.500 0 0 1 7 0v3', file: 'M7 3h7l5 5v13H7zM14 3v5h5', trash: 'M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13', chevron: 'M9 5l7 7-7 7',
};
export function icon(name, size = 22) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  for (const [k, v] of Object.entries({ viewBox: '0 0 24 24', width: size, height: size, fill: name === 'play' ? 'currentColor' : 'none', stroke: 'currentColor', 'stroke-width': 2, 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(k, v);
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

export const stars = (n, max = 5) => h('span.stars', { role: 'img', 'aria-label': `${n} of ${max} stars` }, Array.from({ length: max }, (_, i) => h(i < n ? 'i.on' : 'i', {}, '★')));

/** A row of choices: options are [value, label]. */
export function segmented(label, options, value, onchange) {
  const row = h('div.segmented', { role: 'radiogroup', 'aria-label': label });
  for (const [v, text] of options) {
    row.append(h('button', {
      type: 'button', role: 'radio', 'aria-checked': String(v === value), onclick: (e) => {
        for (const b of row.children) b.setAttribute('aria-checked', String(b === e.currentTarget));
        onchange(v);
      },
    }, text));
  }
  return row;
}
export function toggle(label, detail, value, onchange) {
  const input = h('input', { type: 'checkbox', checked: value, onchange: () => onchange(input.checked) });
  return h('label.row', {}, h('span.grow', {}, label, detail && h('small', {}, detail)), input, h('span.switch'));
}
export function slider(label, { min, max, step, value, format }, onchange) {
  const out = h('output', {}, format(value));
  const input = h('input', { type: 'range', min, max, step, value, 'aria-label': label, oninput: () => { out.textContent = format(+input.value); onchange(+input.value); } });
  return h('div.row.slider', {}, h('span.grow', {}, label), out, input);
}

let toastTimer;
export function toast(text, action) {
  document.querySelector('.toast')?.remove();
  const el = h('div.toast', { role: 'status' }, text, action && h('button', { onclick: () => { el.remove(); action.run(); } }, action.label));
  document.body.append(el);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.remove(), action ? 15000 : 3500);
}

/** A panel that slides up from the bottom. Returns a function that closes it. */
export function sheet(title, ...content) {
  const close = () => { wrap.remove(); previous?.focus?.(); };
  const previous = document.activeElement;
  const panel = h('section.sheet', { role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabIndex: -1 },
    h('header', {}, h('h2', {}, title), h('button.icon', { 'aria-label': 'Close', onclick: close }, icon('close'))), ...content);
  const wrap = h('div.backdrop', { onclick: (e) => e.target === wrap && close(), onkeydown: (e) => e.key === 'Escape' && close() }, panel);
  document.body.append(wrap);
  panel.focus();
  return close;
}

export const clockText = (seconds) => `${Math.floor(Math.round(seconds) / 60)}:${String(Math.round(seconds) % 60).padStart(2, '0')}`;
