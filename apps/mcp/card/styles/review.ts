// review-dialog.tsx, cut to a chat card: the two legs, the rows (two of them open their step again), Pay no gas.

export default `
.legsum{margin:0 .25rem;border-radius:1.6rem;background:var(--muted);padding:1rem}
.leg{display:flex;align-items:center;gap:.75rem}
.leg .lt{min-width:0;flex:1}
.leg .la{font-size:1.5rem;line-height:1.35;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.leg .la span{font-family:var(--sans);font-weight:400;font-size:1rem;letter-spacing:normal;color:var(--muted-fg)}
.leg .lr{flex:none;text-align:right;font-size:.75rem;color:var(--muted-fg)}
.via{display:flex;align-items:center;gap:.5rem;margin:.5rem 0;padding-left:.25rem;font-size:.75rem;color:var(--muted-fg)}
.via img{width:16px;height:16px;border-radius:50%}.via .nm{display:flex;align-items:center;gap:.375rem}
.rows{display:flex;flex-direction:column;margin:.75rem .25rem 0;font-size:.875rem}
.rows>div{display:flex;align-items:center;justify-content:space-between;gap:1rem;min-height:2.75rem;padding:.5rem .25rem;border-top:1px solid var(--border)}
.rows>div:first-child{border-top:0}
.rows dt{flex:none;color:var(--muted-fg)}.rows dd{margin:0;min-width:0;text-align:right}
.edit{display:inline-flex;max-width:100%;align-items:center;gap:.25rem;border-radius:.5rem;padding:.25rem .25rem .25rem .5rem;margin-right:-.25rem;white-space:nowrap;transition:background-color .2s}
.edit:hover{background:var(--muted)}.edit svg{color:var(--muted-fg)}
.rows .gas dt{color:var(--fg);flex:1;min-width:0}.rows .gas dt small{display:block;font-size:.75rem;color:var(--muted-fg)}
.toggle{position:relative;flex:none;width:3rem;height:1.75rem;border-radius:999px;background:var(--muted);box-shadow:0 0 0 1px var(--border);transition:background-color .2s}
.toggle i{position:absolute;top:.25rem;left:.25rem;width:1.25rem;height:1.25rem;border-radius:50%;background:#fff;box-shadow:var(--shadow-card);transition:left .2s}
.toggle[aria-checked=true]{background:var(--vermilion);box-shadow:none}.toggle:disabled{opacity:.6}.toggle[aria-checked=true] i{left:1.5rem}
.rows dd.paid{font-family:var(--mono);color:var(--success)}
.err{color:var(--destructive);font-size:.875rem}
.err.center{text-align:center;padding:.75rem .5rem 0}

/* what the paying wallet holds, under its name; red when it's less than the swap */
.holds{display:block;margin-top:.125rem;font-size:.75rem;color:var(--muted-fg)}.holds .mono{font:400 .75rem var(--mono)}
.holds.short{color:var(--destructive)}
`
