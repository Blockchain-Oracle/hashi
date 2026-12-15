'use client'

import { ArrowLeft02Icon } from '@hugeicons/core-free-icons'
import type { ComponentProps, ReactNode } from 'react'
import { XIcon } from '@/components/kit/glyphs'
import { Icon } from '@/components/kit/icon'
import { Button } from '@/components/ui/button'
import { Dialog, DialogPopup, DialogTitle } from '@/components/ui/dialog'
import { Drawer, DrawerClose, DrawerContent, DrawerPopup } from '@/components/ui/drawer'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useIsPhone } from '@/lib/phone'
import { cn } from '@/lib/utils'

/**
 * Every window in Hashi: a dialog on a computer, a drawer from the bottom edge on a phone (swipe it down, tap
 * outside, or close it). ModalHeader and ModalFooter stay in view and ModalBody scrolls between them, so a window
 * taller than the screen can always be read to its end. Never put content in ModalPopup outside these three.
 */
export function Modal({
  open,
  onOpenChange,
  children,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  children: ReactNode
}) {
  const phone = useIsPhone()
  const Root = phone ? Drawer : Dialog
  return (
    <Root open={open} onOpenChange={(next) => onOpenChange(next)}>
      {children}
    </Root>
  )
}

export function ModalPopup({
  className,
  children,
  initialFocus,
}: Pick<ComponentProps<typeof DialogPopup>, 'children' | 'initialFocus'> & { className?: string }) {
  const phone = useIsPhone()
  if (phone)
    return (
      <DrawerPopup
        showBar
        initialFocus={initialFocus}
        className={cn(
          // A strip of the page stays above the drawer: somewhere to tap to close it. `self-end` keeps a drawer at
          // that limit on the bottom edge (its grid row is still the full screen tall).
          'max-h-[min(100%,92dvh)] self-end rounded-t-[1.75rem] before:rounded-t-[calc(1.75rem-1px)]',
          className,
        )}
      >
        {children}
      </DrawerPopup>
    )
  return (
    <DialogPopup initialFocus={initialFocus} className={cn('max-h-[min(100%,92dvh)]', className)}>
      {children}
    </DialogPopup>
  )
}

/** The window's name, always in view beside the close button. `onBack` adds the way back to the screen before. */
export function ModalHeader({
  title,
  onBack,
  className,
  children,
}: {
  title: ReactNode
  onBack?: () => void
  className?: string
  children?: ReactNode
}) {
  const phone = useIsPhone()
  return (
    <div className={cn('flex shrink-0 flex-col gap-1 px-6 pt-6 pb-4 max-sm:pt-4', className)}>
      <div className={cn('flex items-center gap-1.5', !phone && 'pr-10')}>
        {onBack ? (
          <Button variant="ghost" size="icon" aria-label="Back" onClick={onBack} className="-my-2 -ml-3">
            <Icon icon={ArrowLeft02Icon} />
          </Button>
        ) : null}
        <DialogTitle className="font-medium text-xl leading-tight tracking-[-0.03em]">{title}</DialogTitle>
        {/* A dialog draws its own close button in the corner; a drawer's sits on the title's line. */}
        {phone ? (
          <DrawerClose
            aria-label="Close"
            className="-my-2 -mr-3 ml-auto"
            render={<Button variant="ghost" size="icon" />}
          >
            <XIcon />
          </DrawerClose>
        ) : null}
      </div>
      {children}
    </div>
  )
}

/** The part that scrolls. Its edges fade while there is more above or below, so a cut-off window says so. */
export function ModalBody({ className, children }: { className?: string; children: ReactNode }) {
  const phone = useIsPhone()
  const content = <div className={cn('px-6 pb-6', className)}>{children}</div>
  return (
    // The drawer turns touch scrolling off so a swipe can move it; inside the body a finger scrolls again.
    <ScrollArea scrollFade overscrollContain className="flex min-h-0 flex-auto touch-auto flex-col">
      {phone ? <DrawerContent>{content}</DrawerContent> : content}
    </ScrollArea>
  )
}

/** What the window asks for, always in view under the body. */
export function ModalFooter({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('shrink-0 border-border border-t p-4 sm:px-6', className)}>{children}</div>
}
