import { useEffect, useRef, useState } from 'react'
import { downloadBlob } from '../audio/clip'
import { exportProject, importProject, PROJECT_EXT, projectFileName, type ProjectState } from './projectFile'
import './ProjectMenu.css'

interface Props {
  /** 取当前工程状态（保存时才调用） */
  getState: () => ProjectState
  onLoad: (state: ProjectState) => void
  hasStems: boolean
}

/** 页面右上角的工程菜单：打开 / 保存 .kagami 工程文件 */
export default function ProjectMenu({ getState, onLoad, hasStems }: Props) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [message, setMessage] = useState<{
    text: string
    error?: boolean
  } | null>(null)
  const [withStems, setWithStems] = useState(true)

  // 成功的提示几秒后自动消失；出错的提示留着
  useEffect(() => {
    if (!message || message.error) return
    const timer = setTimeout(() => setMessage(null), 6000)
    return () => clearTimeout(timer)
  }, [message])

  const save = async () => {
    const state = getState()
    setBusy('正在打包工程…')
    setMessage(null)
    try {
      const blob = await exportProject(state, withStems)
      const name = projectFileName(state.clip)
      downloadBlob(blob, name)
      setMessage({
        text: `已保存「${name}」（${(blob.size / 1024 / 1024).toFixed(1)} MB）`,
      })
    } catch (e) {
      setMessage({ text: `保存失败：${(e as Error).message}`, error: true })
    } finally {
      setBusy(null)
    }
  }

  const open = async (file: File | undefined) => {
    if (!file) return
    setBusy('正在打开工程…')
    setMessage(null)
    try {
      onLoad(await importProject(file))
      setMessage({ text: `已打开「${file.name}」` })
    } catch (e) {
      setMessage({ text: (e as Error).message, error: true })
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="project-menu">
      <input
        ref={inputRef}
        type="file"
        accept={PROJECT_EXT}
        hidden
        onChange={(e) => {
          void open(e.target.files?.[0])
          e.target.value = ''
        }}
      />
      <button onClick={() => inputRef.current?.click()} disabled={!!busy} title={`打开 ${PROJECT_EXT} 工程文件（也可以直接拖进音频区域）`}>
        打开工程
      </button>
      <button className="primary" onClick={() => void save()} disabled={!!busy} title={`把整个工程保存成一个 ${PROJECT_EXT} 文件`}>
        保存工程
      </button>
      {hasStems && (
        <label className="with-stems" title="分轨是 16 位 WAV，一首歌每轨约 45 MB；不带的话文件小很多，打开后可以重新分轨">
          <input type="checkbox" checked={withStems} onChange={(e) => setWithStems(e.target.checked)} />
          含分轨
        </label>
      )}
      {(busy || message) && (
        <span className={`project-status ${message?.error ? 'is-error' : ''}`} role="status">
          {busy ?? message?.text}
        </span>
      )}
    </div>
  )
}
