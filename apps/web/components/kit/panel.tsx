'use client'

import { type ComponentProps, type ReactNode, useState } from 'react'
import { Modal, ModalBody, ModalHeader, ModalPopup } from '@/components/kit/modal'
import { Popover, PopoverPopup } from '@/components/ui/popover'
import { useIsPhone } from '@/lib/phone'
import { cn } from '@/lib/utils'

/**
 * A button's own panel (settings, wallets, a filter): it opens beside the button on a computer and as a bottom
 * drawer on a phone, where a floating box is too narrow to work in. `trigger` is a PopoverTrigger in both. A one-line
 * tip is not a panel: it stays a Popover everywhere.
 */
export function Panel({
  title,
  trigger,
  children,
  open: controlled,
  onOpenChange,
  className,
  bodyClassName,
  ...place
}: {
  /** Names the drawer on a phone. The floating panel has its button for a name. */
  title: string
  trigger: ReactNode
  children: ReactNode
  open?: boolean
  onOpenChange?: (open: boolean) => void
  /** The floating panel's box. */
  className?: string
  /** The drawer's body. */
  bodyClassName?: string
} & Pick<ComponentProps<typeof PopoverPopup>, 'align' | 'sideOffset' | 'collisionPadding'>) {
  const phone = useIsPhone()
  const [own, setOwn] = useState(false)
  const open = controlled ?? own
  const setOpen = (next: boolean) => {
    setOwn(next)
    onOpenChange?.(next)
  }
  return (
    <>
      <Popover open={open && !phone} onOpenChange={setOpen}>
        {trigger}
        {/* Too tall for the screen, it scrolls under its button: never beside it, over the page's own bar. */}
        <PopoverPopup className={className} collisionAvoidance={{ fallbackAxisSide: 'none' }} {...place}>
          {children}
        </PopoverPopup>
      </Popover>
      {phone ? (
        <Modal open={open} onOpenChange={setOpen}>
          <ModalPopup>
            <ModalHeader title={title} className="pb-3" />
            <ModalBody className={cn('px-5', bodyClassName)}>{children}</ModalBody>
          </ModalPopup>
        </Modal>
      ) : null}
    </>
  )
}
