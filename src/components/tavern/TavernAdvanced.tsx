import { useRef, useState } from 'react'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { Select } from '../base/Select.js'
import { Switch } from '../base/Switch.js'
import { showToast } from '../base/toastState.js'
import { IconEditOutline16, IconTrashOutline16 } from '../base/icons.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { setTavernDefaultTemplateId, useSettings } from '../../services/settings.js'
import {
  defaultContextTemplate,
  movePart,
  PART_LABELS,
  setPartCustom,
  togglePart,
} from '../../services/tavern/contextTemplate.js'
import { applyRegexToText, regexScriptSummary } from '../../services/tavern/regex.js'
import { parseStRegexScripts } from '../../services/tavern/regexImport.js'
import { svgAvatar } from '../../services/tavern/chara.js'
import {
  TAVERN_LIMITS,
  type ContextPartId,
  type ContextTemplate,
  type Persona,
  type RegexScript,
} from '../../services/tavern/types.js'
import { useTavern } from '../../services/tavern/tavernStore.js'
import styles from './TavernView.module.css'

const newId = (prefix: string) =>
  `${prefix}${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const PART_LABEL_KEY: Record<ContextPartId, TranslationKey> = {
  main: 'tavernPartMain',
  worldBefore: 'tavernPartWorldBefore',
  charDescription: 'tavernPartCharDescription',
  charPersonality: 'tavernPartCharPersonality',
  scenario: 'tavernPartScenario',
  persona: 'tavernPartPersona',
  worldAfter: 'tavernPartWorldAfter',
  exampleMessages: 'tavernPartExampleMessages',
  authorNote: 'tavernPartAuthorNote',
  jailbreak: 'tavernPartJailbreak',
}

const CUSTOMIZABLE: ContextPartId[] = ['main', 'jailbreak', 'authorNote']

/* ---------------------------------- 模板 ---------------------------------- */

const TemplateEditor = ({
  template,
  onClose,
}: {
  template: ContextTemplate
  onClose: () => void
}) => {
  const t = useTranslate()
  const [draft, setDraft] = useState<ContextTemplate>(template)
  const patchParts = (parts: ContextTemplate['parts']) => setDraft((prev) => ({ ...prev, parts }))

  return (
    <div className={styles.editorMain}>
      <div className={styles.bookMeta}>
        <input
          className={styles.input}
          value={draft.name}
          maxLength={TAVERN_LIMITS.TEMPLATE_NAME}
          placeholder={t('tavernTemplateName')}
          onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
        />
        <Button
          variant="outlined"
          size="m"
          onClick={() => {
            useTavern.getState().upsertTemplate(draft)
            showToast({ key: 'tavernCardSaved' })
            onClose()
          }}
        >
          {t('tavernCardSave')}
        </Button>
        <Button
          variant="outlined"
          size="m"
          onClick={() => patchParts(defaultContextTemplate().parts)}
        >
          {t('tavernTemplateReset')}
        </Button>
      </div>
      <div className={styles.hint}>{t('tavernTemplateHint')}</div>
      {[...draft.parts]
        .sort((a, b) => a.order - b.order)
        .map((part) => {
          const canCustom = CUSTOMIZABLE.includes(part.id)
          return (
            <div key={part.id} className={styles.entryRow}>
              <div className={styles.entryHead}>
                <Switch
                  checked={part.enabled}
                  onChange={(value) => patchParts(togglePart(draft.parts, part.id, value))}
                  label={t('tavernPartEnabled')}
                />
                <span className={styles.entryTitle}>{t(PART_LABEL_KEY[part.id])}</span>
                <span className={styles.entryMeta}>{PART_LABELS[part.id]}</span>
                <IconButton
                  size="xs"
                  icon={<span aria-hidden>↑</span>}
                  aria-label={t('tavernPartMoveUp')}
                  onClick={() => patchParts(movePart(draft.parts, part.id, -1))}
                />
                <IconButton
                  size="xs"
                  icon={<span aria-hidden>↓</span>}
                  aria-label={t('tavernPartMoveDown')}
                  onClick={() => patchParts(movePart(draft.parts, part.id, 1))}
                />
              </div>
              {canCustom ? (
                <textarea
                  className={styles.textarea}
                  rows={3}
                  value={part.custom ?? ''}
                  maxLength={TAVERN_LIMITS.FIELD}
                  placeholder={t('tavernPartCustomPlaceholder')}
                  onChange={(event) =>
                    patchParts(setPartCustom(draft.parts, part.id, event.target.value))
                  }
                />
              ) : null}
            </div>
          )
        })}
    </div>
  )
}

export const TemplatesPane = () => {
  const t = useTranslate()
  const templates = useTavern((state) => state.templates)
  const defaultTemplateId = useSettings((state) => state.tavernDefaultTemplateId)
  const [editing, setEditing] = useState<ContextTemplate | null>(null)
  return (
    <div className={styles.pane}>
      <div className={styles.toolbar}>
        <Button
          variant="primary"
          size="m"
          onClick={() => {
            const state = useTavern.getState()
            if (state.templates.length >= TAVERN_LIMITS.TEMPLATES) {
              showToast({ key: 'tavernTemplateLimit' })
              return
            }
            const tpl: ContextTemplate = {
              id: newId('tpl'),
              name: '',
              parts: defaultContextTemplate().parts,
            }
            state.upsertTemplate(tpl)
            setEditing(tpl)
          }}
        >
          {t('tavernNewTemplate')}
        </Button>
        <span className={styles.count}>{templates.length}</span>
      </div>
      {templates.length === 0 ? (
        <div className={styles.empty}>{t('tavernTemplateEmpty')}</div>
      ) : (
        <div className={styles.list}>
          {templates.map((template) => (
            <div key={template.id} className={styles.listRow}>
              <button
                type="button"
                className={styles.listTitle}
                onClick={() => setEditing(template)}
              >
                {template.name || '—'}
              </button>
              <span className={styles.entryMeta}>
                {t('tavernTemplateParts', {
                  count: template.parts.filter((part) => part.enabled).length,
                })}
              </span>
              {defaultTemplateId === template.id ? (
                <span className={styles.entryMeta}>{t('tavernTemplateIsDefault')}</span>
              ) : (
                <Button
                  variant="outlined"
                  size="s"
                  onClick={() => setTavernDefaultTemplateId(template.id)}
                >
                  {t('tavernTemplateMakeDefault')}
                </Button>
              )}
              <IconButton
                size="xs"
                icon={<IconEditOutline16 />}
                aria-label={t('tavernCardEdit')}
                onClick={() => setEditing(template)}
              />
              <IconButton
                size="xs"
                icon={<IconTrashOutline16 />}
                aria-label={t('tavernTemplateDelete')}
                onClick={() => useTavern.getState().deleteTemplate(template.id)}
              />
            </div>
          ))}
        </div>
      )}
      {editing ? (
        <div className={styles.modalBackdrop} onClick={() => setEditing(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <TemplateEditor template={editing} onClose={() => setEditing(null)} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

/* ---------------------------------- 正则 ---------------------------------- */

const RegexEditor = ({ script, onClose }: { script: RegexScript; onClose: () => void }) => {
  const t = useTranslate()
  const [draft, setDraft] = useState<RegexScript>(script)
  const [sample, setSample] = useState('')
  const patch = (part: Partial<RegexScript>) => setDraft((prev) => ({ ...prev, ...part }))
  const preview = applyRegexToText(sample, [draft], {
    scope: draft.scope === 'response' ? 'response' : 'prompt',
    ctx: { charName: 'Char', userName: 'User' },
  })
  const num = (value: string, fallback: number) => {
    const parsed = Number(value)
    return Number.isFinite(parsed) ? Math.round(parsed) : fallback
  }
  return (
    <div className={styles.editorMain}>
      <div className={styles.bookMeta}>
        <input
          className={styles.input}
          value={draft.name}
          maxLength={TAVERN_LIMITS.NAME}
          placeholder={t('tavernRegexName')}
          onChange={(event) => patch({ name: event.target.value })}
        />
        <label className={styles.flagToggle} title={t('tavernBookEntryEnabledHint')}>
          <Switch
            checked={draft.enabled}
            onChange={(value) => patch({ enabled: value })}
            label={t('tavernBookEntryEnabled')}
          />
          <span>{t('tavernBookEntryEnabled')}</span>
        </label>
        <Button
          variant="primary"
          size="m"
          onClick={() => {
            useTavern.getState().upsertRegexScript(draft)
            showToast({ key: 'tavernCardSaved' })
            onClose()
          }}
        >
          {t('tavernCardSave')}
        </Button>
      </div>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('tavernRegexPattern')}</span>
        <input
          className={styles.input}
          value={draft.pattern}
          maxLength={TAVERN_LIMITS.REGEX_PATTERN}
          onChange={(event) => patch({ pattern: event.target.value })}
        />
      </label>
      <div className={styles.entryFlags}>
        <label className={styles.flag}>
          <span className={styles.fieldLabel}>{t('tavernRegexFlags')}</span>
          <input
            className={styles.numInput}
            value={draft.flags}
            maxLength={6}
            onChange={(event) =>
              patch({
                flags: event.target.value
                  .split('')
                  .filter((ch) => TAVERN_LIMITS.REGEX_FLAGS.includes(ch))
                  .join(''),
              })
            }
          />
        </label>
        <label className={styles.flag}>
          <Switch
            checked={draft.matchWholeMessage}
            onChange={(value) => patch({ matchWholeMessage: value })}
            label={t('tavernRegexWhole')}
          />
          <span className={styles.fieldLabel}>{t('tavernRegexWhole')}</span>
        </label>
      </div>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('tavernRegexSubstitute')}</span>
        <textarea
          className={styles.textarea}
          rows={2}
          value={draft.substitute}
          maxLength={TAVERN_LIMITS.REGEX_SUBSTITUTE}
          onChange={(event) => patch({ substitute: event.target.value })}
        />
      </label>
      <div className={styles.entryFlags}>
        <label className={styles.smallField}>
          <span className={styles.fieldLabel}>{t('tavernRegexScope')}</span>
          <Select
            value={draft.scope}
            options={[
              { value: 'prompt', label: t('tavernRegexScopePrompt') },
              { value: 'response', label: t('tavernRegexScopeResponse') },
              { value: 'both', label: t('tavernRegexScopeBoth') },
            ]}
            onChange={(value) => patch({ scope: value })}
            ariaLabel={t('tavernRegexScope')}
          />
        </label>
        <label className={styles.smallField}>
          <span className={styles.fieldLabel}>{t('tavernRegexPlacementSend')}</span>
          <Select
            value={draft.placement}
            options={[
              { value: 'promptSend', label: t('tavernRegexPlacementSend') },
              { value: 'display', label: t('tavernRegexPlacementDisplay') },
            ]}
            onChange={(value) => patch({ placement: value })}
            ariaLabel={t('tavernRegexPlacementSend')}
          />
        </label>
        <label className={styles.flag}>
          <span className={styles.fieldLabel}>{t('tavernRegexMinDepth')}</span>
          <input
            className={styles.numInput}
            type="number"
            min={-1}
            max={TAVERN_LIMITS.DEPTH_MAX}
            value={draft.minDepth}
            title={t('tavernRegexHint')}
            onChange={(event) => patch({ minDepth: num(event.target.value, -1) })}
          />
        </label>
        <label className={styles.flag}>
          <span className={styles.fieldLabel}>{t('tavernRegexMaxDepth')}</span>
          <input
            className={styles.numInput}
            type="number"
            min={-1}
            max={TAVERN_LIMITS.DEPTH_MAX}
            value={draft.maxDepth}
            title={t('tavernRegexHint')}
            onChange={(event) => patch({ maxDepth: num(event.target.value, -1) })}
          />
        </label>
      </div>
      <div className={styles.hint}>{t('tavernRegexHint')}</div>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('tavernRegexTestInput')}</span>
        <textarea
          className={styles.textarea}
          rows={2}
          value={sample}
          onChange={(event) => setSample(event.target.value)}
        />
      </label>
      <label className={styles.field}>
        <span className={styles.fieldLabel}>{t('tavernRegexTestOutput')}</span>
        <div className={styles.regexPreview}>{preview || '—'}</div>
      </label>
    </div>
  )
}

export const RegexPane = () => {
  const t = useTranslate()
  const scripts = useTavern((state) => state.regexScripts)
  const [editing, setEditing] = useState<RegexScript | null>(null)
  const stFileRef = useRef<HTMLInputElement>(null)

  /**
   * 导入 ST 导出的 settings 大 JSON（2.7.49 需求4）：
   * regex_scripts 支持对象映射与数组两种形态，非法正则整条跳过并计数，
   * 落库仍走 upsertRegexScript（条数上限、字段裁剪都在 store 里）。
   */
  const importStScripts = async (file: File) => {
    const state = useTavern.getState()
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text()) as unknown
    } catch {
      showToast({ key: 'tavernRegexImportFailed', params: { name: file.name.slice(0, 40) } })
      return
    }
    const room = TAVERN_LIMITS.REGEX_SCRIPTS - state.regexScripts.length
    const result = parseStRegexScripts(parsed, room)
    if (result.total === 0) {
      showToast({ key: 'tavernRegexImportEmpty' })
      return
    }
    let added = 0
    for (const script of result.scripts) {
      if (useTavern.getState().upsertRegexScript(script)) {
        added += 1
      }
    }
    showToast({
      key: 'tavernRegexImportDone',
      params: { count: added, skipped: result.skipped + (result.scripts.length - added) },
    })
  }

  return (
    <div className={styles.pane}>
      <div className={styles.toolbar}>
        <input
          ref={stFileRef}
          type="file"
          accept=".json,application/json"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) {
              void importStScripts(file)
            }
          }}
        />
        <Button variant="outlined" size="m" onClick={() => stFileRef.current?.click()}>
          {t('tavernRegexImportSt')}
        </Button>
        <Button
          variant="primary"
          size="m"
          onClick={() => {
            const state = useTavern.getState()
            if (state.regexScripts.length >= TAVERN_LIMITS.REGEX_SCRIPTS) {
              showToast({ key: 'tavernRegexLimit' })
              return
            }
            const script: RegexScript = {
              id: newId('rx'),
              name: '',
              enabled: true,
              pattern: '',
              flags: 'g',
              substitute: '',
              scope: 'prompt',
              placement: 'promptSend',
              minDepth: -1,
              maxDepth: -1,
              matchWholeMessage: false,
            }
            state.upsertRegexScript(script)
            setEditing(script)
          }}
        >
          {t('tavernNewRegex')}
        </Button>
        <span className={styles.count}>{scripts.length}</span>
      </div>
      {scripts.length === 0 ? (
        <div className={styles.empty}>{t('tavernRegexEmpty')}</div>
      ) : (
        <div className={styles.list}>
          {scripts.map((script) => (
            <div key={script.id} className={styles.listRow}>
              <Switch
                checked={script.enabled}
                onChange={(value) =>
                  useTavern.getState().upsertRegexScript({ ...script, enabled: value })
                }
                label={script.name || 'regex'}
              />
              <button type="button" className={styles.listTitle} onClick={() => setEditing(script)}>
                {script.name || regexScriptSummary(script)}
              </button>
              <span className={styles.entryMeta}>{regexScriptSummary(script)}</span>
              <IconButton
                size="xs"
                icon={<IconEditOutline16 />}
                aria-label={t('tavernCardEdit')}
                onClick={() => setEditing(script)}
              />
              <IconButton
                size="xs"
                icon={<IconTrashOutline16 />}
                aria-label={t('delete')}
                onClick={() => useTavern.getState().deleteRegexScript(script.id)}
              />
            </div>
          ))}
        </div>
      )}
      {editing ? (
        <div className={styles.modalBackdrop} onClick={() => setEditing(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <RegexEditor script={editing} onClose={() => setEditing(null)} />
          </div>
        </div>
      ) : null}
    </div>
  )
}

/* ---------------------------------- 人设 ---------------------------------- */

const PersonaEditor = ({ persona, onClose }: { persona: Persona; onClose: () => void }) => {
  const t = useTranslate()
  const [draft, setDraft] = useState<Persona>(persona)
  const avatarRef = useRef<HTMLInputElement>(null)
  const patch = (part: Partial<Persona>) => setDraft((prev) => ({ ...prev, ...part }))
  return (
    <div className={styles.editorMain}>
      <div className={styles.bookMeta}>
        <input
          className={styles.input}
          value={draft.name}
          maxLength={TAVERN_LIMITS.NAME}
          placeholder={t('tavernPersonaName')}
          onChange={(event) => patch({ name: event.target.value })}
        />
        <input
          ref={avatarRef}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          style={{ display: 'none' }}
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (!file) {
              return
            }
            void file
              .slice(0, 3_000_000)
              .arrayBuffer()
              .then((buffer) => {
                const bytes = new Uint8Array(buffer)
                let binary = ''
                for (const byte of bytes) {
                  binary += String.fromCharCode(byte)
                }
                patch({
                  avatar: `data:${file.type || 'image/png'};base64,${btoa(binary)}`.slice(
                    0,
                    3_000_000
                  ),
                })
              })
          }}
        />
        <Button variant="outlined" size="s" onClick={() => avatarRef.current?.click()}>
          {t('tavernPersonaAvatarPick')}
        </Button>
        <Button
          variant="primary"
          size="m"
          onClick={() => {
            useTavern.getState().upsertPersona(draft)
            showToast({ key: 'tavernCardSaved' })
            onClose()
          }}
        >
          {t('tavernCardSave')}
        </Button>
      </div>
      <div className={styles.editorGrid}>
        <div className={styles.avatarCell}>
          {draft.avatar === '' ? (
            <div className={styles.avatarFallback}>{(draft.name || '?').slice(0, 1)}</div>
          ) : (
            <img className={styles.avatar} src={draft.avatar} alt="" />
          )}
        </div>
        <label className={styles.fieldWide}>
          <span className={styles.fieldLabel}>{t('tavernPersonaDescription')}</span>
          <textarea
            className={styles.textarea}
            rows={6}
            value={draft.description}
            maxLength={TAVERN_LIMITS.PERSONA}
            onChange={(event) => patch({ description: event.target.value })}
          />
        </label>
      </div>
    </div>
  )
}

export const PersonasPane = () => {
  const t = useTranslate()
  const personas = useTavern((state) => state.personas)
  const activePersona = useTavern((state) => state.persona)
  const [editing, setEditing] = useState<Persona | null>(null)
  return (
    <div className={styles.pane}>
      <div className={styles.toolbar}>
        <Button
          variant="primary"
          size="m"
          onClick={() => {
            const state = useTavern.getState()
            if (state.personas.length >= TAVERN_LIMITS.PERSONAS) {
              showToast({ key: 'tavernPersonaLimit' })
              return
            }
            const persona: Persona = {
              id: newId('ps'),
              name: '',
              description: '',
              avatar: svgAvatar(''),
            }
            state.upsertPersona(persona)
            setEditing(persona)
          }}
        >
          {t('tavernNewPersona')}
        </Button>
        <span className={styles.count}>{personas.length}</span>
      </div>
      <div className={styles.hint}>{t('tavernPersonaHint')}</div>
      {personas.length === 0 ? (
        <div className={styles.empty}>{t('tavernPersonaEmpty')}</div>
      ) : (
        <div className={styles.list}>
          {personas.map((persona) => (
            <div key={persona.id} className={styles.listRow}>
              {persona.avatar === '' ? (
                <div className={styles.personaThumbFallback}>
                  {(persona.name || '?').slice(0, 1)}
                </div>
              ) : (
                <img className={styles.personaThumb} src={persona.avatar} alt="" />
              )}
              <button
                type="button"
                className={styles.listTitle}
                onClick={() => setEditing(persona)}
              >
                {persona.name || '—'}
              </button>
              {activePersona === persona.description && persona.description !== '' ? (
                <span className={styles.entryMeta}>{t('tavernPersonaActive')}</span>
              ) : (
                <Button
                  variant="outlined"
                  size="s"
                  onClick={() => useTavern.getState().setPersona(persona.description)}
                >
                  {t('tavernPersonaUse')}
                </Button>
              )}
              <IconButton
                size="xs"
                icon={<IconEditOutline16 />}
                aria-label={t('tavernCardEdit')}
                onClick={() => setEditing(persona)}
              />
              <IconButton
                size="xs"
                icon={<IconTrashOutline16 />}
                aria-label={t('delete')}
                onClick={() => useTavern.getState().deletePersona(persona.id)}
              />
            </div>
          ))}
        </div>
      )}
      {editing ? (
        <div className={styles.modalBackdrop} onClick={() => setEditing(null)}>
          <div className={styles.modalCard} onClick={(event) => event.stopPropagation()}>
            <PersonaEditor persona={editing} onClose={() => setEditing(null)} />
          </div>
        </div>
      ) : null}
    </div>
  )
}
