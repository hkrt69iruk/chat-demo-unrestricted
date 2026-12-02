import { useEffect, useMemo, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import {
  GITHUB_SOURCE_KEY,
  getDownloadSources,
  openDownload,
  probeSources,
  rankSources,
  type RankedSource,
} from '../../services/updateMirror.js'
import { Button } from '../base/Button.js'
import { IconDatabaseOutline16, IconGlobeLanguageOutline14 } from '../base/icons.js'
import { Modal } from '../base/Modal.js'
import styles from './UpdateSourceDialog.module.css'

const formatSpeed = (bytesPerSec: number): string => {
  if (bytesPerSec >= 1024 * 1024) {
    return `${(bytesPerSec / (1024 * 1024)).toFixed(1)} MB/s`
  }
  if (bytesPerSec >= 1024) {
    return `${Math.round(bytesPerSec / 1024)} KB/s`
  }
  return `${Math.round(bytesPerSec)} B/s`
}

/**
 * 下载源弹窗：官方 GitHub + 公共镜像，逐个探测后按「能用的最快在前」排序。
 *
 * 点一行直接用该源下载（浏览器 / 系统下载器接管），「自动选择」用最靠前的可用源。
 * 探测中的行不可点，避免用户点到一个还没确认能连上的源。
 */
export const UpdateSourceDialog = ({ url, onClose }: { url: string; onClose: () => void }) => {
  const t = useTranslate()
  const sources = useMemo(() => getDownloadSources(url), [url])
  const [probes, setProbes] = useState<Map<string, RankedSource['probe']>>(new Map())

  useEffect(() => {
    let cancelled = false
    setProbes(new Map())
    void probeSources(sources, (probe) => {
      if (cancelled) {
        return
      }
      setProbes((previous) => new Map(previous).set(probe.key, probe))
    })
    return () => {
      cancelled = true
    }
  }, [sources])

  const ranked = useMemo(() => rankSources(sources, probes), [sources, probes])
  const usableCount = ranked.filter((source) => source.probe.ok).length
  const fastest = ranked.find((source) => source.probe.ok)

  const download = (source: RankedSource) => {
    openDownload(source.url)
    onClose()
  }

  return (
    <Modal
      title={t('updateSourceTitle')}
      closable
      onClose={onClose}
      className={styles.dialog}
      mainClassName={styles.main}
      footer={
        <div className={styles.footer}>
          <span className={styles.summary}>
            {t('updateSourceSummary', { ok: usableCount, total: ranked.length })}
          </span>
          <div className={styles.buttons}>
            <Button variant="outlined" onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button disabled={!fastest} onClick={() => fastest && download(fastest)}>
              {t('updateSourceAuto')}
            </Button>
          </div>
        </div>
      }
    >
      <p className={styles.desc}>{t('updateSourceDesc')}</p>
      <div className={styles.list}>
        {ranked.map((source) => {
          const probe = source.probe
          const pending = !probes.has(source.key)
          const isGithub = source.key === GITHUB_SOURCE_KEY
          return (
            <button
              key={source.key}
              type="button"
              className={styles.row}
              disabled={pending || !probe.ok}
              onClick={() => download(source)}
              data-testid={`update-source-${source.key}`}
            >
              <span className={styles.icon}>
                {isGithub ? <IconGlobeLanguageOutline14 /> : <IconDatabaseOutline16 />}
              </span>
              <span className={styles.text}>
                <span className={styles.name}>
                  {isGithub ? t('updateSourceGithub') : t('updateSourceMirror', { name: source.key })}
                </span>
                {isGithub ? <span className={styles.sub}>{t('updateSourceGithubDesc')}</span> : null}
              </span>
              <span className={styles.status}>
                {pending ? (
                  <span className={styles.spinner} aria-label={t('updateSourceProbing')} />
                ) : probe.ok ? (
                  <span className={styles.ok}>
                    {probe.bytesPerSec !== null
                      ? formatSpeed(probe.bytesPerSec)
                      : t('updateSourceLatency', { ms: probe.latencyMs ?? 0 })}
                    {probe.tier === 'reach' ? (
                      <span className={styles.tier}>{t('updateSourceReachOnly')}</span>
                    ) : null}
                  </span>
                ) : (
                  <span className={styles.failed}>{probe.error ?? t('updateSourceFailed')}</span>
                )}
              </span>
            </button>
          )
        })}
      </div>
    </Modal>
  )
}
