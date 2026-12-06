import clsx from 'clsx'
import { useEffect, useState } from 'react'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import {
  resetAgentTools,
  setAgentToolEnabled,
  setAgentToolsEnabled,
  setAllAgentTools,
  useAgentTools,
} from '../../services/agent/agentToolSettings.js'
import { AGENT_TOOLS, agentToolSupported } from '../../services/agent/tools.js'
import { envRequest, type SandboxMode } from '../../services/agent/environment.js'
import {
  setAgentDirectoryReadBodies,
  setAgentDirectoryEnabled,
  setAgentSessionsEnabled,
  setAgentSubsessionDepth,
  setAgentSubsessionRounds,
  setSshEnvCwd,
  setSshEnvEnabled,
  setSshEnvHost,
  setSshEnvMode,
  setSshEnvToken,
  setSshEnvUrl,
} from '../../services/settings.js'
import { WORKSPACE_TOOLS } from '../../services/agent/workspaceTools.js'
import { SESSION_TOOLS } from '../../services/agent/sessionTools.js'
import { ParamControl } from './ParamControls.js'
import { setWorkspaceEnabled, useWorkspace } from '../../services/workspace/store.js'
import { useSettings } from '../../services/settings.js'
import { Switch } from '../base/Switch.js'
import { IconGenuiOutline16 } from '../base/icons.js'
import { Button } from '../base/Button.js'
import { Select } from '../base/Select.js'
import { showToast } from '../base/toastState.js'
import { clipboardReadPermission, readClipboardText } from '../../utils/clipboard.js'
import { CustomToolSetting } from './CustomToolSetting.js'
import settingsStyles from './Settings.module.css'
import styles from './AgentToolsSetting.module.css'

/**
 * 设置 → 浏览器工具。
 *
 * 主开关控制是否把工具下发给模型；下面是逐项开关，每一项都能单独关掉。
 * 浏览器能力（通知 / 定位 / 剪贴板）在部分环境下不可用，行上会标出来并禁用。
 */

type NotificationState = 'unsupported' | 'default' | 'granted' | 'denied'
type ClipboardState = 'checking' | 'granted' | 'denied' | 'prompt' | 'unsupported'

const readNotificationState = (): NotificationState => {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'unsupported'
  }
  return Notification.permission as NotificationState
}

const CLIPBOARD_STATE_KEY: Record<ClipboardState, TranslationKey> = {
  checking: 'agentToolsClipboardChecking',
  granted: 'agentToolsClipboardGranted',
  denied: 'agentToolsClipboardDenied',
  prompt: 'agentToolsClipboardPrompt',
  unsupported: 'agentToolsClipboardUnavailable',
}

export const AgentToolsSetting = () => {
  const t = useTranslate()
  const locale = useSettings((state) => state.locale)
  const enabled = useAgentTools((state) => state.enabled)
  const flags = useAgentTools((state) => state.flags)
  const [notification, setNotification] = useState<NotificationState>(readNotificationState)
  const [clipboard, setClipboard] = useState<ClipboardState>('checking')
  const workspaceEnabled = useWorkspace((state) => state.enabled)
  const zh = locale.startsWith('zh')
  const agentSessionsEnabled = useSettings((state) => state.agentSessionsEnabled)
  const agentDirectoryEnabled = useSettings((state) => state.agentDirectoryEnabled)
  const agentDirectoryReadBodies = useSettings((state) => state.agentDirectoryReadBodies)
  const agentSubsessionDepth = useSettings((state) => state.agentSubsessionDepth)
  const agentSubsessionRounds = useSettings((state) => state.agentSubsessionRounds)

  // 通知权限可能在别处变更，切回这个分组时重新读一次
  useEffect(() => {
    setNotification(readNotificationState())
  }, [])

  // 剪贴板权限同理；读数要求权限，设置页把状态标出来并可就地申请
  useEffect(() => {
    void clipboardReadPermission().then(setClipboard)
  }, [])

  const requestNotification = async () => {
    if (!('Notification' in window)) {
      showToast({ key: 'agentToolsNotifyUnsupported' })
      return
    }
    const permission = await Notification.requestPermission()
    setNotification(permission as NotificationState)
    showToast({
      key: permission === 'granted' ? 'agentToolsNotifyGranted' : 'agentToolsNotifyDenied',
    })
  }

  /** 在点击手势里发起读取，浏览器才会弹出剪贴板权限申请 */
  const requestClipboard = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) {
      setClipboard('unsupported')
      showToast({ key: 'agentToolsClipboardUnsupported' })
      return
    }
    const result = await readClipboardText()
    setClipboard(await clipboardReadPermission())
    showToast(
      result.ok
        ? { key: 'agentToolsClipboardGrantedToast' }
        : { key: 'agentToolsClipboardDeniedToast', type: 'error' }
    )
  }

  return (
    <>
      <div className={settingsStyles.groupTitle}>{t('agentToolsSectionTitle')}</div>
      <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('agentToolsMasterLabel')}</div>
          <div className={settingsStyles.description}>{t('agentToolsMasterDesc')}</div>
        </div>
        <Switch
          checked={enabled}
          onChange={setAgentToolsEnabled}
          label={t('agentToolsMasterLabel')}
        />
      </div>

      <div className={styles.actions}>
        <Button
          size="s"
          variant="outlined"
          onClick={() => {
            setAgentToolsEnabled(true)
            setAllAgentTools(true)
          }}
        >
          {t('agentToolsEnableAll')}
        </Button>
        <Button size="s" variant="outlined" onClick={() => setAllAgentTools(false)}>
          {t('agentToolsDisableAll')}
        </Button>
        <Button
          size="s"
          variant="outlined"
          onClick={() => {
            resetAgentTools()
            showToast({ key: 'agentToolsResetDone' })
          }}
        >
          {t('agentToolsReset')}
        </Button>
      </div>

      <div className={styles.capabilities}>
        <span className={styles.capability} data-ok={notification === 'granted' || undefined}>
          {t('agentToolsCapNotify')}：{t(`agentToolsNotify_${notification}`)}
        </span>
        <span className={styles.capability} data-ok={clipboard === 'granted' || undefined}>
          {t('agentToolsCapClipboard')}：{t(CLIPBOARD_STATE_KEY[clipboard])}
        </span>
        {clipboard === 'prompt' || clipboard === 'denied' ? (
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => void requestClipboard()}
          >
            {t('agentToolsClipboardRequest')}
          </button>
        ) : null}
        <span className={styles.capability}>
          {t('agentToolsCapLocation')}：
          {t('geolocation' in navigator ? 'agentToolsCapAvailable' : 'agentToolsCapUnavailable')}
        </span>
        {notification === 'default' ? (
          <button
            type="button"
            className={styles.linkButton}
            onClick={() => void requestNotification()}
          >
            {t('agentToolsNotifyRequest')}
          </button>
        ) : null}
      </div>

      <div className={settingsStyles.groupTitle}>{t('agentToolsListTitle')}</div>
      <div className={styles.list}>
        {AGENT_TOOLS.map((tool) => {
          const supported = agentToolSupported(tool)
          const checked = enabled && flags[tool.id] !== false
          const label = zh ? tool.label : tool.labelEn
          const summary = zh ? tool.summary : tool.summaryEn
          return (
            <div
              key={tool.id}
              className={styles.tool}
              data-off={!supported || undefined}
              data-enabled={checked || undefined}
            >
              <div className={styles.toolText}>
                <div className={styles.toolHead}>
                  {tool.id === 'show_genui' ? (
                    <span className={styles.toolIcon} aria-hidden>
                      <IconGenuiOutline16 />
                    </span>
                  ) : null}
                  <span className={styles.toolLabel}>{label}</span>
                  {tool.requiresApproval ? (
                    <span className={styles.chip} data-tone="confirm">
                      {t('agentToolsChipConfirm')}
                    </span>
                  ) : null}
                  <span className={styles.chip} data-tone={tool.risk}>
                    {t(`agentToolsRisk_${tool.risk}`)}
                  </span>
                  {!supported ? (
                    <span className={styles.chip} data-tone="off">
                      {t('agentToolsChipUnsupported')}
                    </span>
                  ) : null}
                </div>
                <div className={styles.toolSummary}>{summary}</div>
              </div>
              <Switch
                checked={checked}
                disabled={!supported || !enabled}
                onChange={(value) => setAgentToolEnabled(tool.id, value)}
                label={label}
              />
            </div>
          )
        })}
      </div>
      <div className={styles.note}>{t('agentToolsFootnote')}</div>

      <CustomToolSetting />

      <div className={settingsStyles.groupTitle}>{t('agentWorkspaceToolsTitle')}</div>
      <div className={styles.workspaceGate}>
        <div className={styles.workspaceGateText}>
          <div className={styles.workspaceGateLabel}>{t('agentWorkspaceGateLabel')}</div>
          <div className={styles.workspaceGateDesc}>{t('agentWorkspaceGateDesc')}</div>
        </div>
        <Switch
          checked={workspaceEnabled}
          onChange={setWorkspaceEnabled}
          label={t('agentWorkspaceGateLabel')}
        />
      </div>
      <div className={styles.list}>
        {WORKSPACE_TOOLS.map((tool) => {
          const checked = workspaceEnabled && enabled && flags[tool.id] !== false
          const label = zh ? tool.label : tool.labelEn
          const summary = zh ? tool.summary : tool.summaryEn
          return (
            <div
              key={tool.id}
              className={styles.tool}
              data-off={!workspaceEnabled || undefined}
              data-enabled={checked || undefined}
            >
              <div className={styles.toolText}>
                <div className={styles.toolHead}>
                  <span className={styles.toolLabel}>{label}</span>
                  {tool.requiresApproval ? (
                    <span className={styles.chip} data-tone="confirm">
                      {t('agentToolsChipConfirm')}
                    </span>
                  ) : null}
                  <span className={styles.chip} data-tone={tool.risk}>
                    {t(`agentToolsRisk_${tool.risk}`)}
                  </span>
                  {!workspaceEnabled ? (
                    <span className={styles.chip} data-tone="off">
                      {t('agentWorkspaceChipOff')}
                    </span>
                  ) : null}
                </div>
                <div className={styles.toolSummary}>{summary}</div>
              </div>
              <Switch
                checked={checked}
                disabled={!workspaceEnabled || !enabled}
                onChange={(value) => setAgentToolEnabled(tool.id, value)}
                label={label}
              />
            </div>
          )
        })}
      </div>
      <div className={styles.note}>{t('agentWorkspaceToolsNote')}</div>
      <div className={settingsStyles.groupTitle}>{t('agentSessionsSection')}</div>
      <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('agentDirectoryEnable')}</div>
          <div className={settingsStyles.description}>{t('agentDirectoryEnableDesc')}</div>
        </div>
        <Switch
          checked={agentDirectoryEnabled}
          onChange={setAgentDirectoryEnabled}
          label={t('agentDirectoryEnable')}
        />
      </div>
      <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('agentSessionsEnable')}</div>
          <div className={settingsStyles.description}>{t('agentSessionsEnableDesc')}</div>
        </div>
        <Switch
          checked={agentSessionsEnabled}
          onChange={setAgentSessionsEnabled}
          label={t('agentSessionsEnable')}
        />
      </div>
      {agentDirectoryEnabled ? (
        <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
          <div className={settingsStyles.text}>
            <div className={settingsStyles.label}>{t('agentDirectoryBodies')}</div>
            <div className={settingsStyles.description}>{t('agentDirectoryBodiesDesc')}</div>
          </div>
          <Switch
            checked={agentDirectoryReadBodies}
            onChange={setAgentDirectoryReadBodies}
            label={t('agentDirectoryBodies')}
          />
        </div>
      ) : null}
      <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('agentSubsessionDepthLabel')}</div>
          <div className={settingsStyles.description}>{t('agentSubsessionDepthDesc')}</div>
        </div>
        <ParamControl
          label={t('agentSubsessionDepthLabel')}
          value={agentSubsessionDepth}
          min={1}
          max={8}
          step={1}
          onChange={(value) => setAgentSubsessionDepth(value ?? 2)}
        />
      </div>
      <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('agentSubsessionRoundsLabel')}</div>
          <div className={settingsStyles.description}>{t('agentSubsessionRoundsDesc')}</div>
        </div>
        <ParamControl
          label={t('agentSubsessionRoundsLabel')}
          value={agentSubsessionRounds}
          min={1}
          max={20}
          step={1}
          onChange={(value) => setAgentSubsessionRounds(value ?? 6)}
        />
      </div>
      {agentSessionsEnabled || agentDirectoryEnabled ? (
        <div className={styles.list}>
          {SESSION_TOOLS.map((tool) => {
            const gated = tool.id === 'list_sessions' ? agentDirectoryEnabled : agentSessionsEnabled
            const checked = enabled && gated && flags[tool.id] !== false
            const label = zh ? tool.label : tool.labelEn
            const summary = zh ? tool.summary : tool.summaryEn
            return (
              <div
                key={tool.id}
                className={styles.tool}
                data-off={!gated || undefined}
                data-enabled={checked || undefined}
              >
                <div className={styles.toolText}>
                  <div className={styles.toolHead}>
                    <span className={styles.toolLabel}>{label}</span>
                    {tool.requiresApproval ? (
                      <span className={styles.chip} data-tone="confirm">
                        {t('agentToolsChipConfirm')}
                      </span>
                    ) : null}
                    <span className={styles.chip} data-tone={tool.risk}>
                      {t(`agentToolsRisk_${tool.risk}`)}
                    </span>
                    {!gated ? (
                      <span className={styles.chip} data-tone="off">
                        {t('agentWorkspaceChipOff')}
                      </span>
                    ) : null}
                  </div>
                  <div className={styles.toolSummary}>{summary}</div>
                </div>
                <Switch
                  checked={checked}
                  onChange={(value) => setAgentToolEnabled(tool.id, value)}
                  label={label}
                />
              </div>
            )
          })}
        </div>
      ) : null}

      <SshEnvSettings />
    </>
  )
}

/**
 * SSH 环境（Environment 插件移植）：开关、网关地址、令牌、主机、默认目录与沙箱模式。
 * 浏览器无法直接连 TCP/22，执行统一经 WebSocket 网关（scripts/ssh-env-relay.mjs）
 * 调用系统 OpenSSH，沙箱策略随每次调用下发并在远端落实。
 */
const SshEnvSettings = () => {
  const t = useTranslate()
  const enabled = useSettings((state) => state.sshEnvEnabled)
  const url = useSettings((state) => state.sshEnvUrl)
  const token = useSettings((state) => state.sshEnvToken)
  const host = useSettings((state) => state.sshEnvHost)
  const cwd = useSettings((state) => state.sshEnvCwd)
  const mode = useSettings((state) => state.sshEnvMode)
  const [testing, setTesting] = useState(false)

  const test = async () => {
    if (url === '' || host === '') {
      showToast({ key: 'sshEnvTestNeedFields', type: 'error' })
      return
    }
    setTesting(true)
    try {
      const info = (await envRequest(url, token, 'ping', { host }, { timeoutMs: 10000 })) as {
        node?: string
        bwrap?: boolean
        ripgrep?: boolean
      }
      showToast({
        key: 'sshEnvTestOk',
        params: {
          info: `node ${info.node ?? '?'} · bwrap ${info.bwrap ? 'yes' : 'no'} · rg ${info.ripgrep ? 'yes' : 'no'}`,
        },
      })
    } catch (error) {
      showToast({
        key: 'sshEnvTestFailed',
        params: { message: String(error).slice(0, 120) },
        type: 'error',
      })
    } finally {
      setTesting(false)
    }
  }

  return (
    <>
      <div className={settingsStyles.groupTitle}>{t('sshEnvSectionTitle')}</div>
      <div className={clsx(settingsStyles.cell, settingsStyles.row)}>
        <div className={settingsStyles.text}>
          <div className={settingsStyles.label}>{t('sshEnvEnableLabel')}</div>
          <div className={settingsStyles.description}>{t('sshEnvEnableDesc')}</div>
        </div>
        <Switch checked={enabled} onChange={setSshEnvEnabled} label={t('sshEnvEnableLabel')} />
      </div>
      <div className={styles.sshEnvFields}>
        <label className={settingsStyles.telemetryField}>
          <span className={settingsStyles.telemetryFieldLabel}>{t('sshEnvUrlLabel')}</span>
          <input
            type="url"
            className={settingsStyles.telemetryInput}
            aria-label={t('sshEnvUrlLabel')}
            placeholder="wss://relay.example.com:8712"
            value={url}
            onChange={(event) => setSshEnvUrl(event.target.value)}
          />
        </label>
        <label className={settingsStyles.telemetryField}>
          <span className={settingsStyles.telemetryFieldLabel}>{t('sshEnvTokenLabel')}</span>
          <input
            type="password"
            className={settingsStyles.telemetryInput}
            aria-label={t('sshEnvTokenLabel')}
            autoComplete="off"
            value={token}
            onChange={(event) => setSshEnvToken(event.target.value)}
          />
        </label>
        <label className={settingsStyles.telemetryField}>
          <span className={settingsStyles.telemetryFieldLabel}>{t('sshEnvHostLabel')}</span>
          <input
            type="text"
            className={settingsStyles.telemetryInput}
            aria-label={t('sshEnvHostLabel')}
            placeholder="bastion / user@10.0.0.8"
            value={host}
            onChange={(event) => setSshEnvHost(event.target.value)}
          />
        </label>
        <label className={settingsStyles.telemetryField}>
          <span className={settingsStyles.telemetryFieldLabel}>{t('sshEnvCwdLabel')}</span>
          <input
            type="text"
            className={settingsStyles.telemetryInput}
            aria-label={t('sshEnvCwdLabel')}
            placeholder="/home/me/project"
            value={cwd}
            onChange={(event) => setSshEnvCwd(event.target.value)}
          />
        </label>
        <div className={settingsStyles.telemetryField}>
          <span className={settingsStyles.telemetryFieldLabel}>{t('sshEnvModeLabel')}</span>
          <Select
            ariaLabel={t('sshEnvModeLabel')}
            value={mode}
            options={[
              { value: 'read-only', label: t('sshEnvModeReadOnly') },
              { value: 'workspace-write', label: t('sshEnvModeWorkspaceWrite') },
              { value: 'danger-full-access', label: t('sshEnvModeFullAccess') },
            ]}
            onChange={(value) => setSshEnvMode(value as SandboxMode)}
          />
        </div>
        <Button size="s" variant="outlined" disabled={testing} onClick={() => void test()}>
          {t(testing ? 'sshEnvTesting' : 'sshEnvTest')}
        </Button>
      </div>
      <div className={styles.note}>{t('sshEnvNote')}</div>
    </>
  )
}
