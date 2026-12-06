import { normalizeProviderUrl, providerIdentity } from '../../services/api/provider.js'
import { useEffect, useRef, useState } from 'react'
import { ApiError, verifyApiKey } from '../../services/api/client.js'
import { classifyApiError } from '../../services/api/errors.js'
import { setApiKey, useSettings } from '../../services/settings.js'
import { useTranslate } from '../../i18n/index.js'

/** 输入 API Key 后先用 GET /models 校验，通过才保存 */
export const useApiKeyForm = (onSaved?: () => void, endpointDraft?: string) => {
  const t = useTranslate()
  const identity = useSettings(
    (state) => state.apiProvider + providerIdentity(state.providerConfig) + state.credentialRevision
  )
  const generation = useRef(0)
  const pending = useRef<AbortController | null>(null)
  const [value, setValue] = useState('')
  const [verifying, setVerifying] = useState(false)
  const [failure, setFailure] = useState<{ cause: unknown } | null>(null)
  useEffect(() => {
    generation.current++
    setValue('')
    setFailure(null)
    setVerifying(false)
    // These are attempt counters/controllers, not DOM refs: cleanup must
    // invalidate the latest attempt, including one started after this effect.
    const attempts = generation
    const requests = pending
    return () => {
      attempts.current++
      requests.current?.abort()
    }
  }, [identity])
  const cause = failure?.cause
  const error =
    failure === null
      ? null
      : classifyApiError(cause) === 'unauthorized'
        ? t('apiKeyInvalid')
        : classifyApiError(cause) === 'network'
          ? t('commonNetworkErrorToast')
          : t('apiKeyVerificationFailed', {
              message:
                cause instanceof ApiError && cause.localMessage
                  ? t(cause.localMessage.key, cause.localMessage.params)
                  : cause instanceof Error
                    ? cause.message
                    : String(cause),
            })

  const submit = async () => {
    const apiKey = value.trim()
    if (!apiKey || verifying) {
      return
    }
    const state = useSettings.getState()
    const currentIdentity = state.apiProvider + providerIdentity(state.providerConfig)
    const revision = state.credentialRevision
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    const attempt = ++generation.current
    setVerifying(true)
    setFailure(null)
    try {
      if (state.apiProvider === 'deepseek') {
        await verifyApiKey(apiKey, controller.signal)
      } else {
        const url = normalizeProviderUrl(endpointDraft ?? state.providerConfig.baseUrl)
        if (url !== state.providerConfig.baseUrl) {
          throw new Error('Confirm the endpoint before saving its credential')
        }
      }
      if (
        attempt !== generation.current ||
        revision !== useSettings.getState().credentialRevision ||
        currentIdentity !==
          useSettings.getState().apiProvider +
            providerIdentity(useSettings.getState().providerConfig)
      ) {
        return
      }
      setApiKey(apiKey)
      setValue('')
      onSaved?.()
    } catch (e) {
      if (attempt === generation.current) {
        setFailure({ cause: e })
      }
    } finally {
      if (attempt === generation.current) {
        setVerifying(false)
      }
    }
  }

  return { value, setValue, verifying, error, submit }
}
