import { useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App.js'
import { setupTheme } from './app/theme.js'
import { Button } from './components/base/Button.js'
import { ErrorBoundary } from './components/base/ErrorBoundary.js'
import { en } from './i18n/en.js'
import { zh } from './i18n/zh.js'
import { useSettings } from './services/settings.js'
import { ensureKatex } from './services/markdown/katex.js'
import { hydrateWorkspace, refreshWorkspaceQuota } from './services/workspace/store.js'
import { hydrateNanovmFs } from './services/nanovm/fs.js'
import { initNetProxy } from './services/nanovm/netProxy.js'
import './app/theme.css'
import './app/global.css'

// 首屏加载页：能执行到这里说明主包已经下载并开始执行，推进一格进度
window.__boot?.progress(0.86)

ensureKatex()
setupTheme()
// OPFS 工作区是异步加载的；localStorage 模式会立即完成
void hydrateWorkspace()
void refreshWorkspaceQuota()
// NanoVM Slim 的虚拟文件系统：默认目录树立即可用，历史文件异步恢复
void hydrateNanovmFs()
// APK 里探测一次内置代理；浏览器里直接返回
void initNetProxy()

const AppRecovery = () => {
  const locale = useSettings.getState().locale === 'zh-CN' ? 'zh-CN' : 'en-US'
  const messages = locale === 'zh-CN' ? zh : en
  useEffect(() => {
    window.__boot?.ready()
    // A startup error can latch the boot overlay before React commits this fallback.
    document.querySelector('[data-boot][data-failed]')?.remove()
  }, [])

  return (
    <main lang={locale} style={{ padding: '32px 16px', textAlign: 'center' }}>
      <p role="alert">{messages.appRenderError}</p>
      <Button variant="outlined" size="m" onClick={() => window.location.reload()}>
        {messages.reloadPage}
      </Button>
    </main>
  )
}

createRoot(document.getElementById('root') as HTMLElement).render(
  <ErrorBoundary fallback={() => <AppRecovery />}>
    <App />
  </ErrorBoundary>
)
