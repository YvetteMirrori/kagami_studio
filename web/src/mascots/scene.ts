/**
 * 背景小剧场：Clawd 和 13 个方块小角色（模型数据来自本机 clawd-3d 项目，Clawd 原版来自
 * github.com/yousifamanuel/clawd-mochi，MIT）在页面两侧飘着、眨眼、看鼠标；
 * 播放时跟着项目的拍子一起跳（小节首拍跳得高一点），点它们会跳一下转一圈。
 *
 * 画布是 position: fixed 的全屏层，在面板后面，不接收鼠标事件；点击由 window 上的监听器处理，
 * 点在面板、按钮上时不算。
 */
import * as THREE from 'three'
import { engine } from '../audio/engine'
import clawdModel from './clawd.json'
import { CHARACTERS, resolve } from './parts.js'

interface Mascot {
  outer: THREE.Group
  inner: THREE.Group
  blink: THREE.Mesh[]
  /** 在哪一侧的空白里（-1 左，1 右）、空白里的横向位置（0 贴着屏幕边，1 贴着内容）、竖直位置（-1 ~ 1）、深度 */
  side: -1 | 1
  gx: number
  ny: number
  z: number
  scale: number
  /** 按当前窗口算出来的屏幕横坐标（-1 ~ 1），看鼠标用 */
  nx: number
  phase: number
  nextBlink: number
  blinkT: number
  hopT: number
  nextHop: number
  /** 拍子跳的分组：0 在拍上跳，1 晚半拍，前后错开看起来更热闹 */
  lane: 0 | 1
}

interface Note {
  sprite: THREE.Sprite
  nx: number
  speed: number
  sway: number
  phase: number
  y: number
}

// 每个角色的位置：只放在内容两边的空白里，不放到面板后面（会被挡住）。
// [侧, 空白里的横向位置, 竖直位置, 深度, 最大缩放]；窗口窄、空白放不下时自动缩小，太小就不显示
const SPOTS: [-1 | 1, number, number, number, number][] = [
  [1, 0.5, -0.52, 30, 0.78], // Clawd：右下，大一点
  [-1, 0.42, 0.84, 0, 0.5],
  [-1, 0.62, 0.56, -20, 0.48],
  [-1, 0.36, 0.28, 10, 0.5],
  [-1, 0.64, 0.0, -10, 0.48],
  [-1, 0.38, -0.28, 0, 0.5],
  [-1, 0.62, -0.55, -20, 0.48],
  [-1, 0.4, -0.8, 10, 0.5],
  [1, 0.58, 0.84, -10, 0.5],
  [1, 0.36, 0.58, 0, 0.48],
  [1, 0.64, 0.32, -20, 0.5],
  [1, 0.38, 0.06, 10, 0.48],
  [1, 0.62, -0.2, -10, 0.5],
  [1, 0.24, -0.8, 0, 0.42],
]
/** 角色最宽处（含头发、双马尾）大约多少个模型单位 */
const MASCOT_WIDTH = 80
const MASCOT_HEIGHT = 62
/** 空白放不下这么大时就不显示 */
const MIN_SCALE = 0.2

const CAMERA_Z = 640
const FOV = 30
const NOTE_GLYPHS = ['♪', '♫', '♩', '♬', '✦', '❤']
const NOTE_COLORS = ['#ff8fb1', '#9d7bff', '#39c5bb', '#66ccff', '#f2c94c', '#d97757']

export interface MascotScene {
  dispose(): void
}

export function createMascotScene(canvas: HTMLCanvasElement, opts: { reducedMotion: boolean }): MascotScene {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: true,
    powerPreference: 'low-power',
  })
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.setClearColor(0x000000, 0)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(FOV, 1, 10, 3000)
  camera.position.set(0, 0, CAMERA_Z)
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8877aa, 2.2))
  const key = new THREE.DirectionalLight(0xffffff, 1.6)
  key.position.set(300, 500, 600)
  scene.add(key)

  const materials = new Map<string, THREE.MeshStandardMaterial>()
  const mat = (color: string) => {
    let m = materials.get(color)
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        color,
        roughness: 0.6,
        metalness: 0,
      })
      materials.set(color, m)
    }
    return m
  }
  const geometries: THREE.BufferGeometry[] = []

  /** 把一组网格放进 inner，并让脚底在 y = 0、左右前后居中（跳和压扁都以脚底为支点） */
  const settle = (inner: THREE.Group) => {
    const box = new THREE.Box3().setFromObject(inner)
    const c = box.getCenter(new THREE.Vector3())
    for (const child of inner.children) child.position.sub(new THREE.Vector3(c.x, box.min.y, c.z))
  }

  const buildCharacter = (who: string) => {
    const inner = new THREE.Group()
    const blink: THREE.Mesh[] = []
    for (const p of resolve(who).parts) {
      const geo = new THREE.BoxGeometry(p.x[1] - p.x[0], p.y[1] - p.y[0], p.z[1] - p.z[0])
      geometries.push(geo)
      const mesh = new THREE.Mesh(geo, mat(p.color))
      mesh.position.set((p.x[0] + p.x[1]) / 2, (p.y[0] + p.y[1]) / 2, (p.z[0] + p.z[1]) / 2)
      if (p.role.startsWith('eye') || p.role === 'shine') blink.push(mesh)
      inner.add(mesh)
    }
    settle(inner)
    return { inner, blink }
  }

  const buildClawd = () => {
    const inner = new THREE.Group()
    const blink: THREE.Mesh[] = []
    for (const p of clawdModel.parts) {
      const raw = new THREE.BufferGeometry()
      raw.setAttribute('position', new THREE.Float32BufferAttribute(p.pos, 3))
      raw.setIndex(p.idx)
      const geo = raw.toNonIndexed()
      raw.dispose()
      // 几何体挪到自己的中心，眨眼时按自己的中心压扁
      geo.computeBoundingBox()
      const center = geo.boundingBox!.getCenter(new THREE.Vector3())
      geo.translate(-center.x, -center.y, -center.z)
      geo.computeVertexNormals()
      geometries.push(geo)
      const mesh = new THREE.Mesh(geo, mat(p.extruder === 2 ? '#111111' : '#d97757'))
      mesh.position.copy(center)
      if (p.extruder === 2) blink.push(mesh)
      inner.add(mesh)
    }
    settle(inner)
    return { inner, blink }
  }

  const ids = ['clawd', ...Object.keys(CHARACTERS)]
  const mascots: Mascot[] = ids.map((id, i) => {
    const { inner, blink } = id === 'clawd' ? buildClawd() : buildCharacter(id)
    const outer = new THREE.Group()
    outer.add(inner)
    scene.add(outer)
    const [side, gx, ny, z, scale] = SPOTS[i % SPOTS.length]
    return {
      outer,
      inner,
      blink,
      side,
      gx,
      nx: 0,
      ny,
      z,
      scale,
      phase: Math.random() * Math.PI * 2,
      nextBlink: 1 + Math.random() * 4,
      blinkT: -1,
      hopT: -1,
      nextHop: 4 + Math.random() * 10,
      lane: (i % 2) as 0 | 1,
    }
  })

  // 飘着的小音符
  const textures = new Map<string, THREE.CanvasTexture>()
  const noteTexture = (glyph: string, color: string) => {
    const k = glyph + color
    let tex = textures.get(k)
    if (!tex) {
      const c = document.createElement('canvas')
      c.width = c.height = 64
      const g = c.getContext('2d')!
      g.font = '48px system-ui, sans-serif'
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      g.fillStyle = color
      g.fillText(glyph, 32, 34)
      tex = new THREE.CanvasTexture(c)
      tex.colorSpace = THREE.SRGBColorSpace
      textures.set(k, tex)
    }
    return tex
  }
  const notes: Note[] = Array.from({ length: 26 }, () => {
    const glyph = NOTE_GLYPHS[Math.floor(Math.random() * NOTE_GLYPHS.length)]
    const color = NOTE_COLORS[Math.floor(Math.random() * NOTE_COLORS.length)]
    const sprite = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: noteTexture(glyph, color),
        transparent: true,
        depthWrite: false,
      }),
    )
    const size = 10 + Math.random() * 10
    sprite.scale.set(size, size, 1)
    sprite.position.z = -300 + Math.random() * 300
    scene.add(sprite)
    return {
      sprite,
      nx: Math.random() * 2 - 1,
      speed: 0.05 + Math.random() * 0.06,
      sway: 0.02 + Math.random() * 0.03,
      phase: Math.random() * 6.28,
      y: Math.random() * 2 - 1,
    }
  })

  // 屏幕坐标 → 世界坐标
  let aspect = 1
  const halfH = (z: number) => (CAMERA_Z - z) * Math.tan(THREE.MathUtils.degToRad(FOV / 2))
  const resize = () => {
    const w = innerWidth
    const h = innerHeight
    aspect = w / h
    renderer.setSize(w, h, false)
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    // 内容区（面板那一列）的左右边缘；两边各留一点距离
    const content = document.querySelector('.app .stack')?.getBoundingClientRect()
    const left = content ? content.left : w / 2
    const right = content ? content.right : w / 2
    const pad = 10
    for (const m of mascots) {
      const hh = halfH(m.z)
      const ppu = h / (2 * hh) // 这个深度上一个模型单位是几个像素
      const gutter = m.side < 0 ? left - 2 * pad : w - right - 2 * pad
      const fit = Math.min(m.scale, (gutter * 0.92) / (MASCOT_WIDTH * ppu), (h * 0.16) / (MASCOT_HEIGHT * ppu))
      m.outer.visible = fit >= MIN_SCALE
      if (!m.outer.visible) continue
      // 角色中心能放的范围：贴着屏幕边 ~ 贴着内容，都要留出半个身子
      const half = (MASCOT_WIDTH * fit * ppu) / 2
      const lo = pad + half
      const hi = pad + Math.max(half, gutter - half)
      const offset = lo + (hi - lo) * m.gx
      const px = m.side < 0 ? offset : w - offset
      m.nx = (px / w) * 2 - 1
      m.outer.position.set(m.nx * hh * aspect, m.ny * hh - (MASCOT_HEIGHT / 2) * fit, m.z)
      m.outer.scale.setScalar(fit)
    }
  }
  resize()
  addEventListener('resize', resize)
  // 面板一列的位置在页面加载完、滚动条出现时可能会变
  const ro = new ResizeObserver(resize)
  ro.observe(document.body)

  // 鼠标：角色看着鼠标；点空白处的角色会跳
  const mouse = new THREE.Vector2()
  const onMove = (e: PointerEvent) => mouse.set((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1)
  const ray = new THREE.Raycaster()
  const onDown = (e: PointerEvent) => {
    const target = e.target as Element | null
    if (target?.closest('.panel, .transport, button, input, select, a, label, .app-header')) return
    ray.setFromCamera(new THREE.Vector2((e.clientX / innerWidth) * 2 - 1, -(e.clientY / innerHeight) * 2 + 1), camera)
    const hit = ray.intersectObjects(
      mascots.filter((m) => m.outer.visible).map((m) => m.outer),
      true,
    )[0]
    if (!hit) return
    const m = mascots.find((x) => x.outer === hit.object.parent?.parent)
    if (m && m.hopT < 0) m.hopT = 0
  }
  addEventListener('pointermove', onMove)
  addEventListener('pointerdown', onDown)

  const timer = new THREE.Timer()
  timer.connect(document)
  const frame = () => {
    timer.update()
    const dt = Math.min(timer.getDelta(), 0.05)
    const t = timer.getElapsed()
    const beat = engine.heardBeat
    const playing = beat !== null
    const bar = engine.beatsPerBar

    for (const m of mascots) {
      const { inner } = m
      let y = Math.sin(t * 1.6 + m.phase) * 2.2
      let sy = 1 + Math.sin(t * 1.6 + m.phase + 1) * 0.015
      let spin = 0

      if (playing) {
        // 跟拍子跳：落地在拍上（lane 1 晚半拍），落地瞬间压扁一下
        const b = beat + (m.lane ? 0.5 : 0)
        const frac = b - Math.floor(b)
        const downbeat = ((Math.floor(b) % bar) + bar) % bar === 0
        const h = (downbeat ? 9 : 5) * (m.lane ? 0.7 : 1)
        y += h * 4 * frac * (1 - frac)
        if (frac < 0.12) sy *= 0.9 + frac * 0.8
      } else {
        m.nextHop -= dt
        if (m.nextHop <= 0 && m.hopT < 0) {
          m.hopT = 0
          m.nextHop = 6 + Math.random() * 12
        }
      }
      // 点击 / 闲着时的单次跳：0.7 秒，空中转一圈
      if (m.hopT >= 0) {
        m.hopT += dt
        const k = m.hopT / 0.7
        if (k < 1) {
          y += Math.sin(Math.PI * k) * 22
          spin = k * Math.PI * 2
          sy *= k < 0.1 ? 0.88 : k > 0.9 ? 0.9 : 1.04
        } else m.hopT = -1
      }
      inner.position.y = y
      inner.scale.set(1 / Math.sqrt(sy), sy, 1 / Math.sqrt(sy))
      // 看鼠标：朝鼠标的方向转头，再加一点左顾右盼
      const dx = mouse.x - m.nx
      const dy = mouse.y - m.ny
      const yaw = THREE.MathUtils.clamp(dx * 0.55, -0.7, 0.7) + Math.sin(t * 0.35 + m.phase) * 0.18
      const pitch = THREE.MathUtils.clamp(-dy * 0.25, -0.3, 0.3)
      inner.rotation.y += (yaw + spin - inner.rotation.y) * (spin ? 1 : Math.min(1, dt * 4))
      inner.rotation.x += (pitch - inner.rotation.x) * Math.min(1, dt * 4)
      inner.rotation.z = Math.sin(t * 0.9 + m.phase) * 0.03

      // 眨眼
      m.nextBlink -= dt
      if (m.nextBlink <= 0 && m.blinkT < 0) {
        m.blinkT = 0
        m.nextBlink = 2.5 + Math.random() * 4
      }
      if (m.blinkT >= 0) {
        m.blinkT += dt
        const k = m.blinkT / 0.16
        const s = k < 1 ? Math.max(0.08, Math.abs(1 - 2 * k)) : 1
        for (const e of m.blink) e.scale.y = s
        if (k >= 1) m.blinkT = -1
      }
    }

    // 音符往上飘，播放时飘得快一点
    const speed = playing ? 2 : 1
    for (const n of notes) {
      n.y += n.speed * dt * speed
      if (n.y > 1.15) {
        n.y = -1.15
        n.nx = Math.random() * 2 - 1
      }
      const hh = halfH(n.sprite.position.z)
      n.sprite.position.x = (n.nx + Math.sin(t * 0.8 + n.phase) * n.sway) * hh * aspect
      n.sprite.position.y = n.y * hh
      const edge = 1 - Math.min(1, Math.max(0, (Math.abs(n.y) - 0.85) / 0.3))
      n.sprite.material.opacity = 0.55 * edge
      n.sprite.material.rotation = Math.sin(t + n.phase) * 0.3
    }
    renderer.render(scene, camera)
  }

  if (opts.reducedMotion) {
    // 减少动态效果：只画一帧，不动
    frame()
  } else {
    renderer.setAnimationLoop(frame)
  }

  return {
    dispose() {
      renderer.setAnimationLoop(null)
      timer.dispose()
      removeEventListener('resize', resize)
      ro.disconnect()
      removeEventListener('pointermove', onMove)
      removeEventListener('pointerdown', onDown)
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
      textures.forEach((t) => t.dispose())
      notes.forEach((n) => n.sprite.material.dispose())
      renderer.dispose()
    },
  }
}
