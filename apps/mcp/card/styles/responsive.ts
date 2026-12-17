// The card is as wide as the chat gives it, down to the smallest phone; reduced motion stops what loops and slides.

export default `
@container (max-width:30rem){
 .route{padding:.75rem}.via-name{display:none}
 .pill{height:1.375rem;padding:0 .4375rem;font-size:.6875rem}.pill svg{display:none}
 .net-opt .nt{flex-direction:column;align-items:flex-start}
}
@container (max-width:440px){.sp-btns.even{grid-template-columns:1fr}}
@container (max-width:25rem){
 .top .label-mono,.btn .dot{display:none}.leg .la{font-size:1.25rem}
 .off.least{row-gap:.5rem}.off.least .use{margin-left:calc(26px + .75rem)}
 .route{gap:.625rem;padding:.75rem .625rem}.sendp{padding:1rem .75rem}
}
@container (max-width:22.5rem){
 .panel{padding:.875rem}.pb{gap:.375rem;font-size:.875rem}.pb.soft{padding:0 .75rem}.bal,.switch svg,.chip-btn.last,.wide-only{display:none}.prow{gap:.5rem}
}
@container (max-width:21rem){
 .route .nm{font-size:.875rem}.rout .n{font-size:.9375rem}
 .route .pill{width:1.375rem;justify-content:center;padding:0}.route .pill span{display:none}.route .pill svg{display:block}
}
@media (prefers-reduced-motion:reduce){.sk,.ring .left,.route.best::after,.spin,.ping i,.tl[data-state=active] .node::after{animation:none}.fold,.chev svg,.flip svg{transition:none}}
`
