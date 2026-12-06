import clsx from 'clsx'
import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useAnchoredPosition, useDismiss } from '../base/anchored.js'
import {
  IconCheckedOutline14,
  IconChevronDownOutline14,
  IconRobotOutline16,
} from '../base/icons.js'
import { useTranslate } from '../../i18n/index.js'
import {
  armPersonaReinject,
  personaReinjectBase,
  setPendingRoles,
  setSessionRoles,
  togglePendingRoleMute,
  toggleSessionRoleMute,
  useChatStore,
} from '../../services/chat/store.js'
import { personaCountdown, roleBindingActive } from '../../services/chat/personaGroup.js'
import { BASIC_ROLE_ID, setActiveRole, useRoles, type Role } from '../../services/companion.js'
import { useSettings } from '../../services/settings.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { showToast } from '../base/toastState.js'
import styles from './RolePicker.module.css'

/** 角色头像：有图显示图，没有时显示名字首字 */
export const RoleAvatar = ({ role, size = 20 }: { role: Role; size?: number }) => (
  <span className={styles.avatar} style={{ width: size, height: size, fontSize: size * 0.5 }}>
    {role.avatar ? <img alt="" src={role.avatar} /> : role.name.slice(0, 1)}
  </span>
)

/**
 * 输入栏的角色选择：当前会话绑定的角色，或新会话的默认角色。
 * 已有会话支持多选（issue #14 群聊）：点行加入 / 移出角色组，
 * 已选行右侧「静音」按钮临时排除某个角色而不改变选择；
 * 开启定期重注入时，底部显示节拍计数与一键重注入。
 * 只做选择与跳转管理，编辑在设置 → 角色里完成。
 */
export const RolePicker = ({ sessionId }: { sessionId: string | null }) => {
  const t = useTranslate()
  const roles = useRoles((state) => state.roles)
  const activeId = useRoles((state) => state.activeId)
  const session = useChatStore((state) =>
    sessionId === null ? undefined : state.sessionCache[sessionId]
  )
  // 新对话（无会话）用预选角色组；已有会话用会话自身的 roleIds/mutedRoleIds
  const pendingRoleIds = useChatStore((state) => state.pendingRoleIds)
  const pendingMutedRoleIds = useChatStore((state) => state.pendingMutedRoleIds)
  const reinjectEvery = useSettings((state) => state.personaReinjectTurns)
  const apiProvider = useSettings((state) => state.apiProvider)
  const providerConfig = useSettings((state) => state.providerConfig)
  const chatModel = useSettings((state) => state.model)
  const [open, setOpen] = useState(false)
  const { anchorRef, floatingRef, position } = useAnchoredPosition<
    HTMLButtonElement,
    HTMLDivElement
  >(open, {
    side: 'top',
    align: 'start',
    offset: 8,
    maxHeight: 320,
    minSpace: 200,
    measureKey: roles.length,
  })
  useDismiss(open, [anchorRef, floatingRef], () => setOpen(false), { captureEscape: true })

  // 会话的角色组成员（含静音者）；新对话用预选组，未预选时退化为全局默认角色
  const group = useMemo(() => {
    const ids =
      sessionId === null
        ? (pendingRoleIds ?? [activeId])
        : session?.roleIds?.length
          ? session.roleIds
          : [session?.roleId ?? activeId]
    const present = ids.filter(Boolean)
    const unique = present.filter((id, index) => present.indexOf(id) === index)
    return unique.length ? unique : [BASIC_ROLE_ID]
  }, [sessionId, session, activeId, pendingRoleIds])
  const muted = new Set(sessionId === null ? pendingMutedRoleIds : (session?.mutedRoleIds ?? []))
  const ctx = {
    provider: apiProvider,
    protocol: apiProvider === 'other' ? providerConfig.protocol : undefined,
    model: chatModel,
  }
  const current = roles.find((role) => role.id === group[0]) ?? roles[0]
  const extra = group.length - 1
  const label = extra > 0 ? `${current.name} +${extra}` : current.name
  const turn =
    sessionId === null ? 0 : (session?.messages ?? []).filter((m) => m.role === 'user').length + 1
  const countdown =
    sessionId === null ? 0 : personaCountdown(turn, personaReinjectBase(sessionId), reinjectEvery)

  // 多选切换：新对话写预选组、已有会话写会话角色组。单选结果同步为全局默认角色。
  const toggleMember = (role: Role) => {
    const next = group.includes(role.id)
      ? group.filter((id) => id !== role.id)
      : role.id === BASIC_ROLE_ID
        ? [BASIC_ROLE_ID]
        : [...group.filter((id) => id !== BASIC_ROLE_ID), role.id]
    const resolved = next.length ? next : [BASIC_ROLE_ID]
    if (sessionId === null) {
      setPendingRoles(resolved)
      if (resolved.length === 1) {
        setActiveRole(resolved[0])
      }
    } else {
      setSessionRoles(sessionId, resolved)
    }
  }

  const toggleMute = (role: Role) => {
    if (sessionId === null) {
      togglePendingRoleMute(role.id)
    } else {
      toggleSessionRoleMute(sessionId, role.id)
    }
  }

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        className={clsx(styles.trigger, open && styles.open)}
        aria-label={`${t('roleLabel')}: ${label}`}
        title={`${t('roleLabel')}: ${label}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <IconRobotOutline16 />
        <span className={styles.name}>{label}</span>
        <span className={styles.arrow}>
          <IconChevronDownOutline14 />
        </span>
      </button>
      {open
        ? createPortal(
            <div
              ref={floatingRef}
              className={styles.panel}
              style={position ?? undefined}
              role="listbox"
              aria-label={t('roleLabel')}
            >
              <div className={styles.head}>
                <span>{group.length > 1 ? t('rolesGroupTitle') : t('roleLabel')}</span>
                <button
                  type="button"
                  className={styles.manage}
                  onClick={() => {
                    setOpen(false)
                    openSettings('roles')
                  }}
                >
                  {t('roleManage')}
                </button>
              </div>
              {group.length > 1 ? <p className={styles.groupHint}>{t('rolesGroupHint')}</p> : null}
              {roles.map((role) => {
                const selected = group.includes(role.id)
                const isMuted = muted.has(role.id)
                const bindable = roleBindingActive(role.binding, ctx)
                return (
                  <div
                    key={role.id}
                    className={clsx(styles.row, selected && isMuted && styles.muted)}
                  >
                    <button
                      type="button"
                      role="option"
                      aria-selected={selected}
                      aria-disabled={!bindable || undefined}
                      className={clsx(
                        styles.option,
                        selected && styles.active,
                        !bindable && styles.unbound
                      )}
                      onClick={() => {
                        if (!bindable) {
                          return
                        }
                        toggleMember(role)
                      }}
                    >
                      <RoleAvatar role={role} size={24} />
                      <span className={styles.optionMain}>
                        <span className={styles.optionName}>{role.name}</span>
                        <span className={styles.optionHint}>
                          {!bindable
                            ? t('roleBindingInactive')
                            : role.id === BASIC_ROLE_ID
                              ? t('roleBasicHint')
                              : role.gender || t('roleCompanionHint')}
                        </span>
                      </span>
                      {selected ? <IconCheckedOutline14 /> : null}
                    </button>
                    {selected && role.id !== BASIC_ROLE_ID ? (
                      <button
                        type="button"
                        className={styles.mute}
                        aria-pressed={isMuted}
                        title={t(isMuted ? 'rolesUnmute' : 'rolesMute')}
                        onClick={() => toggleMute(role)}
                      >
                        {t(isMuted ? 'rolesUnmute' : 'rolesMute')}
                      </button>
                    ) : null}
                  </div>
                )
              })}
              {sessionId !== null && reinjectEvery > 0 ? (
                <div className={styles.reinject}>
                  <span>{t('personaReinjectNext', { count: countdown })}</span>
                  <button
                    type="button"
                    onClick={() => {
                      armPersonaReinject(sessionId)
                      showToast({ key: 'personaReinjectArmed' })
                    }}
                  >
                    {t('personaReinjectNow')}
                  </button>
                </div>
              ) : null}
            </div>,
            document.body
          )
        : null}
    </>
  )
}
