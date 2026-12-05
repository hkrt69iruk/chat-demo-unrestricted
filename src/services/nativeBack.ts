import { useEffect, useRef } from 'react'

/**
 * 返回手势桥：APK 的系统返回键 / 返回手势会调用 window.__dshNativeBack()，
 * 这里维护一个「处理器栈」——后激活的浮层（弹窗、抽屉、分享选择模式、分享页）
 * 优先消费返回事件；全部返回 false 时原生侧才走网页历史或退出应用。
 * 浏览器里没有这个调用，注册本身无任何副作用。
 */
type BackHandler = () => boolean

const handlers: BackHandler[] = []

export const registerBackHandler = (handler: BackHandler): (() => void) => {
  handlers.push(handler)
  return () => {
    const index = handlers.indexOf(handler)
    if (index >= 0) {
      handlers.splice(index, 1)
    }
  }
}

/** 依次询问栈顶向下的处理器；有人消费返回 true。导出供测试与手动调用。 */
export const fireNativeBack = (): boolean => {
  for (let index = handlers.length - 1; index >= 0; index -= 1) {
    try {
      if (handlers[index]()) {
        return true
      }
    } catch {
      // 单个处理器抛错不能挡住后面的层
    }
  }
  return false
}

declare global {
  interface Window {
    __dshNativeBack?: () => boolean
  }
}

if (typeof window !== 'undefined') {
  window.__dshNativeBack = fireNativeBack
}

/** active 为 true 期间接管返回手势；handler 关闭对应的浮层 */
export const useBackHandler = (active: boolean, handler: () => void) => {
  const handlerRef = useRef(handler)
  handlerRef.current = handler
  useEffect(() => {
    if (!active) {
      return
    }
    return registerBackHandler(() => {
      handlerRef.current()
      return true
    })
  }, [active])
}
