"use client"

import { Check, Copy } from "lucide-react"
import { useState } from "react"
import { CASHTOKENS } from "@/lib/site"

const bare = CASHTOKENS.address.replace(/^bitcoincash:/, "")

/**
 * Hashi's CashTokens address, one look from a code to scan: a vermilion arch over the label (the bridge Hashi is
 * named for), the QR code, the address in full and a copy button.
 */
export function CashTokensCard() {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(CASHTOKENS.address)
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }
  return (
    <div className="not-prose relative mx-auto my-6 flex max-w-80 flex-col items-center gap-4 overflow-hidden rounded-2xl border bg-fd-card px-5 pt-9 pb-5 shadow-sm">
      {/* The arch rises over the label and lands on its deck line, above the code. */}
      <svg viewBox="0 0 320 72" className="absolute inset-x-0 top-0 w-full" aria-hidden>
        <path d="M12 68C66 2 254 2 308 68" fill="none" stroke="var(--vermilion)" strokeWidth="5" strokeLinecap="round" />
        <path d="M4 70H316" stroke="currentColor" strokeOpacity="0.12" strokeWidth="2" strokeLinecap="round" />
      </svg>
      <p className="label-mono relative mb-2">/ Scan to send to Hashi</p>
      <div className="relative rounded-[1.25rem] bg-white p-2 shadow-sm ring-1 ring-black/5">
        <img src={CASHTOKENS.qr} alt={`QR code for ${CASHTOKENS.address}`} width={220} height={220} className="block" />
      </div>
      <p className="max-w-full break-all text-center font-mono text-xs leading-relaxed">
        <span className="text-fd-muted-foreground">bitcoincash:</span>
        {bare}
      </p>
      <button
        type="button"
        onClick={copy}
        className="flex items-center gap-2 rounded-full bg-fd-muted px-3.5 py-1.5 text-sm font-medium transition-colors hover:bg-fd-accent"
      >
        {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        {copied ? "Copied" : "Copy address"}
      </button>
      <p className="text-balance text-center text-xs leading-relaxed text-fd-muted-foreground">
        It receives BCH and CashTokens. Scan it with Paytaca, Selene or Cashonize.
      </p>
    </div>
  )
}
