import {
  Coins01Icon,
  FlashIcon,
  NotificationSquareIcon,
  Route02Icon,
  Shield01Icon,
} from '@hugeicons/core-free-icons'
import Image from 'next/image'
import Link from 'next/link'
import type { CSSProperties, ReactNode } from 'react'
import { Icon } from '@/components/kit/icon'
import { AssetLogo, BrandLogo } from '@/components/kit/logos'
import { StatusPill } from '@/components/kit/status-pill'
import { StepTimeline } from '@/components/kit/step-timeline'
import { Button } from '@/components/ui/button'
import { Crossing } from '@/features/swap/crossing'
import { PROVIDERS } from '@/lib/engine/types'
import type { LandingStats } from '@/lib/landing/stats'
import { cn } from '@/lib/utils'

function Card({
  icon,
  title,
  body,
  className,
  children,
}: {
  icon: typeof FlashIcon
  title: string
  body: string
  className?: string
  children: ReactNode
}) {
  return (
    <article
      className={cn(
        '@container relative flex flex-col overflow-hidden rounded-[2.25rem] bg-white/[0.035] ring-1 ring-white/[0.08] min-h-[34rem]',
        className,
      )}
    >
      {/* In a narrow card (a phone, or two beside each other on a tablet) the picture has its own space above the words;
          in a wide one the words sit over its lower part. So everything inside measures the card, not the screen. */}
      <div className="relative h-[19rem] @lg:absolute @lg:inset-x-0 @lg:top-0 @lg:h-[64%]">{children}</div>
      <div className="relative mt-auto flex flex-col gap-3 p-7 @lg:p-9">
        <Icon icon={icon} size={28} strokeWidth={1.5} />
        <h3 className="font-medium text-[1.75rem] tracking-[-0.035em]">{title}</h3>
        <p className="max-w-md text-[1.0625rem] text-foreground/60 leading-relaxed">{body}</p>
      </div>
    </article>
  )
}

/** A tilted cream card with Hashi's route list, with the live quote. */
function RouteVisual({ data }: { data: LandingStats }) {
  const s = data.sample
  const paused = data.status.thorchainPaused?.length
  return (
    <div className="absolute top-14 left-1/2 w-[30rem] max-w-[92%] -translate-x-[46%] @max-lg:-translate-x-1/2 -rotate-[7deg] rounded-[1.75rem] bg-[#fffaf5] p-6 @max-[21rem]:p-4 font-mono text-[#121111] shadow-[0_40px_80px_-30px_rgb(0_0_0/0.8)]">
      <p className="text-[1.375rem] tracking-[-0.02em]">Routes</p>
      <p className="mt-1 text-[#121111]/50 text-xs">
        {s ? `${s.amountIn} USDC on Base → PUSD` : 'USDC on Base → PUSD'} · live
      </p>
      <div className="mt-5 flex flex-col gap-2.5">
        <div className="flex items-center gap-3 rounded-2xl bg-white p-3 @max-[24rem]:gap-2 @max-[19.5rem]:gap-1.5 @max-[19.5rem]:p-2.5 shadow-[0_1px_0_rgb(0_0_0/0.04),0_8px_24px_-12px_rgb(0_0_0/0.25)] ring-1 ring-[#ff2f00]/40">
          <BrandLogo brand="near" size={30} />
          <span className="flex-1 whitespace-nowrap text-sm @max-[19.5rem]:text-xs">
            {s ? PROVIDERS[s.provider].name : 'NEAR Intents'}
          </span>
          <StatusPill
            tone="vermilion"
            icon={<Icon icon={FlashIcon} />}
            className="h-6 px-2.5 font-sans text-[0.6875rem] @max-[24rem]:gap-0 @max-[24rem]:px-1.5"
          >
            <span className="@max-[24rem]:sr-only">Best</span>
          </StatusPill>
          <span className="text-right text-[0.9375rem] @max-[19.5rem]:text-sm">
            {s ? s.amountOut.toFixed(2) : '—'}
          </span>
        </div>
        <div className="flex items-center gap-3 rounded-2xl bg-[#f2efeb] p-3 opacity-80">
          <BrandLogo brand="thorchain" size={30} />
          <span className="flex-1 text-sm">THORChain</span>
          <span className="text-[#121111]/55 text-xs">{paused ? 'paused on Base' : 'live'}</span>
        </div>
      </div>
    </div>
  )
}

function Coin({
  asset,
  className,
  style,
}: {
  asset: 'PUSD' | 'MUSD'
  className?: string
  style?: CSSProperties
}) {
  return (
    <div className={cn('absolute aspect-square', className)} style={style}>
      <div className="absolute inset-0 translate-y-[5%] rounded-full bg-[linear-gradient(180deg,#a8661f,#5a2f0c)]" />
      <div className="absolute inset-0 rounded-full bg-[conic-gradient(from_210deg,#fff0c9,#e7a548,#fff6dd,#c97a26,#ffe3a6,#fff0c9)] p-[7%] shadow-[0_40px_70px_-25px_rgb(255_47_0/0.55)]">
        <div className="relative flex size-full items-center justify-center overflow-hidden rounded-full bg-[radial-gradient(circle_at_35%_28%,#ffffff,#f4efe9_58%,#e3d8cd)] shadow-[inset_0_8px_20px_rgb(0_0_0/0.18)]">
          <AssetLogo asset={asset} size={140} className="size-[62%]" />
          <span className="absolute inset-0 bg-[linear-gradient(135deg,rgb(255_255_255/0.6),transparent_42%)]" />
        </div>
      </div>
    </div>
  )
}

/** Bitcoin Cash's two dollars as 3D coins: glossy coins on a glow, drifting slowly. */
function CoinsVisual({ data }: { data: LandingStats }) {
  const pusd = data.markets.find((m) => m.id === 'PUSD')
  const musd = data.markets.find((m) => m.id === 'MUSD')
  const price = (n: number | undefined) =>
    n === undefined
      ? '—'
      : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 4 })
  return (
    <>
      <div className="absolute top-[18%] left-1/2 h-72 w-96 -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(255_120_40/0.55),rgb(253_200_48/0.18)_60%,transparent)] blur-2xl" />
      <div className="absolute inset-0 animate-drift">
        <Coin
          asset="MUSD"
          className="top-[24%] left-[50%] w-36 @lg:w-44"
          style={{ transform: 'perspective(900px) rotateY(24deg) rotateX(10deg) rotate(10deg)' }}
        />
        <Coin
          asset="PUSD"
          className="top-[10%] left-[14%] w-44 @lg:w-56"
          style={{ transform: 'perspective(900px) rotateY(-22deg) rotateX(12deg) rotate(-8deg)' }}
        />
      </div>
      <div className="absolute right-6 bottom-4 flex flex-col items-end gap-1.5 font-mono text-xs">
        <span className="rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/10">
          1 PUSD = {price(pusd?.priceUsd)}
        </span>
        <span className="rounded-full bg-white/10 px-3 py-1 ring-1 ring-white/10">
          1 MUSD = {price(musd?.priceUsd)}
        </span>
      </div>
    </>
  )
}

/** The swap window on its way across, tilted on a dark device: the coin on the arch, the clock, and each step. */
function TrackerVisual({ data }: { data: LandingStats }) {
  const out = data.sample?.amountOut.toFixed(2) ?? '—'
  return (
    <div className="absolute top-5 left-1/2 w-[19rem] max-w-[92%] origin-top -translate-x-1/2 rotate-[-5deg] scale-90 rounded-[2.25rem] bg-[#1c1a19] p-5 shadow-[0_40px_80px_-30px_rgb(0_0_0/0.9)] ring-1 ring-white/10 @lg:top-8 @lg:w-[21rem] @lg:scale-100">
      <p className="mb-3 font-medium text-lg tracking-[-0.02em]">On its way</p>
      <div className="rounded-3xl bg-white/[0.05] p-3.5">
        <Crossing
          pay={{ symbol: 'USDC', chain: 'base', amount: '100' }}
          receive={{ symbol: 'PUSD', chain: 'bch', amount: out }}
          state="moving"
          crossed={0.62}
        >
          <span className="text-center">
            <span className="block font-medium font-mono text-xl leading-none tracking-[-0.03em]">1:12</span>
            <span className="text-foreground/50 text-xs">left</span>
          </span>
        </Crossing>
      </div>
      <div className="mt-4">
        <StepTimeline
          compact
          steps={[
            { id: 'deposit', title: 'Deposit 100 USDC', chain: 'base', state: 'done' },
            { id: 'bridge', title: 'NEAR Intents turns it into BCH', chain: 'bch', state: 'active' },
            { id: 'swap', title: 'Cauldron turns it into PUSD', chain: 'bch', state: 'pending' },
          ]}
        />
      </div>
    </div>
  )
}

/** A photographic card: a dawn over ink (Paper Shaders frame) and the line Bitcoin Cash still lives by. */
function QuoteCard() {
  return (
    <article className="relative isolate flex min-h-[34rem] flex-col justify-end overflow-hidden rounded-[2.25rem] ring-1 ring-white/[0.08]">
      <Image
        src="/landing/ink-dawn.webp"
        alt=""
        fill
        sizes="(min-width: 768px) 560px, 100vw"
        className="-z-10 object-cover"
      />
      <div className="absolute inset-0 -z-10 bg-[linear-gradient(to_top,rgb(18_17_17/0.92),rgb(18_17_17/0.35)_55%,transparent)]" />
      <div className="flex flex-col gap-4 p-7 sm:p-9">
        <p className="max-w-md text-balance font-medium text-[1.75rem] leading-[1.2] tracking-[-0.03em]">
          “A purely peer-to-peer version of electronic cash.”
        </p>
        <p className="text-foreground/60">
          — Satoshi Nakamoto, the Bitcoin whitepaper. Bitcoin Cash still runs on it.
        </p>
      </div>
    </article>
  )
}

/** The dark chapter: a two-column header, then a bento of real Hashi parts. */
export function HowItWorks({ data }: { data: LandingStats }) {
  return (
    <section id="how" className="relative scroll-mt-24 px-2 pt-28 sm:px-4">
      {/* `dark` scopes the ink palette to this chapter, so every part inside reads correctly in both themes. */}
      <div className="dark mx-auto max-w-[88rem] rounded-[3rem] bg-[#121111] px-4 pt-16 pb-6 text-foreground shadow-float sm:px-8 sm:pt-24 sm:pb-8 dark:bg-[#151414] dark:ring-1 dark:ring-white/10">
        <div className="mx-auto flex max-w-6xl flex-col gap-8 px-2 md:flex-row md:items-start md:justify-between">
          <h2 className="max-w-2xl text-balance font-normal text-[2.25rem] leading-[1.1] tracking-[-0.04em] sm:text-[3rem]">
            One screen, your own two wallets, and the best route between them.
          </h2>
          <div className="flex max-w-sm flex-col items-start gap-6">
            <p className="font-medium text-[1.0625rem] text-foreground/60 leading-relaxed">
              Hashi does the routing. NEAR Intents or THORChain carries your coin to Bitcoin Cash, and
              Cauldron turns the BCH into PUSD or MUSD. Coming back works the same way in reverse.
            </p>
            <Button
              variant="outline"
              className="h-12 rounded-full px-6"
              nativeButton={false}
              render={<Link href="/swap" />}
            >
              Try a swap
            </Button>
          </div>
        </div>

        <div className="mx-auto mt-14 grid max-w-6xl gap-3 md:grid-cols-2">
          <Card
            icon={Route02Icon}
            title="Every route, priced end to end"
            body="NEAR Intents and THORChain, each with Cauldron for the last step, ranked on what you keep: bridge, pool and miner fees, and the gas to start."
          >
            <RouteVisual data={data} />
          </Card>
          <Card
            icon={Coins01Icon}
            title="Bitcoin Cash’s own dollars"
            body="PUSD and MUSD are stablecoins native to Bitcoin Cash. Hashi lands your money in either, or in plain BCH, in your own wallet."
          >
            <CoinsVisual data={data} />
          </Card>
          <QuoteCard />
          <Card
            icon={NotificationSquareIcon}
            title="Both chains, to the last block"
            body="Every step with its explorer link and the time left. Close the tab when you like: the swap picks up where it stopped."
          >
            <TrackerVisual data={data} />
          </Card>
        </div>
        <p className="mx-auto mt-6 flex max-w-6xl items-center justify-center gap-2 px-2 pb-2 text-center text-foreground/45 text-sm">
          <Icon icon={Shield01Icon} />
          Hashi never holds your money. Your wallets approve every step.
        </p>
      </div>
    </section>
  )
}
