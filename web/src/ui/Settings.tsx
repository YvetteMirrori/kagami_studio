import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'

import { apiUrl } from '../apiBase'
import CollabSettings from '../collab/CollabSettings'
import { PLUGIN_ACCEPT } from '../plugins'
import { importFeaturePack, removeFeaturePack, useFeaturePacks } from '../features'
import { useLang, useT } from '../i18n/hooks'
import { Button, Row, Section, Segmented, Slider, Toggle } from './controls'
import { PITCH_MODELS, usePitchModel } from './analysisPrefs'
import { DENSITIES, useDensity } from './density'
import {
  IconChip,
  IconFlask,
  IconGlobe,
  IconKeyboard,
  IconPalette,
  IconPuzzle,
  IconWave,
} from './icons'
import { SHORTCUT_OPTIONS, scAs, useShortcutPref, type KeyPlatform } from './keys'
import LogViewer from './LogViewer'
import { useLogs, useTestMode } from './testMode'
import { APP_ICONS, FONT_SIZES, appIconSrc, useAppIcon, useFontSize, useTheme } from './theme'

/**
 * 「设置」：应用级行为设定，二级菜单。
 *
 * 一级菜单（左栏）是分类，点进去是二级面板。和「个性化」分开：
 * 那边管外观（主题、字号、图标、快速功能区），这边管行为（语言、快捷键写法、
 * 音高模型、内存上限、测试与日志）。原来挤在个性化里的后三项已经搬到这里。
 *
 * 每个分类一个内联 SVG 图标 —— 菜单项是「设置」的第一眼识别物，
 * 用 Unicode 符号会在不同系统上走形。
 */

type CatId = 'appearance' | 'language' | 'features' | 'keys' | 'pitch' | 'memory' | 'collab' | 'test'

const IconCollab = () => (
  <svg
    width="1em"
    height="1em"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.8"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    <rect x="3" y="4" width="13" height="10" rx="1.5" />
    <path d="M8 18h5" />
    <rect x="16" y="10" width="5" height="9" rx="1" />
  </svg>
)

const CATS: { id: CatId; labelKey: string; icon: ReactNode }[] = [
  { id: 'appearance', labelKey: 'settings.cat.appearance', icon: <IconPalette /> },
  { id: 'language', labelKey: 'settings.cat.language', icon: <IconGlobe /> },
  { id: 'features', labelKey: 'settings.cat.features', icon: <IconPuzzle /> },
  { id: 'keys', labelKey: 'settings.cat.keys', icon: <IconKeyboard /> },
  { id: 'pitch', labelKey: 'settings.cat.pitch', icon: <IconWave /> },
  { id: 'memory', labelKey: 'settings.cat.memory', icon: <IconChip /> },
  { id: 'collab', labelKey: 'settings.cat.collab', icon: <IconCollab /> },
  { id: 'test', labelKey: 'settings.cat.test', icon: <IconFlask /> },
]

/** 设置分类列表，给菜单栏拼二级菜单用（复用同一份图标与文案键）。 */
export const SETTINGS_CATS = CATS

export type SettingsCat = CatId

export default function Settings({
  initial = 'memory',
  onClose,
}: {
  initial?: CatId
  onClose: () => void
}) {
  const t = useT()
  const [cat, setCat] = useState<CatId>(initial)
  const [logOpen, setLogOpen] = useState(false)

  if (logOpen) return <LogViewer onClose={() => setLogOpen(false)} />

  return (
    <div className="quick-cfg-mask" onPointerDown={onClose}>
      <div className="settings" onPointerDown={(e) => e.stopPropagation()}>
        <div className="quick-cfg-head">
          <span>{t('settings.title')}</span>
          <button className="quick-cfg-x" title={t('common.close')} onPointerDown={onClose}>
            ×
          </button>
        </div>

        <div className="settings-body">
          <nav className="settings-nav" role="tablist">
            {CATS.map((c) => (
              <button
                key={c.id}
                role="tab"
                aria-selected={cat === c.id}
                className={`settings-nav-item ${cat === c.id ? 'on' : ''}`}
                onClick={() => setCat(c.id)}
              >
                <span className="settings-nav-icon">{c.icon}</span>
                <span className="settings-nav-label">{t(c.labelKey)}</span>
              </button>
            ))}
          </nav>

          <div className="settings-panel" role="tabpanel">
            {cat === 'appearance' && <AppearancePanel />}
            {cat === 'language' && <LanguagePanel />}
            {cat === 'features' && <FeaturesPanel />}
            {cat === 'keys' && <KeysPanel />}
            {cat === 'pitch' && <PitchPanel />}
            {cat === 'memory' && <MemoryPanel />}
            {cat === 'collab' && <CollabSettings />}
            {cat === 'test' && <TestPanel onOpenLog={() => setLogOpen(true)} />}
          </div>
        </div>

        <div className="quick-cfg-foot">
          <button className="quick-cfg-btn primary" onPointerDown={onClose}>
            {t('common.close')}
          </button>
        </div>
      </div>
    </div>
  )
}

/**
 * 导入结果提示：模板和动态值分开放。
 *
 * t() 会把「Import failed: {reason}」和中文错误原因拼成一个整串，
 * DOM 翻译层只看到一个中英混合的文本节点，后面的中文原因就翻不了。
 * 这里把动态值单独放进 <span>，它成为独立文本节点，就能按原文查表翻译。
 */
const SLOT = '\u0000'

function ImportMessage({
  ok,
  detail,
  okKey,
  failKey,
  t,
}: {
  ok: boolean
  detail: string
  okKey: string
  failKey: string
  t: (key: string, vars?: Record<string, string | number>) => string
}) {
  const template = t(ok ? okKey : failKey, ok ? { name: SLOT } : { reason: SLOT })
  const i = template.indexOf(SLOT)
  if (i < 0) {
    return (
      <>
        {template}
        {detail}
      </>
    )
  }
  return (
    <>
      {template.slice(0, i)}
      <span>{detail}</span>
      {template.slice(i + 1)}
    </>
  )
}

// ─────────────────────────── 外观 ───────────────────────────

/**
 * 外观：主题 / 密度 / 字号 / 图标。
 *
 * 这四项以前散在「个性化」菜单里。搬进来是因为它们都是**全局一次性设定**，
 * 而不是编辑时要频繁点的操作；菜单留给高频动作。
 *
 * 每一行都用 `Segmented`：这四个都是「多选一」，交互完全一样。
 */
function AppearancePanel() {
  const t = useT()
  const { theme, setTheme, themes, customCodes, importPack, removePack } = useTheme()
  const { density, setDensity } = useDensity()
  const { font, setFont } = useFontSize()
  const { icon, setIcon } = useAppIcon()
  // 只存「结果 + 细节」，文案在渲染时再查表（同语言面板）
  const [msg, setMsg] = useState<{ ok: boolean; detail: string } | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const onPick = async (file: File | undefined) => {
    if (!file) return
    try {
      const r = await importPack(file)
      setMsg({ ok: r.ok, detail: r.message })
    } catch (e) {
      setMsg({ ok: false, detail: (e as Error).message })
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <>
      <Section title={t('appearance.theme')} hint={t('appearance.themeHint')}>
        <Segmented
          value={theme}
          onChange={(v) => setTheme(String(v))}
          ariaLabel={t('appearance.theme')}
          options={themes.map((x) => ({ value: x.id, label: x.label, title: x.hint }))}
        />

        {customCodes.length > 0 && (
          <div className="lang-list">
            {themes
              .filter((x) => x.custom)
              .map((x) => (
                <div key={x.id} className="lang-row">
                  <span className="lang-native">{x.label}</span>
                  <span className="lang-code">{x.id}</span>
                  <button
                    className="lang-del"
                    title={t('lang.remove')}
                    aria-label={t('lang.remove')}
                    onClick={() => removePack(x.id)}
                  >
                    ✕
                  </button>
                </div>
              ))}
          </div>
        )}

        <div className="lang-actions">
          <Button onClick={() => inputRef.current?.click()}>{t('appearance.importTheme')}</Button>
          <span className="lang-actions-hint">{t('appearance.importHint')}</span>
        </div>
        {msg && (
          <p className={`lang-msg ${msg.ok ? 'ok' : 'err'}`}>
            <ImportMessage ok={msg.ok} detail={msg.detail} okKey="appearance.importOk" failKey="appearance.importFail" t={t} />
          </p>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={PLUGIN_ACCEPT}
          hidden
          onChange={(e) => void onPick(e.target.files?.[0])}
        />
      </Section>

      <Section title={t('appearance.density')} hint={t('appearance.densityHint')}>
        <Segmented
          value={density}
          onChange={(v) => setDensity(v as typeof density)}
          ariaLabel={t('appearance.density')}
          options={DENSITIES.map((x) => ({ value: x.id, label: x.label, title: x.hint }))}
        />
      </Section>

      <Section title={t('appearance.font')} hint={t('appearance.fontHint')}>
        <Segmented
          value={font}
          onChange={(v) => setFont(v as typeof font)}
          ariaLabel={t('appearance.font')}
          options={FONT_SIZES.map((x) => ({ value: x.id, label: x.label, title: x.hint }))}
        />
      </Section>

      <Section title={t('appearance.icon')} hint={t('appearance.iconHint')}>
        <Segmented
          value={icon}
          onChange={(v) => setIcon(v as typeof icon)}
          ariaLabel={t('appearance.icon')}
          options={APP_ICONS.map((x) => ({
            value: x.id,
            label: x.label,
            title: x.hint,
            sublabel: <img className="app-icon-preview" src={appIconSrc(x.id, theme)} alt="" width={28} height={28} />,
          }))}
        />
      </Section>
    </>
  )
}


// ─────────────────────────── 语言 ───────────────────────────

function LanguagePanel() {
  const t = useT()
  const { lang, packs, customCodes, setLang, importPack, removePack } = useLang()
  // 只存「结果 + 细节」，文案在渲染时再查表 —— 存已经翻译好的字符串的话，
  // 切换语言后这条提示不会跟着变（实测：切到日文后提示还是中文）。
  const [msg, setMsg] = useState<{ ok: boolean; detail: string } | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const onPick = async (file: File | undefined) => {
    if (!file) return
    try {
      const r = await importPack(file)
      setMsg({ ok: r.ok, detail: r.message })
    } catch (e) {
      setMsg({ ok: false, detail: (e as Error).message })
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <Section title={t('lang.title')} hint={t('lang.hint')}>
        <div className="lang-list">
          {packs.map((p) => {
            const custom = customCodes.includes(p.code)
            return (
              <div key={p.code} className={`lang-row ${lang === p.code ? 'on' : ''}`}>
                <button className="lang-item" onClick={() => setLang(p.code)}>
                  <span className="lang-check">{lang === p.code ? '✓' : ''}</span>
                  <span className="lang-native">{p.nativeName}</span>
                  <span className="lang-english">{p.englishName}</span>
                  {custom && <span className="lang-tag">{t('lang.customTag')}</span>}
                  <span className="lang-code">{p.code}</span>
                </button>
                {custom && (
                  <button
                    className="lang-del"
                    title={t('lang.remove')}
                    aria-label={t('lang.remove')}
                    onClick={() => removePack(p.code)}
                  >
                    ✕
                  </button>
                )}
              </div>
            )
          })}
        </div>

        <div className="lang-actions">
          <Button onClick={() => inputRef.current?.click()}>{t('lang.import')}</Button>
          <span className="lang-actions-hint">{t('lang.importHint')}</span>
        </div>
        {msg && (
          <p className={`lang-msg ${msg.ok ? 'ok' : 'err'}`}>
            <ImportMessage ok={msg.ok} detail={msg.detail} okKey="lang.importOk" failKey="lang.importFail" t={t} />
          </p>
        )}

        <input
          ref={inputRef}
          type="file"
          accept={PLUGIN_ACCEPT}
          hidden
          onChange={(e) => void onPick(e.target.files?.[0])}
        />

        <p className="mem-sec-hint lang-pack-hint">{t('lang.packHint')}</p>
    </Section>
  )
}


// ─────────────────────────── 功能包 ───────────────────────────

function FeaturesPanel() {
  const t = useT()
  const packs = useFeaturePacks()
  const [msg, setMsg] = useState<{ ok: boolean; detail: string } | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const onPick = async (file: File | undefined) => {
    if (!file) return
    try {
      const r = await importFeaturePack(file)
      setMsg({ ok: r.ok, detail: r.message })
    } catch (e) {
      setMsg({ ok: false, detail: (e as Error).message })
    } finally {
      if (inputRef.current) inputRef.current.value = ''
    }
  }

  return (
    <Section title={t('features.title')} hint={t('features.hint')}>
      <div className="lang-list">
        {packs.map((p) => (
          <div key={p.id} className="lang-row">
            <span className="lang-native">{p.label}</span>
            <span className="lang-code">{p.version ? `${p.id} · ${p.version}` : p.id}</span>
            <button
              className="lang-del"
              title={t('lang.remove')}
              aria-label={t('lang.remove')}
              onClick={() => removeFeaturePack(p.id)}
            >
              ✕
            </button>
          </div>
        ))}
      </div>
      <div className="lang-actions">
        <Button onClick={() => inputRef.current?.click()}>{t('features.import')}</Button>
        <span className="lang-actions-hint">{t('features.importHint')}</span>
      </div>
      {msg && (
        <p className={`lang-msg ${msg.ok ? 'ok' : 'err'}`}>
          <ImportMessage ok={msg.ok} detail={msg.detail} okKey="features.importOk" failKey="features.importFail" t={t} />
        </p>
      )}
      <input
        ref={inputRef}
        type="file"
        accept={PLUGIN_ACCEPT}
        hidden
        onChange={(e) => void onPick(e.target.files?.[0])}
      />
    </Section>
  )
}

// ─────────────────────────── 快捷键 ───────────────────────────

function KeysPanel() {
  const t = useT()
  const keys = useShortcutPref()
  const platforms = SHORTCUT_OPTIONS.filter((o): o is { id: KeyPlatform; label: string } => o.id !== 'auto')
  return (
    <Section title={t('keys.title')}>
      <div className="quick-cfg-keys">
        <Segmented
          value={keys.pref === 'auto' ? '' : keys.pref}
          onChange={(v) => keys.setPref(v as KeyPlatform)}
          ariaLabel={t('keys.title')}
          options={platforms.map((o) => ({
            value: o.id,
            label: o.label,
            sublabel: scAs(o.id, 'mod+shift+s'),
            title: o.id === 'mac' ? '⇧⌘S' : 'Ctrl+Shift+S',
            disabled: keys.pref === 'auto',
          }))}
        />
        <button
          className={`quick-key auto ${keys.pref === 'auto' ? 'on' : ''}`}
          onPointerDown={() => keys.setPref(keys.pref === 'auto' ? keys.detected : 'auto')}
        >
          <span className="quick-key-main">{t('keys.auto')}</span>
          <span className="quick-key-sample">
            {keys.pref === 'auto' ? t('keys.autoFollow') : t('keys.autoOff')}
          </span>
        </button>
      </div>
      <div className="quick-cfg-hint">
        {t('keys.hint')}
        {keys.pref === 'auto' && ` ${t('keys.current', { platform: keys.detected === 'mac' ? 'Mac' : 'Windows' })}`}
      </div>
    </Section>
  )
}

// ─────────────────────────── 音高模型 ───────────────────────────

function PitchPanel() {
  const t = useT()
  const pitch = usePitchModel()
  return (
    <Section title={t('pitch.title')}>
      <div className="quick-cfg-fonts">
        {PITCH_MODELS.map((m) => (
          <button
            key={m.id}
            className={`quick-font ${pitch.model === m.id ? 'on' : ''}`}
            title={m.hint}
            onPointerDown={() => pitch.setModel(m.id)}
          >
            <span className="quick-key-main">{t(`pitch.${m.id}`)}</span>
            <span className="quick-key-sample">{t(`pitch.${m.id}Hint`)}</span>
          </button>
        ))}
      </div>
      <div className="quick-cfg-hint">{t('pitch.hint')}</div>
    </Section>
  )
}

// ─────────────────────────── 测试与日志 ───────────────────────────

function TestPanel({ onOpenLog }: { onOpenLog: () => void }) {
  const t = useT()
  const test = useTestMode()
  const logs = useLogs()
  return (
    <Section title={t('test.title')}>
      <div className="quick-cfg-test">
        <Row>
          <Toggle
            checked={test.on}
            onChange={(v) => test.set(v)}
            label={t('test.mode')}
            hint={t('test.modeHint')}
          />
        </Row>
        <Button className="log-open" onPointerDown={onOpenLog}>
          {t('test.openLog', { count: logs.length })}
        </Button>
      </div>
    </Section>
  )
}

// ─────────────────────────── 内存墙 ───────────────────────────

interface MemChild {
  pid: number
  rss_mb: number
}

interface MemStatus {
  total_mb: number
  available_mb: number
  self_mb: number
  children: MemChild[]
  footprint_mb: number
  wall: {
    enabled: boolean
    limit_mb: number
    recommended_mb: number
    actions: number
    last_action: string
    history: string[]
  }
}

interface Cfg {
  enabled: boolean
  limitMb: number
}

const MEM_KEY = 'kagami.memwall'

function loadMemCfg(): Cfg {
  try {
    const raw = localStorage.getItem(MEM_KEY)
    if (raw) {
      const v = JSON.parse(raw) as { enabled?: boolean; limitMb?: number }
      return { enabled: !!v.enabled, limitMb: Number(v.limitMb) || 0 }
    }
  } catch {
    /* 坏数据当作没设置过 */
  }
  return { enabled: false, limitMb: 0 }
}

function saveMemCfg(cfg: Cfg): void {
  try {
    localStorage.setItem(MEM_KEY, JSON.stringify(cfg))
  } catch {
    /* 隐私模式写不进去，不影响本次会话 */
  }
}

const gb = (mb: number) => (mb / 1024).toFixed(mb < 10240 ? 1 : 0)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

function MemoryPanel() {
  const t = useT()
  const [cfg, setCfg] = useState<Cfg>(loadMemCfg)
  const [status, setStatus] = useState<MemStatus | null>(null)
  const [error, setError] = useState('')
  const pushed = useRef('')

  const push = useCallback((next: Cfg) => {
    const sig = `${next.enabled}|${next.limitMb}`
    if (sig === pushed.current) return
    pushed.current = sig
    void fetch(apiUrl('/api/memory/wall'), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ limit_mb: next.limitMb, enabled: next.enabled }),
    })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((s: MemStatus) => setStatus(s))
      .catch((e: unknown) => setError(String(e)))
  }, [])

  useEffect(() => {
    push(cfg)
  }, [cfg, push])

  useEffect(() => {
    let alive = true
    const tick = async () => {
      try {
        const r = await fetch(apiUrl('/api/memory'))
        if (!r.ok) throw new Error(String(r.status))
        const s = (await r.json()) as MemStatus
        if (alive) {
          setStatus(s)
          setError('')
        }
      } catch {
        if (alive) setError(t('mem.readError'))
      }
    }
    void tick()
    const id = window.setInterval(() => void tick(), 2000)
    return () => {
      alive = false
      window.clearInterval(id)
    }
  }, [t])

  const update = (patch: Partial<Cfg>) => {
    const next = { ...cfg, ...patch }
    setCfg(next)
    saveMemCfg(next)
  }

  const total = status?.total_mb ?? 0
  const recommended = status?.wall.recommended_mb ?? 0
  const max = total > 0 ? Math.floor(total) : 32768
  const limit = cfg.limitMb > 0 ? cfg.limitMb : recommended
  const over = status !== null && cfg.enabled && cfg.limitMb > 0 && status.footprint_mb > cfg.limitMb

  return (
    <Section title={t('mem.title')} hint={t('mem.hint')}>
      <Toggle
        checked={cfg.enabled}
        onChange={(on) =>
          update({ enabled: on, limitMb: cfg.limitMb > 0 ? cfg.limitMb : Math.round(recommended) })
        }
        label={t('mem.enable')}
      />

      <Slider
        min={512}
        max={max}
        step={256}
        value={clamp(limit, 512, max)}
        disabled={!cfg.enabled}
        onChange={(v) => update({ limitMb: v })}
        label={t('mem.limit')}
        valueText={cfg.limitMb > 0 ? `${gb(cfg.limitMb)} GB` : t('mem.unset')}
        scaleMin={t('mem.scaleMin')}
        scaleMax={t('mem.scaleMax', { value: `${gb(max)} GB` })}
        actions={
          <Button
            disabled={!cfg.enabled || recommended <= 0}
            onClick={() => update({ limitMb: Math.round(recommended) })}
          >
            {t('mem.recommend', { value: recommended > 0 ? `${gb(recommended)} GB` : '—' })}
          </Button>
        }
      />

      <div className="mem-sec-title mem-title-2">{t('mem.current')}</div>
      {error ? (
        <p className="mem-err">{error}</p>
      ) : (
        <div className="mem-grid">
          <span>{t('mem.total')}</span>
          <span>{total > 0 ? `${gb(total)} GB` : '—'}</span>
          <span>{t('mem.available')}</span>
          <span>{status ? `${gb(status.available_mb)} GB` : '—'}</span>
          <span>{t('mem.self')}</span>
          <span className={over ? 'mem-over' : ''}>
            {status ? `${gb(status.footprint_mb)} GB` : '—'}
            {status && status.children.length > 0
              ? ` ${t('mem.children', { self: `${gb(status.self_mb)} GB`, count: status.children.length })}`
              : ''}
          </span>
          <span>{t('mem.limitRow')}</span>
          <span>{cfg.enabled && cfg.limitMb > 0 ? `${gb(cfg.limitMb)} GB` : t('mem.disabled')}</span>
        </div>
      )}
      {over && <p className="mem-warn">{t('mem.over')}</p>}

      {status && status.wall.history.length > 0 && (
        <>
          <div className="mem-sec-title mem-title-2">
            {t('mem.history', { count: status.wall.actions })}
          </div>
          <ul className="mem-log">
            {status.wall.history.map((h, i) => (
              <li key={i}>{h}</li>
            ))}
          </ul>
        </>
      )}
    </Section>
  )
}
