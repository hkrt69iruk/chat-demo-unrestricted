import { Select } from '../base/Select.js'
import { fetchRemoteModels } from '../../services/api/models.js'
import { ApiError } from '../../services/api/transport.js'
import { providerIdentity, type ApiProtocol } from '../../services/api/provider.js'
import { useEffect, useState } from 'react'
import { IconEditOutline16 } from '../base/icons.js'
import {
  setApiProvider,
  setProviderConfig,
  setModel,
  useSettings,
} from '../../services/settings.js'
import { useIsMobile } from '../../app/viewport.js'
import { IconButton } from '../base/IconButton.js'
import { useApiKeyForm } from './useApiKeyForm.js'
import { useTranslate } from '../../i18n/index.js'
import styles from './Settings.module.css'

/** API Key 的编辑状态：输入框与移动端底部的「确定」按钮共用 */
export const useApiKeyEditor = () => {
  const apiKey = useSettings((state) => state.apiKey)
  const identity = useSettings(
    (state) => state.apiProvider + providerIdentity(state.providerConfig) + state.credentialRevision
  )
  const [editing, setEditing] = useState(false)
  useEffect(() => setEditing(false), [identity])
  const baseUrl = useSettings((state) => state.providerConfig.baseUrl)
  const [endpointDraft, setEndpointDraft] = useState(baseUrl)
  useEffect(() => setEndpointDraft(baseUrl), [baseUrl, identity])
  const form = useApiKeyForm(() => setEditing(false), endpointDraft)
  return {
    endpointDraft,
    setEndpointDraft,
    apiKey,
    editing,
    setEditing,
    form,
    showInput: !apiKey || editing,
  }
}

type ApiKeyEditor = ReturnType<typeof useApiKeyEditor>

/** API Key：保存后只显示掩码，点编辑按钮才能重新输入 */
export const ApiKeyField = ({ editor }: { editor: ApiKeyEditor }) => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const { apiKey, editing, setEditing, form, showInput } = editor
  const provider = useSettings((state) => state.apiProvider)
  const config = useSettings((state) => state.providerConfig)
  const model = useSettings((state) => state.model)
  const url = editor.endpointDraft
  const setUrl = editor.setEndpointDraft
  const revision = useSettings((state) => state.credentialRevision)
  const [modelId, setModelId] = useState(model)
  const [configError, setConfigError] = useState('')
  const [models, setModels] = useState<Array<{ value: string; label: string }>>([])
  const [fetching, setFetching] = useState(false)
  useEffect(() => {
    setUrl(config.baseUrl)
    setConfigError('')
    setModels([])
    setFetching(false)
  }, [config, revision, setUrl])
  useEffect(() => setModelId(model), [model])
  const saveUrl = () => {
    try {
      setProviderConfig({ ...config, baseUrl: url })
      setConfigError('')
    } catch (error) {
      setConfigError(error instanceof Error ? error.message : String(error))
    }
  }
  const saveModel = () => {
    const active = useSettings.getState()
    if (
      active.apiProvider === 'other' &&
      providerIdentity(active.providerConfig) === providerIdentity(config)
    ) {
      setModel(modelId)
    }
  }
  const fetchModels = async () => {
    const identity = providerIdentity(config)
    const requestRevision = revision
    const isCurrent = () => {
      const active = useSettings.getState()
      return (
        active.apiProvider === 'other' &&
        active.credentialRevision === requestRevision &&
        providerIdentity(active.providerConfig) === identity
      )
    }
    setFetching(true)
    setConfigError('')
    try {
      const result = await fetchRemoteModels(apiKey ?? '')
      if (
        useSettings.getState().credentialRevision === requestRevision &&
        useSettings.getState().apiProvider === 'other' &&
        providerIdentity(useSettings.getState().providerConfig) === identity
      ) {
        setModels(result.map((item) => ({ value: item.id, label: item.label })))
      }
    } catch (error) {
      if (isCurrent()) {
        setConfigError(
          error instanceof ApiError && error.localMessage
            ? t(error.localMessage.key, error.localMessage.params)
            : error instanceof Error
              ? error.message
              : String(error)
        )
      }
    } finally {
      if (isCurrent()) {
        setFetching(false)
      }
    }
  }

  return (
    <>
      <div className={styles.cell}>
        <div className={styles.apiKey}>
          <div className={styles.label}>{t('apiProviderLabel')}</div>
          <div className={styles.providerButtons} role="group" aria-label="API">
            <button
              type="button"
              aria-pressed={provider === 'deepseek'}
              onClick={() => setApiProvider('deepseek')}
            >
              {t('apiProviderOfficial')}
            </button>
            <button
              type="button"
              aria-pressed={provider === 'other'}
              onClick={() => setApiProvider('other')}
            >
              {t('apiOtherProviders')}
            </button>
          </div>
        </div>
      </div>
      {provider === 'other' ? (
        <div className={styles.cell}>
          <div className={styles.apiKey}>
            <div className={styles.label}>{t('apiProtocolType')}</div>
            <p className={styles.providerHint}>{t('apiProtocolDescription')}</p>
            <Select<ApiProtocol>
              value={config.protocol}
              ariaLabel={t('apiProtocolSelect')}
              options={[
                { value: 'chat-completions', label: t('apiProtocolChat') },
                { value: 'responses', label: t('apiProtocolResponses') },
                { value: 'anthropic', label: t('apiProtocolAnthropic') },
                { value: 'gemini', label: t('apiProtocolGemini') },
              ]}
              onChange={(protocol) => {
                try {
                  setProviderConfig({ ...config, protocol })
                  setConfigError('')
                } catch (error) {
                  setConfigError(error instanceof Error ? error.message : String(error))
                }
              }}
            />
            <label className={styles.label} htmlFor="provider-url">
              {t('apiEndpoint')}
            </label>
            <div className={styles.apiKeyInput}>
              <input
                id="provider-url"
                type="url"
                value={url}
                placeholder="https://api.example.com/v1"
                spellCheck={false}
                autoComplete="off"
                onChange={(event) => setUrl(event.target.value)}
                onBlur={saveUrl}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    saveUrl()
                  }
                }}
              />
              <button type="button" className={styles.confirm} onClick={saveUrl}>
                {t('confirm')}
              </button>
            </div>
            <p className={styles.providerHint}>{t('apiEndpointHint')}</p>
            {configError ? <div className={styles.error}>{configError}</div> : null}
          </div>
        </div>
      ) : null}
      <div className={styles.cell}>
        <div className={styles.apiKey}>
          <div className={styles.label}>
            {provider === 'deepseek' ? t('apiKeyStart') : t('apiKeyLabelOther')}
          </div>
          {apiKey && !editing ? (
            <div className={styles.apiKeySaved}>
              <span className={styles.apiKeyMask}>{'*'.repeat(apiKey.length)}</span>
              <IconButton
                tone="primary"
                icon={<IconEditOutline16 />}
                tooltip={t('apiKeyEdit')}
                onClick={() => setEditing(true)}
              />
            </div>
          ) : (
            <div className={styles.apiKeyInput}>
              <input
                type="password"
                placeholder={t('apiKeyPlaceholder')}
                autoComplete="off"
                spellCheck={false}
                // 移动端打开设置时不弹键盘，点编辑后才聚焦
                autoFocus={!isMobile || editing}
                value={form.value}
                onChange={(event) => form.setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
                    void form.submit()
                  }
                }}
                onBlur={() => {
                  // 修改时没输入就离开，回到已保存的状态
                  if (apiKey && !form.value.trim()) {
                    setEditing(false)
                  }
                }}
              />
              {!isMobile && form.value.trim() ? (
                <>
                  <span className={styles.divider} />
                  <button
                    type="button"
                    className={styles.confirm}
                    disabled={form.verifying}
                    // 保持输入框焦点
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => void form.submit()}
                  >
                    {form.verifying ? t('apiKeyVerifying') : t('confirm')}
                  </button>
                </>
              ) : null}
            </div>
          )}
          {showInput && form.error ? <div className={styles.error}>{form.error}</div> : null}
        </div>
      </div>
      {provider === 'other' ? (
        <div className={styles.cell}>
          <div className={styles.apiKey}>
            <label className={styles.label} htmlFor="provider-model">
              {t('apiManualModel')}
            </label>
            <p className={styles.providerHint}>{t('apiManualModelHint')}</p>
            <div className={styles.apiKeyInput}>
              <input
                id="provider-model"
                value={modelId}
                placeholder={t('apiManualModel')}
                spellCheck={false}
                onChange={(event) => setModelId(event.target.value)}
                onBlur={saveModel}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') {
                    saveModel()
                  }
                }}
              />
              <button type="button" className={styles.confirm} onClick={saveModel}>
                {t('confirm')}
              </button>
            </div>
            <button
              type="button"
              className={styles.confirm}
              disabled={!apiKey || fetching}
              onClick={() => void fetchModels()}
            >
              {fetching ? t('modelFetching') : t('modelFetch')}
            </button>
            {models.length ? (
              <Select
                value={model}
                options={models}
                onChange={setModel}
                ariaLabel={t('modelSelect')}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  )
}

/** 移动端：输入 API Key 时在选项下方显示整行「确定」 */
export const ApiKeyConfirm = ({ editor: { showInput, form } }: { editor: ApiKeyEditor }) => {
  const t = useTranslate()
  return showInput && form.value.trim() ? (
    <button
      type="button"
      className={styles.mobileConfirm}
      disabled={form.verifying}
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => void form.submit()}
    >
      {form.verifying ? t('apiKeyVerifying') : t('confirm')}
    </button>
  ) : null
}
