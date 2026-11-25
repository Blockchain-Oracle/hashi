// Draws whichever view the card is on. Actions change the state, then call render().

import { state } from '../state'
import { renderConnect } from './connect'
import { renderMain } from './main'
import { renderPicker } from './picker'
import { renderReview } from './review'
import { renderSend } from './send'
import { renderDestination, renderPaste, renderPayBy, renderRefund } from './steps'
import { renderTrack } from './track'

const VIEWS = {
  main: renderMain,
  pay: () => renderPicker('pay'),
  receive: () => renderPicker('receive'),
  dest: renderDestination,
  paste: renderPaste,
  'connect-bch': () => renderConnect('bch'),
  payby: renderPayBy,
  'connect-evm': () => renderConnect('evm'),
  refund: renderRefund,
  review: renderReview,
  send: renderSend,
  track: renderTrack,
} satisfies Record<typeof state.view, () => void>

export const render = () => VIEWS[state.view]()
