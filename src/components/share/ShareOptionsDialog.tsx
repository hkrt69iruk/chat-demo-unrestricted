import { useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import type { ShareEncryption } from '../../services/share/crypto.js'
import type { ShareExpiry } from '../../services/share/expiry.js'
import { Button } from '../base/Button.js'
import { Modal } from '../base/Modal.js'
import { SHARE_ENCRYPTION_LABELS } from './labels.js'
import styles from './ShareOptionsDialog.module.css'

const EXPIRY_LABEL_KEYS: Record<ShareExpiry, TranslationKey> = {
  never: 'telemetryShareExpiryNever',
  '1h': 'telemetryShareExpiry1h',
  '24h': 'telemetryShareExpiry24h',
  '7d': 'telemetryShareExpiry7d',
  '30d': 'telemetryShareExpiry30d',
}

/**
 * 加密分享的创建前选项：可选的访问密码，同时回显当前算法、阅后即焚与有效期。
 * 不加密时不会弹这个框，保持「创建并复制」一键完成。
 */
export const ShareOptionsDialog = ({
  open,
  algorithm,
  burn,
  expiry,
  creating,
  onClose,
  onCreate,
}: {
  open: boolean
  algorithm: ShareEncryption
  burn: boolean
  expiry: ShareExpiry
  creating: boolean
  onClose: () => void
  onCreate: (password: string) => void
}) => {
  const t = useTranslate()
  const [password, setPassword] = useState('')
  if (!open) {
    return null
  }
  const close = () => {
    setPassword('')
    onClose()
  }
  return (
    <Modal
      title={t('shareOptionsTitle')}
      closable
      onClose={close}
      footer={
        <>
          <Button size="m" variant="outlined" onClick={close}>
            {t('cancel')}
          </Button>
          <Button
            size="m"
            onClick={() => {
              const value = password
              setPassword('')
              onCreate(value)
            }}
            disabled={creating}
          >
            {t('shareOptionsCreate')}
          </Button>
        </>
      }
    >
      <p className={styles.desc}>{t('shareOptionsDesc')}</p>
      <div className={styles.summary}>
        <span>{t('shareOptionsAlgorithm', { alg: t(SHARE_ENCRYPTION_LABELS[algorithm]) })}</span>
        <span>
          {t('shareOptionsFlags', {
            burn: t(burn ? 'shareOptionsOn' : 'shareOptionsOff'),
            expiry: t(EXPIRY_LABEL_KEYS[expiry]),
          })}
        </span>
      </div>
      <label className={styles.field}>
        <span className={styles.label}>{t('shareOptionsPasswordLabel')}</span>
        <input
          type="password"
          className={styles.input}
          value={password}
          autoComplete="new-password"
          placeholder={t('shareOptionsPasswordPlaceholder')}
          onChange={(event) => setPassword(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
              onCreate(password)
              setPassword('')
            }
          }}
        />
      </label>
      <p className={styles.hint}>{t('shareOptionsPasswordHint')}</p>
    </Modal>
  )
}
