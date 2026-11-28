import clsx from 'clsx'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from './anchored.js'
import styles from './Menu.module.css'

export type MenuOption = {
  key: string
  label: string
  icon: ReactNode
  danger?: boolean
  onSelect: () => void
}

type TriggerProps = Pick<
  ButtonHTMLAttributes<HTMLButtonElement>,
  'id' | 'aria-controls' | 'aria-expanded' | 'aria-haspopup' | 'onClick' | 'onKeyDown'
>

/** 点击触发，向下展开；点外部或 Esc 关闭 */
export const Menu = ({
  options,
  children,
}: {
  options: MenuOption[]
  children: (props: TriggerProps) => ReactNode
}) => {
  const id = useId()
  const triggerId = `${id}-trigger`
  const menuId = `${id}-menu`
  const [open, setOpen] = useState(false)
  const focusLast = useRef(false)
  // 左侧对齐并再左移 5px，让菜单文字与触发元素图标对齐
  const { anchorRef, floatingRef, position } = useAnchoredPosition<HTMLSpanElement, HTMLDivElement>(
    open,
    { align: 'start', alignOffset: -5, offset: 4 }
  )
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false))

  useLayoutEffect(() => {
    if (open) {
      const items = floatingRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
      items?.[focusLast.current ? items.length - 1 : 0]?.focus({ preventScroll: true })
    }
  }, [floatingRef, open])

  const closeAndReturnFocus = () => {
    document.getElementById(triggerId)?.focus({ preventScroll: true })
    setOpen(false)
  }

  return (
    <>
      <span ref={anchorRef} className={styles.anchor}>
        {children({
          id: triggerId,
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          'aria-controls': open ? menuId : undefined,
          onClick: () => {
            focusLast.current = false
            setOpen((value) => !value && options.length > 0)
          },
          onKeyDown: (event) => {
            if (
              !open &&
              options.length > 0 &&
              (event.key === 'ArrowDown' || event.key === 'ArrowUp')
            ) {
              event.preventDefault()
              focusLast.current = event.key === 'ArrowUp'
              setOpen(true)
            }
          },
        })}
      </span>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              id={menuId}
              className={styles.menu}
              style={position ?? undefined}
              role="menu"
              aria-labelledby={triggerId}
              onKeyDown={(event) => {
                if (event.key === 'Escape' || event.key === 'Tab') {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    event.stopPropagation()
                  }
                  // Tab continues from the trigger in page order, not from the portal.
                  closeAndReturnFocus()
                  return
                }
                const items = Array.from(
                  event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
                )
                const current = items.findIndex((item) => item === event.target)
                let next: number
                switch (event.key) {
                  case 'ArrowDown':
                    next = (current + 1) % items.length
                    break
                  case 'ArrowUp':
                    next = (current <= 0 ? items.length : current) - 1
                    break
                  case 'Home':
                    next = 0
                    break
                  case 'End':
                    next = items.length - 1
                    break
                  default:
                    return
                }
                event.preventDefault()
                items[next]?.focus({ preventScroll: true })
              }}
            >
              {options.map((option) => (
                <button
                  key={option.key}
                  type="button"
                  role="menuitem"
                  tabIndex={-1}
                  className={clsx(styles.option, option.danger && styles.danger)}
                  onClick={() => {
                    closeAndReturnFocus()
                    option.onSelect()
                  }}
                >
                  <span className={styles.icon} aria-hidden>
                    {option.icon}
                  </span>
                  {option.label}
                </button>
              ))}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
