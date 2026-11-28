import { Inflate, strFromU8 } from 'fflate'
import { VmError } from './types.js'

const MIB = 1024 * 1024
const DIRECTORY_LIMIT_BYTES = 16 * MIB
// Room for both ZIP headers, metadata and DEFLATE overhead when the VM disk is full.
const ARCHIVE_OVERHEAD_BYTES = 40 * MIB
const MANIFEST_LIMIT_BYTES = 64 * 1024
const DIRS_LIMIT_BYTES = 4 * MIB
// Inflate can produce output before invoking its callback. Limit each push as well as its output.
const INFLATE_INPUT_BYTES = 2048
// A stored DEFLATE block can span 64 KiB. Cap input buffered without output too.
const MAX_INFLATE_INPUT_WITHOUT_OUTPUT = 128 * 1024

export type ImageZipLimits = { diskBytes: number; fileBytes: number; maxFiles: number }

type ZipEntry = {
  offset: number
  name: Uint8Array
  path: string
  flags: number
  method: number
  crc: number
  compressedSize: number
  size: number
  dataOffset: number
}

const invalidZip = (): never => {
  throw new VmError('EINVAL', 'invalid VM image: unsupported or damaged ZIP archive')
}

export const checkImageZipSize = (size: number, diskBytes: number) => {
  if (size > diskBytes + ARCHIVE_OVERHEAD_BYTES) {
    throw new VmError('ENOSPC', 'VM image exceeds the compressed archive size limit')
  }
}

const isImageFile = (path: string) =>
  path.startsWith('root/') && !path.endsWith('/') && !path.includes('__MACOSX')

const readZipDirectory = (bytes: Uint8Array, limits: ImageZipLimits): ZipEntry[] => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const u16 = (at: number) => view.getUint16(at, true)
  const u32 = (at: number) => view.getUint32(at, true)
  const firstEnd = Math.max(0, bytes.length - 22 - 0xffff)
  let end = bytes.length - 22
  while (
    end >= firstEnd &&
    (u32(end) !== 0x06054b50 || end + 22 + u16(end + 20) !== bytes.length)
  ) {
    end--
  }
  if (end < firstEnd) {
    invalidZip()
  }
  const count = u16(end + 10)
  const directorySize = u32(end + 12)
  const directoryStart = u32(end + 16)
  if (
    u16(end + 4) !== 0 ||
    u16(end + 6) !== 0 ||
    u16(end + 8) !== count ||
    count === 0xffff ||
    directoryStart + directorySize !== end
  ) {
    invalidZip()
  }
  if (directorySize > DIRECTORY_LIMIT_BYTES) {
    throw new VmError('ENOSPC', 'VM image exceeds the ZIP directory size limit')
  }

  const entries: ZipEntry[] = []
  const selected = new Map<string, ZipEntry>()
  let cursor = directoryStart
  let files = 0
  let fileBytes = 0
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || u32(cursor) !== 0x02014b50) {
      invalidZip()
    }
    const nameStart = cursor + 46
    const nameEnd = nameStart + u16(cursor + 28)
    const next = nameEnd + u16(cursor + 30) + u16(cursor + 32)
    if (next > end || u16(cursor + 34) !== 0) {
      invalidZip()
    }
    const name = bytes.subarray(nameStart, nameEnd)
    const flags = u16(cursor + 8)
    const path = strFromU8(name, !(flags & 0x800))
    const entry: ZipEntry = {
      offset: u32(cursor + 42),
      name,
      path,
      flags,
      method: u16(cursor + 10),
      crc: u32(cursor + 16),
      compressedSize: u32(cursor + 20),
      size: u32(cursor + 24),
      dataOffset: 0,
    }
    entries.push(entry)
    cursor = next

    const metadataLimit =
      path === 'manifest.json' ? MANIFEST_LIMIT_BYTES : path === 'dirs.json' ? DIRS_LIMIT_BYTES : 0
    if (metadataLimit) {
      if (entry.size > metadataLimit) {
        throw new VmError('ENOSPC', `VM image metadata exceeds size limit: ${path}`)
      }
    } else if (isImageFile(path)) {
      if (entry.size > limits.fileBytes) {
        throw new VmError('ENOSPC', 'VM image exceeds the per-file limit')
      }
      fileBytes += entry.size
      files += 1
      if (fileBytes > limits.diskBytes) {
        throw new VmError('ENOSPC', 'VM image exceeds the virtual disk quota')
      }
      if (files > limits.maxFiles) {
        throw new VmError('EMFILE', 'VM image exceeds the virtual file count limit')
      }
    } else {
      continue
    }
    if (selected.has(path)) {
      invalidZip()
    }
    selected.set(path, entry)
  }
  if (cursor !== end) {
    invalidZip()
  }

  entries.sort((left, right) => left.offset - right.offset)
  for (const [index, entry] of entries.entries()) {
    const boundary = entries[index + 1]?.offset ?? directoryStart
    const offset = entry.offset
    if (boundary > directoryStart || offset + 30 > boundary || u32(offset) !== 0x04034b50) {
      invalidZip()
    }
    const hasDescriptor = (entry.flags & 8) !== 0
    const nameStart = offset + 30
    const nameEnd = nameStart + u16(offset + 26)
    entry.dataOffset = nameEnd + u16(offset + 28)
    const dataEnd = entry.dataOffset + entry.compressedSize
    if (
      dataEnd > boundary ||
      nameEnd - nameStart !== entry.name.length ||
      entry.name.some((byte, i) => byte !== bytes[nameStart + i]) ||
      u16(offset + 6) !== entry.flags ||
      u16(offset + 8) !== entry.method
    ) {
      invalidZip()
    }
    const matchesSizes = (at: number) =>
      u32(at) === entry.crc && u32(at + 4) === entry.compressedSize && u32(at + 8) === entry.size
    if (hasDescriptor) {
      const unsigned = dataEnd + 12 <= boundary && matchesSizes(dataEnd)
      const signed =
        dataEnd + 16 <= boundary && u32(dataEnd) === 0x08074b50 && matchesSizes(dataEnd + 4)
      if (!unsigned && !signed) {
        invalidZip()
      }
    } else if (!matchesSizes(offset + 14)) {
      invalidZip()
    }
    if (
      selected.get(entry.path) === entry &&
      ((entry.flags & ~0x80e) !== 0 ||
        (entry.method !== 0 && entry.method !== 8) ||
        (entry.method === 0 && entry.compressedSize !== entry.size))
    ) {
      invalidZip()
    }
  }
  return [...selected.values()]
}

const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value
  for (let bit = 0; bit < 8; bit++) {
    crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  return crc >>> 0
})

const extractEntry = (bytes: Uint8Array, entry: ZipEntry): Uint8Array => {
  const compressed = bytes.subarray(entry.dataOffset, entry.dataOffset + entry.compressedSize)
  const result = new Uint8Array(entry.size)
  let written = 0
  let crc = 0xffffffff
  const append = (chunk: Uint8Array) => {
    if (chunk.length > result.length - written) {
      invalidZip()
    }
    result.set(chunk, written)
    written += chunk.length
    for (const byte of chunk) {
      crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff]
    }
  }
  if (entry.method === 0) {
    append(compressed)
  } else {
    const inflater = new Inflate(append)
    if (!compressed.length) {
      invalidZip()
    }
    let inputWithoutOutput = 0
    for (let start = 0; start < compressed.length; start += INFLATE_INPUT_BYTES) {
      const end = Math.min(start + INFLATE_INPUT_BYTES, compressed.length)
      const before = written
      inflater.push(compressed.subarray(start, end), end === compressed.length)
      inputWithoutOutput = written === before ? inputWithoutOutput + end - start : 0
      if (inputWithoutOutput > MAX_INFLATE_INPUT_WITHOUT_OUTPUT) {
        invalidZip()
      }
    }
  }
  if (written !== result.length || (crc ^ 0xffffffff) >>> 0 !== entry.crc) {
    invalidZip()
  }
  return result
}

export const readImageZip = (bytes: Uint8Array, limits: ImageZipLimits) => {
  checkImageZipSize(bytes.length, limits.diskBytes)
  try {
    const entries = readZipDirectory(bytes, limits)
    return new Map(entries.map((entry) => [entry.path, extractEntry(bytes, entry)]))
  } catch (error) {
    if (error instanceof VmError) {
      throw error
    }
    return invalidZip()
  }
}
