import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '../lib/format'
import { Icon } from '../art'

interface NodeDetailTextProps {
  /** Full value shown in the hover card (and copied by its copy action). */
  text: string
  /** Small heading above the full value, e.g. 节点名称 or 服务器地址. */
  label: string
  /** Button when the label itself opens an editor; plain span for an address/tag. */
  as?: 'button' | 'span'
  className?: string
  onClick?: () => void
  ariaLabel?: string
  /** Visible label when it differs from the full tooltip text. */
  children?: ReactNode
  copyLabel?: string
  copiedLabel?: string
  copied?: boolean
  onCopy?: () => void
}

/**
 * Truncated node detail with a portal-rendered hover/focus card. The card only
 * opens when the visible text is actually clipped, and it exposes the complete
 * value plus an optional copy action with the same feedback as the row buttons.
 */
export function NodeDetailText({
  text,
  label,
  as = 'span',
  className,
  onClick,
  ariaLabel,
  children,
  copyLabel,
  copiedLabel,
  copied = false,
  onCopy,
}: NodeDetailTextProps) {
  const triggerRef = useRef<HTMLElement | null>(null)
  const tipRef = useRef<HTMLDivElement | null>(null)
  const openTimer = useRef<number | null>(null)
  const closeTimer = useRef<number | null>(null)
  const [open, setOpen] = useState(false)
  const [position, setPosition] = useState({ left: 0, top: 0 })
  const tipId = useId()

  const clearOpenTimer = useCallback(() => {
    if (openTimer.current !== null) {
      window.clearTimeout(openTimer.current)
      openTimer.current = null
    }
  }, [])

  const clearCloseTimer = useCallback(() => {
    if (closeTimer.current !== null) {
      window.clearTimeout(closeTimer.current)
      closeTimer.current = null
    }
  }, [])

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current
    if (!trigger) return
    const rect = trigger.getBoundingClientRect()
    const tip = tipRef.current
    const tipWidth = tip?.offsetWidth || Math.min(380, window.innerWidth - 24)
    const tipHeight = tip?.offsetHeight || 96
    const gap = 8
    const margin = 12
    let top = rect.bottom + gap
    if (top + tipHeight > window.innerHeight - margin) {
      const above = rect.top - tipHeight - gap
      top = above >= margin ? above : Math.max(margin, window.innerHeight - tipHeight - margin)
    }
    const maxLeft = Math.max(margin, window.innerWidth - tipWidth - margin)
    const left = Math.max(margin, Math.min(rect.left, maxLeft))
    setPosition((previous) => (previous.left === left && previous.top === top ? previous : { left, top }))
  }, [])

  const openAfter = useCallback(
    (delay: number) => {
      clearOpenTimer()
      clearCloseTimer()
      openTimer.current = window.setTimeout(() => {
        openTimer.current = null
        const trigger = triggerRef.current
        if (!trigger || trigger.scrollWidth <= trigger.clientWidth + 1) return
        updatePosition()
        setOpen(true)
      }, delay)
    },
    [clearCloseTimer, clearOpenTimer, updatePosition],
  )

  const closeAfter = useCallback(
    (delay = 180) => {
      clearOpenTimer()
      clearCloseTimer()
      closeTimer.current = window.setTimeout(() => {
        closeTimer.current = null
        setOpen(false)
      }, delay)
    },
    [clearCloseTimer, clearOpenTimer],
  )

  const cancelClose = useCallback(() => {
    clearCloseTimer()
  }, [clearCloseTimer])

  useEffect(() => {
    return () => {
      clearOpenTimer()
      clearCloseTimer()
    }
  }, [clearCloseTimer, clearOpenTimer])

  useEffect(() => {
    if (!open) return undefined
    const close = () => setOpen(false)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [open])

  useLayoutEffect(() => {
    if (open) updatePosition()
  }, [open, updatePosition])

  const handleTriggerEnter = () => openAfter(140)
  const handleTriggerLeave = () => closeAfter()
  const handleTriggerFocus = () => openAfter(0)
  const handleTriggerBlur = (event: { relatedTarget: EventTarget | null }) => {
    const next = event.relatedTarget as Node | null
    if (next && tipRef.current?.contains(next)) return
    closeAfter(80)
  }

  const triggerClass = cn('pb-node-detail-trigger', as === 'button' && 'is-button', className)
  const content = children ?? text

  return (
    <>
      {as === 'button' ? (
        <button
          ref={(element) => { triggerRef.current = element }}
          type="button"
          className={triggerClass}
          onClick={onClick}
          aria-label={ariaLabel}
          aria-describedby={open ? tipId : undefined}
          onMouseEnter={handleTriggerEnter}
          onMouseLeave={handleTriggerLeave}
          onFocus={handleTriggerFocus}
          onBlur={handleTriggerBlur}
        >
          {content}
        </button>
      ) : (
        <span
          ref={(element) => { triggerRef.current = element }}
          className={triggerClass}
          aria-describedby={open ? tipId : undefined}
          onMouseEnter={handleTriggerEnter}
          onMouseLeave={handleTriggerLeave}
        >
          {content}
        </span>
      )}

      {open &&
        createPortal(
          <div
            ref={tipRef}
            id={tipId}
            role="tooltip"
            className="pb-node-detail-tip"
            style={{ left: position.left, top: position.top }}
            onMouseEnter={cancelClose}
            onMouseLeave={() => closeAfter(140)}
            onBlur={(event) => {
              const next = event.relatedTarget as Node | null
              if (next && triggerRef.current?.contains(next)) return
              closeAfter(80)
            }}
          >
            <div className="pb-node-detail-tip-head">
              <span>{label}</span>
              {onCopy && copyLabel && (
                <button
                  type="button"
                  className={cn('pb-node-detail-copy', copied && 'is-copied')}
                  onClick={onCopy}
                  aria-label={copied ? copiedLabel || copyLabel : copyLabel}
                >
                  <Icon name={copied ? 'check' : 'copy'} size={12} />
                  <span>{copied ? copiedLabel || copyLabel : copyLabel}</span>
                </button>
              )}
            </div>
            <div className="pb-node-detail-tip-text">{text}</div>
          </div>,
          document.body,
        )}
    </>
  )
}
