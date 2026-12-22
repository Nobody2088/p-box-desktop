import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

interface Rows<T> {
  items: readonly T[]
  height: number
  children: (item: T, index: number) => ReactNode
  keep?: (item: T) => boolean
  batch?: number
}

/** Keep filtering, selection and ordering on the complete model. Only materialize
 * DOM near the viewport. Empty blocks have measured heights and can be tabbed
 * into from either direction, even when the previous focus was outside the list.
 */
export function VisibleRows<T>({items, height, children, keep, batch = 12}: Rows<T>) {
  if (items.length <= batch * 2) return <>{items.map(children)}</>
  const blocks = []
  for (let index = 0; index < items.length; index += batch) {
    const rows = items.slice(index,index + batch)
    blocks.push(
      <Block key={index} first={index === 0} pinned={!!keep && rows.some(keep)} estimate={height * rows.length}>
        {() => rows.map((row, offset) => children(row,index + offset))}
      </Block>
    )
  }
  return <>{blocks}</>
}

function Block({first,pinned,estimate,children}: {
  first: boolean; pinned: boolean; estimate: number; children: () => ReactNode
}) {
  const root = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(first)
  const [focused, setFocused] = useState(false)
  const jump = useRef<'start' | 'end' | null>(null)
  const measured = useRef(0)
  const show = visible || focused || pinned
  useLayoutEffect(() => {
    const el = root.current!
    const observer = new IntersectionObserver(entries => {
      setVisible(entries[entries.length-1].isIntersecting)
    }, {rootMargin:'280px 0px'})
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    if (!show) return
    const el = root.current!
    const size = new ResizeObserver(([entry]) => {
      if (entry.contentRect.height > 0) measured.current = entry.contentRect.height
    })
    size.observe(el)
    if (jump.current) {
      const buttons = el.querySelectorAll<HTMLElement>('button:enabled, input:enabled, [tabindex="0"]')
      buttons[jump.current === 'end' ? buttons.length - 1 : 0]?.focus()
      jump.current = null
    }
    return () => size.disconnect()
  }, [show])
  return <div ref={root} role="presentation" tabIndex={show ? undefined : 0}
    onFocus={event => {
      if (!show) {
        const from = event.relatedTarget
        jump.current = from instanceof Node && (event.currentTarget.compareDocumentPosition(from) & Node.DOCUMENT_POSITION_FOLLOWING) ? 'end' : 'start'
      }
      setFocused(true)
    }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false) }}
    style={{display:'flex',flexDirection:'column',rowGap:'inherit',flex:'none',minWidth:0,
      height:show ? undefined : measured.current || estimate}}>
    {show && children()}
  </div>
}

// Arrow keys move focus only. Never connect or favorite a node implicitly.
export function moveOption(event: React.KeyboardEvent<HTMLDivElement>) {
  const step = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
  if (!step || event.ctrlKey || event.metaKey || event.altKey) return
  const target = event.target as Element
  const option = target.closest('[role=option]')
  if (!option) return
  const available = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[role=option], [role=presentation][tabindex="0"]'))
  const next = available[available.indexOf(option as HTMLElement) + step]
  if (!next) return
  event.preventDefault()
  if (next.matches('[role=presentation]')) { next.focus(); return }
  const column = Array.from(option.querySelectorAll('button')).indexOf(target.closest('button')!)
  const button = next.querySelectorAll('button')[column]
  ;(button && !button.disabled ? button : next.querySelector<HTMLButtonElement>('button:enabled'))?.focus()
}
