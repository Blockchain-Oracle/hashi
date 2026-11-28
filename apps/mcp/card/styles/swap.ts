// swap-card.tsx and asset-panel.tsx: the card, You pay and You receive, the flip square, the Destination chip.

export default `
/* the card: swap-card.tsx (rounded-[2.25rem] p-2 shadow-float), framed in vermilion as on the banner */
.card{position:relative;background:var(--card);border:2.5px solid var(--vermilion);border-radius:2.25rem;padding:.5rem;margin:6px;box-shadow:var(--shadow-float)}
.top{display:flex;align-items:center;gap:.5rem;padding:.375rem .375rem .375rem .875rem}
.top .app{width:28px;height:28px;border-radius:8px}
.top .brand{font-weight:600;font-size:1.0625rem;letter-spacing:-.01em}
.top .label-mono{margin-left:2px}
.live-quote{margin-left:auto;display:flex;align-items:center;gap:.4rem;font-size:.8125rem;color:var(--muted-fg);padding-right:.25rem}
.live-quote i{width:7px;height:7px;border-radius:50%;background:#22a447;box-shadow:0 0 0 3px rgb(34 164 71/.16)}

/* panels: asset-panel.tsx (rounded-[1.6rem] bg-muted p-4) */
.legs{position:relative;display:grid;grid-template-columns:1fr 1fr;gap:.5rem}
.panel{background:var(--muted);border-radius:1.6rem;padding:1rem;min-width:0}
.panel:first-child{padding-right:1.6rem}.panel:nth-child(2){padding-left:1.6rem}
.phead{display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-height:1.375rem}
.prow{display:flex;align-items:center;gap:.75rem;margin-top:.5rem}
.amount{flex:1;min-width:0;width:100%;background:none;border:0;outline:0;padding:0;color:var(--fg);font-size:2.75rem;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.amount.m{font-size:2.15rem}.amount.s{font-size:1.65rem}
.amount.zero{color:color-mix(in srgb,var(--muted-fg) 50%,transparent)}
.pfoot{display:flex;align-items:center;justify-content:space-between;gap:.75rem;min-height:1.5rem;margin-top:.25rem;font-size:.875rem;color:var(--muted-fg)}
.pfoot .usd{font:400 .875rem var(--mono)}
.pfoot .cap{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.token{display:flex;flex:none;align-items:center;gap:.5rem;border-radius:999px;background:var(--card);padding:.375rem .75rem .375rem .375rem;font-weight:500;
box-shadow:var(--shadow-card),0 0 0 1px var(--border);transition:background-color .2s,transform .2s}
.token:hover{background:var(--paper)}.dark .token:hover{background:#0f0e0e}.token:active{transform:scale(.97)}
.token .sym{font-size:1.0625rem}.token svg{color:var(--muted-fg)}
.onchain{position:relative;flex:none}
.onchain>img{border-radius:50%}
.onchain .badge{position:absolute;right:-4px;bottom:-4px;border-radius:50%;background:var(--card);padding:1px;box-shadow:0 0 0 2px var(--card)}
.onchain .badge img{width:100%;height:100%;border-radius:50%}
/* the square between the panels: swap-card.tsx (size-11 rounded-2xl border-[5px] border-card bg-muted) */
.flip{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);z-index:1;width:2.75rem;height:2.75rem;border-radius:1rem;border:5px solid var(--card);
background:var(--muted);display:grid;place-items:center;font-size:20px;color:var(--fg);transition:background-color .2s,color .2s}
.flip:hover{background:var(--accent);color:var(--vermilion)}.flip svg{transition:transform .35s cubic-bezier(.22,1,.36,1)}.flip:active svg{transform:rotate(180deg)}
/* Destination chip: swap-card.tsx */
.chip{display:flex;flex:none;align-items:center;gap:.375rem;white-space:nowrap;border-radius:999px;padding:.125rem .5rem;font:400 .75rem/1.4 var(--mono);color:var(--muted-fg)}
/* a swap still running, offered again on the main view */
.resume{display:flex;align-items:center;gap:.625rem;width:calc(100% - .5rem);margin:0 .25rem .5rem;border-radius:1.25rem;background:var(--muted);padding:.5rem .625rem .5rem .75rem;font-size:.875rem;text-align:left;transition:background-color .2s}
.resume:hover{background:var(--accent)}.resume .rt{min-width:0;flex:1}.resume .rt b{font-weight:500}.resume .rt span{display:block;font-size:.75rem;color:var(--muted-fg)}
.resume .go{display:flex;align-items:center;gap:.25rem;font-weight:500;font-size:.8125rem}
.resume .live{color:var(--vermilion);font-size:18px}

/* asset-panel.tsx: the paying wallet's balance and Max above the amount */
.bal{display:flex;min-width:0;align-items:center;gap:.375rem;font-size:.75rem;color:var(--muted-fg)}
.bal svg{flex:none;font-size:14px}.bal .mono{font:400 .75rem/1.4 var(--mono);white-space:nowrap}
.max{flex:none;border-radius:999px;background:color-mix(in srgb,var(--vermilion) 10%,transparent);padding:.125rem .5rem;font-weight:500;font-size:.75rem;color:var(--vermilion);transition:background-color .2s}
.max:hover{background:color-mix(in srgb,var(--vermilion) 16%,transparent)}
.bal.short{color:var(--destructive)}
/* swap-card.tsx Destination: "Connect … wallet" (one tap to its code, then back here), or an address typed */
.chip.connect{background:var(--card);padding:.25rem .625rem;font:500 .75rem/1.4 var(--sans);color:var(--fg);box-shadow:var(--shadow-card);transition:background-color .2s}
.chip.connect:hover{background:var(--accent)}
.chip.custom{background:color-mix(in srgb,var(--vermilion) 10%,transparent);color:var(--vermilion)}
/* pay-by.tsx: how it's paid (or where it goes), two ways side by side, the chosen one in ink; its address field */
.payby{display:flex;flex-direction:column;gap:.625rem}
.switch{display:grid;grid-template-columns:1fr 1fr;gap:.25rem;border-radius:999px;background:var(--muted);padding:.25rem}
.switch button{display:flex;min-height:2.5rem;align-items:center;justify-content:center;gap:.375rem;border-radius:999px;padding:.375rem .5rem;font-weight:500;font-size:.875rem;line-height:1.2;text-align:center;text-wrap:balance;color:color-mix(in srgb,var(--fg) 70%,transparent);transition:background-color .2s,color .2s}
.switch button svg{flex:none;font-size:17px}
.switch button:hover{background:var(--card);color:var(--fg)}
.switch button[aria-pressed=true]{background:var(--fg);color:var(--bg);box-shadow:0 1px 2px rgb(0 0 0/.08)}
/* swap-card.tsx's settings gear, beside Live quote */
.gear{display:grid;place-items:center;width:2rem;height:2rem;border-radius:.625rem;color:var(--muted-fg);font-size:18px;transition:background-color .2s,color .2s}
.gear:hover{background:var(--muted);color:var(--fg)}
`
