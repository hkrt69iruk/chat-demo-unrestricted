/* eslint-disable no-console -- CLI reports progress and errors to the terminal. */
/**
 * 依赖自检（2.7.48，discussion #16）。
 *
 * Windows 用户 git pull 到新版本后忘记 `pnpm install`，rspack 会对
 * @xterm/xterm、@mlc-ai/web-llm、dompurify 等新依赖报一串
 * "Module not found"，页面直接白屏——报错信息对新手不友好。
 * dev/build 前跑这个脚本：缺哪个包、该敲什么命令，一次说清。
 */
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const dependencies = Object.keys(pkg.dependencies ?? {})

const missing = dependencies.filter((name) => !existsSync(join(root, 'node_modules', ...name.split('/'))))

if (missing.length > 0) {
  console.error('✖ 依赖不完整，无法构建。缺少的包：')
  for (const name of missing) {
    console.error(`  - ${name}`)
  }
  console.error('')
  console.error('拉取新版本后必须重新安装依赖（本项目用 pnpm 管理，不要用 npm/yarn 混装）：')
  console.error('    pnpm install')
  console.error('没有 pnpm 先装一个：')
  console.error('    npm install -g pnpm@10')
  console.error('Windows 若报脚本执行策略错误，用 cmd 或 PowerShell 的 pnpm.cmd 均可。')
  process.exit(1)
}

if (process.argv.includes('--verbose')) {
  console.log(`✓ ${dependencies.length} 个运行时依赖全部就位`)
}
