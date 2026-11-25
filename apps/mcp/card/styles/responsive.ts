// The card is as wide as the chat gives it: a phone-width card stacks the panels; reduced motion stops loops.

export default `
@container (max-width:560px){
 .legs{grid-template-columns:1fr;gap:0}
 .panel:first-child,.panel:nth-child(2){padding:1rem}
 .panel:first-child{margin-bottom:-1.15rem}.panel:nth-child(2){margin-top:-1.15rem;padding-top:1.4rem}
 .flip{position:relative;left:auto;top:auto;transform:none;margin:0 auto;order:1}.flip svg{transform:rotate(90deg)}
 .rname .nm{flex-wrap:nowrap;white-space:nowrap;font-size:.9375rem}.route{padding:.75rem}
 .legs>.panel:nth-child(2){order:2}
 .list{grid-template-columns:1fr}.top .label-mono{display:none}
}
@container (max-width:440px){.sp-btns.even{grid-template-columns:1fr}}
@container (max-width:400px){.amount{font-size:2.3rem}.cap-name{display:none}.btn .dot{display:none}.leg .la{font-size:1.25rem}.choice .logos{display:none}}
@media (prefers-reduced-motion:reduce){.sk,.ring .left,.route.best::after,.spin,.ping i,.tl[data-state=active] .node::after{animation:none}}
`
