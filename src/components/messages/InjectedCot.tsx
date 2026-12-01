import { memo, useEffect, useRef, useState } from 'react'
import {
  IconChevronDownOutline14,
  IconChevronRightOutline14,
  IconCustomCotOutline16,
} from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import styles from './InjectedCot.module.css'

/**
 * 关闭深度思考时，回复上方展示本轮实际注入的自定义思维链。
 * 只展示用户预设的步骤本身，不冒充服务端返回的 thinking。
 * 「注入内容自动折叠」开启后：生成中展开，回复结束自动收起；手动点过标题后不再抢开关。
 */
export const InjectedCot = memo(function InjectedCot({
  text,
  streaming = false,
}: {
  text: string
  streaming?: boolean
}) {
  const t = useTranslate()
  const autoCollapse = useSettings((state) => state.customCotAutoCollapse)
  const touched = useRef(false)
  const [open, setOpen] = useState(() => streaming || !autoCollapse)
  useEffect(() => {
    if (streaming) {
      touched.current = false
    }
    if (!touched.current) {
      setOpen(streaming || !autoCollapse)
    }
  }, [streaming, autoCollapse])
  return (
    <div className={styles.box} data-collapsed={!open || undefined}>
      <button
        type="button"
        className={styles.head}
        aria-expanded={open}
        aria-label={t('injectedCotLabel')}
        onClick={() => {
          touched.current = true
          setOpen((value) => !value)
        }}
      >
        <span className={styles.icon}>
          <IconCustomCotOutline16 />
        </span>
        <span className={styles.title}>{t('injectedCotLabel')}</span>
        <span className={styles.badge}>{t('injectedCotBadge')}</span>
        <span className={styles.chevron}>
          {open ? <IconChevronDownOutline14 /> : <IconChevronRightOutline14 />}
        </span>
      </button>
      {open ? <pre className={styles.body}>{text}</pre> : null}
    </div>
  )
})
