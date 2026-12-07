import { useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  formatMoney,
  formatTokens,
  readRunTiming,
  usageCost,
} from '../../services/chat/sessionStats.js'
import { useChatStore } from '../../services/chat/store.js'
import { useSettings } from '../../services/settings.js'
import type { AssistantMessage, Message } from '../../services/chat/types.js'
import { Modal } from '../base/Modal.js'
import { closeDeveloperTools, useDeveloperTools } from './developerToolsState.js'
import { TavernInspector } from './TavernInspector.js'
import styles from './DeveloperToolsDialog.module.css'

type StepRow = {
  turn: number
  step: number
  message: AssistantMessage
  context: number | null
  elapsed: number | null
  cost: number
  toolCost: number
}

const asStepRows = (messages: readonly Message[], searchFree: boolean): StepRow[] => {
  const rows: StepRow[] = []
  let turn = 0
  let step = 0
  for (const message of messages) {
    if (message.role === 'user') {
      turn += 1
      step = 0
      continue
    }
    step += 1
    const usage = message.usage
    const timing = readRunTiming(message.id)
    const context = usage
      ? (usage.input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0)
      : null
    const serverCalls = message.blocks.filter((block) => block.type === 'server_tool_use').length
    rows.push({
      turn: Math.max(1, turn),
      step,
      message,
      context,
      elapsed: timing?.modelMs ?? null,
      cost: usage
        ? usageCost(message.model ?? 'deepseek-flash', usage, new Date(message.createdAt))
        : 0,
      toolCost: searchFree ? 0 : serverCalls * 0.005,
    })
  }
  return rows
}

export const DeveloperToolsDialog = () => {
  const open = useDeveloperTools((state) => state.open)
  return open ? <DeveloperToolsContent /> : null
}

const DeveloperToolsContent = () => {
  const t = useTranslate()
  const [tab, setTab] = useState<'diagnostics' | 'stats' | 'tavern'>('diagnostics')
  const activeId = useChatStore((state) => state.activeId)
  const session = useChatStore((state) =>
    activeId ? (state.sessionCache[activeId] ?? null) : null
  )
  const searchFree = useSettings((state) => state.serverSearchFree)
  const rows = useMemo(() => asStepRows(session?.messages ?? [], searchFree), [session, searchFree])
  const rawSession = useMemo(() => (session ? JSON.stringify(session, null, 2) : ''), [session])
  return (
    <Modal
      title={t('developerToolsTitle')}
      closable
      onClose={closeDeveloperTools}
      className={styles.dialog}
      mainClassName={styles.main}
    >
      <div className={styles.tabs} role="tablist" aria-label={t('developerToolsTitle')}>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'diagnostics'}
          onClick={() => setTab('diagnostics')}
        >
          {t('developerToolsDiagnostics')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'stats'}
          onClick={() => setTab('stats')}
        >
          {t('developerToolsStats')}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'tavern'}
          onClick={() => setTab('tavern')}
        >
          {t('developerToolsTavern')}
        </button>
      </div>
      {!session ? (
        <div className={styles.empty}>{t('developerToolsNoSession')}</div>
      ) : tab === 'diagnostics' ? (
        <section className={styles.panel}>
          <p className={styles.note}>{t('developerToolsDiagnosticsHint')}</p>
          <dl className={styles.meta}>
            <dt>{t('developerToolsSessionId')}</dt>
            <dd>{session.id}</dd>
            <dt>{t('developerToolsMessageCount')}</dt>
            <dd>{session.messages.length}</dd>
            <dt>{t('developerToolsUpdated')}</dt>
            <dd>{new Date(session.updatedAt).toLocaleString()}</dd>
          </dl>
          <pre className={styles.raw}>{rawSession}</pre>
        </section>
      ) : tab === 'tavern' ? (
        session.tavern ? (
          <TavernInspector session={session} />
        ) : (
          <section className={styles.panel}>
            <div className={styles.empty}>{t('devToolsTavernNotTavern')}</div>
          </section>
        )
      ) : (
        <section className={styles.panel}>
          <p className={styles.note}>{t('developerToolsStatsHint')}</p>
          {rows.length ? (
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>{t('developerToolsTurnStep')}</th>
                    <th>{t('developerToolsModel')}</th>
                    <th>{t('developerToolsContext')}</th>
                    <th>{t('statsOutput')}</th>
                    <th>{t('statsCacheHit')}</th>
                    <th>{t('statsModelTime')}</th>
                    <th>{t('developerToolsToolCount')}</th>
                    <th>{t('developerToolsToolCost')}</th>
                    <th>{t('developerToolsCost')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ turn, step, message, context, elapsed, cost, toolCost }) => {
                    const usage = message.usage
                    const cached = usage?.cache_read_input_tokens ?? 0
                    const toolCount =
                      (message.toolCalls?.length ?? 0) +
                      message.blocks.filter((block) => block.type === 'server_tool_use').length
                    return (
                      <tr key={message.id}>
                        <td>
                          {turn}/{step}
                        </td>
                        <td>{message.model ?? '—'}</td>
                        <td>{context === null ? '—' : formatTokens(context)}</td>
                        <td>{usage ? formatTokens(usage.output_tokens ?? 0) : '—'}</td>
                        <td>
                          {usage ? `${formatTokens(cached)} / ${formatTokens(context ?? 0)}` : '—'}
                        </td>
                        <td>{elapsed === null ? '—' : `${(elapsed / 1000).toFixed(2)}s`}</td>
                        <td>{toolCount}</td>
                        <td>{toolCount ? formatMoney(toolCost) : '—'}</td>
                        <td>{usage ? formatMoney(cost) : '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : (
            <div className={styles.empty}>{t('statsEmpty')}</div>
          )}
          <p className={styles.note}>{t('developerToolsDataNote')}</p>
        </section>
      )}
    </Modal>
  )
}
