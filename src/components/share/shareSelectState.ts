import { create } from 'zustand'

/**
 * 「分享」入口可能在侧栏菜单、顶栏按钮或某条回复的操作栏里触发，真正的选择态归会话页所有。
 * 这里只放一个一次性请求：目标会话消费后立即清空，避免刷新或切会话后误进选择模式。
 * messageId 可选：从某条回复进入时预选它所属的那一轮。
 */
type ShareSelectState = { requestedBy: string | null; messageId: string | null }

export const useShareSelect = create<ShareSelectState>(() => ({
  requestedBy: null,
  messageId: null,
}))

export const requestShareSelect = (sessionId: string, messageId?: string) =>
  useShareSelect.setState({ requestedBy: sessionId, messageId: messageId ?? null })

export const consumeShareSelect = (sessionId: string) => {
  if (useShareSelect.getState().requestedBy === sessionId) {
    useShareSelect.setState({ requestedBy: null, messageId: null })
  }
}
