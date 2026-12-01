import clsx from 'clsx'
import { useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import { IconDatabaseOutline16 } from '../base/icons.js'
import { Tooltip } from '../base/Tooltip.js'
import { useTranslate } from '../../i18n/index.js'
import { formatMoney } from '../../services/chat/sessionStats.js'
import { contextWindowFor } from '../../services/chat/contextUsage.js'
import { pressurePercent } from '../../services/chat/contextPressure.js'
import { roundCostFor } from '../../services/chat/roundCost.js'
import type { AssistantMessage as AssistantMessageType } from '../../services/chat/types.js'
import styles from './RoundCostButton.module.css'

/** 本轮金额：单次金额很小，多留几位，避免一律显示 ¥0.00 */
const formatCost = (value: number): string => {
  if (value <= 0) {
    return '¥0'
  }
  if (value >= 1) {
    return `¥${value.toFixed(2)}`
  }
  if (value >= 0.01) {
    return `¥${value.toFixed(4)}`
  }
  return `¥${value.toFixed(7).replace(/0+$/, '').replace(/\.$/, '')}`
}

/**
 * 本轮消耗额度：挂在每条 AI 回复操作栏里的按钮（移植自官网）。
 * 点开后按这条回复自己的 usage 展示输入 / 输出 tokens、单价与人民币金额，
 * 区分高峰 / 空闲价；本地模型、预设回答与关键词拒答标「免费」。
 */
export const RoundCostButton = ({ message }: { message: AssistantMessageType }) => {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, {
    side: 'top',
    align: 'end',
    offset: 6,
    maxHeight: 420,
    minSpace: 200,
    measureKey: open,
  })
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false), { captureEscape: true })

  const round = roundCostFor(message)
  const percent = pressurePercent(round.contextTokens, contextWindowFor(round.model))
  const freeNote =
    round.free === 'local'
      ? t('roundCostLocalFree')
      : round.free === 'staged'
        ? t('roundCostStagedFree')
        : round.free === 'refusal'
          ? t('roundCostRefusalFree')
          : null

  return (
    <>
      <Tooltip content={t('roundCostTitle')} placement="bottom">
        <button
          ref={anchorRef}
          type="button"
          className={clsx(styles.trigger, open && styles.triggerOpen)}
          aria-label={t('roundCostTitle')}
          aria-expanded={open}
          data-round-cost-button=""
          onClick={() => setOpen((value) => !value)}
        >
          <IconDatabaseOutline16 />
        </button>
      </Tooltip>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              role="region"
              aria-label={t('roundCostTitle')}
              data-round-cost-panel=""
              className={styles.panel}
              style={position ?? { top: 0, left: 0, visibility: 'hidden' }}
            >
              <div className={styles.head}>
                <div className={styles.heading}>
                  <span className={styles.title}>
                    <IconDatabaseOutline16 />
                    {t('roundCostTitle')}
                  </span>
                  {round.free ? (
                    <span className={clsx(styles.tag, styles.tagFree)}>{t('roundCostFree')}</span>
                  ) : null}
                </div>
                <strong className={styles.amount}>
                  {formatCost(round.cost)}
                  <span className={styles.currency}>CNY</span>
                </strong>
                <div className={styles.note}>
                  {t('roundCostEstimateNote', {
                    period: round.peak ? t('billingPeak') : t('billingOffPeak'),
                  })}
                </div>
              </div>

              <div className={styles.rows}>
                {round.rows.length > 0 ? (
                  round.rows.map((row) => (
                    <div key={row.key} className={styles.row} data-round-cost-row={row.key}>
                      <div className={styles.rowHead}>
                        <span>
                          {t(row.key === 'output' ? 'roundCostOutput' : 'roundCostInput')}
                        </span>
                        {row.key === 'miss' ? (
                          <span className={styles.badge}>{t('roundCostCacheMiss')}</span>
                        ) : row.key === 'hit' ? (
                          <span className={styles.badge}>{t('roundCostCacheHit')}</span>
                        ) : null}
                      </div>
                      <dl className={styles.rowBody}>
                        <div>
                          <dt>{t('roundCostUnitPrice')}</dt>
                          <dd>
                            {formatMoney(row.price)}
                            {t('roundCostPerMillion')}
                          </dd>
                        </div>
                        <div>
                          <dt>{t('roundCostTokens')}</dt>
                          <dd>{row.tokens}</dd>
                        </div>
                        <div>
                          <dt>{t('roundCostAmount')}</dt>
                          <dd>{formatCost(row.amount)}</dd>
                        </div>
                      </dl>
                    </div>
                  ))
                ) : (
                  <div className={styles.empty}>{freeNote ?? t('roundCostEmpty')}</div>
                )}
              </div>

              {round.rows.length > 0 && freeNote ? (
                <div className={styles.freeNote}>{freeNote}</div>
              ) : null}

              <div className={styles.footer}>
                <span
                  className={styles.contextRing}
                  style={{ '--usage-progress': `${percent}%` } as CSSProperties}
                  aria-hidden
                />
                <span className={styles.footerText}>
                  {t('roundCostContextLine', { percent: Math.round(percent) })}
                </span>
              </div>
            </div>,
            document.body
          )
        : null}
    </>
  )
}
