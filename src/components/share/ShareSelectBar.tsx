import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { IconCheckOutline16, IconLinkOutline16 } from '../base/icons.js'
import styles from './ShareSelectBar.module.css'

/**
 * 分享选择模式的操作条：贴着输入框的位置显示，左侧「全选」复选框、
 * 右侧带链接图标的「创建分享链接」主按钮，布局对标官方选择页。
 */
export const ShareSelectBar = ({
  count,
  total,
  creating,
  onToggleAll,
  onCreate,
}: {
  count: number
  total: number
  creating: boolean
  onToggleAll: () => void
  onCreate: () => void
}) => {
  const t = useTranslate()
  const allSelected = total > 0 && count === total
  return (
    <div className={styles.bar}>
      <button
        type="button"
        className={styles.selectAll}
        onClick={onToggleAll}
        disabled={total === 0}
        aria-pressed={allSelected}
      >
        <span className={styles.checkbox} data-checked={allSelected ? '' : undefined}>
          {allSelected ? <IconCheckOutline16 /> : null}
        </span>
        <span className={styles.selectAllLabel}>{t('shareSelectAll')}</span>
      </button>
      <Button className={styles.create} onClick={onCreate} disabled={count === 0 || creating}>
        <span className={styles.createInner}>
          <IconLinkOutline16 />
          <span>{creating ? t('shareCreating') : t('shareCreateLinkButton')}</span>
        </span>
      </Button>
    </div>
  )
}
