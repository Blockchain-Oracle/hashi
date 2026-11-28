import {
  binToHex,
  createVirtualMachineBch,
  decodeTransaction,
  encodeTransaction,
  hexToBin,
  type Output,
  type TransactionCommon,
} from '@bitauth/libauth'
import type { DappConnectionManager } from '@wizardconnect/dapp'
import { WALLET_SIGN_TIMEOUT_MS } from '@/lib/constants/limits'

/**
 * One way to ask the Bitcoin Cash wallet for a signature over WizardConnect, used by every flow that signs.
 *
 * - The relay stays open while the person is in their wallet. WizardConnect's core closes its relay the moment the
 *   page is hidden and reopens it when the page shows again (its visibility handling, which a dapp cannot switch off).
 *   On a phone the page is hidden exactly while the person approves in the wallet app, so a request still being
 *   published failed ("relay connection closed by us") and never reached the wallet. While Hashi waits on the
 *   wallet, `holdRelay` keeps the hidden event from reaching the relay.
 * - A request the wallet never answers is cancelled there after WALLET_SIGN_TIMEOUT_MS (the library sends
 *   sign_cancel), so it cannot be approved later, after Hashi has moved on.
 * - What happened is said as it is. Before, every error containing "reject" or "cancel" read "You declined in your
 *   wallet", including the network refusing a signed transaction ("rejected by network rules").
 * - The wallet's own signatures are checked before anything goes out. Cashonize and the Electron Cash plugin sign
 *   with whatever key the request's path names, without checking it owns the coin, so a mismatch (another wallet open
 *   in the app than the one paired, say) came back "signed" and only failed at the network.
 */

export type WalletProblem = 'declined' | 'refused' | 'unreachable' | 'timeout'

export class WalletSignError extends Error {
  constructor(
    readonly problem: WalletProblem,
    message: string,
    /** The wallet's or the relay's own words, kept for the swap's log. */
    readonly detail?: string,
  ) {
    super(message)
    this.name = 'WalletSignError'
  }
}

/** How wallets word a person saying no (Paytaca "User rejected", Cashonize and others "rejected by user", …). */
const DECLINED =
  /user rejected|rejected by (the )?user|user denied|denied by (the )?user|declined|user cancell?ed|cancell?ed by (the )?user|user abort/i
/**
 * The relay, not the wallet: the request never got there, or its answer could not come back. These are the exact
 * phrases of @wizardconnect/core, /dapp and nostr-tools, so a wallet's own refusal that mentions a relay stays its own.
 */
const UNREACHABLE =
  /\[wizardconnect\/dapp\] not connected|connection closed before message could be sent|relay connection closed by us|subscription closed|connection manager destroyed|failed to publish .* to all relays|paired public key not set/i
/** The dapp's own relay is still coming back (right after a refresh): the SDK's exact words. */
const RECONNECTING = /\[wizardconnect\/dapp\] not connected/i
/** After a timeout, how long the relay stays open for the cancel to reach the wallet. */
const CANCEL_GRACE_MS = 4_000
/** The request is too big for one relay message, and this wallet cannot take one in pieces (older WizardConnect). */
const TOO_LARGE = /larger than NIP-44/i

let holds = 0
let listening = false

/**
 * Keeps the WizardConnect relay open while the page is hidden, until the returned function is called. A capturing
 * listener on window runs before the relay's own listener on document, and stops only the "hidden" event, only
 * while something holds it; showing the page again is never stopped.
 */
export function holdRelay(): () => void {
  if (typeof window === 'undefined') return () => {}
  if (!listening) {
    listening = true
    window.addEventListener(
      'visibilitychange',
      (event) => {
        if (holds > 0 && document.visibilityState === 'hidden') event.stopImmediatePropagation()
      },
      true,
    )
  }
  holds++
  let released = false
  return () => {
    if (released) return
    released = true
    holds--
    // Let go while the page is still hidden: the relay never heard it hide, so tell it now.
    if (holds === 0 && document.visibilityState === 'hidden')
      document.dispatchEvent(new Event('visibilitychange', { bubbles: true }))
  }
}

type SignRequest = Parameters<DappConnectionManager['signTransaction']>[0]

/** What the wallet was asked to sign: checked against what it sends back, before anything is broadcast. */
export interface SignCheck {
  /** The unsigned transaction in the request (hex). */
  unsigned: string
  /** Every input's previous output, in input order. */
  sourceOutputs: Output[]
  /** The inputs the wallet was asked to sign. */
  walletInputs: number[]
}

/**
 * Asks the paired wallet to sign; resolves with the signed transaction (hex), its own inputs checked. Hashi
 * broadcasts it itself.
 */
export async function askWallet(
  manager: DappConnectionManager,
  request: SignRequest,
  check: SignCheck,
): Promise<string> {
  const name = manager.walletName || 'Your wallet'
  const release = holdRelay()
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error('Hashi stopped waiting for an answer')),
    WALLET_SIGN_TIMEOUT_MS,
  )
  let signed: string
  try {
    const response = await manager.signTransaction(request, { signal: controller.signal })
    // The library turns a wallet's error answer into a rejection; an answer without a signature is the same thing.
    if (response.error) throw new Error(response.error)
    if (!response.signedTransaction) throw new Error('The wallet answered without a signed transaction')
    signed = response.signedTransaction
  } catch (cause) {
    throw explain(cause, name, controller.signal.aborted)
  } finally {
    clearTimeout(timer)
    // A timed-out request's cancel is still being published: keep the relay open a little longer for it.
    if (controller.signal.aborted) setTimeout(release, CANCEL_GRACE_MS)
    else release()
  }
  checkWalletInputs(signed, check, name)
  return signed
}

/** The transaction with the wallet's unlocking scripts blanked: what must match between request and answer. */
function withoutWalletUnlocks(transaction: TransactionCommon, walletInputs: Set<number>) {
  return binToHex(
    encodeTransaction({
      ...transaction,
      inputs: transaction.inputs.map((input, i) =>
        walletInputs.has(i) ? { ...input, unlockingBytecode: new Uint8Array() } : input,
      ),
    }),
  )
}

/**
 * Checks the wallet's answer before anything is broadcast. First that it is the transaction asked for, with only the
 * wallet's own unlocking scripts added (same inputs, same outputs). Then each of the wallet's own inputs runs through
 * the BCH virtual machine. Only those: a pool's covenant is Cauldron's, and a rule change there must never stop a
 * trade the network would take. Wallet inputs are a handful of coins, so this is a few milliseconds.
 */
export function checkWalletInputs(signedHex: string, check: SignCheck, name: string) {
  const signed = decodeTransaction(hexToBin(signedHex))
  const asked = decodeTransaction(hexToBin(check.unsigned))
  if (typeof signed === 'string' || typeof asked === 'string')
    throw new WalletSignError(
      'refused',
      `${name} sent back something that is not a transaction. Nothing was sent.`,
      typeof signed === 'string' ? signed : `request: ${asked}`,
    )
  const mine = new Set(check.walletInputs)
  if (
    signed.inputs.length !== asked.inputs.length ||
    withoutWalletUnlocks(signed, mine) !== withoutWalletUnlocks(asked, mine)
  )
    throw new WalletSignError(
      'refused',
      `${name} sent back a different transaction from the one it was asked to sign. Nothing was sent.`,
    )
  const vm = createVirtualMachineBch()
  for (const inputIndex of check.walletInputs) {
    const result = vm.stateSuccess(
      vm.evaluate({ inputIndex, sourceOutputs: check.sourceOutputs, transaction: signed }),
    )
    if (result === true) continue
    // A P2PKH coin signed with another key fails its key check (OP_EQUALVERIFY, reported as OP_VERIFY); anything
    // else is a signature that does not verify.
    throw new WalletSignError(
      'refused',
      /OP_(EQUAL)?VERIFY/.test(result)
        ? `${name} signed with a key that does not own the coins being spent. Is the wallet open in ${name} the one you connected? Nothing was sent.`
        : `${name}'s signature does not verify, so the network would refuse it. Nothing was sent.`,
      `input ${inputIndex}: ${result}`,
    )
  }
}

function explain(cause: unknown, name: string, timedOut: boolean): WalletSignError {
  const words = cause instanceof Error ? cause.message : String(cause)
  // Hashi asks the wallet to drop the request, but cannot know the wallet heard; a late approval sends nothing
  // anyway, because every request says broadcast: false and Hashi no longer waits for it.
  if (timedOut)
    return new WalletSignError(
      'timeout',
      `${name} did not answer in ${Math.round(WALLET_SIGN_TIMEOUT_MS / 60_000)} minutes, so Hashi stopped waiting. If the request is still open in ${name}, decline it there. Nothing was sent.`,
      words,
    )
  if (TOO_LARGE.test(words))
    return new WalletSignError(
      'refused',
      `This trade is too large to send to ${name} in one message (its WizardConnect is older). Try a smaller amount. Nothing was sent.`,
      words,
    )
  if (DECLINED.test(words))
    return new WalletSignError('declined', `You declined in ${name}. Nothing was sent.`, words)
  if (RECONNECTING.test(words))
    return new WalletSignError(
      'unreachable',
      `Reconnecting to ${name}. Open it, then try again. Nothing was sent.`,
      words,
    )
  if (UNREACHABLE.test(words))
    return new WalletSignError(
      'unreachable',
      `The request could not reach ${name}. Open it, keep Hashi open until the request shows there, and try again. Nothing was sent.`,
      words,
    )
  return new WalletSignError('refused', `${name} could not sign this: ${words}. Nothing was sent.`, words)
}
