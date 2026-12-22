import type { BitcoinConnector } from '@reown/appkit-adapter-bitcoin'
import { WalletSignError } from '@/lib/bch/ask-wallet'
import { getBitcoinCoins, getBitcoinFeeRate } from '@/lib/bitcoin/api'
import {
  buildBitcoinPayment,
  finishBitcoinPayment,
  NotEnoughBitcoinError,
  OtherPaymentError,
  UnknownAddressError,
} from '@/lib/bitcoin/payment'
import type { BitcoinSide } from '@/lib/engine/outside-pay'
import { shortAddress } from '@/lib/format'
import { saidNo, wordsOf } from '@/lib/said-no'

/** Wallets built like UniSat. Reown's own transfer reads their sats as whole coins, so they are asked directly. */
const LIKE_UNISAT = ['unisat', 'bitget', 'binancew3w']
/** Reown's connector for a wallet on a phone. */
const WALLET_CONNECT = 'walletConnect'

/** What Reown's connectors keep of the wallet itself. */
interface Inside {
  wallet?: {
    /** Bitcoin's wallet standard (Phantom): these only sign. */
    features?: Record<string, unknown>
    sendBitcoin?: (to: string, sats: number) => Promise<string>
    /** UniSat and those like it, and OKX: read without opening the wallet. */
    getAccounts?: () => Promise<string[]>
    getChain?: () => Promise<{ enum?: string } | undefined>
    getNetwork?: () => Promise<string>
    on?: (event: 'accountsChanged', listener: (accounts: unknown) => void) => void
    removeListener?: (event: 'accountsChanged', listener: (accounts: unknown) => void) => void
  }
}
const insideOf = (provider: BitcoinConnector) => (provider as unknown as Inside).wallet

/**
 * The address a Bitcoin wallet pays from and is paid at. Several (Xverse, Phantom) keep a second one for collectibles,
 * always a Taproot one, and Reown may show that one first. Read from what the wallet has already shared: asking again
 * can open its window on every page load.
 */
export function paymentAddress(shown: string | undefined, shared: readonly { address: string }[]) {
  if (!shown?.startsWith('bc1p')) return shown
  return shared.find((a) => a.address && !a.address.startsWith('bc1p'))?.address ?? shown
}

function explain(error: unknown, name: string): unknown {
  if (error instanceof WalletSignError) return error
  const words = wordsOf(error)
  if (saidNo(error))
    return new WalletSignError('declined', `You declined in ${name}. Nothing was sent.`, words)
  if (/insufficient|not enough|exceeds/i.test(words))
    return new WalletSignError('refused', `${name} does not have enough Bitcoin for this and its fee.`, words)
  if (/not supported|unsupported|does not support/i.test(words))
    return new WalletSignError('refused', `${name} cannot pay from here. Choose "Send it yourself".`, words)
  return error
}

/**
 * A wallet that says so must be on this account, and on Bitcoin itself: UniSat can sit on Fractal, whose addresses look
 * the same, and pay there. Checked before it is asked, so nothing can have gone out.
 */
async function readyToPay(wallet: Inside['wallet'], address: string, name: string) {
  const stop = (words: string, detail?: string) =>
    new WalletSignError('refused', `${name} ${words} Nothing was sent.`, detail)
  if (!wallet?.getAccounts) return
  let account: string | undefined
  let chain: string | undefined
  let network: string | undefined
  try {
    account = (await wallet.getAccounts())[0]
    chain = (await wallet.getChain?.())?.enum
    if (!chain) network = await wallet.getNetwork?.()
  } catch (error) {
    throw stop('did not answer. Open it, then try again.', wordsOf(error))
  }
  if (!account) throw stop('is locked. Unlock it, then try again.')
  if ((chain && chain !== 'BITCOIN_MAINNET') || /test|signet|regtest|fractal/i.test(network ?? ''))
    throw stop('is on another network. Switch it to Bitcoin, then try again.')
  if (account !== address)
    throw stop(`is on another account now. Switch it back to ${shortAddress(address)}, then try again.`)
}

/** UniSat names a switched account as plain text. Reown listens for an object, so it is told in its own words here. */
export function followAccount(provider: BitcoinConnector | undefined): (() => void) | undefined {
  if (!provider || !LIKE_UNISAT.includes(provider.id)) return undefined
  const wallet = insideOf(provider)
  if (!wallet?.on) return undefined
  const tell = (accounts: unknown) => {
    const account: unknown = Array.isArray(accounts) ? accounts[0] : undefined
    // Locked, it names none: the account it had stays until it says otherwise.
    if (typeof account !== 'string' || !account) return
    ;(provider as unknown as { emit: (event: string, accounts: string[]) => void }).emit('accountsChanged', [
      account,
    ])
  }
  wallet.on('accountsChanged', tell)
  return () => wallet.removeListener?.('accountsChanged', tell)
}

/** `shown` is the address Reown shows: over WalletConnect the wallet pays from that one, whatever Hashi picked. */
export function bitcoinSide(
  provider: BitcoinConnector,
  address: string,
  name: string,
  shown = address,
): BitcoinSide {
  const wallet = insideOf(provider)
  if (wallet?.features)
    return {
      name,
      address,
      signPayment: async ({ to, amount }) => {
        try {
          const own = (await provider.getAccountAddresses()).find((a) => a.address === address)
          if (!own?.publicKey)
            throw new WalletSignError('refused', `${name} is on another account now. Nothing was sent.`)
          const [coins, feeRate] = await Promise.all([getBitcoinCoins(address), getBitcoinFeeRate()])
          const built = await buildBitcoinPayment({
            address,
            publicKey: own.publicKey,
            to,
            sats: amount,
            coins,
            feeRate,
          })
          const { psbt } = await provider.signPSBT({
            psbt: built.psbt,
            signInputs: Array.from({ length: built.inputs }, (_, index) => ({
              address,
              index,
              sighashTypes: [],
            })),
            broadcast: false,
          })
          return await finishBitcoinPayment(built, psbt)
        } catch (error) {
          if (error instanceof NotEnoughBitcoinError || error instanceof OtherPaymentError)
            throw new WalletSignError('refused', `${error.message}. Nothing was sent.`)
          if (error instanceof UnknownAddressError)
            throw new WalletSignError('refused', `${name} cannot pay from here. Choose "Send it yourself".`)
          throw explain(error, name)
        }
      },
    }
  return {
    name,
    address,
    ready: async () => {
      if (provider.id === WALLET_CONNECT && shown !== address)
        throw new WalletSignError('refused', `${name} cannot pay from here. Choose "Send it yourself".`)
      await readyToPay(wallet, address, name)
    },
    send: async ({ to, amount }) => {
      try {
        // Asked directly: `sendBitcoin` takes sats, in the wallet's own words.
        if (LIKE_UNISAT.includes(provider.id) && wallet?.sendBitcoin)
          return await wallet.sendBitcoin(to, Number(amount))
        return await provider.sendTransfer({ amount: amount.toString(), recipient: to })
      } catch (error) {
        throw explain(error, name)
      }
    },
  }
}
