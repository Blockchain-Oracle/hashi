"use client"

import { ArrowRight } from "lucide-react"
import Link from "next/link"
import { useState } from "react"

/**
 * The swap card, labelled: a real capture (light and dark, 2x) with numbered pins on the parts the docs explain,
 * and a key beside it. Pointing at a key line lifts its pin, and the other way round. Pin positions are measured on
 * the capture (1072 × 1460 px), as percentages.
 */
const PARTS = [
  {
    at: [62.8, 8.1],
    title: "Services, checked live",
    line: "NEAR Intents, THORChain halts, the Cauldron Router and the Bitcoin Cash network.",
    href: "/docs/guide/swap-screen",
  },
  { at: [93, 5.6], title: "Slippage", line: "Auto, or your own.", href: "/docs/guide/settings" },
  {
    at: [65, 21.3],
    title: "Any coin, any network",
    line: "USDC, USDT, ETH, SOL, BTC and more on twelve networks, with one search.",
    href: "/docs/guide/tokens-and-pairs",
  },
  { at: [56.4, 31.5], title: "Turn it around", line: "Out of Bitcoin Cash is the same card, flipped.", href: "/docs/guide/swap-screen" },
  {
    at: [63.9, 36],
    title: "Your own wallets",
    line: "EVM and Solana through WalletConnect, Bitcoin Cash through WizardConnect.",
    href: "/docs/guide/wallets",
  },
  {
    at: [7.8, 59.4],
    title: "Every route, ranked",
    line: "By what you keep after the bridge, Cauldron and gas, with time, fees and approvals.",
    href: "/docs/guide/routes-list",
  },
  { at: [77.2, 60.1], title: "Best return, Fastest", line: "How each route is priced and compared.", href: "/docs/routes/pricing" },
  {
    at: [56, 81.7],
    title: "No wallet? Send it yourself",
    line: "From an exchange or any wallet, and out to any address you give.",
    href: "/docs/guide/send-it-yourself",
  },
] as const

export function Anatomy({ caption }: { caption: string }) {
  const [on, setOn] = useState<number | null>(null)

  return (
    <div className="not-prose grid items-center gap-10 lg:grid-cols-[minmax(0,26rem)_1fr] lg:gap-16">
      <figure className="m-0">
        <div className="relative mx-auto max-w-[26rem]">
          {/* biome-ignore lint/performance/noImgElement: static export; the capture is pre-sized */}
          <img
            src="/shots/card/swap-light.webp"
            alt="Hashi's swap card: 0.05 ETH on Base to 66.95 PUSD, NEAR Intents → Cauldron marked Best return with 1 approval, THORChain → Cauldron marked Fastest, Connect wallet or Send it yourself, and Connect an EVM wallet"
            width={1072}
            height={1460}
            loading="lazy"
            className="block h-auto w-full dark:hidden"
          />
          {/* biome-ignore lint/performance/noImgElement: static export; the capture is pre-sized */}
          <img
            src="/shots/card/swap-dark.webp"
            alt="Hashi's swap card in dark mode, the same quote"
            width={1072}
            height={1460}
            loading="lazy"
            className="hidden h-auto w-full dark:block"
          />
          {PARTS.map((p, i) => (
            <button
              key={p.title}
              type="button"
              aria-label={`${i + 1}: ${p.title}`}
              onMouseEnter={() => setOn(i)}
              onMouseLeave={() => setOn(null)}
              onFocus={() => setOn(i)}
              onBlur={() => setOn(null)}
              className={`absolute flex size-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full font-mono text-[11px] font-semibold ring-[3px] transition-transform duration-200 ${
                on === i
                  ? "scale-125 bg-[var(--vermilion)] text-white ring-[color-mix(in_oklab,var(--vermilion)_25%,transparent)]"
                  : "bg-fd-foreground text-fd-background ring-fd-background/80"
              }`}
              style={{ left: `${p.at[0]}%`, top: `${p.at[1]}%` }}
            >
              {i + 1}
            </button>
          ))}
        </div>
        <figcaption className="mt-3 text-center font-mono text-[11px] text-fd-muted-foreground">{caption}</figcaption>
      </figure>

      <ol className="flex flex-col">
        {PARTS.map((p, i) => (
          <li key={p.title} className="border-fd-border border-t last:border-b">
            <Link
              href={p.href}
              onMouseEnter={() => setOn(i)}
              onMouseLeave={() => setOn(null)}
              onFocus={() => setOn(i)}
              onBlur={() => setOn(null)}
              className="group grid grid-cols-[2rem_1fr_auto] items-baseline gap-x-3 py-3.5"
            >
              <span
                className={`font-mono text-[13px] tabular-nums transition-colors ${on === i ? "text-[var(--vermilion-text)]" : "text-fd-muted-foreground"}`}
              >
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="text-[16px] font-medium">{p.title}</span>
                <span className="text-[14px] text-fd-muted-foreground">{p.line}</span>
              </span>
              <ArrowRight
                className="size-4 self-center text-fd-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden
              />
            </Link>
          </li>
        ))}
      </ol>
    </div>
  )
}
