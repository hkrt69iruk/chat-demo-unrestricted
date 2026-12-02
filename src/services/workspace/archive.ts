import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { mimeForPath, workspaceFileBytes, type WorkspaceFile } from './store.js'

/**
 * 工作区 ZIP 归档：任意文件都能原样往返。
 *
 * - 导出：把每个文件按原始字节写进 ZIP，目录结构沿用工作区路径；
 * - 导入：unzipSync 解出所有条目，目录与 macOS 元数据条目自动跳过。
 * 之前导出的 JSON 备份仍然可以在设置页导入，ZIP 是新的默认格式。
 */

export type ArchiveEntry = { name: string; bytes: Uint8Array; mime: string }

/** 导出 ZIP；保留路径层级 */
export const exportWorkspaceZip = (files: WorkspaceFile[]): Blob => {
  const entries: Record<string, Uint8Array> = {}
  for (const file of files) {
    // ZIP 内部不允许绝对路径；工作区路径已经是相对的
    entries[file.path] = workspaceFileBytes(file)
  }
  const zipped = zipSync(entries, { level: 6 })
  return new Blob([zipped], { type: 'application/zip' })
}

const shouldSkip = (name: string): boolean =>
  name.endsWith('/') ||
  name.startsWith('__MACOSX/') ||
  name.split('/').some((segment) => segment === '.DS_Store' || segment === '')

/** 工作区导入的解压上限：够正常归档用，又能挡住 zip 炸弹 */
const DEFAULT_ZIP_LIMITS = {
  totalBytes: 512 * 1024 * 1024,
  fileBytes: 256 * 1024 * 1024,
  maxFiles: 2000,
}

/**
 * 读中央目录（不解压）：统计非跳过条目的数量、单个与总「声明」解压大小。
 *
 * unzipSync 会按声明大小在主线程同步分配全部输出，一个 100 KB 的包声明几 GB
 * 就能在过滤前把标签页撑爆。所以先扫一遍中央目录，超限直接拒绝，绝不进 unzipSync。
 * 声明大小可被伪造，但配合下面的条目数与单文件上限，已能挡住常见的「声明型」炸弹；
 * 真正流式限量的读取属于更大改动，这里不引入。
 */
const scanCentralDirectory = (
  bytes: Uint8Array
): { ok: boolean; reason?: string; entries: number; total: number } => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const EOCD = 0x06054b50
  // 从尾部向前找 EOCD（注释最长 65535，故窗口 22+65535）
  const minOffset = Math.max(0, bytes.byteLength - (22 + 65535))
  let eocd = -1
  for (let i = bytes.byteLength - 22; i >= minOffset; i -= 1) {
    if (i >= 0 && view.getUint32(i, true) === EOCD) {
      eocd = i
      break
    }
  }
  if (eocd < 0) {
    return { ok: false, reason: 'not-a-zip', entries: 0, total: 0 }
  }
  const count = view.getUint16(eocd + 10, true)
  const cdOffset = view.getUint32(eocd + 16, true)
  const CENTRAL = 0x02014b50
  let p = cdOffset
  let entries = 0
  let total = 0
  for (let n = 0; n < count; n += 1) {
    if (p + 46 > bytes.byteLength || view.getUint32(p, true) !== CENTRAL) {
      return { ok: false, reason: 'corrupt', entries, total }
    }
    const uncompressed = view.getUint32(p + 24, true)
    const nameLen = view.getUint16(p + 28, true)
    const extraLen = view.getUint16(p + 30, true)
    const commentLen = view.getUint16(p + 32, true)
    const nameStart = p + 46
    if (nameStart + nameLen > bytes.byteLength) {
      return { ok: false, reason: 'corrupt', entries, total }
    }
    let name = ''
    for (let k = 0; k < nameLen; k += 1) {
      name += String.fromCharCode(bytes[nameStart + k])
    }
    // 用 ASCII 近似判断是否目录 / 元数据条目；去掉可能的 NUL 后交给 shouldSkip
    if (!shouldSkip(name.split('\u0000').join(''))) {
      entries += 1
      if (uncompressed > DEFAULT_ZIP_LIMITS.fileBytes) {
        return { ok: false, reason: 'file-too-large', entries, total }
      }
      total += uncompressed
      if (total > DEFAULT_ZIP_LIMITS.totalBytes) {
        return { ok: false, reason: 'total-too-large', entries, total }
      }
    }
    p = nameStart + nameLen + extraLen + commentLen
  }
  if (entries > DEFAULT_ZIP_LIMITS.maxFiles) {
    return { ok: false, reason: 'too-many-files', entries, total }
  }
  return { ok: true, entries, total }
}

/** 解出 ZIP 里的全部文件；损坏或超限的包返回空数组 */
export const readWorkspaceZip = (bytes: Uint8Array): ArchiveEntry[] => {
  const scan = scanCentralDirectory(bytes)
  if (!scan.ok) {
    // not-a-zip / corrupt 交给 unzipSync 的 catch 统一返回空；超限同样返回空
    return []
  }
  let unzipped: Record<string, Uint8Array>
  try {
    unzipped = unzipSync(bytes)
  } catch {
    return []
  }
  const entries: ArchiveEntry[] = []
  for (const [name, content] of Object.entries(unzipped)) {
    if (shouldSkip(name) || content.length === 0) {
      continue
    }
    entries.push({ name, bytes: content, mime: mimeForPath(name) })
  }
  return entries
}

/** 把纯文本包成 Uint8Array，导入流程统一走字节 */
export const textToBytes = (text: string): Uint8Array => strToU8(text)

/** 读取文本（用于 JSON 备份） */
export const bytesToText = (bytes: Uint8Array): string => strFromU8(bytes)
