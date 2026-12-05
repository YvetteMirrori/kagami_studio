import { setTranspose, TRANSPOSE_RANGE } from '../daw/ops'
import { useSession } from '../daw/sessionContext'

/** 升降调：− 半音 / 当前值 / + 半音，点数字回到原调。播放和导出的音高都变，节拍器不变 */
export default function TransposeControl({ compact = false }: { compact?: boolean }) {
  const s = useSession()
  const v = s.doc.transpose
  return (
    <span className={`transpose ${v ? 'shifted' : ''} ${compact ? 'compact' : ''}`} role="group" aria-label="升降调">
      <button disabled={v <= -TRANSPOSE_RANGE} onClick={() => setTranspose(s, v - 1)} title="降半音" aria-label="降半音">
        ♭
      </button>
      <button className="transpose-value mono" disabled={!v} onClick={() => setTranspose(s, 0)} title={v ? '回到原调' : '原调'}>
        {v > 0 ? `+${v}` : v}
      </button>
      <button disabled={v >= TRANSPOSE_RANGE} onClick={() => setTranspose(s, v + 1)} title="升半音" aria-label="升半音">
        ♯
      </button>
    </span>
  )
}

