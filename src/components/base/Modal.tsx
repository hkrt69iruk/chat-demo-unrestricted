import clsx from 'clsx'
import { useEffect, useId, useRef, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslate } from '../../i18n/index.js'
import { registerBackHandler } from '../../services/nativeBack.js'
import { IconCloseOutline16 } from './icons.js'
import { IconButton } from './IconButton.js'
import styles from './Modal.module.css'

/** 当前打开的弹窗，后打开的在末尾；叠放时 Esc 只关闭最上层 */
const openModals: object[] = []

/** 遮罩 + 居中卡片，Esc / 点遮罩关闭 */
export const Modal = ({
  title,
  children,
  footer,
  closable = false,
  className,
  mainClassName,
  titleClassName,
  /** 隐藏标题栏：用于搜索这类自带头部的面板 */
  hideHeader = false,
  contentStyle,
  onClose,
}: {
  title: ReactNode
  children?: ReactNode
  footer?: ReactNode
  /** 标题栏右侧显示关闭按钮 */
  closable?: boolean
  className?: string
  /** 内容区的 class */
  mainClassName?: string
  /** 标题单元格的 class：需要让标题占满头部宽度（如手机端返回钮 + 居中标题）时使用 */
  titleClassName?: string
  hideHeader?: boolean
  /** 面板本体的内联样式（尺寸 / 圆角等需要覆盖默认值的场景） */
  contentStyle?: CSSProperties
  onClose: () => void
}) => {
  const t = useTranslate()
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    const token = {}
    openModals.push(token)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && openModals.at(-1) === token) {
        onCloseRef.current()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    // APK 返回手势：只关最上层弹窗，和 Esc 行为一致
    const releaseBack = registerBackHandler(() => {
      if (openModals.at(-1) !== token) {
        return false
      }
      onCloseRef.current()
      return true
    })
    return () => {
      openModals.splice(openModals.indexOf(token), 1)
      document.removeEventListener('keydown', onKeyDown)
      releaseBack()
    }
  }, [])

  return createPortal(
    <div
      className={styles.overlay}
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        className={clsx(styles.content, className)}
        style={contentStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={hideHeader ? undefined : titleId}
        aria-label={hideHeader && typeof title === 'string' ? title : undefined}
      >
        {hideHeader ? null : (
          <div className={styles.header}>
            <div id={titleId} className={clsx(styles.title, titleClassName)}>
              {title}
            </div>
            {closable ? (
              <IconButton
                className={styles.close}
                tone="primary"
                icon={<IconCloseOutline16 />}
                aria-label={t('close')}
                onClick={onClose}
              />
            ) : null}
          </div>
        )}
        {children ? <div className={clsx(styles.main, mainClassName)}>{children}</div> : null}
        {footer ? <div className={styles.footer}>{footer}</div> : null}
      </div>
    </div>,
    document.body
  )
}
