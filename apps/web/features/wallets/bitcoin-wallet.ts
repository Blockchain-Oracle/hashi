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
import { saidNo, wordsOf } from '@/lib/said-no'

/** Wallets built like UniSat. Reown's own transfer reads their sats as whole coins, so they are asked directly. */
const LIKE_UNISAT = ['unisat', 'bitget', 'binancew3w']

/** What Reown's connectors keep of the wallet itself. */
interface Inside {
  wallet?: {
    /** Bitcoin's wallet standard (Phantom): these only sign. */
    features?: Record<string, unknown>
    sendBitcoin?: (to: string, sats: number) => Promise<string>
  }
}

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

export function bitcoinSide(provider: BitcoinConnector, address: string, name: string): BitcoinSide {
  const { wallet } = provider as unknown as Inside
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
