/**
 * 阅后即焚（POC）：链接第一次成功打开后，在本机记录一个标记，同一浏览器再次打开
 * 会直接显示「已焚毁」。粘贴服务不提供删除接口，所以这不是服务端一次性读取；
 * 换设备或换浏览器仍可打开。真正的一次性删除需要自建后端（enclosed 的做法）。
 */
export const BURN_STORAGE_KEY = 'chat-demo:share-burned'
const BURN_LIMIT = 200

export type BurnStorage = Pick<Storage, 'getItem' | 'setItem'>

const defaultStorage = (): BurnStorage | null => {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

const readIds = (storage: BurnStorage): string[] => {
  try {
    const raw = storage.getItem(BURN_STORAGE_KEY)
    if (raw === null) {
      return []
    }
    const value: unknown = JSON.parse(raw)
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item !== '')
      : []
  } catch {
    return []
  }
}

export const isShareBurned = (id: string, storage: BurnStorage | null = defaultStorage()): boolean =>
  storage !== null && id !== '' && readIds(storage).includes(id)

export const markShareBurned = (id: string, storage: BurnStorage | null = defaultStorage()): void => {
  if (storage === null || id === '') {
    return
  }
  const ids = readIds(storage).filter((item) => item !== id)
  ids.push(id)
  try {
    storage.setItem(BURN_STORAGE_KEY, JSON.stringify(ids.slice(-BURN_LIMIT)))
  } catch {
    // 存储被禁用或写满时静默失败：焚毁标记丢了也不影响当前这次阅读
  }
}
