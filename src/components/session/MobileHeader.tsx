import {
  IconMenuOutline20,
  IconNewChatOutline20,
  IconShareOutline16,
  IconTavernOutline16,
} from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import { newChat } from '../../services/chat/store.js'
import { IconButton } from '../base/IconButton.js'
import { openMobileSider } from '../sider/mobileSiderState.js'
import styles from './MobileHeader.module.css'

/** 移动端顶栏：左侧菜单打开侧边栏；会话页再显示标题、酒馆、分享与开启新对话 */
export const MobileHeader = ({
  title,
  onShare,
  onTavern,
}: {
  title?: string
  onShare?: () => void
  onTavern?: () => void
}) => {
  const t = useTranslate()
  return (
    <div className={styles.header}>
      <IconButton
        size="xl"
        tone="primary"
        icon={<IconMenuOutline20 />}
        aria-label={t('expandSiderbarButton')}
        onClick={openMobileSider}
      />
      {title === undefined ? null : (
        <>
          <div className={styles.title}>{title}</div>
          {onTavern ? (
            <IconButton
              size="xl"
              tone="primary"
              icon={<IconTavernOutline16 />}
              aria-label={t('tavernEntry')}
              onClick={onTavern}
            />
          ) : null}
          {onShare ? (
            <IconButton
              size="xl"
              tone="primary"
              icon={<IconShareOutline16 />}
              aria-label={t('shareEntry')}
              onClick={onShare}
            />
          ) : null}
          <IconButton
            size="xl"
            tone="primary"
            icon={<IconNewChatOutline20 />}
            aria-label={t('newChat')}
            onClick={() => newChat()}
          />
        </>
      )}
    </div>
  )
}
