/** Custom providers use their own credentials and versioned API base URL. */
export type ApiProvider = 'deepseek' | 'other'
export type ApiProtocol = 'chat-completions' | 'responses' | 'anthropic' | 'gemini'
export type ProviderConfig = { protocol: ApiProtocol; baseUrl: string }
export const defaultProviderConfig: ProviderConfig = { protocol: 'chat-completions', baseUrl: '' }
export const normalizeProviderUrl = (input: string): string => {
  const url = new URL(input.trim())
  if (
    !['https:', 'http:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error('Use an HTTP(S) API base URL without credentials, query or fragment')
  }
  // Accept a base URL or a pasted protocol endpoint, without duplicating its suffix.
  url.pathname = url.pathname
    .replace(/\/(chat\/completions|responses|messages|models)(\/)?$/, '')
    .replace(/\/$/, '')
  return url.toString().replace(/\/$/, '')
}
export const providerIdentity = (config: ProviderConfig): string =>
  `${config.protocol}:${config.baseUrl}`
export const providerHeaders = (config: ProviderConfig, apiKey: string): Record<string, string> => {
  switch (config.protocol) {
    case 'anthropic':
      return {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      }
    case 'gemini':
      return { 'x-goog-api-key': apiKey }
    default:
      return { Authorization: `Bearer ${apiKey}` }
  }
}
export const providerModelsUrl = (config: ProviderConfig): string =>
  `${normalizeProviderUrl(config.baseUrl)}/models`
export const readProviderConfig = (raw: string | null): ProviderConfig => {
  try {
    const value = JSON.parse(raw ?? 'null')
    if (
      value &&
      ['chat-completions', 'responses', 'anthropic', 'gemini'].includes(value.protocol) &&
      typeof value.baseUrl === 'string'
    ) {
      return {
        protocol: value.protocol,
        baseUrl: value.baseUrl ? normalizeProviderUrl(value.baseUrl) : '',
      }
    }
  } catch {
    /* malformed storage falls back safely */
  }
  return { ...defaultProviderConfig }
}
