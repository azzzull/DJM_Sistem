import { useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactNode, RefObject } from 'react'
import { X } from 'lucide-react'
import { DialogPortal } from './dialog-portal'
import { focusedTypingField, keyboardThreshold, revealField } from './keyboard'
import { Button } from './primitives'

type DialogShellProps = {
  open: boolean
  onDismiss: () => void
  title: string
  description?: string
  lightDismiss?: boolean
  children: ReactNode
  footer?: ReactNode
  layout?: 'default' | 'compact' | 'sheet' | 'popup'
  allowClose?: () => boolean
  initialFocusRef?: RefObject<HTMLElement | null>
}

export function DialogShell({
  open, onDismiss, title, description, lightDismiss = false, children, footer, layout = 'default', allowClose, initialFocusRef,
}: DialogShellProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const pressedOutside = useRef(false)
  const dismissed = useRef(false)
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null)
  const hasScrollableBody = layout !== 'default'
  const titleId = useId()
  const descriptionId = useId()

  useLayoutEffect(() => {
    const dialog = dialogRef.current
    if (!open || !dialog) return

    const viewport = window.visualViewport
    let layoutWidth = window.innerWidth
    let restingHeight = window.innerHeight
    function syncViewport(event?: Event) {
      if (!dialog || !viewport) return
      // Follow the on-screen keyboard without resizing the dialog during pinch zoom.
      dialog.style.setProperty('--dialog-height', viewport.scale === 1 ? `${viewport.height}px` : '')
      dialog.style.setProperty('--dialog-top', viewport.scale === 1 ? `${viewport.offsetTop}px` : '')
      if (viewport.scale !== 1) return
      if (layoutWidth !== window.innerWidth) restingHeight = window.innerHeight
      restingHeight = Math.max(restingHeight, window.innerHeight)
      layoutWidth = window.innerWidth
      const keyboardOpen = restingHeight - viewport.height >= keyboardThreshold
      if (event?.type === 'resize' || (event?.type === 'focusin' && keyboardOpen)) {
        const scroller = dialog.querySelector<HTMLElement>(hasScrollableBody ? '.dialog-scroll-body' : '.dialog-panel')
        const field = focusedTypingField()
        // Popover di dalam dialog digulir oleh AppShell.
        if (field && scroller?.contains(field) && !field.closest('[popover]')) revealField(field, scroller)
      }
    }

    syncViewport()
    dismissed.current = false
    dialog.showModal()
    initialFocusRef?.current?.focus()
    viewport?.addEventListener('resize', syncViewport)
    viewport?.addEventListener('scroll', syncViewport)
    dialog.addEventListener('focusin', syncViewport)
    return () => {
      viewport?.removeEventListener('resize', syncViewport)
      viewport?.removeEventListener('scroll', syncViewport)
      dialog.removeEventListener('focusin', syncViewport)
      dialog.close()
    }
  }, [open, hasScrollableBody, initialFocusRef])

  function finishDismiss() {
    if (dismissed.current) return
    dismissed.current = true
    onDismiss()
  }

  function requestClose() {
    const dialog = dialogRef.current
    if (!dialog?.open || allowClose?.() === false) return
    dialog.close()
    // Clear the parent state before the restored trigger can reopen this dialog.
    finishDismiss()
  }

  const body = (
    <>
      {description && <p className="subheading dialog-description" id={descriptionId}>{description}</p>}
      {children}
    </>
  )

  return (
    <dialog
      ref={dialogRef}
      className={hasScrollableBody ? `dialog-shell dialog-shell--form dialog-shell--${layout}` : 'dialog-shell'}
      aria-labelledby={titleId}
      aria-describedby={description ? descriptionId : undefined}
      onClose={(event) => { if (!event.currentTarget.open && open) finishDismiss() }}
      onCancel={(event) => {
        // A file input also emits a bubbling cancel event when its picker is dismissed.
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        requestClose()
      }}
      onPointerDown={(event) => { pressedOutside.current = event.target === event.currentTarget }}
      onClick={(event) => {
        if (lightDismiss && pressedOutside.current && event.target === event.currentTarget) {
          requestClose()
        }
        pressedOutside.current = false
      }}
    >
      {open && (
        <div className="dialog-panel">
          <div className="dialog-header">
            <h2 id={titleId}>{title}</h2>
            <Button
              className="icon-button"
              variant="ghost"
              aria-label="Tutup dialog"
              onClick={requestClose}
            >
              <X size={18} aria-hidden="true" />
            </Button>
          </div>
          <DialogPortal.Provider value={portalHost}>
            {hasScrollableBody ? <div className="dialog-scroll-body">{body}</div> : body}
            {footer && <div className="dialog-footer">{footer}</div>}
          </DialogPortal.Provider>
        </div>
      )}
      <div ref={setPortalHost} />
    </dialog>
  )
}
