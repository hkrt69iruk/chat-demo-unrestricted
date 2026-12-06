import { useSettings } from '../settings.js'
import {
  checkDepth,
  clampRounds,
  formatDirectoryRow,
  formatSessionLines,
  roundtableOpening,
  roundtableRelay,
  subsessionApi,
  type TranscriptEntry,
} from '../chat/subsession.js'
import { objectSchema, clip, fail, num, ok, str, type AgentTool } from './tools.js'

/**
 * 模型自开会话 / 会话目录 / 角色跨对话交流（issue #14 后续）。
 *
 * 两组独立开关（设置 → 浏览器工具）：
 * - 「允许模型自开会话」：open_subsession / chat_subsession / role_roundtable
 *   （深度与轮数由「子会话深度上限 / 子会话轮数上限」约束，子会话内不再注入任何工具）；
 * - 「允许模型读取会话目录」：list_sessions（+ read 正文开关）。
 * 两个开关默认关：不动任何现有行为。
 */

const MAX_DIRECTORY = 60

export const agentSessionsAvailable = (): boolean => useSettings.getState().agentSessionsEnabled
export const agentDirectoryAvailable = (): boolean => useSettings.getState().agentDirectoryEnabled

export const SESSION_TOOLS: AgentTool[] = [
  {
    id: 'list_sessions',
    label: '会话目录',
    labelEn: 'Session directory',
    summary: '列出用户的会话：标题、条数、时间、角色、是否子会话。',
    summaryEn: 'List the user’s sessions: title, size, date, roles, spawn info.',
    description:
      '列出本应用中的会话目录（最近的在前）。返回每条会话的标题、消息条数、更新日期、绑定角色、置顶/归档/子会话标记与 id。可选 include_bodies 附带每条会话最近几轮的正文摘录（会显著变长）。用于查找相关对话、把信息接力给别的会话。',
    inputSchema: objectSchema({
      query: { type: 'string', description: '按标题关键字过滤（可选）' },
      limit: { type: 'number', description: `最多返回多少条，默认 20，上限 ${MAX_DIRECTORY}` },
      include_bodies: { type: 'boolean', description: '是否附带每条会话最近正文摘录（默认否）' },
    }),
    risk: 'safe',
    requiresApproval: true,
    run: async (input) => {
      const api = subsessionApi()
      if (!api) {
        return fail('会话服务未就绪')
      }
      const settings = useSettings.getState()
      if (!settings.agentDirectoryEnabled) {
        return fail('用户未开启「允许模型读取会话目录」')
      }
      const query = str(input, 'query').toLowerCase()
      const limit = Math.min(MAX_DIRECTORY, Math.max(1, Math.trunc(num(input, 'limit') ?? 20)))
      const includeBodies = input.include_bodies === true && settings.agentDirectoryReadBodies
      let all = api.directory().sort((a, b) => b.updatedAt - a.updatedAt)
      if (query) {
        all = all.filter((item) => item.title.toLowerCase().includes(query))
      }
      const names = new Map(api.roleNames().map((role) => [role.id, role.name]))
      const rows: string[] = []
      for (const [index, item] of all.slice(0, limit).entries()) {
        const head = formatDirectoryRow(item, index, (ids) =>
          ids.map((id) => names.get(id) ?? '').filter(Boolean).join('、')
        )
        if (!includeBodies) {
          rows.push(head)
          continue
        }
        const body = formatSessionLines(await api.read(item.id, 3))
        rows.push(`${head}\n${clip(body, 1200)}`)
      }
      const total = all.length
      return ok(
        `共 ${total} 条会话，显示最近 ${rows.length} 条：\n${rows.join('\n') || '（没有匹配的会话）'}`
      )
    },
  },
  {
    id: 'open_subsession',
    label: '开子会话',
    labelEn: 'Open subsession',
    summary: '新建一个由模型发起的子会话，可指定角色组与系统提示词。',
    summaryEn: 'Create a model-spawned subsession with roles and optional system prompt.',
    description:
      '新建一个子会话（会出现在用户的会话列表里，标注为「子会话」）。可给它指定角色（role_names，支持多个做群聊）与简短的 system 提示词。返回子会话 id，之后用 chat_subsession 往里发消息拿回复。递归深度受「子会话深度上限」约束。',
    inputSchema: objectSchema(
      {
        title: { type: 'string', description: '子会话标题，简短（≤60 字符）' },
        role_names: {
          type: 'array',
          items: { type: 'string' },
          description: '角色昵称列表（从会话目录或角色设置里取），留空用当前角色',
        },
        system_prompt: { type: 'string', description: '可选：子会话的补充系统提示词（≤8000 字符）' },
      },
      ['title']
    ),
    risk: 'write',
    requiresApproval: true,
    timeoutMs: 120_000,
    run: async (input, context) => {
      const api = subsessionApi()
      if (!api) {
        return fail('会话服务未就绪')
      }
      const settings = useSettings.getState()
      if (!settings.agentSessionsEnabled) {
        return fail('用户未开启「允许模型自开会话」')
      }
      const title = str(input, 'title').trim().slice(0, 60)
      if (!title) {
        return fail('title 不能为空')
      }
      const parent = context.sessionId ?? null
      const depth = checkDepth(api.depthOf(parent), settings.agentSubsessionDepth)
      if (!depth.ok) {
        return fail(depth.reason)
      }
      const rawNames = Array.isArray(input.role_names) ? (input.role_names as unknown[]) : []
      const names = rawNames.map((n) => String(n).trim()).filter(Boolean)
      const available = api.roleNames()
      const roleIds: string[] = []
      const unknown: string[] = []
      for (const name of names) {
        const hit = available.find(
          (role) => role.name === name || role.id === name || role.id.endsWith(`-${name}`)
        )
        if (hit) {
          if (!roleIds.includes(hit.id)) {
            roleIds.push(hit.id)
          }
        } else {
          unknown.push(name)
        }
      }
      if (!roleIds.length) {
        const fallback = available[0]
        if (!fallback) {
          return fail('没有可用角色')
        }
        roleIds.push(fallback.id)
      }
      const id = api.create({
        title,
        roleIds,
        systemPrompt: str(input, 'system_prompt').slice(0, 8000) || undefined,
        spawnedBy: parent ?? 'unknown',
        spawnDepth: depth.nextDepth,
      })
      const label = roleIds
        .map((rid) => available.find((role) => role.id === rid)?.name ?? rid)
        .join('、')
      const note = unknown.length ? `（未找到角色：${unknown.join('、')}，已忽略）` : ''
      return ok(
        `已创建子会话 id=${id}，角色：${label}，深度 ${depth.nextDepth}/${settings.agentSubsessionDepth}。${note}\n用 chat_subsession 给它发消息。`
      )
    },
  },
  {
    id: 'chat_subsession',
    label: '子会话对话',
    labelEn: 'Chat subsession',
    summary: '向指定子会话发消息并等待回复。',
    summaryEn: 'Send a message to a subsession and await its reply.',
    description:
      '向一个已存在的子会话（open_subsession / role_roundtable 返回的 id）发送一条消息，等它的模型回复完成后返回正文。每个子会话有「轮数上限」，超限会提示改开新的。若被用户停止会返回中断说明。',
    inputSchema: objectSchema(
      {
        session_id: { type: 'string', description: '子会话 id' },
        message: { type: 'string', description: '要发给子会话的内容（≤30000 字符）' },
      },
      ['session_id', 'message']
    ),
    risk: 'network',
    requiresApproval: true,
    timeoutMs: 300_000,
    run: async (input, context) => {
      const api = subsessionApi()
      if (!api) {
        return fail('会话服务未就绪')
      }
      const settings = useSettings.getState()
      if (!settings.agentSessionsEnabled) {
        return fail('用户未开启「允许模型自开会话」')
      }
      const sessionId = str(input, 'session_id').trim()
      const message = str(input, 'message').slice(0, 30_000)
      if (!sessionId || !message) {
        return fail('session_id 与 message 都不能为空')
      }
      const brief = api.brief(sessionId)
      if (!brief) {
        return fail(`子会话 ${sessionId} 不存在或已删除`)
      }
      if (!brief.spawnedBy) {
        return fail('该会话是用户的普通会话，模型只能对自开的子会话发言')
      }
      const maxRounds = settings.agentSubsessionRounds
      const used = Math.ceil(brief.messageCount / 2)
      const budget = clampRounds(maxRounds - used, maxRounds)
      if (budget <= 0) {
        return fail(`该子会话已达轮数上限（${maxRounds} 轮），请用 open_subsession 开一个新的`)
      }
      context.progress?.(`等待子会话回复（已用 ${used}/${maxRounds} 轮）…`)
      try {
        const reply = await api.runTurn(sessionId, message, context.signal)
        if (reply === '') {
          return fail('子会话回复被中断或为空')
        }
        return ok(clip(`【${brief.title || '子会话'}】${reply}`, 20_000))
      } catch (error) {
        return fail(`子会话请求失败：${error instanceof Error ? error.message : String(error)}`)
      }
    },
  },
  {
    id: 'role_roundtable',
    label: '角色圆桌',
    labelEn: 'Role roundtable',
    summary: '让多个角色在新子会话里围绕话题轮流讨论，返回完整记录。',
    summaryEn: 'Let several characters discuss a topic in a fresh subsession; returns the transcript.',
    description:
      '新建一个子会话，让指定的 2–6 个角色围绕 topic 轮流发言 turns 轮（角色 × 轮次 次生成），实现「不同角色跨对话交流」。所有发言按顺序返回（【角色】内容），并可 keep=true 保留子会话继续追加。生成量较大，请先告诉用户预计耗时。',
    inputSchema: objectSchema(
      {
        topic: { type: 'string', description: '讨论话题（≤3000 字符）' },
        role_names: {
          type: 'array',
          items: { type: 'string' },
          description: '参与角色昵称，2–6 个',
        },
        turns: { type: 'number', description: '每个角色发言轮数，默认 1，上限按「子会话轮数上限」钳制' },
        keep: { type: 'boolean', description: '是否保留子会话（默认保留，可在会话目录看到）' },
      },
      ['topic', 'role_names']
    ),
    risk: 'network',
    requiresApproval: true,
    timeoutMs: 600_000,
    run: async (input, context) => {
      const api = subsessionApi()
      if (!api) {
        return fail('会话服务未就绪')
      }
      const settings = useSettings.getState()
      if (!settings.agentSessionsEnabled) {
        return fail('用户未开启「允许模型自开会话」')
      }
      const topic = str(input, 'topic').trim().slice(0, 3000)
      if (!topic) {
        return fail('topic 不能为空')
      }
      const rawNames = Array.isArray(input.role_names) ? (input.role_names as unknown[]) : []
      const available = api.roleNames()
      const picked = rawNames
        .map((n) => {
          const name = String(n).trim()
          return available.find((role) => role.name === name || role.id === name)?.id
        })
        .filter((id): id is string => !!id)
        .filter((id, index, list) => list.indexOf(id) === index)
        .slice(0, 6)
      if (picked.length < 2) {
        return fail('至少需要 2 个存在的角色（名字要和角色卡一致）')
      }
      const parent = context.sessionId ?? null
      const depth = checkDepth(api.depthOf(parent), settings.agentSubsessionDepth)
      if (!depth.ok) {
        return fail(depth.reason)
      }
      const maxRounds = settings.agentSubsessionRounds
      const requestedTurns = Math.trunc(num(input, 'turns') ?? 1)
      const turns = Math.max(1, Math.min(requestedTurns, Math.max(1, Math.floor(maxRounds / picked.length))))
      const names = picked.map((id) => available.find((role) => role.id === id)?.name ?? id)
      context.progress?.(`圆桌：${names.join('、')} 各 ${turns} 轮，共 ${names.length * turns} 次生成…`)
      const sessionId = api.create({
        title: `圆桌：${topic.slice(0, 40)}`,
        roleIds: picked,
        spawnedBy: parent ?? 'unknown',
        spawnDepth: depth.nextDepth,
      })
      const transcript: TranscriptEntry[] = []
      try {
        for (let turn = 0; turn < turns; turn++) {
          for (const [index, name] of names.entries()) {
            if (context.signal.aborted) {
              throw new Error('已被用户停止')
            }
            const opening =
              turn === 0 && index === 0
                ? roundtableOpening(topic, names)
                : roundtableRelay(transcript.slice(-8))
            const reply = await api.runTurn(sessionId, opening, context.signal)
            transcript.push({ speaker: name, text: reply || '（本轮无回复）' })
          }
        }
      } catch (error) {
        const partial = transcript.length
          ? `\n已完成 ${partialCount(transcript)} 条发言：\n${renderTranscript(transcript)}`
          : ''
        return fail(
          `圆桌中断：${error instanceof Error ? error.message : String(error)}${partial}`
        )
      }
      if (input.keep === false) {
        // 不保留：删掉刚建的子会话（brief 里刚创建，删除走 stopReply 防占用）
        api.abort(sessionId)
      }
      return ok(
        clip(
          `圆桌记录（子会话 id=${sessionId}${input.keep === false ? '，已用完不保留' : ''}）：\n${renderTranscript(transcript)}`,
          30_000
        )
      )
    },
  },
]

const renderTranscript = (entries: TranscriptEntry[]): string =>
  entries.map((entry) => `【${entry.speaker}】${entry.text}`).join('\n')

const partialCount = (entries: TranscriptEntry[]): number => entries.length
