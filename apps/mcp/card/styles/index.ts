// The card's stylesheet, one file per hashi.cash component, in cascade order (responsive rules last).

import base from './base'
import buttons from './buttons'
import responsive from './responsive'
import review from './review'
import routes from './routes'
import send from './send'
import sheets from './sheets'
import steps from './steps'
import swap from './swap'
import track from './track'

export function injectStyles() {
  const css = [base, swap, routes, buttons, sheets, steps, review, send, track, responsive].join('\n')
  document.head.insertAdjacentHTML('beforeend', `<style>${css}</style>`)
}
