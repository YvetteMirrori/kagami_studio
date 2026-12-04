import { useEffect, useRef } from 'react'
import './MascotBackground.css'

/** 背景的 3D 小角色。three.js 比较大，按需加载，不拖慢首屏 */
export default function MascotBackground({ on }: { on: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!on || !canvasRef.current) return
    const canvas = canvasRef.current
    let disposed = false
    let dispose: (() => void) | null = null
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    import('./scene')
      .then(({ createMascotScene }) => {
        if (disposed) return
        dispose = createMascotScene(canvas, { reducedMotion }).dispose
        canvas.classList.add('is-ready')
      })
      .catch((e) => console.warn('背景动效加载失败', e))
    return () => {
      disposed = true
      canvas.classList.remove('is-ready')
      dispose?.()
    }
  }, [on])

  return (
    <div className="mascot-bg" aria-hidden="true">
      <div className="mascot-sky" />
      {on && <canvas ref={canvasRef} className="mascot-canvas" />}
    </div>
  )
}
