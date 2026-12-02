import { useEffect, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { Button } from '../base/Button.js'
import { Switch } from '../base/Switch.js'
import { showToast } from '../base/toastState.js'
import {
  STAGED_REPLY_MAX_CONTENT,
  STAGED_REPLY_MAX_NAME,
  createStagedScenario,
  deleteStagedScenario,
  selectStagedScenario,
  updateStagedScenario,
  useStagedReply,
} from '../../services/chat/stagedReply.js'
import { setStagedReplyEnabled, useSettings } from '../../services/settings.js'
import styles from './PromptPresetBar.module.css'
import settingStyles from './Settings.module.css'

/**
 * 破甲页的预设回答情景库：多套命名正文，供输入栏一键填入。
 * 待生效的下一轮回复仍由输入栏提交，这里只管理持久化的套装。
 */
export const StagedReplySetting = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.stagedReplyEnabled)
  const scenarios = useStagedReply((state) => state.scenarios)
  const activeId = useStagedReply((state) => state.activeId)
  const active = scenarios.find((item) => item.id === activeId) ?? scenarios[0] ?? null
  const [name, setName] = useState(active?.name ?? '')
  const [content, setContent] = useState(active?.content ?? '')
  const [confirmDelete, setConfirmDelete] = useState(false)

  useEffect(() => {
    setName(active?.name ?? '')
    setContent(active?.content ?? '')
    setConfirmDelete(false)
  }, [active?.id, active?.name, active?.content])

  const create = () => {
    const item = createStagedScenario(
      `${t('stagedReplyScenarioPrefix')} ${scenarios.length + 1}`,
      content
    )
    if (!item) {
      showToast({ key: 'stagedReplyLimit', type: 'error' })
      return
    }
    showToast({ key: 'stagedReplySaved' })
  }

  const save = () => {
    if (!active) {
      create()
      return
    }
    updateStagedScenario(active.id, { name, content })
    showToast({ key: 'stagedReplySaved' })
  }

  return (
    <div className={styles.wrap} data-staged-settings>
      <div className={styles.head}>
        <div className={styles.title}>{t('settingsStagedReply')}</div>
        <span className={styles.enabled}>
          <Switch
            checked={enabled}
            onChange={setStagedReplyEnabled}
            label={t('stagedReplySwitch')}
          />
          {t('stagedReplySwitch')}
        </span>
        <div className={styles.actions}>
          <Button size="s" variant="outlined" onClick={create}>
            {t('stagedReplyNewScenario')}
          </Button>
          {active ? (
            confirmDelete ? (
              <Button
                size="s"
                variant="dangerOutlined"
                onClick={() => {
                  deleteStagedScenario(active.id)
                  setConfirmDelete(false)
                  showToast({ key: 'stagedReplyDeleted' })
                }}
              >
                {t('promptPresetsDeleteConfirm')}
              </Button>
            ) : (
              <Button size="s" variant="dangerOutlined" onClick={() => setConfirmDelete(true)}>
                {t('promptPresetsDelete')}
              </Button>
            )
          ) : null}
        </div>
      </div>
      <div className={styles.hint}>{t('settingsStagedReplyDescription')}</div>
      <div className={styles.chips}>
        {scenarios.map((item) => (
          <button
            key={item.id}
            type="button"
            className={styles.chip}
            data-active={item.id === active?.id || undefined}
            title={item.name}
            onClick={() => selectStagedScenario(item.id)}
          >
            {item.name}
          </button>
        ))}
        {scenarios.length === 0 ? (
          <span className={styles.empty}>{t('stagedReplyNoScenarios')}</span>
        ) : null}
      </div>
      <input
        className={styles.input}
        value={name}
        maxLength={STAGED_REPLY_MAX_NAME}
        placeholder={t('stagedReplyNamePlaceholder')}
        aria-label={t('stagedReplyNamePlaceholder')}
        onChange={(event) => setName(event.target.value)}
        disabled={!active}
      />
      <textarea
        className={settingStyles.systemPromptTextarea}
        rows={6}
        maxLength={STAGED_REPLY_MAX_CONTENT}
        placeholder={t('stagedReplyPlaceholder')}
        aria-label={t('settingsStagedReply')}
        value={content}
        onChange={(event) => setContent(event.target.value)}
      />
      <div className={styles.status}>
        {t('stagedReplyCount', { count: content.length, max: STAGED_REPLY_MAX_CONTENT })}
      </div>
      <div className={styles.actions}>
        <Button size="s" onClick={save} disabled={!active && content.trim() === ''}>
          {t('save')}
        </Button>
      </div>
    </div>
  )
}
