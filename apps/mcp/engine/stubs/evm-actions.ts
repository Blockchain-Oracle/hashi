// The server bundle's stand-in for apps/web/lib/evm/actions.ts. Wallet actions (transfers, approvals, signatures)
// happen in the Hashi card, in the person's own wallet; Hashi's server never sends a deposit, so these never run.
const inCard = () => {
  throw new Error('Wallet actions run in the Hashi card, not on the server')
}
export const connectedEvmAddress = () => undefined
export const ensureChain = inCard
export const transferCoin = inCard
export const heldAt = inCard
export const inFlight = inCard
export const waitForReceipt = inCard
export const approveIfNeeded = inCard
export const thorDeposit = inCard
export const signUsdcTransferAuthorization = inCard
