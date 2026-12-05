import { useState } from 'react'
import { MIN_DB } from '../audio/mixer'
import { useSession } from '../daw/sessionContext'
import { isFollowing } from '../daw/follow'
import { setFlexOn } from '../daw/ops'
import type { Track } from '../daw/types'
import ContextMenu, { type MenuItem } from './ContextMenu'
import { runVocalSplit } from './tasks'

/** 轨道头：颜色、名字（双击改名）、静音 / 独奏、音量；右键删除轨道 */
export default function TrackHeader({ track, index }: { track: Track; index: number }) {
  const s = useSession()
  const { doc, ui, setUi } = s
  const [name, setName] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const patch = (p: Partial<Track>, coalesce?: string) => s.dispatch({ type: 'track', id: track.id, patch: p, coalesce })
  const src = doc.sources[track.sourceId]
  const group = doc.groups[src?.groupId ?? '']
  const flexing = group?.flexOn && !!group.flex

  const commit = () => {
    if (name !== null && name.trim()) patch({ name: name.trim() })
    setName(null)
  }

  return (
    <div
      className={`arr-head track-head ${ui.currentTrack === track.id ? 'current' : ''}`}
      onPointerDown={() => setUi({ currentTrack: track.id })}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        setMenu({
          x: e.clientX,
          y: e.clientY,
          items: [
            { label: '重命名', action: () => setName(track.name) },
            { label: '选中这条轨的全部片段', action: () => setUi({ selected: track.regions.map((r) => r.id), range: null }) },
            ...(src?.stem === 'vocals' && group
              ? [
                  {
                    label: '分成主唱 / 和声',
                    disabled: !!s.status?.busy,
                    action: () => void runVocalSplit(s, group.id),
                  },
                ]
              : []),
            { separator: true },
            {
              label: '删除轨道',
              action: () => {
                s.dispatch({ type: 'tracks', tracks: doc.tracks.filter((t) => t.id !== track.id) })
                if (ui.currentTrack === track.id) setUi({ currentTrack: null })
              },
            },
          ],
        })
      }}
    >
      <span className="track-color" style={{ background: track.color }} />
      <span className="track-num">{index + 1}</span>
      <div className="track-main">
        {name !== null ? (
          <input
            autoFocus
            aria-label="轨道名"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commit()
              if (e.key === 'Escape') setName(null)
              e.stopPropagation()
            }}
          />
        ) : (
          <span className="track-name" title={`${track.name}（双击改名）`} onDoubleClick={() => setName(track.name)}>
            {track.name}
          </span>
        )}
        <div className="track-controls">
          <button
            className={`ms ${track.mute ? 'mute-on' : ''}`}
            title="静音（M）"
            aria-label={`静音 ${track.name}`}
            aria-pressed={track.mute}
            onClick={() => patch({ mute: !track.mute })}
          >
            M
          </button>
          <button
            className={`ms ${track.solo ? 'solo-on' : ''}`}
            title="独奏（S）"
            aria-label={`独奏 ${track.name}`}
            aria-pressed={track.solo}
            onClick={() => patch({ solo: !track.solo })}
          >
            S
          </button>
          <input
            type="range"
            className="mini-fader"
            min={MIN_DB}
            max={6}
            step={0.5}
            value={track.volume}
            title={`音量 ${track.volume <= MIN_DB ? '静音' : `${track.volume.toFixed(1)} dB`}（双击回到 0）`}
            aria-label={`${track.name} 音量`}
            onChange={(e) => patch({ volume: Number(e.target.value) }, `vol-${track.id}`)}
            onDoubleClick={() => patch({ volume: 0 })}
          />
          {ui.flexView && group ? (
            <button
              className={`flex-toggle ${group.flexOn ? 'on flex' : ''}`}
              title={
                group.flexOn
                  ? `Flex 开${isFollowing(group) ? '，跟随速度' : ''}（点一下关掉；同一首歌的分轨一起）`
                  : 'Flex 关：点一下打开。打开后这首歌跟随速度轨：改速度它就跟着变快变慢（音高不变）'
              }
              aria-pressed={group.flexOn}
              aria-label={`Flex ${track.name}`}
              onClick={() => setFlexOn(s, group, !group.flexOn)}
            >
              Flex
            </button>
          ) : (
            flexing && <span className="flex-badge" title="Flex 开（⌘F 显示 Flex 按钮）">F</span>
          )}
        </div>
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </div>
  )
}
