import { useMemo, useState } from 'react'
import clsx from 'clsx'
import { useTranslate } from '../../i18n/index.js'
import { IconGenuiOutline16 } from '../base/icons.js'
import { MermaidDiagram } from '../markdown/MermaidDiagram.js'
import { parseGenuiSpec, type GenuiBlock, type GenuiTone } from '../../services/agent/genui.js'
import styles from './GenuiCard.module.css'

const toneClass = (tone: GenuiTone | undefined) => {
  switch (tone) {
    case 'success':
      return styles.toneSuccess
    case 'warn':
      return styles.toneWarn
    case 'error':
      return styles.toneError
    case 'neutral':
      return styles.toneNeutral
    default:
      return styles.toneInfo
  }
}

/** 表格点表头排序；数据都是字符串，数字列按数值比较 */
const GenuiTable = ({ block }: { block: Extract<GenuiBlock, { type: 'table' }> }) => {
  const [sort, setSort] = useState<{ index: number; desc: boolean } | null>(null)
  const rows = useMemo(() => {
    if (!sort) {
      return block.rows
    }
    const numeric = block.rows.every((row) => {
      const value = row[sort.index] ?? ''
      return value.trim() !== '' && Number.isFinite(Number(value))
    })
    const sorted = [...block.rows].sort((left, right) => {
      const a = left[sort.index] ?? ''
      const b = right[sort.index] ?? ''
      if (numeric) {
        return Number(a) - Number(b)
      }
      return a.localeCompare(b)
    })
    return sort.desc ? sorted.reverse() : sorted
  }, [block.rows, sort])
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        {block.caption ? <caption className={styles.caption}>{block.caption}</caption> : null}
        <thead>
          <tr>
            {block.columns.map((column, index) => (
              <th
                key={`${column}-${index}`}
                aria-sort={
                  sort?.index === index ? (sort.desc ? 'descending' : 'ascending') : 'none'
                }
              >
                <button
                  type="button"
                  className={styles.sortButton}
                  onClick={() =>
                    setSort((current) =>
                      current?.index === index
                        ? { index, desc: !current.desc }
                        : { index, desc: false }
                    )
                  }
                >
                  {column}
                  <span className={styles.sortMark}>
                    {sort?.index === index ? (sort.desc ? '↓' : '↑') : '↕'}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex}>
              {block.columns.map((column, cellIndex) => (
                <td key={`${column}-${cellIndex}`}>{row[cellIndex] ?? ''}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

const GenuiChart = ({ block }: { block: Extract<GenuiBlock, { type: 'chart' }> }) => {
  const width = 320
  const height = 120
  const padding = 18
  const values = block.series.flatMap((series) => series.data)
  const max = Math.max(...values, 1)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  const points = block.labels.length
  const x = (index: number) => padding + (index * (width - padding * 2)) / Math.max(1, points - 1)
  const y = (value: number) => height - padding - ((value - min) / span) * (height - padding * 2)
  const colors = ['var(--dsw-alias-brand-primary)', '#68B9FF', '#F5A623', '#7ED321']
  return (
    <div className={styles.chart}>
      {block.caption ? <div className={styles.caption}>{block.caption}</div> : null}
      <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={block.caption ?? 'chart'}>
        {[0, 0.5, 1].map((ratio) => (
          <line
            key={ratio}
            x1={padding}
            x2={width - padding}
            y1={padding + ratio * (height - padding * 2)}
            y2={padding + ratio * (height - padding * 2)}
            className={styles.gridLine}
          />
        ))}
        {block.kind === 'bar'
          ? block.series.map((series, seriesIndex) =>
              series.data.map((value, index) => {
                const barWidth = (width - padding * 2) / Math.max(1, points) / block.series.length
                return (
                  <rect
                    key={`${seriesIndex}-${index}`}
                    x={x(index) - (barWidth * block.series.length) / 2 + seriesIndex * barWidth}
                    y={y(value)}
                    width={Math.max(1, barWidth - 2)}
                    height={height - padding - y(value)}
                    fill={colors[seriesIndex % colors.length]}
                    opacity={0.85}
                    rx={2}
                  />
                )
              })
            )
          : block.series.map((series, seriesIndex) => (
              <polyline
                key={seriesIndex}
                fill="none"
                stroke={colors[seriesIndex % colors.length]}
                strokeWidth={2}
                points={series.data.map((value, index) => `${x(index)},${y(value)}`).join(' ')}
              />
            ))}
      </svg>
      <div className={styles.legend}>
        {block.series.map((series, index) => (
          <span key={series.name} className={styles.legendItem}>
            <span
              className={styles.legendDot}
              style={{ background: colors[index % colors.length] }}
            />
            {series.name}
          </span>
        ))}
      </div>
    </div>
  )
}

const DONUT_COLORS = ['var(--dsw-alias-brand-primary)', '#68B9FF', '#F5A623', '#7ED321', '#C084FC']

/** 环形图：单系列按数据切段，用 stroke-dasharray 定位每一段 */
const GenuiDonut = ({ block }: { block: Extract<GenuiBlock, { type: 'chart' }> }) => {
  const data = block.series[0]?.data ?? []
  const total = data.reduce((sum, value) => sum + Math.max(0, value), 0) || 1
  const radius = 15.5
  const circumference = 2 * Math.PI * radius
  let offset = 25
  return (
    <div className={styles.chart}>
      {block.caption ? <div className={styles.caption}>{block.caption}</div> : null}
      <div className={styles.donutWrap}>
        <svg viewBox="0 0 42 42" role="img" aria-label={block.caption ?? 'donut'}>
          <circle cx="21" cy="21" r={radius} fill="none" className={styles.donutTrack} />
          {data.map((value, index) => {
            const ratio = Math.max(0, value) / total
            const dash = `${ratio * circumference} ${circumference}`
            const currentOffset = offset
            offset += ratio * 100
            return (
              <circle
                key={index}
                cx="21"
                cy="21"
                r={radius}
                fill="none"
                stroke={DONUT_COLORS[index % DONUT_COLORS.length]}
                strokeWidth="3.5"
                strokeDasharray={dash}
                strokeDashoffset={currentOffset}
              />
            )
          })}
          <text
            x="21"
            y="21"
            className={styles.donutValue}
            textAnchor="middle"
            dominantBaseline="middle"
          >
            {Math.round(((data[0] ?? 0) / total) * 100)}%
          </text>
        </svg>
        <div className={styles.legend}>
          {data.map((value, index) => (
            <span key={index} className={styles.legendItem}>
              <span
                className={styles.legendDot}
                style={{ background: DONUT_COLORS[index % DONUT_COLORS.length] }}
              />
              {block.labels[index] ?? String(index + 1)}: {value}
            </span>
          ))}
        </div>
      </div>
    </div>
  )
}

/** 步骤条：done / active / pending 三态，竖排带连接线 */
const GenuiSteps = ({ block }: { block: Extract<GenuiBlock, { type: 'steps' }> }) => (
  <ol className={styles.steps}>
    {block.steps.map((step, index) => {
      const state =
        step.state ??
        (block.current === undefined
          ? 'pending'
          : index < block.current
            ? 'done'
            : index === block.current
              ? 'active'
              : 'pending')
      return (
        <li key={index} className={styles.step} data-state={state}>
          <span className={styles.stepDot} aria-hidden>
            {state === 'done' ? '✓' : index + 1}
          </span>
          <div className={styles.stepBody}>
            <div className={styles.stepTitle}>{step.title}</div>
            {step.desc ? <div className={styles.stepDesc}>{step.desc}</div> : null}
          </div>
        </li>
      )
    })}
  </ol>
)

const GenuiTimeline = ({ block }: { block: Extract<GenuiBlock, { type: 'timeline' }> }) => (
  <ul className={styles.timeline}>
    {block.items.map((item, index) => (
      <li key={index} className={styles.timelineItem}>
        <span className={styles.timelineDot} aria-hidden />
        <div className={styles.timelineBody}>
          <div className={styles.timelineHead}>
            <span className={styles.timelineTitle}>{item.title}</span>
            {item.time ? <span className={styles.timelineTime}>{item.time}</span> : null}
          </div>
          {item.desc ? <div className={styles.stepDesc}>{item.desc}</div> : null}
        </div>
      </li>
    ))}
  </ul>
)

/** 色块图（dsh-genui 的 blocks）：按行铺格子，行可带标签 */
const GenuiBlocks = ({ block }: { block: Extract<GenuiBlock, { type: 'blocks' }> }) => (
  <figure className={styles.blocks}>
    {block.title ? <div className={styles.blocksTitle}>{block.title}</div> : null}
    {block.rows.map((row, rowIndex) => (
      <div key={rowIndex} className={styles.blocksRow}>
        {row.label ? <div className={styles.blocksLabel}>{row.label}</div> : null}
        <div
          className={styles.blocksCells}
          style={{
            gridTemplateColumns: `repeat(${block.columns ?? row.cells.length}, minmax(0, 1fr))`,
          }}
        >
          {row.cells.map((cell, cellIndex) => (
            <span
              key={cellIndex}
              className={styles.blocksCell}
              style={cell.color ? { background: cell.color, color: '#fff' } : undefined}
            >
              {cell.text}
            </span>
          ))}
        </div>
      </div>
    ))}
    {block.caption ? <figcaption className={styles.caption}>{block.caption}</figcaption> : null}
  </figure>
)

const renderBlock = (block: GenuiBlock, key: number): React.ReactNode => {
  switch (block.type) {
    case 'heading':
      return (
        <h4 key={key} className={styles.heading}>
          {block.text}
        </h4>
      )
    case 'text':
      return (
        <p key={key} className={styles.text}>
          {block.text}
        </p>
      )
    case 'badge':
      return (
        <span key={key} className={clsx(styles.badge, toneClass(block.tone))}>
          {block.text}
        </span>
      )
    case 'callout':
      return (
        <div key={key} className={clsx(styles.callout, toneClass(block.tone))}>
          {block.title ? <div className={styles.calloutTitle}>{block.title}</div> : null}
          <div>{block.text}</div>
        </div>
      )
    case 'list':
      return (
        <ul key={key} className={styles.list}>
          {block.items.map((item, index) => (
            <li key={index}>{item}</li>
          ))}
        </ul>
      )
    case 'keyValue':
      return (
        <dl key={key} className={styles.keyValue}>
          {block.items.map((item, index) => (
            <div key={index} className={styles.keyValueRow}>
              <dt>{item.key}</dt>
              <dd>{item.value}</dd>
            </div>
          ))}
        </dl>
      )
    case 'stat':
      return (
        <div key={key} className={styles.stat}>
          <div className={styles.statLabel}>{block.label}</div>
          <div className={styles.statValue}>
            {block.value}
            {block.delta ? <span className={styles.statDelta}>{block.delta}</span> : null}
          </div>
          {block.hint ? <div className={styles.statHint}>{block.hint}</div> : null}
        </div>
      )
    case 'progress':
      return (
        <div key={key} className={styles.progress}>
          <div className={styles.progressHead}>
            <span>{block.label}</span>
            <span>{Math.round(block.value * 100)}%</span>
          </div>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${block.value * 100}%` }} />
          </div>
          {block.hint ? <div className={styles.statHint}>{block.hint}</div> : null}
        </div>
      )
    case 'code':
      return (
        <pre key={key} className={styles.code}>
          <code>{block.text}</code>
        </pre>
      )
    case 'table':
      return <GenuiTable key={key} block={block} />
    case 'chart':
      return block.kind === 'donut' ? (
        <GenuiDonut key={key} block={block} />
      ) : (
        <GenuiChart key={key} block={block} />
      )
    case 'steps':
      return <GenuiSteps key={key} block={block} />
    case 'timeline':
      return <GenuiTimeline key={key} block={block} />
    case 'quote':
      return (
        <blockquote key={key} className={styles.quote}>
          <div>{block.text}</div>
          {block.author ? <cite className={styles.quoteAuthor}>{block.author}</cite> : null}
        </blockquote>
      )
    case 'chips':
      return (
        <div key={key} className={styles.chips}>
          {block.items.map((item, index) => (
            <span key={index} className={clsx(styles.chip, toneClass(item.tone))}>
              {item.label}
            </span>
          ))}
        </div>
      )
    case 'link':
      return (
        <a key={key} className={styles.link} href={block.href} target="_blank" rel="noreferrer">
          {block.label}
        </a>
      )
    case 'image':
      return (
        <figure key={key} className={styles.image}>
          <img src={block.src} alt={block.alt ?? ''} loading="lazy" />
          {block.caption ? (
            <figcaption className={styles.caption}>{block.caption}</figcaption>
          ) : null}
        </figure>
      )
    case 'mermaid':
      return <MermaidDiagram key={key} code={block.code} loading={false} />
    case 'blocks':
      return <GenuiBlocks key={key} block={block} />
    case 'hero':
      return (
        <div key={key} className={clsx(styles.hero, toneClass(block.tone))}>
          <div className={styles.heroTitle}>{block.title}</div>
          {block.subtitle ? <div className={styles.heroSubtitle}>{block.subtitle}</div> : null}
          {block.value ? (
            <div className={styles.heroValue}>
              {block.value}
              {block.delta ? <span className={styles.statDelta}>{block.delta}</span> : null}
            </div>
          ) : null}
          {block.label ? <div className={styles.heroLabel}>{block.label}</div> : null}
        </div>
      )
    case 'rating':
      return (
        <div key={key} className={styles.rating}>
          {block.label ? <span className={styles.ratingLabel}>{block.label}</span> : null}
          <span className={styles.ratingStars} aria-label={`${block.value}/${block.max ?? 5}`}>
            {Array.from({ length: block.max ?? 5 }).map((_, index) => (
              <span key={index} data-on={index < Math.round(block.value) || undefined}>
                ★
              </span>
            ))}
          </span>
          <span className={styles.ratingValue}>
            {block.value}/{block.max}
          </span>
        </div>
      )
    case 'accordion':
      return (
        <div key={key} className={styles.accordion}>
          {block.items.map((item, index) => (
            <details key={index} className={styles.accordionItem}>
              <summary className={styles.accordionSummary}>{item.title}</summary>
              <div className={styles.accordionBody}>
                {item.blocks.map((entry, entryIndex) => renderBlock(entry, entryIndex))}
              </div>
            </details>
          ))}
        </div>
      )
    case 'divider':
      return block.label ? (
        <div key={key} className={styles.dividerLabel}>
          <span>{block.label}</span>
        </div>
      ) : (
        <hr key={key} className={styles.divider} />
      )
    case 'card':
      return (
        <section key={key} className={styles.card}>
          {block.title ? <div className={styles.cardTitle}>{block.title}</div> : null}
          {block.blocks.map((entry, index) => renderBlock(entry, index))}
        </section>
      )
    case 'grid':
      return (
        <div
          key={key}
          className={styles.grid}
          style={{ gridTemplateColumns: `repeat(${block.columns ?? 2}, minmax(0, 1fr))` }}
        >
          {block.items.map((entry, index) => (
            <div key={index} className={styles.gridItem}>
              {renderBlock(entry, index)}
            </div>
          ))}
        </div>
      )
  }
}

/** 回复里的 GenUI 界面：解析白名单 JSON 后用原生组件渲染，不执行 HTML */
export const GenuiCard = ({ text, title }: { text: string; title?: string }) => {
  const t = useTranslate()
  const parsed = useMemo(() => parseGenuiSpec(text), [text])
  if ('error' in parsed) {
    return <div className={styles.error}>{t('genuiRenderError', { message: parsed.error })}</div>
  }
  return (
    <div className={styles.genui}>
      <div className={styles.header}>
        <span className={styles.icon}>
          <IconGenuiOutline16 />
        </span>
        <span className={styles.title}>{title || parsed.spec.title || t('genuiUntitled')}</span>
      </div>
      <div className={styles.blocks}>
        {parsed.spec.blocks.map((block, index) => renderBlock(block, index))}
      </div>
    </div>
  )
}
