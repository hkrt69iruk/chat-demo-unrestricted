import { create } from 'zustand'

/**
 * 会话搜索弹窗的开关。放在独立 store 里，侧栏、收起侧栏和全局快捷键
 * 都能打开同一个面板，避免多处各自维护状态。
 */
export const useSessionSearch = create(() => ({ open: false }))

export const openSessionSearch = () => useSessionSearch.setState({ open: true })

export const closeSessionSearch = () => useSessionSearch.setState({ open: false })
