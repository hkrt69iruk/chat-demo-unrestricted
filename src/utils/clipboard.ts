export const copyText = async (text: string): Promise<boolean> => {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    // 剪贴板权限受限时尝试兼容方式。
  }

  // 兼容手机通过局域网 HTTP 访问的情况。
  const textarea = document.createElement('textarea')
  textarea.value = text
  textarea.readOnly = true
  textarea.style.cssText = 'position:fixed;top:0;left:0;opacity:0;font-size:16px'

  try {
    document.body.appendChild(textarea)
    textarea.focus({ preventScroll: true })
    textarea.select()
    textarea.setSelectionRange(0, textarea.value.length)
    return document.execCommand('copy')
  } catch {
    return false
  } finally {
    textarea.remove()
  }
}

export type ClipboardReadResult =
  | { ok: true; text: string }
  | { ok: false; reason: 'unsupported' | 'denied' | 'error'; message: string }

/** 读剪贴板权限状态；老浏览器没有 Permissions API 时返回 unsupported */
export const clipboardReadPermission = async (): Promise<'granted' | 'denied' | 'prompt' | 'unsupported'> => {
  try {
    if (typeof navigator === 'undefined' || !navigator.permissions?.query) {
      return 'unsupported'
    }
    // lib.dom 的 PermissionName 还没收录 clipboard-read，这里按同名描述符查询
    const descriptor = { name: 'clipboard-read' } as unknown as PermissionDescriptor
    const status = await navigator.permissions.query(descriptor)
    return status.state as 'granted' | 'denied' | 'prompt'
  } catch {
    return 'unsupported'
  }
}

/**
 * 读取剪贴板纯文本。
 *
 * 浏览器要求：安全上下文（HTTPS / localhost）、页面在前台，并且要么已经授予
 * clipboard-read 权限，要么这次调用发生在用户手势里（浏览器才会弹权限申请）。
 * 因此工具侧会在确认弹窗的「允许」点击里同步发起读取，这里只负责兜底与报错。
 */
export const readClipboardText = async (): Promise<ClipboardReadResult> => {
  const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined
  if (!clipboard?.readText) {
    return {
      ok: false,
      reason: 'unsupported',
      message: '当前环境不支持剪贴板读取（需要 HTTPS 或 localhost 的安全上下文）',
    }
  }
  try {
    return { ok: true, text: await clipboard.readText() }
  } catch (error) {
    const name = error instanceof DOMException ? error.name : ''
    return {
      ok: false,
      reason: name === 'NotAllowedError' ? 'denied' : 'error',
      message: error instanceof Error ? error.message : String(error),
    }
  }
}

/** 把读取失败翻译成给模型看的一句话 */
export const clipboardErrorText = (result: Extract<ClipboardReadResult, { ok: false }>): string => {
  if (result.reason === 'unsupported') {
    return `读取剪贴板失败：${result.message}`
  }
  if (result.reason === 'denied') {
    return `读取剪贴板失败：${result.message}。浏览器没有授予剪贴板权限——请在地址栏的网站设置里允许「剪贴板」，或重试并在弹出的权限提示里选择允许。`
  }
  return `读取剪贴板失败：${result.message}。请确认页面在前台并已授予剪贴板权限。`
}
