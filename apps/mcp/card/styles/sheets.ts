// token-picker.tsx: a sheet's header and the coin list.

export default `
/* sheets: token-picker.tsx, review-dialog.tsx and bch-connect-dialog.tsx, inside the card */
.shead{display:flex;align-items:center;gap:.625rem;padding:.25rem .375rem .75rem}
.shead .sub{font-size:.875rem;color:var(--muted-fg);margin-top:.125rem}
.back{flex:none;align-self:flex-start;width:2rem;height:2rem;border-radius:999px;display:grid;place-items:center;background:var(--muted);font-size:18px}.back:hover{background:var(--accent)}
.title{font-weight:500;font-size:1.25rem;letter-spacing:-.03em;line-height:1.3}
/* a coin row: coin-rows.tsx */
.opt{display:flex;width:100%;align-items:center;gap:.75rem;border-radius:1rem;padding:.625rem .75rem;transition:background-color .2s}
.opt:hover,.opt[aria-current=true]{background:var(--muted)}
.opt .t{min-width:0;flex:1}.opt .s{display:flex;align-items:center;gap:.375rem;font-weight:500}.opt .s svg{color:var(--vermilion)}
.opt .d{display:block;font-size:.875rem;color:var(--muted-fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.opt .held{flex:none;text-align:right}.opt .held b{display:block;font:400 .875rem/1.35 var(--mono)}
.opt .held span{display:block;font:400 .75rem/1.35 var(--mono);color:var(--muted-fg)}
/* a coin on several networks: their marks, and a button for each inside its fold */
.marks{display:flex;align-items:center;gap:.25rem;font-size:.75rem;color:var(--muted-fg);transition:opacity .2s}
[aria-expanded=true]>.marks{opacity:0}
.chev{display:flex;color:var(--muted-fg)}.chev svg{transition:transform .2s}[aria-expanded=true]>.chev svg{transform:rotate(180deg)}
.fold{display:grid;grid-template-rows:0fr;visibility:hidden;transition:grid-template-rows .32s cubic-bezier(.22,1,.36,1),visibility .32s}
.fold.open{grid-template-rows:1fr;visibility:visible}.fold>div{min-height:0;overflow:hidden}
.nets{display:grid;grid-template-columns:1fr 1fr;gap:.375rem;padding:.25rem .75rem .75rem}.nets.more{padding:.625rem 0 0}
.net-opt{display:flex;min-width:0;min-height:2.75rem;align-items:center;gap:.5rem;border-radius:.75rem;padding:.375rem .625rem;font-size:.875rem;box-shadow:inset 0 0 0 1px var(--border);transition:background-color .2s,box-shadow .2s}
.net-opt:hover{background:var(--muted)}.net-opt[aria-current=true]{background:var(--muted);box-shadow:inset 0 0 0 1.5px var(--fg)}
.net-opt.filled{background:var(--muted);box-shadow:none;font-weight:500}.net-opt.filled:hover{background:var(--accent)}.net-opt.filled[aria-pressed=true]{background:var(--card);box-shadow:inset 0 0 0 1.5px var(--fg)}
.net-opt .nt{display:flex;min-width:0;flex:1;align-items:center;justify-content:space-between;gap:0 .5rem;font-weight:500;white-space:nowrap}
.net-opt .nt .mono{font-weight:400;font-size:.75rem;color:var(--muted-fg)}
.crumbs{display:flex;width:100%;min-height:2.75rem;align-items:center;gap:.5rem;padding:0 .75rem;font-size:.875rem;color:var(--muted-fg)}.crumbs:hover{color:var(--fg)}
.picker{display:flex;flex-direction:column;gap:.75rem;padding:0 .25rem .75rem}
.search{display:flex;height:3rem;align-items:center;gap:.625rem;border-radius:1rem;background:var(--muted);padding:0 1rem;color:var(--muted-fg)}
.search:focus-within{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 45%,transparent)}
.search input{width:100%;min-width:0;border:0;background:transparent;outline:0;font:inherit;font-size:.9375rem;color:var(--fg)}
.search input::placeholder{color:var(--muted-fg)}
/* token-picker.tsx NetworkRow */
.chips{display:flex;align-items:center;justify-content:space-between;gap:.375rem}
.chip-btn{display:grid;flex:none;place-items:center;width:2.5rem;height:2.5rem;border-radius:999px;background:var(--muted);transition:background-color .2s,box-shadow .2s}
.chip-btn:hover{background:var(--accent)}.chip-btn[aria-pressed=true],.chip-btn.on{background:var(--card);box-shadow:inset 0 0 0 2px var(--fg)}
.chip-btn.all{width:auto;padding:0 .875rem;font-weight:500;font-size:.875rem}.chip-btn.all[aria-pressed=true]{background:var(--fg);color:var(--bg);box-shadow:none}
.chip-btn.more{display:flex;width:auto;align-items:center;gap:.25rem;padding:0 .75rem;font-weight:500;font-size:.875rem}
.list{max-height:25rem;overflow-y:auto;overscroll-behavior:contain;border-top:1px solid var(--border);padding:.25rem}
.list section{padding-bottom:.5rem}.list h3{padding:.5rem .75rem .375rem}
.none{display:flex;flex-direction:column;align-items:center;gap:.75rem;padding:2.5rem .75rem;text-align:center;font-size:.875rem;color:var(--muted-fg)}
.pick-note{border-top:1px solid var(--border);margin:0 .25rem;padding:.75rem .25rem .25rem;font-size:.75rem;line-height:1.55;color:var(--muted-fg)}
`
