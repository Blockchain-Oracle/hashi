// The screens beside the swap: a head with its title, the address field (pay-by.tsx Field), and the connect screen's
// wallet logos and code.

export default `
.shead .grow{min-width:0;flex:1}
.wallet-row{display:flex;flex:none}
.form{display:flex;flex-direction:column;gap:.5rem;padding:.25rem .25rem 0}
.field{display:flex;flex-direction:column;gap:.375rem}
.field>span{padding:0 .25rem;font-size:.75rem;font-weight:500;color:color-mix(in srgb,var(--fg) 80%,transparent)}
.field input{height:3rem;width:100%;border:0;border-radius:.875rem;background:var(--card);padding:0 .875rem;font:400 .875rem var(--mono);color:var(--fg);outline:0;box-shadow:0 0 0 1px var(--border)}
.field input:focus{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 45%,transparent)}
.note{padding:0 .25rem;font-size:.75rem;line-height:1.55;color:var(--muted-fg)}.note.bad{color:var(--destructive)}
.wallet-row{gap:.375rem}
.wallet-row img{width:1.75rem;height:1.75rem;border-radius:.5rem;background:#fff;box-shadow:0 0 0 1px var(--border)}
.qrwait{display:grid;place-items:center;width:208px;height:208px;color:var(--muted-fg);font-size:22px}
.qrwait.again{align-content:center;gap:.5rem;border-radius:1.25rem;color:var(--fg);font-size:.9375rem;font-weight:500;transition:background-color .2s}
.qrwait.again svg{font-size:24px;color:var(--vermilion)}.qrwait.again:hover{background:#f2efeb}
.pb.soft.sans{font-family:var(--sans)}
.sp-btns.even{grid-template-columns:1fr 1fr}.sp-btns.even .pb{min-width:0;padding:0 .875rem;white-space:nowrap}
`
