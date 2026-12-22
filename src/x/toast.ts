// Small notifications on x.com, stacked in a corner like a deck that fans out
// under the pointer. Plain DOM in a shadow root, as the selector is, and gone
// from the page with the last one.

import { adopt } from '@/selector/styles';

export interface ToastContent {
  title: string;
  detail?: string;
  tone?: 'danger';
  image?: string | undefined;
  /** Work is under way. */
  busy?: boolean;
  action?: { label: string; run: () => unknown };
  closable?: boolean;
  /** Leaves by itself after this long. */
  ms?: number;
}

export interface Toast {
  update(content: ToastContent): void;
  dismiss(): void;
}

interface Card {
  el: HTMLElement;
  ms?: number | undefined;
  timer?: ReturnType<typeof setTimeout>;
}

const GAP = 8;
const LEAVE_MS = 200;

const CSS = `
:host{all:initial}
*{box-sizing:border-box}
.shelf{position:fixed;right:20px;bottom:20px;width:min(340px,calc(100vw - 40px));color:#111;
  font:13px/1.35 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased;letter-spacing:0}
.card{position:absolute;right:0;bottom:0;width:100%;min-height:58px;display:flex;align-items:center;gap:10px;
  padding:9px 12px;background:#fff;border:1px solid #111;border-radius:8px;transform-origin:bottom center;
  box-shadow:0 0 0 1px rgba(255,255,255,.92),0 8px 28px rgba(0,0,0,.2);
  opacity:calc(1 - var(--i)*.25);transform:translateY(calc(var(--i)*-9px)) scale(calc(1 - var(--i)*.05));
  transition:transform .38s cubic-bezier(.21,1.02,.73,1),opacity .2s}
.card::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:${GAP + 2}px}
.card.back{height:var(--front);overflow:hidden}
.card.back>*{opacity:0}
.card.deep{opacity:0;pointer-events:none}
.card.out{opacity:0;transform:translateY(8px) scale(.97)}
.shelf:hover .card:not(.out){height:auto;overflow:visible;opacity:1;pointer-events:auto;transform:translateY(calc(var(--y)*-1px))}
.shelf:hover .card>*{opacity:1}
.card>*{transition:opacity .2s}
.thumb{flex:none;width:38px;height:38px;border-radius:4px;object-fit:cover;background:#eee}
.text{flex:1;min-width:0}
.title{font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.detail{color:#666;font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.danger .title{color:#c4302b}
.danger .detail{white-space:normal}
button{all:unset;flex:none;cursor:pointer;font-size:12px}
.action{font-weight:500;text-decoration:underline;text-underline-offset:2px}
.close{padding:0 2px;color:#666;font-size:15px;line-height:1}
button:focus-visible{outline:1px solid #111;outline-offset:2px}
.line{position:absolute;left:0;right:0;bottom:-1px;height:2px;overflow:hidden;border-radius:0 0 8px 8px}
.line::after{content:"";display:block;width:40%;height:100%;background:#111;animation:slide 1.3s ease-in-out infinite}
@keyframes slide{from{transform:translateX(-100%)}to{transform:translateX(250%)}}
@media (prefers-reduced-motion:reduce){.card,.card>*{transition:none}.line::after{animation:none;width:100%;opacity:.3}}
`;

let host: HTMLElement | undefined;
let shelf: HTMLElement;
/** Newest first. */
const cards: Card[] = [];

function mount(): void {
  if (host) return;
  host = document.createElement('ponds-toasts');
  host.style.cssText = 'all:initial;position:fixed;z-index:2147483647';
  const root = host.attachShadow({ mode: 'open' });
  adopt(root, CSS);
  shelf = document.createElement('div');
  shelf.className = 'shelf';
  shelf.setAttribute('role', 'status');
  // Whatever is under the pointer shouldn't leave while it's being read.
  shelf.addEventListener('mouseenter', () => cards.forEach((card) => clearTimeout(card.timer)));
  shelf.addEventListener('mouseleave', () => cards.forEach(arm));
  root.append(shelf);
  document.documentElement.append(host);
}

function arm(card: Card): void {
  clearTimeout(card.timer);
  if (card.ms) card.timer = setTimeout(() => remove(card), card.ms);
}

function remove(card: Card): void {
  const index = cards.indexOf(card);
  if (index < 0) return;
  cards.splice(index, 1);
  clearTimeout(card.timer);
  card.el.classList.add('out');
  layout();
  setTimeout(() => {
    card.el.remove();
    if (!cards.length) {
      host?.remove();
      host = undefined;
    }
  }, LEAVE_MS);
}

/** Back cards take the front card's height; `--y` is where each goes when the deck fans out. */
function layout(): void {
  let y = 0;
  shelf.style.setProperty('--front', `${cards[0]?.el.offsetHeight ?? 0}px`);
  cards.forEach(({ el }, i) => {
    el.style.setProperty('--i', String(Math.min(i, 3)));
    el.style.setProperty('--y', String(y));
    el.classList.toggle('back', i > 0);
    el.classList.toggle('deep', i > 2);
    y += el.scrollHeight + 2 + GAP;
  });
}

function render(card: Card, content: ToastContent): void {
  const { title, detail, tone, image, busy, action, closable, ms } = content;
  const parts: HTMLElement[] = [];
  if (image) {
    const thumb = document.createElement('img');
    thumb.className = 'thumb';
    thumb.alt = '';
    thumb.src = image;
    parts.push(thumb);
  }
  const text = document.createElement('div');
  text.className = 'text';
  const heading = document.createElement('div');
  heading.className = 'title';
  heading.textContent = title;
  text.append(heading);
  if (detail) {
    const line = document.createElement('div');
    line.className = 'detail';
    line.textContent = detail;
    if (closable) line.style.whiteSpace = 'normal';
    text.append(line);
  }
  parts.push(text);
  if (action) {
    const button = document.createElement('button');
    button.className = 'action';
    button.textContent = action.label;
    button.addEventListener('click', () => void Promise.resolve().then(action.run).catch(() => {}));
    parts.push(button);
  }
  if (closable) {
    const close = document.createElement('button');
    close.className = 'close';
    close.textContent = '×';
    close.setAttribute('aria-label', 'Dismiss');
    close.addEventListener('click', () => remove(card));
    parts.push(close);
  }
  if (busy) {
    const line = document.createElement('div');
    line.className = 'line';
    parts.push(line);
  }
  card.el.replaceChildren(...parts);
  card.el.classList.toggle('danger', tone === 'danger');
  card.ms = ms;
  arm(card);
  layout();
}

export function showToast(content: ToastContent): Toast {
  mount();
  const el = document.createElement('div');
  el.className = 'card out';
  const card: Card = { el };
  shelf.append(el);
  cards.unshift(card);
  render(card, content);
  // One frame as `out`, so it animates in.
  requestAnimationFrame(() => requestAnimationFrame(() => el.classList.remove('out')));
  return { update: (next) => cards.includes(card) && render(card, next), dismiss: () => remove(card) };
}
