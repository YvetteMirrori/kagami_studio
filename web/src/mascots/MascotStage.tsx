import { useEffect, useRef } from 'react'

/** 编排区下面的小剧场：three.js 比较大，按需加载 */
export default function MascotStage({ on }: { on: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    if (!on || !canvasRef.current) return
    const canvas = canvasRef.current
    let disposed = false
    let dispose: (() => void) | null = null
    let reducedMotion = false
    try {
      reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches
    } catch {
      /* 老浏览器 */
    }
    import('./scene')
      .then(({ createMascotScene }) => {
        if (disposed) return
        dispose = createMascotScene(canvas, { reducedMotion }).dispose
        canvas.classList.add('is-ready')
      })
      .catch((e) => console.warn('小角色加载失败', e))
    return () => {
      disposed = true
      canvas.classList.remove('is-ready')
      dispose?.()
    }
  }, [on])

  return <div className="mascot-stage">{on && <canvas ref={canvasRef} className="mascot-canvas" aria-hidden="true" />}</div>
}
