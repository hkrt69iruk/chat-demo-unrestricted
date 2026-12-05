import { create } from 'zustand'

/**
 * 「分享」入口可能在侧栏菜单、顶栏按钮里触发，真正的选择态归会话页所有。
 * 这里只放一个一次性请求：目标会话消费后立即清空，避免刷新或切会话后误进选择模式。
 */
type ShareSelectState = { requestedBy: string | null }

export const useShareSelect = create<ShareSelectState>(() => ({ requestedBy: null }))

export const requestShareSelect = (sessionId: string) =>
  useShareSelect.setState({ requestedBy: sessionId })

export const consumeShareSelect = (sessionId: string) => {
  if (useShareSelect.getState().requestedBy === sessionId) {
    useShareSelect.setState({ requestedBy: null })
  }
}
