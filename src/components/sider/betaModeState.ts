import { create } from 'zustand'

/** 侧栏「Beta」按钮打开的模式选择弹窗 */
type BetaModeState = { open: boolean }
export const useBetaModeDialog = create<BetaModeState>(() => ({ open: false }))
export const openBetaModeDialog = () => useBetaModeDialog.setState({ open: true })
export const closeBetaModeDialog = () => useBetaModeDialog.setState({ open: false })
