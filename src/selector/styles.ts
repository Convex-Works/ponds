// Selector and confirmation styles live in closed shadow roots. Page-wide
// rules are temporary, removed as soon as the page gets its controls back.

export const BASE_CSS = `
:host{all:initial}
*{box-sizing:border-box}
[hidden]{display:none!important}
.layer{position:fixed;pointer-events:none;color:#111;direction:ltr;
  font:12px/1.35 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased;letter-spacing:normal;text-align:left}
button{all:unset;box-sizing:border-box;cursor:pointer;user-select:none}
button:focus-visible{outline:2px solid currentColor;outline-offset:2px}
@media (prefers-reduced-motion:reduce){
  *,*::before,*::after{animation:none!important;transition:none!important}
}
`;

export const SHADOW_CSS = BASE_CSS + `
.layer{inset:0;overflow:hidden;user-select:none;--ease:cubic-bezier(.2,.8,.2,1);
  --shadow:0 0 0 1px #ffffff38,0 2px 6px #0002,0 8px 24px #0003}
.hl,.box,.tag,.size,.cursor,.readout,.composer,.shortcut{position:fixed;left:0;top:0}
.hl,.box{will-change:transform,width,height}
.hl{border:2px solid #111;box-shadow:0 0 0 1px #fffffff0,inset 0 0 0 1px #fffffff0;
  transition:transform .1s var(--ease),width .1s var(--ease),height .1s var(--ease),border-radius .1s}
.box{border:1px solid white;box-shadow:0 0 0 1px #0009,0 0 0 200vmax #0005}
.picked .box{transition:box-shadow .16s;box-shadow:0 0 0 1px #0009,0 0 0 200vmax #0006}
.tag,.size{background:#181818eb;color:white;border-radius:6px;padding:3px 7px;
  font-size:11px;line-height:15px;white-space:nowrap;max-width:90vw;overflow:hidden;
  text-overflow:ellipsis;box-shadow:0 0 0 1px #fff3,0 1px 5px #0002}
.size{font:500 11px/14px ui-monospace,SFMono-Regular,monospace;white-space:pre}
.readout{white-space:pre;font:600 11px/12px -apple-system,BlinkMacSystemFont,system-ui,sans-serif;
  font-variant-numeric:tabular-nums;color:#151515;text-shadow:0 0 2px #fff,0 0 4px #fffc}
.cursor{width:15px;height:15px;margin:-7px;border:1.5px solid #14141499;
  background:#18181817;border-radius:50%;filter:drop-shadow(0 0 1px #fff)}
.cursor::before,.cursor::after{content:'';position:absolute;top:50%;left:50%;width:27px;height:1.5px;
  background:#141414c9;transform:translate(-50%,-50%)}
.cursor::after{transform:translate(-50%,-50%) rotate(90deg)}
.bar,.actions,.shortcut button{display:flex;align-items:center;background:#171717f7;color:white;
  border-radius:999px;white-space:nowrap;box-shadow:var(--shadow);animation:rise .24s var(--ease)}
.bar{position:fixed;left:50%;bottom:22px;transform:translateX(-50%);gap:7px;padding:9px 16px;
  max-width:calc(100vw - 16px);transition:opacity .14s;flex-wrap:wrap;justify-content:center}
.bar.away:not(.rec){opacity:0}
.bar b{font-weight:550}
.bar span{color:#d1d1d1}
kbd{font:500 11px/17px system-ui,sans-serif;border:1px solid #ffffff36;border-radius:5px;padding:0 5px}
.bar kbd{margin-left:7px}
.composer{display:grid;justify-items:end;gap:8px;max-width:calc(100vw - 16px)}
.actions{padding:4px;gap:3px;pointer-events:auto;cursor:default;transform-origin:80% 0}
.actions button,.shortcut button,.rec button{display:flex;align-items:center;gap:7px;height:33px;
  padding:0 13px;border-radius:999px;font-size:13px;font-weight:550;transition:background .15s,scale .14s var(--ease)}
.actions button:hover,.rec button:hover,.shortcut button:hover{background:#353535}
.actions button:active,.rec button:active,.shortcut button:active{scale:.95}
.actions button:first-child::before,.shortcut .record::before,.rec b::before{content:'';width:8px;height:8px;border-radius:50%;background:currentColor}
.actions .primary{background:white;color:#111}
.actions .primary:hover{background:#ededed}
.actions .primary:focus-visible{outline-color:white}
.actions kbd{border:0;opacity:.62;padding:0 0 0 3px;font-size:12px;line-height:1}
.actions .primary::before,.shortcut button:not(.record)::before{content:'';width:15px;height:15px;background:currentColor;
  mask:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Cpath d='M4 2h8v12l-4-3-4 3z' fill='none' stroke='black' stroke-width='1.5' stroke-linejoin='round'/%3E%3C/svg%3E") center/contain no-repeat}
.shortcut{pointer-events:auto;cursor:default;padding-bottom:7px}
.shortcut button{font-size:12px;height:32px}
.err{background:white;color:#b42318;border-radius:10px;padding:9px 12px;width:max-content;
  max-width:min(310px,100vw - 16px);box-shadow:var(--shadow);animation:rise .2s var(--ease)}
.bar.rec{left:0;top:0;bottom:auto;pointer-events:auto;cursor:auto;font-variant-numeric:tabular-nums;padding:4px 14px}
.rec b{display:flex;align-items:center;gap:7px}
.rec button{padding:0 8px}
@media(max-width:280px){.actions kbd{display:none}.actions button{padding:0 9px}}
@keyframes rise{from{opacity:0;translate:0 5px;scale:.96}}
`;

export const PAGE_CSS = 'iframe,embed,object{pointer-events:none!important}';
export const BACKDROP_CSS = 'ponds-selector::backdrop,ponds-note::backdrop{display:none!important}';

export const HOST_STYLE = [
  'all:initial',
  'display:block',
  'position:fixed',
  'inset:0',
  'width:100vw',
  'height:100vh',
  'max-width:none',
  'max-height:none',
  'margin:0',
  'padding:0',
  'border:0',
  'background:transparent',
  'overflow:visible',
  'pointer-events:none',
  'z-index:2147483647',
  'color-scheme:light',
]
  .map((rule) => `${rule}!important`)
  .join(';');

/** Constructed sheets aren't subject to the page's CSP `style-src`; a <style> is the fallback. */
export function adopt(root: ShadowRoot, css: string) {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    root.adoptedStyleSheets = [sheet];
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    root.append(style);
  }
}

/** Adds a stylesheet to the page. Returns a function that removes it. */
export function adoptPage(css: string): () => void {
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    return () => {
      document.adoptedStyleSheets = document.adoptedStyleSheets.filter((s) => s !== sheet);
    };
  } catch {
    const style = document.createElement('style');
    style.textContent = css;
    (document.head ?? document.documentElement).append(style);
    return () => style.remove();
  }
}
