import type { ReactNode } from "react"

/*
 * The Hashi card's screens, one step per row: a few words on one side, the card itself on the other (captured on
 * its own at a chat's width, on a clear background), sides alternating down the page. On a phone each row stacks,
 * words above the card. The card shows in the docs' own theme: each capture has a `-dark` twin, as the chat app's
 * dark theme draws it.
 */

export function CardSteps({ children }: { children: ReactNode }) {
  return <ol className="not-prose my-10 flex flex-col gap-14 sm:gap-20">{children}</ol>
}

export function CardStep({
  eyebrow,
  title,
  src,
  alt,
  children,
}: {
  /** "Step 1", "Then": where this screen sits in the flow. */
  eyebrow: string
  title: string
  /** A capture of the card alone, 2x, transparent around it (its dark twin is the same name with `-dark`). */
  src: string
  alt: string
  children: ReactNode
}) {
  return (
    <li className="grid items-center gap-6 sm:grid-cols-2 sm:gap-10 sm:[&:nth-child(even)>div:first-child]:order-2">
      <div className="max-w-sm">
        <span className="font-mono text-[11px] uppercase tracking-[0.08em] text-(--vermilion-text)">{eyebrow}</span>
        <h3 className="mt-2 font-medium text-xl tracking-[-0.02em] text-fd-foreground">{title}</h3>
        {/* MDX wraps the words in their own <p>. */}
        <div className="mt-2 text-[15px] leading-relaxed text-fd-muted-foreground">{children}</div>
      </div>
      <div className="w-full max-w-[26rem] justify-self-center">
        {/* biome-ignore lint/performance/noImgElement: a static export; the file is pre-sized */}
        <img src={src} alt={alt} loading="lazy" decoding="async" className="block h-auto w-full dark:hidden" />
        {/* biome-ignore lint/performance/noImgElement: a static export; the file is pre-sized */}
        <img
          src={src.replace(/\.webp$/, "-dark.webp")}
          alt={alt}
          loading="lazy"
          decoding="async"
          className="hidden h-auto w-full dark:block"
        />
      </div>
    </li>
  )
}
