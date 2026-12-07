import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { isFrontendGreeting, renderChatBubbleHtml } from '../../services/tavern/cardRender.js'
import { TAVERN_LIMITS } from '../../services/tavern/types.js'
import { estimateTokens } from '../../services/tavern/worldbook.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconEditOutline16, IconTrashOutline16 } from '../base/icons.js'
import styles from './TavernView.module.css'

/**
 * 开场白深度管理面板（对齐 rolecard-editor 的开场白排序 / 设主 / 气泡预览语义）。
 *
 * 视图模型：完整序列 `seq = [main, ...alternates]`，index 0 恒为主开场白（first_mes）。
 * 所有数据操作都以「整序列」为基准换算，再拆回 `{ main, alternates }` 交给 onChange，
 * 组件本身不持有开场白内容——纯受控，只有「展开编辑 / 预览气泡」这两类视图态留在本地。
 *
 * 预览语义说明：源项目 ChatPreview 只做纯文本气泡（HTML 按字面显示）；本仓库
 * `renderChatBubbleHtml` 与之对齐但对前端卡放行 HTML，因此这里额外用 `sandbox=""`
 * 关闭脚本能力——HTML/CSS 生效、JS 不执行，避免卡片内容影响宿主页面。
 */

/** 预览 iframe 高度：比 styles.previewFrame（360px）紧凑，契约要求 ~120px */
const PREVIEW_PX = 120
/** 折叠态行高（约 2 行），聚焦或点「编辑」后展开 */
const ROWS_COLLAPSED = 2
const ROWS_EDITING = 9

/** 视图态容器：key 是序列下标（非内容 id，因为开场白本身没有 id） */
type Flags = Record<number, boolean>

/** 交换 / 移动行之后，把两行的视图态一起搬走，避免「展开状态跟错行」 */
const swapFlags = (flags: Flags, a: number, b: number): Flags => {
  const next: Flags = {}
  for (const [key, value] of Object.entries(flags)) {
    if (!value) {
      continue
    }
    const idx = Number(key)
    next[idx === a ? b : idx === b ? a : idx] = true
  }
  return next
}

/** 删除第 at 行之后，其后的行下标整体前移一位 */
const flagsAfterRemove = (flags: Flags, at: number): Flags => {
  const next: Flags = {}
  for (const [key, value] of Object.entries(flags)) {
    if (!value) {
      continue
    }
    const idx = Number(key)
    if (idx === at) {
      continue
    }
    next[idx < at ? idx : idx - 1] = true
  }
  return next
}

const toggleFlag = (flags: Flags, at: number): Flags => {
  const next: Flags = {}
  for (const [key, value] of Object.entries(flags)) {
    const idx = Number(key)
    if (value && idx !== at) {
      next[idx] = true
    }
  }
  if (!flags[at]) {
    next[at] = true
  }
  return next
}

const openFlag = (flags: Flags, at: number): Flags => (flags[at] ? flags : { ...flags, [at]: true })

/** 把气泡片段包成一份完整可独立渲染的 srcdoc 文档（自带深色底，不依赖宿主 CSS） */
const buildPreviewDoc = (
  rawText: string,
  ctx: { charName: string; userName: string; persona?: string }
): string =>
  [
    '<!doctype html><html><head><meta charset="utf-8"><style>',
    'html,body{margin:0;padding:8px;background:#111624;color:#dfe5f2;',
    'font:14px/1.75 ui-sans-serif,system-ui,"PingFang SC","Microsoft YaHei",sans-serif}',
    '*,*::before,*::after{box-sizing:border-box}',
    'img,video,canvas,svg{max-width:100%}',
    '</style></head><body>',
    renderChatBubbleHtml(rawText, ctx),
    '</body></html>',
  ].join('')

/** 主开场白徽标：无专用类时的内联兜底（补齐 styles.greetingBadgeMain 后可删） */
const BADGE_MAIN_STYLE = {
  backgroundColor: 'var(--dsw-static-blue-500, #3b82f6)',
  color: '#fff',
  fontWeight: 600,
} as const

/** 备选徽标弱化底色 */
const BADGE_ALT_STYLE = {
  minWidth: 28,
  textAlign: 'center' as const,
}

type GreetingRowProps = {
  index: number
  total: number
  isMain: boolean
  text: string
  editing: boolean
  previewing: boolean
  charName: string
  userName: string
  persona?: string
  onText: (index: number, value: string) => void
  onExpand: (index: number) => void
  onToggleEdit: (index: number) => void
  onTogglePreview: (index: number) => void
  onPromote: (index: number) => void
  onMove: (index: number, delta: number) => void
  onRemove: (index: number) => void
}

/** 单行：徽标 + 元信息 + 操作组 + textarea + 可选气泡预览 */
const GreetingRow = (props: GreetingRowProps) => {
  const t = useTranslate()
  const {
    index,
    total,
    isMain,
    text,
    editing,
    previewing,
    charName,
    userName,
    persona,
    onText,
    onExpand,
    onToggleEdit,
    onTogglePreview,
    onPromote,
    onMove,
    onRemove,
  } = props

  // srcdoc 只在文本 / 角色 / 用户 / persona 变化时重算；预览关闭时组件不挂载，也不会白算
  const srcDoc = useMemo(
    () => buildPreviewDoc(text, { charName, userName, persona }),
    [text, charName, userName, persona]
  )
  const tokens = useMemo(() => estimateTokens(text), [text])
  const frontend = useMemo(() => isFrontendGreeting(text), [text])

  return (
    <div
      className={clsx(styles.entryRow, styles.greetingRow, isMain && styles.greetingRowMain)}
      style={isMain ? { borderColor: 'var(--dsw-alias-border-brand, #3b82f6)' } : undefined}
    >
      <div className={clsx(styles.entryHead, styles.greetingHead)}>
        <span
          className={styles.chipBadge}
          style={isMain ? BADGE_MAIN_STYLE : BADGE_ALT_STYLE}
          title={isMain ? t('tavernGreetMainBadge') + ' (first_mes)' : `#${index}`}
        >
          {isMain ? t('tavernGreetMainBadge') : `#${index}`}
        </span>
        <span className={styles.entryMeta}>
          {t('tavernGreetApprox', { count: tokens })} · {text.length}/{TAVERN_LIMITS.FIELD}
        </span>
        {frontend ? (
          <span className={styles.chipBadge} title={t('tavernGreetHtmlHint')}>
            {t('tavernGreetHtmlBadge')}
          </span>
        ) : null}
        <span
          className={styles.greetingActions}
          style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}
        >
          {isMain ? null : (
            <Button variant="outlined" size="s" onClick={() => onPromote(index)}>
              {t('tavernGreetSetMain')}
            </Button>
          )}
          <Button
            variant="outlined"
            size="s"
            disabled={index === 0}
            onClick={() => onMove(index, -1)}
            title={t('tavernGreetUp')}
          >
            ↑
          </Button>
          <Button
            variant="outlined"
            size="s"
            disabled={index >= total - 1}
            onClick={() => onMove(index, 1)}
            title={t('tavernGreetDown')}
          >
            ↓
          </Button>
          <Button
            variant={previewing ? 'primary' : 'outlined'}
            size="s"
            onClick={() => onTogglePreview(index)}
          >
            {previewing ? t('tavernGreetPreviewHide') : t('tavernGreetPreview')}
          </Button>
          <IconButton
            icon={<IconEditOutline16 />}
            tooltip={editing ? t('tavernGreetCollapse') : t('tavernGreetExpand')}
            onClick={() => onToggleEdit(index)}
          />
          {isMain ? (
            <IconButton
              icon={<IconTrashOutline16 />}
              tooltip={t('tavernGreetMainNoDelete')}
              disabled
            />
          ) : (
            <IconButton
              icon={<IconTrashOutline16 />}
              tooltip={t('delete')}
              onClick={() => onRemove(index)}
            />
          )}
        </span>
      </div>

      <textarea
        data-greeting-row={index}
        className={styles.textarea}
        rows={editing ? ROWS_EDITING : ROWS_COLLAPSED}
        value={text}
        maxLength={TAVERN_LIMITS.FIELD}
        spellCheck={false}
        placeholder={t('tavernGreetEmpty')}
        onChange={(event) => onText(index, event.target.value)}
        onFocus={() => onExpand(index)}
      />

      {previewing ? (
        <iframe
          className={clsx(styles.previewFrame, styles.greetingPreview)}
          style={{ height: PREVIEW_PX, marginTop: 4, backgroundColor: '#111624' }}
          sandbox=""
          srcDoc={srcDoc}
          title={`${t('tavernGreetingLabel')} #${index + 1}`}
        />
      ) : null}
    </div>
  )
}

export type GreetingEditorProps = {
  /** 主开场白（firstMes）+ 备选（alternateGreetings）合并视图：index 0 = 主 */
  main: string
  alternates: string[]
  onChange: (next: { main: string; alternates: string[] }) => void
  charName: string
  userName: string
  persona?: string
}

/**
 * 开场白列表编辑器：设主 / 上下移 / 删除 / 新增 / token 估算 / 前端卡徽标 / 气泡 iframe 预览。
 * 拖拽排序刻意未实现——上下按钮更可靠，且序列长度 ≤ 9 时成本更低。
 */
export const GreetingEditor = (props: GreetingEditorProps) => {
  const t = useTranslate()
  const { main, alternates, onChange, charName, userName, persona } = props
  const [editing, setEditing] = useState<Flags>({})
  const [previewing, setPreviewing] = useState<Flags>({})

  // 脏数据兜底：非字符串按空串处理，保持下标与 props.alternates 一一对应
  const seq = useMemo(
    () => [
      typeof main === 'string' ? main : '',
      ...(Array.isArray(alternates) ? alternates.map((s) => (typeof s === 'string' ? s : '')) : []),
    ],
    [main, alternates]
  )
  const total = seq.length
  const fieldMax = TAVERN_LIMITS.FIELD
  const altLimit = TAVERN_LIMITS.GREETINGS
  const atLimit = total - 1 >= altLimit
  const totalTokens = useMemo(
    () => seq.reduce((sum: number, item: string) => sum + estimateTokens(item), 0),
    [seq]
  )

  /** 以完整序列为准回写：index 0 归 main，其余归 alternates */
  const commit = (next: string[]) => onChange({ main: next[0] ?? '', alternates: next.slice(1) })

  const handleText = (index: number, value: string) => {
    const next = [...seq]
    next[index] = value.slice(0, fieldMax)
    commit(next)
  }

  const handleMove = (index: number, delta: number) => {
    const target = index + delta
    if (target < 0 || target >= total) {
      return
    }
    const next = [...seq]
    const here = seq[index] ?? ''
    const there = seq[target] ?? ''
    next[index] = there
    next[target] = here
    setEditing((prev) => swapFlags(prev, index, target))
    setPreviewing((prev) => swapFlags(prev, index, target))
    commit(next)
  }

  /** 设为主 = 与当前主行交换位置，序列长度与备选集合不变 */
  const handlePromote = (index: number) => {
    if (index <= 0) {
      return
    }
    handleMove(index, -index)
  }

  const handleRemove = (index: number) => {
    if (index === 0) {
      return
    }
    commit(seq.filter((_, i) => i !== index))
    setEditing((prev) => flagsAfterRemove(prev, index))
    setPreviewing((prev) => flagsAfterRemove(prev, index))
  }

  const handleAdd = () => {
    if (atLimit) {
      return
    }
    const created = total
    onChange({ main, alternates: [...alternates, ''] })
    // 新行直接展开编辑，预览留给用户手动开
    setEditing((prev) => openFlag(prev, created))
  }

  return (
    <div className={clsx(styles.fieldWide, styles.greetingPanel)}>
      <div className={styles.entryHead}>
        <span className={styles.fieldLabel}>{t('tavernCardGreetings')}</span>
        <span className={styles.count}>
          {t('tavernGreetStats', { total, alt: total - 1, limit: altLimit, tokens: totalTokens })}
        </span>
      </div>

      <div
        className={styles.greetingList}
        style={{ display: 'flex', flexDirection: 'column', gap: 8 }}
      >
        {seq.map((text, index) => (
          <GreetingRow
            key={index}
            index={index}
            total={total}
            isMain={index === 0}
            text={text}
            editing={Boolean(editing[index])}
            previewing={Boolean(previewing[index])}
            charName={charName}
            userName={userName}
            persona={persona}
            onText={handleText}
            onExpand={(i) => setEditing((prev) => openFlag(prev, i))}
            onToggleEdit={(i) => setEditing((prev) => toggleFlag(prev, i))}
            onTogglePreview={(i) => setPreviewing((prev) => toggleFlag(prev, i))}
            onPromote={handlePromote}
            onMove={handleMove}
            onRemove={handleRemove}
          />
        ))}
      </div>

      <div
        className={styles.greetingFooter}
        style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}
      >
        <Button variant="outlined" size="s" disabled={atLimit} onClick={handleAdd}>
          {t('tavernCardGreetingAdd')}
        </Button>
        {atLimit ? (
          <span className={styles.hint}>{t('tavernGreetLimit', { count: altLimit })}</span>
        ) : (
          <span className={styles.hint}>{t('tavernGreetOrderHint')}</span>
        )}
      </div>
    </div>
  )
}
