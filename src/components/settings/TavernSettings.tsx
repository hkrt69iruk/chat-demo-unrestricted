import type { ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  setTavernBudgetPercent,
  setTavernBudgetTokens,
  setTavernContextPercent,
  setTavernDefaultPresetId,
  setTavernDefaultTemplateId,
  setTavernEnabled,
  setTavernMarkdown,
  setTavernRecursiveScan,
  setTavernScanDepth,
  setTavernTrimIncomplete,
  useSettings,
} from '../../services/settings.js'
import {
  setContextWindowOverride,
  useContextWindowOverride,
} from '../../services/chat/contextUsage.js'
import { useTavern, useTavernView } from '../../services/tavern/tavernStore.js'
import { Button } from '../base/Button.js'
import { Select } from '../base/Select.js'
import { Switch } from '../base/Switch.js'
import { ParamControl } from './ParamControls.js'
import styles from './TavernSettings.module.css'

/**
 * 设置 → 酒馆：SillyTavern 移植的全局行为开关（2.7.45 深度适配）。
 * 角色卡 / 世界书 / 模板 / 正则 / 人设等集合在顶栏「酒馆」视图里管理，这里只放全局默认与开关。
 */
export const TavernSettings = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.tavernEnabled)
  const scanDepth = useSettings((state) => state.tavernScanDepth)
  const budgetTokens = useSettings((state) => state.tavernBudgetTokens)
  const budgetPercent = useSettings((state) => state.tavernBudgetPercent)
  const contextPercent = useSettings((state) => state.tavernContextPercent)
  const windowOverride = useContextWindowOverride((state) => state.tokens)
  const recursive = useSettings((state) => state.tavernRecursiveScan)
  const trimIncomplete = useSettings((state) => state.tavernTrimIncomplete)
  const markdown = useSettings((state) => state.tavernMarkdown)
  const defaultPresetId = useSettings((state) => state.tavernDefaultPresetId)
  const defaultTemplateId = useSettings((state) => state.tavernDefaultTemplateId)
  const presets = useTavern((state) => state.presets)
  const templates = useTavern((state) => state.templates)
  const openTavern = useTavernView((state) => state.openTavern)

  const row = (label: string, desc: string, control: ReactNode) => (
    <div className={styles.cell} key={label}>
      <div className={styles.text}>
        <div className={styles.label}>{label}</div>
        <div className={styles.description}>{desc}</div>
      </div>
      {control}
    </div>
  )

  return (
    <div className={styles.section}>
      <div className={styles.groupTitle}>{t('tavernSettingsTitle')}</div>
      {row(
        t('tavernSettingsEnable'),
        t('tavernSettingsEnableDesc'),
        <Switch checked={enabled} onChange={setTavernEnabled} label={t('tavernSettingsEnable')} />
      )}

      <div className={styles.groupTitle}>{t('tavernSettingsWorldTitle')}</div>
      {row(
        t('tavernSettingsScanDepth'),
        t('tavernSettingsScanDepthDesc'),
        <div className={styles.paramControl}>
          <ParamControl
            label={t('tavernSettingsScanDepth')}
            value={scanDepth}
            min={1}
            max={10}
            step={1}
            onChange={(value) => setTavernScanDepth(value ?? 2)}
          />
        </div>
      )}
      {row(
        t('tavernSettingsBudget'),
        budgetPercent ? t('tavernSettingsBudgetPercentDesc') : t('tavernSettingsBudgetDesc'),
        <div className={styles.paramControl}>
          <ParamControl
            label={t('tavernSettingsBudget')}
            value={budgetTokens}
            min={budgetPercent ? 1 : 100}
            max={budgetPercent ? 100 : 32000}
            step={budgetPercent ? 1 : 128}
            onChange={(value) => setTavernBudgetTokens(value ?? (budgetPercent ? 25 : 1024))}
          />
        </div>
      )}
      {row(
        t('tavernSettingsBudgetPercent'),
        t('tavernSettingsBudgetPercentToggleDesc'),
        <Switch
          checked={budgetPercent}
          onChange={setTavernBudgetPercent}
          label={t('tavernSettingsBudgetPercent')}
        />
      )}
      {row(
        t('tavernSettingsRecursive'),
        t('tavernSettingsRecursiveDesc'),
        <Switch
          checked={recursive}
          onChange={setTavernRecursiveScan}
          label={t('tavernSettingsRecursive')}
        />
      )}

      <div className={styles.groupTitle}>{t('tavernSettingsContextTitle')}</div>
      {row(
        t('tavernSettingsContextPercent'),
        t('tavernSettingsContextPercentDesc'),
        <div className={styles.paramControl}>
          <ParamControl
            label={t('tavernSettingsContextPercent')}
            value={contextPercent}
            min={0}
            max={100}
            step={5}
            onChange={(value) => setTavernContextPercent(value ?? 80)}
          />
        </div>
      )}
      {row(
        t('tavernSettingsContextWindow'),
        t('tavernSettingsContextWindowDesc'),
        <div className={styles.paramControl}>
          <ParamControl
            label={t('tavernSettingsContextWindow')}
            value={windowOverride}
            min={0}
            max={1_000_000}
            step={1}
            onChange={(value) => setContextWindowOverride(value ?? 0)}
          />
        </div>
      )}

      <div className={styles.groupTitle}>{t('tavernSettingsOutputTitle')}</div>
      {row(
        t('tavernSettingsTrimIncomplete'),
        t('tavernSettingsTrimIncompleteDesc'),
        <Switch
          checked={trimIncomplete}
          onChange={setTavernTrimIncomplete}
          label={t('tavernSettingsTrimIncomplete')}
        />
      )}
      {row(
        t('tavernSettingsMarkdown'),
        t('tavernSettingsMarkdownDesc'),
        <Switch
          checked={markdown}
          onChange={setTavernMarkdown}
          label={t('tavernSettingsMarkdown')}
        />
      )}

      <div className={styles.groupTitle}>{t('tavernSettingsDefaultsTitle')}</div>
      {row(
        t('tavernSettingsDefaultPreset'),
        t('tavernSettingsDefaultPresetDesc'),
        <Select
          value={defaultPresetId}
          options={[
            { value: '', label: t('tavernPresetGlobal') },
            ...presets.map((preset) => ({ value: preset.id, label: preset.name || '—' })),
          ]}
          onChange={setTavernDefaultPresetId}
          ariaLabel={t('tavernSettingsDefaultPreset')}
        />
      )}
      {row(
        t('tavernSettingsDefaultTemplate'),
        t('tavernSettingsDefaultTemplateDesc'),
        <Select
          value={defaultTemplateId}
          options={[
            { value: '', label: t('tavernTemplateBuiltin') },
            ...templates.map((template) => ({ value: template.id, label: template.name || '—' })),
          ]}
          onChange={setTavernDefaultTemplateId}
          ariaLabel={t('tavernSettingsDefaultTemplate')}
        />
      )}

      <div className={styles.cell}>
        <div className={styles.text}>
          <div className={styles.label}>{t('tavernSettingsManage')}</div>
          <div className={styles.description}>{t('tavernSettingsManageDesc')}</div>
        </div>
        <div className={styles.actions}>
          <Button variant="outlined" size="m" onClick={() => openTavern('cards')}>
            {t('tavernEntry')}
          </Button>
        </div>
      </div>

      <div className={styles.note}>{t('tavernLicenseNote')}</div>
    </div>
  )
}
