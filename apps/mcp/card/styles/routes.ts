// route-list.tsx and status-pill.tsx: the route rows, their candy pills, the pending and unavailable rows.

import { REFRESH_MS } from '../config'

export default `
/* routes: route-list.tsx */
.routes{display:flex;flex-direction:column;gap:.5rem;padding:.75rem .25rem 0}
.rhead{display:flex;align-items:center;justify-content:space-between;padding:0 .5rem}
.rhead .l{display:flex;align-items:baseline;gap:.5rem}
.rhead .how{font-size:.75rem;white-space:nowrap;color:var(--muted-fg);text-decoration:underline;text-decoration-color:var(--border);text-underline-offset:4px}
.rhead .how:hover{color:var(--fg)}
.ring{display:flex;align-items:center;gap:.375rem;font:400 .75rem var(--mono);color:var(--muted-fg)}
.ring svg{width:14px;height:14px;transform:rotate(-90deg)}
.ring .track{stroke:color-mix(in srgb,var(--fg) 10%,transparent)}
.ring .left{stroke:var(--vermilion);stroke-dasharray:37.7;stroke-dashoffset:0;animation:drain ${REFRESH_MS}ms linear forwards}
@keyframes drain{to{stroke-dashoffset:37.7}}
.rlist{display:flex;flex-direction:column}
.route{position:relative;display:flex;align-items:center;gap:.75rem;width:100%;border-radius:1.25rem;padding:.75rem .875rem;transition:background-color .25s,box-shadow .25s,opacity .2s}
.route[aria-pressed=true]{background:var(--muted);box-shadow:inset 0 0 0 1.5px var(--fg)}
.route:not([aria-pressed=true]):hover{background:color-mix(in srgb,var(--muted) 55%,transparent)}
.rlist.updating .route{opacity:.6}
.rlogo{position:relative;flex:none;width:34px;height:34px}
.rlogo .p{width:34px;height:34px;border-radius:50%}
.rlogo .c{position:absolute;right:-4px;bottom:-4px;width:16px;height:16px;border-radius:50%;box-shadow:0 0 0 2px var(--card)}
.rtext{min-width:0;flex:1}
.rname{display:flex;flex-wrap:wrap;align-items:center;gap:.375rem}
.rname .nm{display:flex;align-items:center;gap:.375rem;font-weight:500;white-space:nowrap}
.rmeta{display:flex;flex-wrap:wrap;align-items:center;gap:.125rem .75rem;margin-top:.25rem;font-size:.75rem;color:var(--muted-fg)}
.rmeta span{display:flex;align-items:center;gap:.25rem;white-space:nowrap}
.rout{flex:none;text-align:right}
.rout .n{display:block;font:400 1.0625rem var(--mono)}
.rout .u{display:block;font-size:.75rem;color:var(--muted-fg)}
.pill{display:inline-flex;flex:none;align-items:center;gap:.375rem;white-space:nowrap;border-radius:999px;height:1.5rem;padding:0 .625rem;font-weight:500;font-size:.75rem;color:#fff;box-shadow:var(--shadow-gloss)}
.pill.vermilion{background-image:linear-gradient(225deg,#ff5a2a,var(--vermilion))}
.pill.ink{background-image:linear-gradient(225deg,#3a3634,#121111)}
.pill.warning{background-image:linear-gradient(225deg,#fdc830,#f37335)}
.pill.small{height:1.25rem;padding:0 .5rem;font-size:.6875rem}
/* the Best return beam: border-beam, two laps then rest */
@property --a{syntax:'<angle>';inherits:false;initial-value:0deg}
.route.best::after{content:'';position:absolute;inset:0;border-radius:inherit;padding:1.5px;pointer-events:none;
background:conic-gradient(from var(--a),transparent 0 78%,#ff2f00 88%,#fdc830 96%,transparent 100%);
-webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;
animation:beam 3.5s linear 2 forwards;opacity:0}
@keyframes beam{0%{--a:0deg;opacity:1}99%{opacity:1}100%{--a:360deg;opacity:0}}
.asking{display:flex;align-items:center;gap:.75rem;border:1px solid var(--border);border-radius:1.25rem;padding:.75rem .875rem}
.asking .rlogo .p{opacity:.6}
.asking .txt{flex:1;display:flex;flex-direction:column;gap:.375rem;font-size:.875rem;color:var(--muted-fg)}
.off{display:flex;align-items:center;gap:.75rem;border:1px dashed var(--border);border-radius:1.25rem;padding:.625rem .875rem}
.off img{width:26px;height:26px;border-radius:50%;opacity:.5;filter:grayscale(1)}
.off .t{min-width:0;flex:1}.off .t>span:first-child{display:flex;align-items:center;gap:.5rem;font-size:.875rem;white-space:nowrap}
.off .nm{font-weight:500;color:var(--muted-fg)}.off .msg{display:block;font-size:.75rem;line-height:1.35;color:var(--muted-fg)}
/* the least a route takes, one tap to fill in; beside the name, or under it where both don't fit */
.off.least{flex-wrap:wrap}.off.least .t{min-width:max-content}
.use{flex:none;border-radius:999px;background:var(--muted);padding:.375rem .75rem;font:400 .75rem var(--mono);white-space:nowrap;transition:background-color .2s}.use:hover{background:var(--accent)}
.sk{display:block;border-radius:4px;background:linear-gradient(120deg,transparent 40%,var(--skeleton-hl),transparent 60%) var(--muted) 0 0/200% 100%;animation:sk 2s linear infinite}
.panel .sk{background-color:color-mix(in srgb,var(--fg) 6%,var(--muted))}
@keyframes sk{to{background-position:-200% 0}}
`
