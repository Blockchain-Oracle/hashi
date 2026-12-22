// swap-card.tsx, asset-panel.tsx and side-menu.tsx: the card, You pay over You receive, the square that turns them over.

export default `
/* the card: swap-card.tsx (max-w-[30rem] rounded-[2.25rem] p-2 shadow-float), framed in vermilion as on the banner */
.card{position:relative;max-width:30rem;background:var(--card);border:2.5px solid var(--vermilion);border-radius:2.25rem;padding:.5rem;margin:6px auto;box-shadow:var(--shadow-float)}
.top{display:flex;align-items:center;gap:.5rem;padding:.375rem .375rem .375rem .75rem}
.top .app{width:28px;height:28px;border-radius:8px}
.top .brand{font-weight:600;font-size:1.0625rem;letter-spacing:-.01em}
.top .label-mono{margin-left:2px}
.live-quote{margin-left:auto;display:flex;align-items:center;gap:.4rem;white-space:nowrap;font-size:.8125rem;color:var(--muted-fg);padding-right:.25rem}
.live-quote i{width:7px;height:7px;border-radius:50%;background:#22a447;box-shadow:0 0 0 3px rgb(34 164 71/.16)}

/* a side: asset-panel.tsx (rounded-[1.6rem] bg-muted p-4) */
.panel{background:var(--muted);border-radius:1.6rem;padding:1rem;transition:box-shadow .2s}
.panel:focus-within:has(input:focus){box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--fg) 45%,transparent)}
.phead{display:flex;height:1.75rem;align-items:center;justify-content:space-between;gap:.75rem}.phead .label-mono{flex:none}
.prow{display:flex;align-items:center;gap:.75rem;margin-top:.25rem}
.amount{display:block;flex:1;min-width:0;width:100%;height:3.3rem;background:none;border:0;outline:0;padding:0;color:var(--fg);font-size:2.75rem;line-height:3.3rem;white-space:nowrap;overflow:hidden}
.amount.zero,.amount::placeholder{color:color-mix(in srgb,var(--muted-fg) 60%,transparent)}
.amount .sk{height:2.5rem;width:11rem;max-width:100%;margin:.4rem 0;border-radius:.75rem}
.pfoot{display:flex;height:1.5rem;align-items:center;justify-content:space-between;gap:.5rem;margin-top:.25rem;font-size:.875rem;color:var(--muted-fg)}
.pfoot .usd{flex:none;font:400 .875rem var(--mono)}
.pnote{display:flex;min-width:0;align-items:center;gap:.5rem;font-size:.75rem;white-space:nowrap}.pnote>.mono{margin-left:-.2rem}
.bal{min-width:0;overflow:hidden;text-overflow:ellipsis;font:400 .75rem var(--mono)}.bal.short{color:var(--destructive)}
.presets{display:flex;flex:none;gap:.25rem}
.preset{position:relative;border-radius:999px;background:var(--card);padding:.125rem .5rem;font-weight:500;font-size:.75rem;color:var(--fg);box-shadow:var(--shadow-card);transition:background-color .2s}
.preset:hover{background:var(--paper)}.dark .preset:hover{background:#0f0e0e}
/* small controls take a thumb: the tap area is taller than what's drawn */
.preset::after,.chip.connect::after{content:'';position:absolute;inset:-.6rem 0}
.token{display:flex;flex:none;align-items:center;gap:.625rem;border-radius:999px;background:var(--card);padding:.375rem .75rem .375rem .5rem;
box-shadow:var(--shadow-card),0 0 0 1px var(--border);transition:background-color .2s,transform .2s}
.token:hover{background:var(--paper)}.dark .token:hover{background:#0f0e0e}.token:active{transform:scale(.97)}.token>svg{color:var(--muted-fg)}
.token .names{display:flex;flex-direction:column;line-height:1.25}.token .sym{font-weight:500;font-size:1.0625rem}.token .on{font-size:.6875rem;color:var(--muted-fg);white-space:nowrap}
/* logos.tsx */
.coin,.net{flex:none;border-radius:50%}.net.square{border-radius:0}
.onchain{position:relative;flex:none}
.onchain .badge{position:absolute;right:-4px;bottom:-4px;border-radius:50%;background:var(--card);box-shadow:0 0 0 2px var(--card)}.onchain .badge.square{border-radius:3px}
/* the square between the sides: swap-card.tsx (size-11 rounded-2xl border-[5px] border-card bg-muted) */
.flipper{position:relative;z-index:1;display:flex;justify-content:center;margin:-1.15rem 0}
.flip{display:grid;place-items:center;width:2.75rem;height:2.75rem;border-radius:1rem;border:5px solid var(--card);background:var(--muted);font-size:17px;color:var(--fg);transition:background-color .2s}
.flip:hover{background:var(--accent)}.flip svg{transition:transform .3s}.flip:hover svg{transform:rotate(180deg)}
/* side-menu.tsx's corner: whose money it is */
.chip{position:relative;display:flex;min-width:0;align-items:center;gap:.375rem;white-space:nowrap;border-radius:999px;font-weight:500;font-size:.75rem;color:color-mix(in srgb,var(--fg) 75%,transparent)}
.chip svg{font-size:14px}.chip .mono{font-weight:400}
.chip.connect{background:var(--card);padding:.25rem .625rem;color:var(--fg);box-shadow:var(--shadow-card);transition:background-color .2s}.chip.connect:hover{background:var(--accent)}
.chip.custom{background:color-mix(in srgb,var(--warning) 12%,transparent);padding:.25rem .625rem;color:var(--warning)}
/* a swap still running, offered again on the main view */
.resume{display:flex;align-items:center;gap:.625rem;width:calc(100% - .5rem);margin:0 .25rem .5rem;border-radius:1.25rem;background:var(--muted);padding:.5rem .625rem .5rem .75rem;font-size:.875rem;text-align:left;transition:background-color .2s}
.resume:hover{background:var(--accent)}.resume .rt{min-width:0;flex:1}.resume .rt b{font-weight:500}.resume .rt span{display:block;font-size:.75rem;color:var(--muted-fg)}
.resume .go{display:flex;align-items:center;gap:.25rem;font-weight:500;font-size:.8125rem}
.resume .live{color:var(--vermilion);font-size:18px}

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
