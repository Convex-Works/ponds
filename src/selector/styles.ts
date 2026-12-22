// The selector's styles, inside its shadow root. Quiet and monochrome, after
// Are.na: near-black lines with a white halo so they show on any background.

const INK = '#111';
const HALO = 'rgba(255,255,255,.92)';
const DIM = 'rgba(0,0,0,.32)';

export const SHADOW_CSS = `
:host{all:initial}
*{box-sizing:border-box}
.layer{position:fixed;inset:0;pointer-events:none;overflow:hidden;color:${INK};
  font:12px/1.35 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;
  -webkit-font-smoothing:antialiased;letter-spacing:0}
[hidden]{display:none!important}
.hl,.box{position:fixed;left:0;top:0;will-change:transform,width,height}
.hl{border:2px solid ${INK};box-shadow:0 0 0 1px ${HALO},inset 0 0 0 1px ${HALO}}
.box{border:1px solid #fff;box-shadow:0 0 0 1px ${INK},0 0 0 200vmax ${DIM}}
.tag,.size{position:fixed;left:0;top:0;background:${INK};color:#fff;padding:2px 6px;border-radius:3px;
  font-size:11px;line-height:16px;white-space:nowrap;max-width:min(360px,90vw);overflow:hidden;
  text-overflow:ellipsis;box-shadow:0 0 0 1px ${HALO}}
.size{font-variant-numeric:tabular-nums}
.bar{position:fixed;left:50%;bottom:16px;transform:translateX(-50%);display:flex;align-items:center;gap:12px;
  background:${INK};color:#fff;border-radius:999px;padding:7px 14px;font-size:12px;white-space:nowrap;
  box-shadow:0 0 0 1px ${HALO},0 4px 18px rgba(0,0,0,.18);transition:opacity .12s}
.bar.away{opacity:0}
.bar.toast{pointer-events:auto;cursor:auto}
.bar b{font-weight:500}
.bar span{opacity:.6}
.bar button{all:unset;cursor:pointer;pointer-events:auto;text-decoration:underline;text-underline-offset:2px}
.bar button:focus-visible{outline:1px solid #fff;outline-offset:2px}
.composer{position:fixed;left:0;top:0;width:300px;pointer-events:auto;cursor:auto;background:#fff;color:${INK};
  border:1px solid ${INK};border-radius:6px;padding:10px 12px 8px;
  box-shadow:0 0 0 1px ${HALO},0 8px 28px rgba(0,0,0,.2)}
textarea{all:unset;display:block;width:100%;min-height:20px;max-height:140px;overflow-y:auto;cursor:text;
  font:13px/1.5 system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;color:${INK};
  white-space:pre-wrap;overflow-wrap:anywhere}
textarea::placeholder{color:#8a8a8a}
.meta{display:flex;justify-content:space-between;gap:10px;margin-top:8px;padding-top:6px;
  border-top:1px solid #e6e6e6;color:#777;font-size:11px;line-height:15px}
.meta .what{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0}
.meta .keys{white-space:nowrap;flex:none}
.err{margin-top:6px;color:#b42318;font-size:11px;line-height:15px}
.act{display:flex;align-items:center;gap:8px;margin-top:6px;color:#777;font-size:11px;line-height:15px}
.act button{all:unset;cursor:pointer;color:${INK};font-weight:500;text-decoration:underline;text-underline-offset:2px}
.act button:focus-visible{outline:1px solid ${INK};outline-offset:2px}
.act .len{margin-left:auto;font-variant-numeric:tabular-nums}
.warn{margin-top:6px;color:#777;font-size:11px;line-height:15px}
.bar.rec{left:0;top:0;bottom:auto;pointer-events:auto;cursor:auto;font-variant-numeric:tabular-nums}
.bar.fail{background:#fff;color:#b42318;box-shadow:0 0 0 1px #b42318,0 4px 18px rgba(0,0,0,.18)}
`;

/**
 * Applied to the page while selecting: a crosshair, and frames turned off for
 * pointer events so clicks over an embed don't go through to it.
 */
export const PAGE_CSS = `
html,html *{cursor:crosshair!important}
iframe,embed,object{pointer-events:none!important}
`;

/** The host can be a top-layer popover; pages that style `::backdrop` must not dim through it. */
export const BACKDROP_CSS = 'ponds-selector::backdrop{display:none!important}';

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
