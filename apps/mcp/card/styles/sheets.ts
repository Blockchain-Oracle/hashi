// token-picker.tsx: a sheet's header and the coin list.

export default `
/* sheets: token-picker.tsx, review-dialog.tsx and bch-connect-dialog.tsx, inside the card */
.shead{display:flex;align-items:center;gap:.625rem;padding:.25rem .375rem .75rem}
.shead .sub{font-size:.875rem;color:var(--muted-fg);margin-top:.125rem}
.back{flex:none;align-self:flex-start;width:2rem;height:2rem;border-radius:999px;display:grid;place-items:center;background:var(--muted);font-size:18px}.back:hover{background:var(--accent)}
.title{font-weight:500;font-size:1.25rem;letter-spacing:-.03em;line-height:1.3}
.list{display:grid;grid-template-columns:1fr 1fr;gap:.125rem .25rem;padding:0 .25rem .25rem}
.opt{display:flex;align-items:center;gap:.75rem;border-radius:1rem;padding:.625rem .75rem;transition:background-color .2s}
.opt:hover,.opt[aria-current=true]{background:var(--muted)}
.opt .t{min-width:0;flex:1}.opt .s{display:flex;align-items:center;gap:.375rem;font-weight:500}.opt .s svg{color:var(--vermilion)}
.opt .d{display:block;font-size:.875rem;color:var(--muted-fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
/* token-picker.tsx: what the connected wallets hold, and its dollar value */
.opt .held{flex:none;text-align:right}.opt .held b{display:block;font:400 .875rem/1.35 var(--mono)}
.opt .held span{display:block;font:400 .75rem/1.35 var(--mono);color:var(--muted-fg)}
.picker{display:flex;flex-direction:column;gap:.75rem;padding:0 .25rem .75rem}
.search{display:flex;height:3rem;align-items:center;gap:.625rem;border-radius:1rem;background:var(--muted);padding:0 1rem;color:var(--muted-fg)}
.search:focus-within{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 45%,transparent)}
.search input{width:100%;border:0;background:transparent;outline:0;font:inherit;font-size:.9375rem;color:var(--fg)}
.search input::placeholder{color:var(--muted-fg)}
.chips{display:flex;gap:.375rem;overflow-x:auto;scrollbar-width:none}
.chip-btn{display:grid;flex:none;place-items:center;width:2.25rem;height:2.25rem;border-radius:999px;background:var(--muted);transition:background-color .2s,box-shadow .2s}
.chip-btn img{width:22px;height:22px;border-radius:50%}.chip-btn:hover{background:var(--accent)}
.chip-btn[aria-pressed=true]{background:var(--card);box-shadow:inset 0 0 0 2px var(--fg)}
.chip-btn.all{width:auto;padding:0 .875rem;font-weight:500;font-size:.875rem}.chip-btn.all[aria-pressed=true]{background:var(--fg);color:var(--bg);box-shadow:none}
.quick{display:flex;flex-wrap:wrap;gap:.375rem}
.qp{display:flex;align-items:center;gap:.375rem;border-radius:999px;padding:.25rem .75rem .25rem .25rem;font-size:.875rem;box-shadow:inset 0 0 0 1px var(--border);transition:background-color .2s}
.qp:hover,.qp.on{background:var(--muted)}.qp b{font-weight:500}.qp span{color:var(--muted-fg)}
.list{max-height:22rem;overflow-y:auto;border-top:1px solid var(--border);padding-top:.25rem}
.none{padding:2rem .75rem;text-align:center;font-size:.875rem;color:var(--muted-fg)}
.pick-note{border-top:1px solid var(--border);margin:0 .25rem;padding:.75rem .25rem .25rem;font-size:.75rem;line-height:1.55;color:var(--muted-fg)}
`
