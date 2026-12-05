import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { copyText } from '../../utils/clipboard.js'
import type { ShareEncryption } from '../../services/share/crypto.js'
import { SHARE_ENCRYPTION_LABELS } from './labels.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { showToast } from '../base/toastState.js'
import styles from './ShareLinkDialog.module.css'

/**
 * 分享链接结果弹窗：与官方一致先给出「创建并复制」的结果，再展示链接本身、
 * 复制按钮与「任何获得链接的人都可以查看」的提醒。
 */
export const ShareLinkDialog = ({
  link,
  backend,
  sealed,
  localOnly,
  onClose,
}: {
  link: string | null
  backend: 'fragment' | 'paste'
  /** 加密分享：算法、是否阅后即焚与是否需要密码 */
  sealed: { algorithm: ShareEncryption; burn: boolean; password: boolean } | null
  /** 链接指向本机地址：别人打不开，提示去填分享站点 */
  localOnly: boolean
  onClose: () => void
}) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  if (link === null) {
    return null
  }
  const copy = async () => {
    if (await copyText(link)) {
      setCopied(true)
      showToast({ key: 'shareLinkCopiedToast' })
    } else {
      showToast({ key: 'shareLinkCopyFailed' })
    }
  }
  return (
    <Modal
      title={t('shareLinkDialogTitle')}
      closable
      onClose={onClose}
      footer={
        <Button size="m" variant="outlined" onClick={onClose}>
          {t('close')}
        </Button>
      }
    >
      <p className={styles.warning}>{t('shareLinkWarning')}</p>
      <div className={styles.linkRow}>
        <input
          className={styles.link}
          readOnly
          value={link}
          aria-label={t('shareLinkDialogTitle')}
          onFocus={(event) => event.target.select()}
        />
        <Button size="s" variant="outlined" onClick={copy}>
          {copied ? t('copied') : t('copy')}
        </Button>
      </div>
      {sealed !== null ? (
        <p className={styles.sealedNote}>
          {t(sealed.burn ? 'shareSealedNote' : 'shareSealedNoteNoBurn', {
            alg: t(SHARE_ENCRYPTION_LABELS[sealed.algorithm]),
          })}
          {sealed.password ? ` ${t('shareSealedPasswordNote')}` : ''}
        </p>
      ) : null}
      {localOnly ? <p className={styles.localNote}>{t('shareLocalhostNote')}</p> : null}
      <p className={styles.note}>
        {backend === 'paste' ? t('shareLinkPasteNote') : t('shareLinkFragmentNote')}
      </p>
    </Modal>
  )
}
