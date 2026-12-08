/**
 * DeepSeek 官方图片 token 换算（2.7.48，issue #17）。
 *
 * 官方平台对图片按尺寸网格计费：patch 14px、合并比 3（等效 42px 网格），
 * 单图上限 1024 token；过小图片先等比放大到 MIN_PIXELS 再算。
 * 算法对齐 dsh-context（DeepSeek Harness 插件）shared/imageTokens.ts 的
 * 同款官方换算，纯函数无依赖。
 *
 * 修复背景：旧口径按「字节 ÷ 4」估图片 token，一张 1MB 长截图被估成 26 万
 * token，直接越过 32768 的用户输入上限，触发「大输入剥离 DeepSeek 扩展字段」
 * ——智能搜索与浏览器工具被整体剪掉（issue #17 的「工具剪枝把智能搜索剪掉了」）。
 * 实际单图最多 1024 token，远不该触发。
 */

const PATCH_SIZE = 14
const DOWNSAMPLE_RATIO = 3
export const MAX_IMAGE_TOKENS = 1024
const MIN_PIXELS = 544 * 544
const CELL_SIZE = PATCH_SIZE * DOWNSAMPLE_RATIO

const intDiv = (value: number, divisor: number): number => Math.floor(value / divisor)
const ceilDiv = (value: number, divisor: number): number => Math.floor((value + divisor - 1) / divisor)

type GridResize = {
  gridHeight: number
  gridWidth: number
  bestHeight: number
  bestWidth: number
  numTokens: number
}

const gridTokens = (gridHeight: number, gridWidth: number): number =>
  gridHeight * (gridWidth + 1) + 2

const gridCells = (paddedLength: number): number =>
  ceilDiv(intDiv(paddedLength, PATCH_SIZE), DOWNSAMPLE_RATIO)

const solveResizeRatio = (height: number, width: number, budget: number): GridResize => {
  const aspect = height / width
  const idealGridWidth = Math.sqrt((budget - 2) / aspect + 0.25) - 0.5
  const idealGridHeight = idealGridWidth * aspect
  let bestHeight: number
  let bestWidth: number
  if (idealGridWidth < 1) {
    const solvedGridWidth = 1
    const solvedGridHeight = intDiv(budget - 2, solvedGridWidth + 1)
    bestWidth = solvedGridWidth * CELL_SIZE
    bestHeight = solvedGridHeight * CELL_SIZE
  } else if (idealGridHeight < 1) {
    const solvedGridHeight = 1
    const solvedGridWidth = intDiv(budget - 2, solvedGridHeight) - 1
    bestWidth = solvedGridWidth * CELL_SIZE
    bestHeight = solvedGridHeight * CELL_SIZE
  } else {
    const solvedGridWidth = Math.trunc(idealGridWidth)
    const solvedGridHeight = Math.trunc(idealGridHeight)
    const scale = Math.min(
      (solvedGridWidth * CELL_SIZE) / width,
      (solvedGridHeight * CELL_SIZE) / height
    )
    bestWidth = Math.trunc((width * scale) / PATCH_SIZE) * PATCH_SIZE
    bestHeight = Math.trunc((height * scale) / PATCH_SIZE) * PATCH_SIZE
  }
  const gridHeight = gridCells(bestHeight)
  const gridWidth = gridCells(bestWidth)
  return { gridHeight, gridWidth, bestHeight, bestWidth, numTokens: gridTokens(gridHeight, gridWidth) }
}

const safeResize = (
  height: number,
  width: number,
  paddedHeight: number,
  paddedWidth: number
): GridResize => {
  const gridHeight = gridCells(paddedHeight)
  const gridWidth = gridCells(paddedWidth)
  const direct: GridResize = {
    gridHeight,
    gridWidth,
    bestHeight: paddedHeight,
    bestWidth: paddedWidth,
    numTokens: gridTokens(gridHeight, gridWidth),
  }
  if (direct.numTokens <= MAX_IMAGE_TOKENS) {
    return direct
  }
  const solved = solveResizeRatio(height, width, MAX_IMAGE_TOKENS)
  if (solved.numTokens > MAX_IMAGE_TOKENS) {
    return { ...solved, numTokens: MAX_IMAGE_TOKENS }
  }
  return solved
}

const resizeOnce = (width: number, height: number): GridResize => {
  let scaledWidth = width
  let scaledHeight = height
  const pixels = scaledWidth * scaledHeight
  if (pixels < MIN_PIXELS && pixels > 0) {
    const scale = Math.sqrt(MIN_PIXELS / pixels)
    scaledWidth = Math.trunc(scaledWidth * scale)
    scaledHeight = Math.trunc(scaledHeight * scale)
  }
  const paddedWidth = ceilDiv(scaledWidth, PATCH_SIZE) * PATCH_SIZE
  const paddedHeight = ceilDiv(scaledHeight, PATCH_SIZE) * PATCH_SIZE
  return safeResize(scaledHeight, scaledWidth, paddedHeight, paddedWidth)
}

const sameResize = (a: GridResize, b: GridResize): boolean =>
  a.gridHeight === b.gridHeight &&
  a.gridWidth === b.gridWidth &&
  a.bestHeight === b.bestHeight &&
  a.bestWidth === b.bestWidth &&
  a.numTokens === b.numTokens

/** 按宽高估算官方口径的图片 token；非法尺寸返回 null */
export const estimateImageTokens = (width: number, height: number): number | null => {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return null
  }
  try {
    let result = resizeOnce(width, height)
    for (let iteration = 1; iteration < 10; iteration++) {
      const next = resizeOnce(result.bestWidth, result.bestHeight)
      if (sameResize(next, result)) {
        return result.numTokens
      }
      result = next
    }
    return null
  } catch {
    return null
  }
}

/**
 * 附件条目的输入 token 估算：图片走官方换算（无宽高记录时按单图上限封顶，
 * 字节口径对图片严重高估），其余类型维持字节 ÷ 4 粗估。
 */
export const attachmentInputTokens = (file: {
  isImage: boolean
  size: number
  width?: number
  height?: number
}): number => {
  if (!file.isImage) {
    return Math.ceil(file.size / 4)
  }
  if (file.width && file.height) {
    const exact = estimateImageTokens(file.width, file.height)
    if (exact !== null) {
      return exact
    }
  }
  return Math.min(Math.ceil(file.size / 4), MAX_IMAGE_TOKENS)
}
