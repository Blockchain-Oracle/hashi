// button.tsx sizes and variants, and the small link and spinner.

export default `
/* button.tsx: xl (h-14 w-full rounded-2xl px-6 text-[1.0625rem] font-medium) */
.actions{display:flex;flex-direction:column;gap:.75rem;padding:.75rem .25rem .25rem}
.btn{position:relative;display:inline-flex;align-items:center;justify-content:center;gap:.5rem;white-space:nowrap;font-weight:500;border-radius:.875rem;
transition:filter .2s,background-color .2s,transform .2s;user-select:none}
.btn:active{transform:scale(.98)}.btn:disabled{opacity:.45;pointer-events:none}
.btn.xl{height:3.5rem;width:100%;border-radius:1rem;padding:0 1.5rem;font-size:1.0625rem}
.btn.lg{height:3rem;border-radius:.75rem;padding:0 1.5rem;font-size:1rem}
.btn.sm{height:2.25rem;border-radius:.625rem;padding:0 .875rem;font-size:.875rem}
.btn.wide{width:100%}
.btn.primary{background:var(--vermilion);color:#fff;box-shadow:var(--shadow-gloss)}.btn.primary:hover{filter:brightness(1.07)}
.btn.secondary{background:var(--secondary);color:var(--secondary-fg);box-shadow:var(--shadow-gloss-ink)}.btn.secondary:hover{filter:brightness(1.15)}
.btn.danger{background:var(--destructive);color:#fff}.btn.danger:hover{filter:brightness(1.07)}
.btn.soft{background:var(--muted);color:var(--fg)}.btn.soft:hover{background:var(--accent)}
.btn .dot{position:absolute;right:1.25rem;width:14px;height:14px;border-radius:50%;background:var(--vermilion);box-shadow:0 0 0 6px rgb(255 47 0/.26)}
.hint{font-size:.75rem;color:var(--muted-fg)}
.spin{animation:spin .9s linear infinite}@keyframes spin{to{transform:rotate(360deg)}}
.link{display:inline-flex;align-items:center;gap:.25rem;font-size:.8125rem;font-weight:500;text-decoration:underline;text-decoration-color:var(--border);text-underline-offset:4px}
.link:hover{text-decoration-color:currentColor}
`
