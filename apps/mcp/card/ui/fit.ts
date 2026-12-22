// Big amounts shrink to fit their row, so a long BCH amount or a narrow chat never cuts a number short ("48.…").
// The size its stylesheet sets is the most it takes; it only ever gets smaller from there.

/** The least an amount shrinks to: under 16 px, an iPhone zooms the page into the field. */
const MIN_PX = 16
/** A hair of room, so rounding never leaves the last digit clipped. */
const SLACK = 0.97

/** Shrinks one amount until its number fits its box. */
export function fitAmount(el: HTMLElement) {
  el.style.fontSize = ''
  const box = el.clientWidth
  const needed = el.scrollWidth
  if (!box || needed <= box) return
  const size = Number.parseFloat(getComputedStyle(el).fontSize)
  el.style.fontSize = `${Math.max(MIN_PX, Math.floor(size * (box / needed) * SLACK))}px`
}

export const fitAmounts = (root: ParentNode = document) =>
  root.querySelectorAll<HTMLElement>('.amount,.la,.fit').forEach(fitAmount)
