// send-panel.tsx: the deposit, laid out like a receive screen.

export default `
/* send-panel.tsx: the network, the amount, the payment QR, the address, three facts, and Hashi watching */
.sendp{display:flex;flex-direction:column;align-items:center;gap:1.25rem;margin:0 .25rem;border-radius:1.75rem;background:var(--card);padding:1.25rem 1.25rem 1rem;box-shadow:var(--shadow-card),0 0 0 1px var(--border)}
.sp-top{display:flex;width:100%;align-items:center;justify-content:space-between}
.netpill{display:flex;align-items:center;gap:.5rem;border-radius:999px;background:var(--muted);padding:.25rem .75rem .25rem .25rem;font-weight:500;font-size:.875rem}
.netpill img{width:22px;height:22px;border-radius:50%}
.timer{display:flex;align-items:center;gap:.375rem;border-radius:999px;background:var(--muted);padding:.25rem .75rem;font:400 .875rem var(--mono);font-variant-numeric:tabular-nums}
.timer svg{color:var(--muted-fg)}.timer.late{background:color-mix(in srgb,var(--destructive) 12%,transparent);color:var(--destructive)}.timer.late svg{color:inherit}
.sp-amt{display:flex;align-items:center;gap:.75rem}
.sp-amt .text-amount{font-size:2.5rem;line-height:1;letter-spacing:-.04em}
.sp-amt .sym{align-self:flex-end;padding-bottom:.25rem;font-weight:500;font-size:1.125rem;color:var(--muted-fg)}
.qrbox{border-radius:1.75rem;background:#fff;padding:.75rem;box-shadow:var(--shadow-card),0 0 0 1px rgb(0 0 0/.05)}
.qrbox>svg{display:block;width:208px;height:208px}
.addrgrid{display:flex;width:100%;max-width:26rem;flex-direction:column;align-items:center;gap:.25rem;border-radius:1rem;padding:.75rem 1rem;font:400 .9375rem var(--mono);letter-spacing:.02em;text-align:center;transition:background-color .2s}
.addrgrid:hover{background:var(--muted)}.addrgrid>span{display:flex;flex-wrap:wrap;justify-content:center;gap:.25rem .625rem}.addrgrid b{font-weight:600}.addrgrid i{font-style:normal;color:var(--muted-fg)}
.sp-btns{display:grid;width:100%;max-width:26rem;grid-template-columns:1fr auto;gap:.5rem}
.pb{display:flex;height:3rem;align-items:center;justify-content:center;gap:.5rem;border-radius:999px;font-weight:500;transition:opacity .2s,background-color .2s}
.pb.ink{background:var(--fg);color:var(--bg)}.pb.ink:hover{opacity:.9}
.pb.soft{background:var(--muted);padding:0 1rem;font:500 .875rem var(--mono);font-variant-numeric:tabular-nums}.pb.soft:hover{background:var(--accent)}
.facts{display:flex;flex-wrap:wrap;justify-content:center;gap:.375rem;list-style:none;padding:0;font-size:.8125rem}
.facts li{display:flex;align-items:center;gap:.375rem;border-radius:999px;background:var(--muted);padding:.25rem .625rem;color:color-mix(in srgb,var(--fg) 75%,transparent)}
.facts li.warn{background:color-mix(in srgb,var(--warning) 12%,transparent);color:var(--fg);font-weight:500}.facts li.warn svg{color:var(--warning)}
.watching{display:flex;width:100%;align-items:center;justify-content:center;gap:.5rem;border-top:1px solid var(--border);padding-top:1rem;font-size:.875rem;color:var(--muted-fg)}
.watching.late{color:var(--destructive)}
.ping{position:relative;display:flex;width:.5rem;height:.5rem}.ping i{position:absolute;inset:0;border-radius:50%;background:var(--vermilion)}
.ping i:first-child{animation:ping 1s cubic-bezier(0,0,.2,1) infinite;opacity:.6}
@keyframes ping{75%,100%{transform:scale(2);opacity:0}}
`
