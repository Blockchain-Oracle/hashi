// The approval's question screens: a head with three step dots, one answer per row (token-picker.tsx's option,
// larger, with the logos it covers), the address field, and the connect screen's wallet logos.

export default `
.shead .grow{min-width:0;flex:1}
.steps{display:flex;flex:none;gap:.25rem;align-self:flex-start;margin-top:.625rem}
.steps i{width:.875rem;height:.25rem;border-radius:999px;background:var(--border)}
.steps i.on{background:var(--vermilion)}
.choices{display:flex;flex-direction:column;gap:.5rem;padding:.25rem .25rem 0}
.choice{display:flex;align-items:center;gap:.875rem;width:100%;border-radius:1.25rem;background:var(--muted);padding:.875rem 1rem;transition:background-color .2s,transform .2s}
.choice:hover{background:var(--accent)}.choice:active{transform:scale(.99)}.choice:disabled{opacity:.45;pointer-events:none}
.choice .ci{display:grid;flex:none;place-items:center;width:2.5rem;height:2.5rem;border-radius:.875rem;background:var(--card);font-size:20px;box-shadow:var(--shadow-card)}
.choice .ci img{width:2.5rem;height:2.5rem;border-radius:.875rem}
.choice .ct{min-width:0;flex:1}.choice b{display:block;font-weight:500}
.choice small{display:block;font-size:.8125rem;line-height:1.35;color:var(--muted-fg);text-wrap:pretty}
.choice .logos,.wallet-row{display:flex;flex:none}
.choice .logos img{width:1.5rem;height:1.5rem;border-radius:.45rem;margin-left:-.375rem;background:#fff;box-shadow:0 0 0 2px var(--muted)}
.choice .cv{flex:none;color:var(--muted-fg);font-size:18px}
.form{display:flex;flex-direction:column;gap:.5rem;padding:.25rem .25rem 0}
.field{display:flex;flex-direction:column;gap:.375rem}
.field>span{padding:0 .25rem;font-size:.75rem;font-weight:500;color:color-mix(in srgb,var(--fg) 80%,transparent)}
.field input{height:3rem;width:100%;border:0;border-radius:.875rem;background:var(--card);padding:0 .875rem;font:400 .875rem var(--mono);color:var(--fg);outline:0;box-shadow:0 0 0 1px var(--border)}
.field input:focus{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 45%,transparent)}
.note{padding:0 .25rem;font-size:.75rem;line-height:1.55;color:var(--muted-fg)}
.wallet-row{gap:.375rem}
.wallet-row img{width:1.75rem;height:1.75rem;border-radius:.5rem;background:#fff;box-shadow:0 0 0 1px var(--border)}
.qrwait{display:grid;place-items:center;width:208px;height:208px;color:var(--muted-fg);font-size:22px}
.qrwait.again{align-content:center;gap:.5rem;border-radius:1.25rem;color:var(--fg);font-size:.9375rem;font-weight:500;transition:background-color .2s}
.qrwait.again svg{font-size:24px;color:var(--vermilion)}.qrwait.again:hover{background:#f2efeb}
.pb.soft.sans{font-family:var(--sans)}
.sp-btns.even{grid-template-columns:1fr 1fr}.sp-btns.even .pb{min-width:0;padding:0 .875rem;white-space:nowrap}
`
