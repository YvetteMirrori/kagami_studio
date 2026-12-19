/** 平板 App 内扫码：摄像头取帧交给 jsQR 解码，识别到文本后由调用方解析邀请链接。 */

import jsQR from 'jsqr'
import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'

import { Button } from '../ui/controls'

function cameraErrorText(err: unknown): string {
  const name = (err as { name?: string } | null)?.name || ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return '没有相机权限，请在系统设置中允许 Kagami Studio 使用相机后重试'
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') return '没有找到可用的摄像头'
  if (name === 'NotReadableError') return '摄像头正被其它应用占用，请关闭后重试'
  return (err as Error)?.message || '无法打开摄像头'
}

export default function QrScannerOverlay({ onResult, onClose }: { onResult: (text: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const onResultRef = useRef(onResult)
  const doneRef = useRef(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    onResultRef.current = onResult
  })

  useEffect(() => {
    let cancelled = false
    let raf = 0
    let lastScan = 0
    let canvas: HTMLCanvasElement | null = null
    const video = videoRef.current

    const stopStream = () => {
      const stream = streamRef.current
      streamRef.current = null
      stream?.getTracks().forEach((track) => {
        try {
          track.stop()
        } catch {
          /* ignore */
        }
      })
      if (video) video.srcObject = null
    }

    const scan = () => {
      if (cancelled) return
      raf = window.requestAnimationFrame(scan)
      const now = performance.now()
      if (now - lastScan < 150) return
      lastScan = now
      if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
      const width = Math.min(video.videoWidth, 960)
      const height = Math.round((video.videoHeight / video.videoWidth) * width)
      canvas ??= document.createElement('canvas')
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
      const ctx = canvas.getContext('2d', { willReadFrequently: true })
      if (!ctx) return
      ctx.drawImage(video, 0, 0, width, height)
      try {
        const image = ctx.getImageData(0, 0, width, height)
        const found = jsQR(image.data, image.width, image.height, { inversionAttempts: 'dontInvert' })
        if (found?.data && !doneRef.current) {
          doneRef.current = true
          cancelled = true
          window.cancelAnimationFrame(raf)
          stopStream()
          onResultRef.current(found.data)
        }
      } catch {
        /* 某一帧读取失败（比如切换摄像头）等下一帧 */
      }
    }

    const start = async () => {
      if (!video) {
        setError('扫描器初始化失败')
        return
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        setError('当前环境不支持摄像头扫码，请手动输入主机地址和配对码')
        return
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 800 } },
          audio: false,
        })
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop())
          return
        }
        streamRef.current = stream
        video.srcObject = stream
        await video.play()
        scan()
      } catch (err) {
        if (!cancelled) setError(cameraErrorText(err))
      }
    }
    void start()

    return () => {
      cancelled = true
      window.cancelAnimationFrame(raf)
      stopStream()
    }
  }, [])

  return createPortal(
    <div className="qr-scanner-overlay" role="dialog" aria-modal="true" aria-label="扫描主机邀请二维码">
      <p className="qr-scanner-title">扫描电脑主机上的邀请二维码</p>
      <div className="qr-scanner-frame">
        <video ref={videoRef} muted playsInline />
      </div>
      {error ? (
        <p className="qr-scanner-error">{error}</p>
      ) : (
        <p className="qr-scanner-hint">把电脑「设置 → 多设备协同」里的二维码放进取景框。识别后会自动填入主机地址和配对码，再由电脑允许连接。</p>
      )}
      <div className="qr-scanner-actions">
        <Button onClick={onClose}>关闭</Button>
      </div>
    </div>,
    document.body,
  )
}
