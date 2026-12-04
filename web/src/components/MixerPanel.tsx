import { bufferToWav, downloadBlob, type AudioClip } from '../audio/clip'
import type { PlayTrack } from '../audio/engine'
import { defaultDb, MAX_DB, MIN_DB } from '../audio/mixer'
import { mixStems, STEM_IDS, STEM_LABELS, type Stem } from '../audio/stems'
import './MixerPanel.css'

interface Props {
  clip: AudioClip | null
  stems: Stem[] | null
  /** 正在播放的音轨（Flex 打开时是渲染过的），下载时用 */
  tracks: PlayTrack[]
  flexActive: boolean
  trackOn: Record<string, boolean>
  /** 改几条轨的开关，例如 { vocals: false } */
  onTrackOn: (patch: Record<string, boolean>) => void
  trackDb: Record<string, number>
  onTrackDb: (id: string, db: number) => void
}


type Preset = 'mix' | 'stems' | 'vocals' | 'karaoke'
const PRESETS: { id: Preset; label: string; title: string }[] = [
  { id: 'mix', label: '原始', title: '只听主音轨（没分轨的原始片段）' },
  { id: 'stems', label: '全部分轨', title: '所有分轨一起听' },
  { id: 'vocals', label: '只听人声', title: '只开人声轨' },
  { id: 'karaoke', label: '伴奏（去人声）', title: '除人声以外的所有分轨' },
]

/** 预设对应的开关：节拍器不动 */
function presetTracks(preset: Preset): Record<string, boolean> {
  const on: Record<string, boolean> = { mix: preset === 'mix' }
  for (const id of STEM_IDS) on[id] = preset === 'stems' || (preset === 'vocals' ? id === 'vocals' : preset === 'karaoke' && id !== 'vocals')
  return on
}

const formatDb = (db: number) => (db <= MIN_DB ? '-∞' : `${db > 0 ? '+' : ''}${db.toFixed(1)}`)

/** 文件名去掉扩展名 */
const baseName = (name: string) => name.replace(/\.[^.]+$/, '')

/** 调音台：每一轨一条竖着的推子，推到最下面是静音；轨名按钮开关这一轨（和波形左边的按钮是同一个开关） */
export default function MixerPanel({ clip, stems, tracks, flexActive, trackOn, onTrackOn, trackDb, onTrackDb }: Props) {
  const channels: { id: string; label: string; title?: string }[] = [{ id: 'click', label: '节拍器' }]
  if (clip) channels.push({ id: 'mix', label: '主音轨', title: '原始片段（Flex 打开时是对齐之后的）' })
  for (const s of stems ?? [])
    channels.push({
      id: s.id,
      label: STEM_LABELS[s.id],
      title:
        s.id === 'other'
          ? stems?.some((x) => x.id === 'guitar')
            ? '除了人声、鼓、贝斯、吉他、钢琴以外的声音（弦乐、合成器等）'
            : '除了人声、鼓、贝斯以外的乐器（吉他、键盘、弦乐等）'
          : s.id === 'piano'
            ? '六轨模型的钢琴效果一般，可能混进别的乐器'
            : undefined,
    })

  /** 下载正在听的版本：Flex 打开时是对齐之后的，否则是原始的 */
  const bufferOf = (id: string) =>
    tracks.find((t) => t.id === id)?.buffer ?? stems?.find((s) => s.id === id)?.buffer ?? null

  const download = (id: string, label: string) => {
    const buffer = bufferOf(id)
    if (buffer && clip) downloadBlob(bufferToWav(buffer), `${baseName(clip.name)} - ${label}.wav`)
  }

  const downloadAccompaniment = () => {
    const buffers = (stems ?? [])
      .filter((s) => s.id !== 'vocals')
      .map((s) => bufferOf(s.id))
      .filter((b): b is AudioBuffer => b !== null)
    if (buffers.length && clip) downloadBlob(bufferToWav(mixStems(buffers)), `${baseName(clip.name)} - 伴奏.wav`)
  }

  return (
    <section className="panel mixer-panel" aria-label="调音台">
      <header className="panel-header">
        <h2>调音台</h2>
        <span className="hint">推子调音量，双击回到默认；点轨名开关这一轨</span>
      </header>

      {stems && (
        <div className="mixer-presets">
          {PRESETS.map((p) => (
            <button key={p.id} onClick={() => onTrackOn(presetTracks(p.id))} title={p.title}>
              {p.label}
            </button>
          ))}
          <button onClick={downloadAccompaniment} title="除人声以外的所有分轨混成一轨，16 位 WAV">
            下载伴奏
          </button>
        </div>
      )}

      <div className="mixer-strips">
        {channels.map((c) => {
          const on = !!trackOn[c.id]
          const db = trackDb[c.id] ?? defaultDb(c.id)
          const canDownload = c.id !== 'click' && (c.id !== 'mix' || flexActive)
          return (
            <div className={`strip ${on ? '' : 'is-off'} ${c.id === 'mix' && stems ? 'group-end' : ''}`} key={c.id}>
              <span className="strip-db">{formatDb(db)}</span>
              <input
                className="fader"
                type="range"
                min={MIN_DB}
                max={MAX_DB}
                step={0.5}
                value={db}
                onChange={(e) => onTrackDb(c.id, Number(e.target.value))}
                onDoubleClick={() => onTrackDb(c.id, defaultDb(c.id))}
                aria-label={`${c.label}音量`}
                title={`${c.label}音量（双击回到 ${defaultDb(c.id)} dB）`}
              />
              <button
                className={`strip-toggle ${on ? 'is-on' : ''}`}
                aria-pressed={on}
                onClick={() => onTrackOn({ [c.id]: !on })}
                title={c.title ?? (on ? `关掉${c.label}` : `打开${c.label}`)}
              >
                {c.label}
              </button>
              {canDownload ? (
                <button
                  className="strip-download"
                  onClick={() => download(c.id, c.label)}
                  title={c.id === 'mix' ? '下载 Flex 对齐之后的音频（16 位 WAV）' : '下载这一轨（Flex 打开时是对齐之后的，16 位 WAV）'}
                >
                  下载
                </button>
              ) : (
                <span className="strip-download-placeholder" />
              )}
            </div>
          )
        })}
      </div>
    </section>
  )
}
