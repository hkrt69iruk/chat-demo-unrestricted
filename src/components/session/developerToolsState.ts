import { create } from 'zustand'

type DeveloperToolsState = { open: boolean }
export const useDeveloperTools = create<DeveloperToolsState>(() => ({ open: false }))
export const openDeveloperTools = () => useDeveloperTools.setState({ open: true })
export const closeDeveloperTools = () => useDeveloperTools.setState({ open: false })
