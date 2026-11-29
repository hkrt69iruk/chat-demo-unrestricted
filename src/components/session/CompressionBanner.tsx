import { useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { compressSession } from '../../services/chat/compression.js'
import { setSessionCompression, setSessionCompressionSummary } from '../../services/chat/store.js'
import type { Session } from '../../services/chat/types.js'
import { useSettings } from '../../services/settings.js'
import { copyText } from '../../utils/clipboard.js'
import { Button } from '../base/Button.js'
import { showToast } from '../base/toastState.js'
import styles from './SessionView.module.css'

/** 与输入框状态条一致的紧凑写法 */
const formatTokens = (value: number): string => {
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1)}M`
  }
  if (value >= 10_000) {
    return `${Math.round(value / 1000)}k`
  }
  if (value >= 1000) {
    return `${(value / 1000).toFixed(1)}k`
  }
  return String(value)
}

const FAILED_TOAST = {
  tooShort: 'compressTooShort',
  busy: 'compressFailed',
  noKey: 'compressNeedApiKey',
  error: 'compressFailed',
  notSummary: 'compressNotSummary',
} as const

/**
 * 压缩摘要提示条：点标题展开摘要正文，可复制、就地编辑、重新压缩或清除。
 * 摘要本身是派生数据，只在本地保存，编辑后下一次请求立即生效。
 */
export const CompressionBanner = ({ session }: { session: Session }) => {
  const t = useTranslate()
  const apiKey = useSettings((state) => state.apiKey) ?? ''
  const locale = useSettings((state) => state.locale)
  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  const compression = session.compression
  if (!compression) {
    return null
  }

  const save = () => {
    if (setSessionCompressionSummary(session.id, draft)) {
      showToast({ key: 'compressSummarySaved' })
      setEditing(false)
    } else {
      showToast({ key: 'compressSummaryEmpty' })
    }
  }

  const regenerate = () => {
    if (!apiKey) {
      showToast({ key: 'compressNeedApiKey' })
      return
    }
    setBusy(true)
    void compressSession(session, apiKey, locale)
      .then((outcome) => {
        if (outcome.ok) {
          setSessionCompression(session.id, outcome.compression)
          setEditing(false)
          showToast({ key: 'compressDone' })
        } else {
          showToast({ key: FAILED_TOAST[outcome.reason] })
        }
      })
      .finally(() => setBusy(false))
  }

  return (
    <div
      className={styles.compressBlock}
      data-compression-banner
      data-open={open ? true : undefined}
    >
      <div className={styles.promptNotice}>
        <button
          type="button"
          className={styles.compressToggle}
          aria-expanded={open}
          onClick={() => {
            setOpen((value) => !value)
            setEditing(false)
          }}
          data-compression-toggle
        >
          <span className={styles.compressToggleIcon} aria-hidden>
            {open ? '▾' : '▸'}
          </span>
          {t('sessionCompressed', { rounds: compression.rounds })}
        </button>
        <button
          type="button"
          className={styles.promptNoticeAction}
          onClick={() => {
            setSessionCompression(session.id, null)
            setOpen(false)
            setEditing(false)
          }}
        >
          {t('sessionCompressClear')}
        </button>
      </div>
      {open ? (
        <div className={styles.compressPanel} data-compression-panel>
          <div className={styles.compressMeta}>
            {t('compressSummaryMeta', {
              rounds: compression.rounds,
              saved: formatTokens(compression.savedTokens ?? 0),
            })}
          </div>
          {editing ? (
            <textarea
              className={styles.compressEditor}
              value={draft}
              aria-label={t('compressSummaryTitle')}
              onChange={(event) => setDraft(event.target.value)}
              data-compression-editor
            />
          ) : (
            <div className={styles.compressSummary} data-compression-summary>
              {compression.summary}
            </div>
          )}
          <div className={styles.compressActions}>
            {editing ? (
              <>
                <Button size="s" variant="primary" onClick={save}>
                  {t('compressSummarySave')}
                </Button>
                <Button size="s" variant="outlined" onClick={() => setEditing(false)}>
                  {t('compressSummaryCancel')}
                </Button>
              </>
            ) : (
              <>
                <Button
                  size="s"
                  variant="outlined"
                  onClick={() => {
                    setDraft(compression.summary)
                    setEditing(true)
                  }}
                >
                  {t('compressSummaryEdit')}
                </Button>
                <Button
                  size="s"
                  variant="outlined"
                  onClick={() => {
                    void copyText(compression.summary).then((ok) =>
                      showToast({ key: ok ? 'copied' : 'copyFailed' })
                    )
                  }}
                >
                  {t('compressSummaryCopy')}
                </Button>
                <Button size="s" variant="outlined" disabled={busy} onClick={regenerate}>
                  {busy ? t('compressRunning') : t('compressSummaryRegenerate')}
                </Button>
              </>
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
