// tracker.tsx and step-timeline.tsx: the candy nodes, the green line filling down, the wallet's prompt.

export default `
/* tracker.tsx + step-timeline.tsx: candy nodes, the green line filling down, each step's chain and transaction */
.tstate{flex:none;display:grid;place-items:center;width:2.5rem;height:2.5rem;border-radius:.875rem;font-size:20px}
.tstate.live{background:var(--muted);color:var(--vermilion)}
.tstate.ok{background:color-mix(in srgb,var(--success) 14%,transparent);color:var(--success)}
.tstate.bad{background:color-mix(in srgb,var(--destructive) 12%,transparent);color:var(--destructive)}
.ask{display:flex;align-items:center;gap:.625rem;margin:0 .25rem .75rem;border-radius:1rem;background:color-mix(in srgb,var(--vermilion) 9%,var(--muted));padding:.75rem .875rem;font-size:.875rem;font-weight:500}
.ask svg{color:var(--vermilion);font-size:18px}
.ask.bad{background:color-mix(in srgb,var(--destructive) 10%,transparent);color:var(--destructive);justify-content:space-between;font-weight:400;padding:.5rem .5rem .5rem .875rem}
.ask.bad .btn{flex:none}.ask-btns{display:flex;flex:none;gap:.375rem}
.stack{display:flex;flex-direction:column;gap:.625rem;margin:0 .25rem .75rem}
.timeline{list-style:none;padding:.5rem .5rem .25rem;margin:0}
.tl{position:relative;display:flex;gap:1rem;padding-bottom:1.5rem}.tl:last-child{padding-bottom:0}
.tl .line{position:absolute;top:2.25rem;bottom:.25rem;left:17px;width:2px;overflow:hidden;border-radius:999px;background:var(--border)}
.tl .line i{display:block;width:100%;height:0;background:var(--success);transition:height .6s cubic-bezier(.22,1,.36,1)}
.tl[data-state=done] .line i{height:100%}
.node{position:relative;z-index:1;flex:none;width:2.25rem;height:2.25rem}
.node>b{position:relative;z-index:1;display:flex;width:2.25rem;height:2.25rem;align-items:center;justify-content:center;border-radius:11px;font-size:.875rem;font-weight:400}
.tl[data-state=done] .node>b{background-image:linear-gradient(225deg,#50b224,#3f8c1c);color:#fff;box-shadow:var(--shadow-gloss)}
.tl[data-state=active] .node>b{background-image:linear-gradient(225deg,#ff5a2a,var(--vermilion));color:#fff;box-shadow:var(--shadow-gloss)}
.tl[data-state=pending] .node>b{background:var(--muted);color:var(--muted-fg);box-shadow:0 0 0 1px var(--border)}
.tl[data-state=failed] .node>b{background-image:linear-gradient(225deg,#f85032,#e73827);color:#fff;box-shadow:var(--shadow-gloss)}
.tl[data-state=active] .node::after{content:'';position:absolute;inset:0;border-radius:11px;background:var(--vermilion);opacity:.3;animation:ping 1s cubic-bezier(0,0,.2,1) infinite}
.node .tchain{position:absolute;z-index:2;right:-6px;bottom:-6px;width:16px;height:16px;border-radius:50%;box-shadow:0 0 0 2px var(--card)}
.tl .tt{min-width:0;flex:1;padding-top:.25rem}
.tl .t1row{display:flex;align-items:baseline;gap:.75rem}
.tl .t1{font-weight:500}.tl[data-state=pending] .t1{color:var(--muted-fg)}
.tl .at{margin-left:auto;flex:none;font:400 .75rem var(--mono);color:var(--muted-fg)}
.tl .t2{margin-top:.125rem;font-size:.875rem;color:var(--muted-fg)}
.tl .tx{margin-top:.25rem;display:inline-flex;align-items:center;gap:.25rem;font-weight:500;font-size:.875rem;color:var(--vermilion)}.tl .tx:hover{text-decoration:underline}
.safety{display:flex;gap:.5rem;margin:.75rem .25rem 0;border-radius:1rem;background:var(--muted);padding:.75rem;font-size:.75rem;line-height:1.6;color:var(--muted-fg)}
.safety svg{margin-top:.15rem}
.tstate.off{background:var(--muted);color:var(--muted-fg)}
.cancel{display:flex;justify-content:center;padding:.75rem .5rem 0}
.cancel .link{color:var(--muted-fg)}.cancel .link:hover{color:var(--destructive)}
.cancel.confirm{flex-wrap:wrap;align-items:center;gap:.5rem .75rem;margin:.75rem .25rem 0;border-radius:1rem;background:color-mix(in srgb,var(--destructive) 8%,var(--muted));padding:.625rem .625rem .625rem .875rem;font-size:.875rem}
.cancel.confirm>span:first-child{flex:1;min-width:12rem}.cancel-btns{display:flex;gap:.375rem}
.foot{display:flex;flex-direction:column;align-items:center;gap:.5rem;margin-top:1rem;border-top:1px solid var(--border);padding:.875rem .5rem .25rem;text-align:center}
.foot p{font-size:.75rem;color:var(--muted-fg)}

/* live-progress.tsx: who has the swap now, the one number that moves, the blocks and the bridge's own estimate */
.now{display:flex;flex-direction:column;gap:.875rem;margin:0 .25rem .75rem;border:1px solid var(--border);border-radius:1.6rem;padding:1rem}
.nowhead{display:flex;align-items:center;justify-content:space-between;gap:.75rem}
.nowhead .label-mono{display:flex;align-items:center;gap:.5rem}.nowhead img{width:16px;height:16px;border-radius:50%}
.pulse{position:relative;display:flex;width:8px;height:8px}
.pulse::before{content:'';position:absolute;inset:0;border-radius:50%;background:var(--vermilion);opacity:.6;animation:ping 1s cubic-bezier(0,0,.2,1) infinite}
.pulse i{position:relative;width:8px;height:8px;border-radius:50%;background:var(--vermilion)}
.nowrow{display:flex;flex-wrap:wrap;align-items:flex-end;justify-content:space-between;gap:.75rem 1.25rem}
.nowtext{flex:1 1 11rem;min-width:0}.nowtitle{font-weight:500;font-size:1.0625rem;line-height:1.35}
.nownote{margin-top:.25rem;font-size:.875rem;color:var(--muted-fg)}
.nowfig{flex:none}.nowbig{font:400 2.25rem/1 var(--mono);font-variant-numeric:tabular-nums;letter-spacing:-.02em}
.nowbig.over{color:var(--warning)}.nowfig .label-mono{margin-top:.375rem}
.pipe{display:grid;gap:.5rem;list-style:none;padding:0}
.pipe li{display:flex;min-width:0;flex-direction:column;gap:.375rem}.pipe .label-mono{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pipe .seg{position:relative;display:block;height:.5rem;overflow:hidden;border-radius:999px;background:var(--muted)}
.pipe [data-state=done] .seg{background-image:linear-gradient(225deg,#50b224,#3f8c1c)}
.pipe [data-state=active] .seg::after{content:'';position:absolute;inset:0;width:40%;border-radius:999px;background:var(--vermilion);animation:sweep 1.4s cubic-bezier(.65,0,.35,1) infinite}
.pipe [data-state=active] .seg:has(i)::after{display:none}
.pipe .seg i,.bar i{display:block;height:100%;border-radius:999px;background:var(--vermilion);transition:width 1s linear}
.bar{height:.5rem;overflow:hidden;border-radius:999px;background:var(--muted)}
.refund{font-size:.75rem;color:var(--muted-fg)}
@keyframes sweep{0%{transform:translateX(-100%)}100%{transform:translateX(250%)}}
@media (prefers-reduced-motion:reduce){.pulse::before,.pipe [data-state=active] .seg::after{animation:none}}
.stack.explorer{margin-top:.75rem}
`
