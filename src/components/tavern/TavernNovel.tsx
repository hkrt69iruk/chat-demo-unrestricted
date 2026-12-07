import { useRef, useState } from 'react'
import { Button } from '../base/Button.js'
import { Switch } from '../base/Switch.js'
import { showToast } from '../base/toastState.js'
import { useTranslate } from '../../i18n/index.js'
import { runTavernAiJson } from '../../services/tavern/aiRun.js'
import { parseNovelFile, type ParsedNovel } from '../../services/tavern/novelParse.js'
import {
  batchItems,
  buildConsolidateRequest,
  buildExtractRequest,
  buildNovelCardRequest,
  chunkText,
  EMPTY_OVERRIDES,
  entityToItem,
  estimateExtraction,
  formatRoster,
  isSelected,
  mergeEntities,
  parseConsolidation,
  parseExtraction,
  parseNovelCard,
  planChunks,
  setSelected,
  toDraftCard,
  worldToItem,
  type ChunkResult,
  type ConsolidatedEntry,
  type LoreEntryInput,
  type ReviewOverrides,
} from '../../services/tavern/novelCard.js'
import { useTavern } from '../../services/tavern/tavernStore.js'
import { TAVERN_LIMITS, type LoreEntry } from '../../services/tavern/types.js'
import styles from './TavernView.module.css'

const loreEntryFromInput = (input: LoreEntryInput, index: number): LoreEntry => ({
  id: `ne-${Date.now().toString(36)}-${index}`,
  keys: input.keys.slice(0, TAVERN_LIMITS.KEYS_PER_ENTRY),
  secondaryKeys: [],
  comment: input.comment,
  content: input.content,
  constant: input.constant === true,
  selective: false,
  caseSensitive: false,
  wholeWord: true,
  useRegex: false,
  order: Math.max(0, 100 - index),
  depth: 4,
  position: 'defs',
  enabled: true,
})

export const NovelPane = () => {
  const t = useTranslate()
  const fileRef = useRef<HTMLInputElement>(null)
  const abortRef = useRef<AbortController | null>(null)
  const [novel, setNovel] = useState<ParsedNovel | null>(null)
  const [chapterSel, setChapterSel] = useState<number[]>([])
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [results, setResults] = useState<ChunkResult[]>([])
  const [overrides, setOverrides] = useState<ReviewOverrides>(EMPTY_OVERRIDES)
  const [error, setError] = useState('')

  const loadFile = async (file: File) => {
    setError('')
    setNovel(null)
    setResults([])
    setOverrides(EMPTY_OVERRIDES)
    setProgress(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const parsed = await parseNovelFile(file.name, bytes)
      setNovel(parsed)
      setChapterSel(parsed.chapters.map((_, index) => index))
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }

  const plans = novel ? planChunks(novel.chapters, chapterSel) : []
  const estimate = estimateExtraction(plans)
  const entities = mergeEntities(results, overrides)
  const chunkCount = plans.length || 1

  const runExtraction = async () => {
    if (!novel || !plans.length) {
      return
    }
    setBusy(true)
    setResults([])
    setOverrides(EMPTY_OVERRIDES)
    setError('')
    const controller = new AbortController()
    abortRef.current = controller
    const collected: ChunkResult[] = []
    try {
      for (const [index, plan] of plans.entries()) {
        if (controller.signal.aborted) {
          break
        }
        setProgress({ done: index, total: plans.length })
        const text = chunkText(novel.chapters, plan)
        const request = buildExtractRequest({
          bookTitle: novel.title,
          chunkText: text,
          roster: collected.length ? formatRoster(mergeEntities(collected)) : '',
          world: plan.label,
        })
        const output = await runTavernAiJson(
          { system: request.system, user: request.user },
          { signal: controller.signal }
        )
        collected.push({
          chunkId: `c${index}`,
          order: index,
          label: plan.label,
          extraction: parseExtraction(output),
        })
        setResults([...collected])
      }
      setProgress({ done: plans.length, total: plans.length })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      abortRef.current = null
    }
  }

  const generate = async () => {
    if (!novel) {
      return
    }
    const picked = entities.filter((entity) => isSelected(entity, overrides, chunkCount))
    if (!picked.length) {
      showToast({ key: 'tavernNovelNeedRoster' })
      return
    }
    setBusy(true)
    setError('')
    const controller = new AbortController()
    abortRef.current = controller
    const state = useTavern.getState()
    try {
      // 1) 人物 + 世界观分批整理成世界书条目
      const items = [
        ...picked.map((entity, index) => entityToItem(entity, index)),
        worldToItem(results.flatMap((result) => result.extraction.world)),
      ]
      const worldEntries: ConsolidatedEntry[] = []
      for (const batch of batchItems(items)) {
        if (controller.signal.aborted) {
          throw new Error('已取消')
        }
        const request = buildConsolidateRequest({ bookTitle: novel.title, items: batch })
        const output = await runTavernAiJson(
          { system: request.system, user: request.user },
          { signal: controller.signal }
        )
        worldEntries.push(...parseConsolidation(output))
      }
      // 2) 逐人物生成角色卡；相关条目挂各自世界书，第一张卡带前情提要
      const cast = formatRoster(picked)
      let made = 0
      for (const entity of picked) {
        if (controller.signal.aborted) {
          throw new Error('已取消')
        }
        setProgress({ done: made, total: picked.length })
        const request = buildNovelCardRequest({
          mode: 'character',
          bookTitle: novel.title,
          entity,
          cast,
        })
        const output = await runTavernAiJson(
          { system: request.system, user: request.user },
          { signal: controller.signal }
        )
        const draft = parseNovelCard(output)
        const related = worldEntries.filter((entry) =>
          entry.keys.some((key) => entity.keys.some((k) => k.endsWith(key.toLowerCase())))
        )
        const assembled = toDraftCard(draft, related, { storyEntry: made === 0 })
        const cardId = `novelcard-${Date.now().toString(36)}-${made}`
        let bookId: string | undefined
        if (assembled.entries.length) {
          const book = {
            id: `novelbook-${cardId}`,
            name: `${assembled.card.name || entity.name} · ${novel.title}`,
            entries: assembled.entries.map(loreEntryFromInput),
            recursive: false,
            scanDepth: 2,
            budgetTokens: 1024,
          }
          if (state.upsertBook(book)) {
            bookId = book.id
          }
        }
        if (state.upsertCard({ ...assembled.card, id: cardId, ...(bookId ? { bookId } : {}) })) {
          made += 1
        }
      }
      showToast({ key: 'tavernNovelGenerated', params: { cards: made } })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      abortRef.current = null
      setProgress(null)
    }
  }

  return (
    <div className={styles.pane}>
      <div className={styles.hint}>{t('tavernNovelIntro')}</div>
      <div className={styles.toolbar}>
        <input
          ref={fileRef}
          type="file"
          accept=".txt,.md,.markdown,.html,.htm,.epub,text/plain,text/markdown,text/html,application/epub+zip"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) {
              void loadFile(file)
            }
          }}
        />
        <Button variant="primary" size="m" onClick={() => fileRef.current?.click()}>
          {t('tavernNovelPick')}
        </Button>
        {novel ? (
          <span className={styles.count}>
            {t('tavernNovelParsed', {
              title: novel.title,
              chapters: novel.chapters.length,
              words: novel.totalWords.toLocaleString(),
            })}
          </span>
        ) : null}
      </div>
      {error ? (
        <div className={styles.hint} role="alert">
          {error}
        </div>
      ) : null}
      {novel ? (
        <>
          <div className={styles.list}>
            {novel.chapters.map((chapter, index) => {
              const checked = chapterSel.includes(index)
              return (
                <div key={index} className={styles.listRow}>
                  <Switch
                    checked={checked}
                    onChange={(value) =>
                      setChapterSel((prev) =>
                        value
                          ? [...prev, index].sort((a, b) => a - b)
                          : prev.filter((i) => i !== index)
                      )
                    }
                    label={chapter.title || `#${index + 1}`}
                  />
                  <span className={styles.listTitle}>{chapter.title || `#${index + 1}`}</span>
                  <span className={styles.entryMeta}>{chapter.words.toLocaleString()}</span>
                </div>
              )
            })}
          </div>
          <div className={styles.toolbar}>
            <span className={styles.hint}>
              {t('tavernNovelPlan', {
                chunks: estimate.chunks,
                tokens: estimate.estTokens.toLocaleString(),
                calls: estimate.calls,
              })}
            </span>
            <Button
              variant="primary"
              size="m"
              disabled={busy || !plans.length}
              onClick={() => void runExtraction()}
            >
              {busy && progress
                ? t('tavernNovelExtracting', { done: progress.done, total: progress.total })
                : t('tavernNovelExtract')}
            </Button>
            {busy ? (
              <Button variant="outlined" size="m" onClick={() => abortRef.current?.abort()}>
                {t('tavernNovelCancel')}
              </Button>
            ) : null}
          </div>
          {entities.length ? (
            <div className={styles.list}>
              <div className={styles.fieldLabel}>{t('tavernNovelRoster')}</div>
              {entities.map((entity) => {
                const selected = isSelected(entity, overrides, chunkCount)
                return (
                  <div key={entity.id} className={styles.listRow}>
                    <Switch
                      checked={selected}
                      onChange={(value) =>
                        setOverrides(setSelected(overrides, entities, [entity], value, chunkCount))
                      }
                      label={entity.name}
                    />
                    <span className={styles.listTitle}>{entity.name}</span>
                    <span className={styles.entryMeta}>
                      {t('tavernNovelAppear', { count: entity.appearances })}
                    </span>
                  </div>
                )
              })}
              <div className={styles.hint}>{t('tavernNovelWorldNote')}</div>
              <Button variant="primary" size="m" disabled={busy} onClick={() => void generate()}>
                {t('tavernNovelGenerate')}
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
