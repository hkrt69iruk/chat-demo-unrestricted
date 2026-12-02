import clsx from 'clsx'
import { useEffect, useState } from 'react'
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
 *
 * 卡片结构与交互直接对齐「自定义思维链」：头部开关、输入区、计数与状态、说明、底部操作，
 * 尺寸、圆角、配色共用同一套样式；打开时**不聚焦输入框**，避免手机上一点开就弹输入法。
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
  const pendingAt = useStagedReply((state) => {
    const pending = state.pending
    return pending && pending.sessionId === sessionId ? pending.at : 0
  })
  const staged = useStagedReply((state) => {
    const pending = state.pending
    // 徽标必须跟着开关走：功能关闭时不显示「已预设」，否则点了却不会生效。
    if (!enabled || !pending || pending.sessionId !== sessionId) {
      return null
    }
    if (Date.now() - pending.at > STAGED_REPLY_TTL_MS) {
      return null
    }
    return pending.text
  })
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  // 到期时强制重渲染一次，把「已预设」徽标收掉；否则 selector 里的 Date.now() 不重算，
  // 标签会一直亮着，用户以为还有效，下一条消息却直接走真实模型。
  const [, expireTick] = useState(0)
  useEffect(() => {
    if (!pendingAt) {
      return
    }
    const remain = pendingAt + STAGED_REPLY_TTL_MS - Date.now()
    if (remain <= 0) {
      expireTick((value) => value + 1)
      return
    }
    const timer = window.setTimeout(() => expireTick((value) => value + 1), remain)
    return () => window.clearTimeout(timer)
  }, [pendingAt])
  const [note, setNote] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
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
        className={clsx(triggerClassName, staged && selectedClassName, open && styles.active)}
        aria-label={t('stagedReplySwitch')}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-staged-toggle
        data-staged={staged ? true : undefined}
        data-staged-badge={staged ? true : undefined}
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
                className={styles.textarea}
                aria-label={t('stagedReplyTitle')}
                rows={6}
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
                <span className={styles.status} data-off={!enabled || undefined}>
                  {!enabled
                    ? t('stagedReplyDisabled')
                    : staged
                      ? t('stagedReplyPendingHint')
                      : ''}
                </span>
              </div>
              <div className={styles.hint}>{t('stagedReplyHint')}</div>
              {note ? <div className={styles.note}>{note}</div> : null}
              <div className={styles.actions}>
                <button
                  type="button"
                  className={styles.textButton}
                  disabled={text.trim() === ''}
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
                <button
                  type="button"
                  className={styles.textButton}
                  onClick={() => {
                    if (staged) {
                      clearStagedReply()
                      showToast({ key: 'stagedReplyCleared' })
                      return
                    }
                    close()
                  }}
                >
                  {staged ? t('stagedReplyClear') : t('cancel')}
                </button>
                <div className={styles.endActions}>
                  <Button size="s" onClick={stage}>
                    {t('stagedReplyStage')}
                  </Button>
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
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
