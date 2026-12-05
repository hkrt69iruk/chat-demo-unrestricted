import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import styles from './ShareSelectBar.module.css'

/**
 * 分享选择模式的操作条：贴着输入框的位置显示已选轮数、全选与「创建并复制」，
 * 与官方分享面板的底部操作条一致。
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
      <span className={styles.count}>{t('shareSelectedCount', { n: count })}</span>
      <button type="button" className={styles.toggle} onClick={onToggleAll} disabled={total === 0}>
        {allSelected ? t('shareSelectAllClear') : t('shareSelectAll')}
      </button>
      <Button size="m" onClick={onCreate} disabled={count === 0 || creating}>
        {creating ? t('shareCreating') : t('shareCreateLinkButton')}
      </Button>
    </div>
  )
}
