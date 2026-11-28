// styles/index.css: the colour tokens (light and dark), the type, and the classes every view uses.

export default `
:root{--paper:#fffaf5;--ink:#121111;--vermilion:#ff2f00;--card:#fff;--fg:var(--ink);--bg:var(--paper);--muted:#f2efeb;--muted-fg:rgb(18 17 17/.62);
--accent:#f2efeb;--border:rgb(18 17 17/.08);--secondary:var(--ink);--secondary-fg:var(--paper);--success:#3f8c1c;--destructive:#e73827;--warning:#e8650f;
--shadow-gloss:inset 0 2px 1px rgb(255 255 255/.5),inset 0 .6px .6px -1.25px rgb(255 255 255/.72),inset 0 2.3px 2.3px -2.5px rgb(255 255 255/.64),0 10px 20px -10px rgb(255 47 0/.55);
--shadow-gloss-ink:inset 0 1px 0 rgb(255 255 255/.18),inset 0 .6px .6px -1.25px rgb(255 255 255/.4),0 10px 20px -12px rgb(18 17 17/.5);
--shadow-card:0 1px 2px rgb(18 17 17/.04),0 12px 32px -12px rgb(18 17 17/.12);
--shadow-float:0 2px 4px rgb(18 17 17/.04),0 24px 48px -16px rgb(18 17 17/.18);
--skeleton-hl:rgb(255 255 255/.64);--sans:'Figtree',system-ui,sans-serif;--mono:'Geist Mono',ui-monospace,monospace;color-scheme:light}
:root.dark{--vermilion:#ff4419;--card:#171616;--fg:var(--paper);--bg:#0f0e0e;--muted:#211f1e;--muted-fg:rgb(255 250 245/.6);--accent:#262423;
--border:rgb(255 255 255/.08);--secondary:var(--paper);--secondary-fg:var(--ink);--success:#6fd23f;--destructive:#ff6a4d;--warning:#fda24a;
--shadow-gloss-ink:inset 0 2px 1px rgb(255 255 255/.9),inset 0 .6px .6px -1.25px rgb(255 255 255/1),0 10px 20px -12px rgb(0 0 0/.6);
--shadow-card:0 1px 0 rgb(255 255 255/.04) inset,0 12px 32px -12px rgb(0 0 0/.6);
--shadow-float:0 1px 0 rgb(255 255 255/.05) inset,0 24px 48px -16px rgb(0 0 0/.7);--skeleton-hl:rgb(255 255 255/.04);color-scheme:dark}
*{box-sizing:border-box;margin:0}
html,body{background:transparent}
body{font:16px/1.5 var(--sans);color:var(--fg);-webkit-font-smoothing:antialiased;container-type:inline-size}
button{font:inherit;color:inherit;background:none;border:0;cursor:pointer;padding:0;text-align:inherit}
img{display:block}
svg{flex:none}
.label-mono{font:400 .6875rem/1.2 var(--mono);letter-spacing:.08em;text-transform:uppercase;color:var(--muted-fg)}
.text-amount{font-family:var(--mono);font-weight:500;letter-spacing:-.03em;font-variant-numeric:tabular-nums}
.muted{color:var(--muted-fg)}.mono{font-family:var(--mono)}
`
