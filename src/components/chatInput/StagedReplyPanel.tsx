import clsx from 'clsx'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { Button } from '../base/Button.js'
import { IconRobotOutline16, IconSettingsOutline16 } from '../base/icons.js'
import { Switch } from '../base/Switch.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { useTranslate } from '../../i18n/index.js'
import {
  STAGED_REPLY_MAX_CONTENT,
  STAGED_REPLY_TTL_MS,
  clearStagedReply,
  createStagedScenario,
  stageReply,
  useStagedReply,
} from '../../services/chat/stagedReply.js'
import { setStagedReplyEnabled, useSettings } from '../../services/settings.js'
import { showToast } from '../base/toastState.js'
import styles from './StagedReplyPanel.module.css'

const preview = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > 18 ? `${line.slice(0, 18)}…` : line
}

/**
 * 输入栏「预设回答」：写好下一轮助手回复，发送任意消息后作为普通 assistant 消息入库，不调用模型。
 */
export const StagedReplyButton = ({
  sessionId,
  triggerClassName,
  selectedClassName,
  labelClassName,
}: {
  sessionId: string | null
  triggerClassName: string
  selectedClassName: string
  labelClassName: string
}) => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.stagedReplyEnabled)
  const scenarios = useStagedReply((state) => state.scenarios)
  const staged = useStagedReply((state) => {
    const pending = state.pending
    if (!pending || pending.sessionId !== sessionId) {
      return null
    }
    if (Date.now() - pending.at > STAGED_REPLY_TTL_MS) {
      return null
    }
    return pending.text
  })
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, {
    side: 'top',
    align: 'start',
    offset: 8,
    maxHeight: 460,
    minSpace: 240,
    measureKey: text,
  })
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false), { captureEscape: true })

  useEffect(() => {
    if (open) {
      inputRef.current?.focus()
    }
  }, [open])

  const close = () => {
    setOpen(false)
    setNote('')
  }

  const stage = () => {
    if (!enabled) {
      setNote(t('stagedReplyDisabled'))
      return
    }
    if (!stageReply(sessionId, text)) {
      setNote(t('stagedReplyEmpty'))
      return
    }
    setNote('')
    close()
    showToast({ key: 'stagedReplyStaged' })
  }

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={clsx(
          triggerClassName,
          staged && selectedClassName,
          open && styles.active,
          !enabled && styles.off
        )}
        aria-label={t('stagedReplySwitch')}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-staged-toggle
        data-staged={staged ? true : undefined}
        data-staged-badge={staged ? true : undefined}
        data-off={!enabled || undefined}
        title={staged ? t('stagedReplyBadge', { preview: preview(staged) }) : t('stagedReplyHint')}
        onClick={() => setOpen((value) => !value)}
      >
        <IconRobotOutline16 />
        <span className={labelClassName}>{t('stagedReplySwitch')}</span>
      </button>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.panel}
              style={position ?? undefined}
              role="dialog"
              aria-label={t('stagedReplyTitle')}
              data-staged-panel
            >
              <div className={styles.head}>
                <span className={styles.title}>{t('stagedReplyTitle')}</span>
                <Switch
                  checked={enabled}
                  onChange={setStagedReplyEnabled}
                  label={t('stagedReplySwitch')}
                />
              </div>
              <div className={styles.hint}>
                {enabled ? t('stagedReplyHint') : t('stagedReplyDisabledHint')}
              </div>
              {scenarios.length > 0 ? (
                <div className={styles.chips}>
                  {scenarios.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className={styles.chip}
                      data-active={item.id === picked || undefined}
                      title={item.name}
                      onClick={() => {
                        setPicked(item.id)
                        setText(item.content)
                        setNote('')
                      }}
                    >
                      {item.name}
                    </button>
                  ))}
                </div>
              ) : null}
              <textarea
                ref={inputRef}
                className={styles.textarea}
                aria-label={t('stagedReplyTitle')}
                rows={5}
                disabled={!enabled}
                maxLength={STAGED_REPLY_MAX_CONTENT}
                placeholder={t('stagedReplyPlaceholder')}
                value={text}
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Escape') {
                    event.preventDefault()
                    close()
                  }
                  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                    event.preventDefault()
                    stage()
                  }
                }}
              />
              <div className={styles.meta}>
                <span>
                  {t('stagedReplyCount', { count: text.length, max: STAGED_REPLY_MAX_CONTENT })}
                </span>
                {staged ? <span>{t('stagedReplyPendingHint')}</span> : null}
              </div>
              {note ? <div className={styles.note}>{note}</div> : null}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={text.trim() === '' || !enabled}
                  onClick={() => {
                    const item = createStagedScenario(t('stagedReplyScenarioPrefix'), text)
                    if (!item) {
                      showToast({ key: 'stagedReplyLimit', type: 'error' })
                      return
                    }
                    setPicked(item.id)
                    showToast({ key: 'stagedReplySaved' })
                  }}
                >
                  {t('stagedReplySaveScenario')}
                </button>
                <Button
                  variant="outlined"
                  size="s"
                  className={styles.settingsButton}
                  onClick={() => {
                    close()
                    openSettings('prompt')
                  }}
                >
                  <IconSettingsOutline16 />
                  {t('stagedReplyOpenSettings')}
                </Button>
              </div>
              <div className={styles.row}>
                {staged ? (
                  <Button
                    size="s"
                    variant="outlined"
                    onClick={() => {
                      clearStagedReply()
                      showToast({ key: 'stagedReplyCleared' })
                    }}
                  >
                    {t('stagedReplyClear')}
                  </Button>
                ) : (
                  <Button size="s" variant="outlined" onClick={close}>
                    {t('cancel')}
                  </Button>
                )}
                <Button size="s" onClick={stage} disabled={!enabled}>
                  {t('stagedReplyStage')}
                </Button>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
