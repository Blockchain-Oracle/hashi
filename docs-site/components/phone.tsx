import type { ReactNode } from "react"

/*
 * A real screen from the app in a phone: a 12px bezel round a 56px screen corner, the Dynamic
 * Island and an inner shadow, fluid so it takes its column's width, from a phone to a wide screen.
 */

/** The same ink bezel as the app's phone (the landing's iPhone frame). */
const FRAME = "linear-gradient(135deg, #3a3634 0%, #2b2827 45%, #1f1c1b 100%)"

/** Every phone capture in public/shots/phone is 390 × 844 (or the same ratio, larger). */
const SCREEN_RATIO = "aspect-[390/844]"

export function Phone({
  src,
  alt,
  caption,
  eager = false,
  ratio = SCREEN_RATIO,
  className = "",
}: {
  src: string
  alt: string
  caption?: ReactNode
  /** Above the fold: load at once instead of when scrolled near. */
  eager?: boolean
  /** The capture's shape, when it isn't a phone screen (a 9:16 story slide). */
  ratio?: string
  className?: string
}) {
  return (
    <figure className={`not-prose m-0 mx-auto flex w-full max-w-[17rem] flex-col items-center gap-3 ${className}`}>
      <div
        className="relative w-full rounded-[3.1rem] p-[3.2%] shadow-[0_24px_60px_-18px_rgb(0_0_0/0.45),0_2px_6px_rgb(0_0_0/0.2)]"
        style={{ background: FRAME }}
      >
        {/* A status bar sized from the width, holding the island, so it never covers the
            capture's own header. */}
        <div className="relative overflow-hidden rounded-[2.75rem] bg-black shadow-[inset_0_0_0_1px_rgb(255_255_255/0.04)]">
          <div aria-hidden className="flex aspect-[100/12] items-center justify-center">
            <span className="h-[52%] w-[31%] rounded-full bg-[#050505] ring-1 ring-white/5" />
          </div>
          {/* biome-ignore lint/performance/noImgElement: a static export; the file is pre-sized */}
          <img
            src={src}
            alt={alt}
            loading={eager ? "eager" : "lazy"}
            decoding="async"
            className={`block w-full object-cover object-top ${ratio}`}
          />
        </div>
      </div>
      {caption ? (
        <figcaption className="text-center text-[13px] leading-snug text-fd-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  )
}

/** Phones side by side; on a phone they scroll sideways instead of shrinking to nothing. One alone is centred. */
export function Phones({ children }: { children: ReactNode }) {
  return (
    <div className="not-prose -mx-4 my-8 overflow-x-auto px-4 [scrollbar-width:none]">
      <div className="grid auto-cols-fr grid-flow-col gap-5 max-sm:has-[>:nth-child(2)]:min-w-[36rem]">
        {children}
      </div>
    </div>
  )
}

/** A wide capture of the app (desktop), framed like a window. */
export function Shot({
  src,
  alt,
  caption,
  url = "hashi.cash",
}: {
  src: string
  alt: string
  caption?: ReactNode
  /** The address shown in the window bar. */
  url?: string
}) {
  return (
    <figure className="not-prose my-8">
      <div className="overflow-hidden rounded-[14px] border border-fd-border bg-black shadow-[0_18px_50px_-24px_rgb(0_0_0/0.5)]">
        <div className="flex h-7 items-center gap-1.5 border-b border-white/10 bg-[#1b1a19] px-3">
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="size-2.5 rounded-full bg-white/15" />
          <span className="ms-3 truncate font-mono text-[11px] text-white/45">{url}</span>
        </div>
        {/* biome-ignore lint/performance/noImgElement: a static export; the file is pre-sized */}
        <img src={src} alt={alt} loading="lazy" decoding="async" className="block h-auto w-full" />
      </div>
      {caption ? (
        <figcaption className="mt-3 text-center text-[13px] text-fd-muted-foreground">
          {caption}
        </figcaption>
      ) : null}
    </figure>
  )
}

/** A dialog or card captured on its own (the review sheet), centred at its own width with a caption. */
export function Sheet({
  src,
  alt,
  caption,
  width = 420,
}: {
  src: string
  alt: string
  caption?: ReactNode
  width?: number
}) {
  return (
    <figure className="not-prose my-8 flex flex-col items-center gap-3">
      {/* biome-ignore lint/performance/noImgElement: a static export; the file is pre-sized */}
      <img
        src={src}
        alt={alt}
        loading="lazy"
        decoding="async"
        style={{ width: "100%", maxWidth: width }}
        className="h-auto rounded-[1.9rem] border border-fd-border shadow-[0_24px_60px_-30px_rgb(0_0_0/0.45)]"
      />
      {caption ? (
        <figcaption className="max-w-md text-center text-[13px] leading-snug text-fd-muted-foreground">{caption}</figcaption>
      ) : null}
    </figure>
  )
}
