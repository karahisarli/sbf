// Small DOM helper. All text goes in through textContent, never as HTML.
export const el = (tag, props = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v === true) e.setAttribute(k, ''); else if (v !== false && v != null) e.setAttribute(k, v); } e.append(...kids.flat(3).filter(x => x != null && x !== false)); return e; };
export const svg = (html, props = {}) => { const e = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); for (const [k, v] of Object.entries(props)) e.setAttribute(k, v); e.innerHTML = html; return e; }; // only for our own fixed drawings
/** replaceChildren that leaves out empty parts. */
export const fill = (e, ...kids) => e.replaceChildren(...kids.flat(3).filter(x => x != null && x !== false));
