/**
 * Wallets that speak WizardConnect today (Riften Labs' wallet table and each wallet's own release notes, read
 * 2026-11-16). Icons are the ones each wallet's website serves; the store links are the ones it publishes
 * (read 2026-12-15).
 */
export const BCH_WALLETS = [
  {
    name: 'Selene',
    icon: '/wallets/selene.png',
    where: 'iPhone, Android',
    app: {
      site: 'https://selene.cash',
      ios: 'https://apps.apple.com/app/selene-wallet-bitcoin-cash/id6449441422',
      android: 'https://play.google.com/store/apps/details?id=cash.selene.app',
    },
  },
  {
    name: 'Paytaca',
    icon: '/wallets/paytaca.png',
    where: 'Phones, browser',
    app: {
      site: 'https://www.paytaca.com',
      ios: 'https://apps.apple.com/app/paytaca/id1451795432',
      android: 'https://play.google.com/store/apps/details?id=com.paytaca.app',
    },
  },
  { name: 'Cashonize', icon: '/wallets/cashonize.png', where: 'Web, desktop' },
  { name: 'Electron Cash', icon: '/wallets/electron-cash.png', where: 'Desktop plugin' },
] as const

/** The wallets a phone can install, each with its link in this phone's own store. Browser only. */
export function phoneWallets() {
  const agent = navigator.userAgent
  const store = /Android/i.test(agent) ? 'android' : /iPhone|iPad|iPod/i.test(agent) ? 'ios' : 'site'
  return BCH_WALLETS.flatMap((w) => ('app' in w ? [{ name: w.name, icon: w.icon, href: w.app[store] }] : []))
}
