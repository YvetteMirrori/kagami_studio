/**
 * 小剧场：Clawd 和 13 个方块小角色（模型数据来自本机 clawd-3d 项目，Clawd 原版来自
 * github.com/yousifamanuel/clawd-mochi，MIT）站在编排区音轨下面的空白里，眨眼、看鼠标；
 * 播放时跟着项目的拍子一起跳（小节首拍跳得高一点），点它们会跳一下转一圈，
 * 还会「喵」一声：从左到右依次是 do re mi fa sol la si do …（见 audio/meow.ts）。
 */
import * as THREE from 'three'
import { engine } from '../audio/engine'
import { meow, scaleFreq, SOLFEGE } from '../audio/meow'
import clawdModel from './clawd.json'
import { CHARACTERS, resolve } from './parts.js'

interface Mascot {
  outer: THREE.Group
  inner: THREE.Group
  blink: THREE.Mesh[]
  /** 在舞台上的位置（-1 ~ 1），看鼠标用 */
  nx: number
  ny: number
  phase: number
  nextBlink: number
  blinkT: number
  hopT: number
  nextHop: number
}

interface Note {
  sprite: THREE.Sprite
  nx: number
  speed: number
  sway: number
  phase: number
  y: number
}

/** 角色最宽处（含头发、双马尾）大约多少个模型单位 */
const MASCOT_WIDTH = 80
const MASCOT_HEIGHT = 62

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
  const mascots: Mascot[] = ids.map((id) => {
    const { inner, blink } = id === 'clawd' ? buildClawd() : buildCharacter(id)
    const outer = new THREE.Group()
    outer.add(inner)
    scene.add(outer)
    return {
      outer,
      inner,
      blink,
      nx: 0,
      ny: 0,
      phase: Math.random() * Math.PI * 2,
      nextBlink: 1 + Math.random() * 4,
      blinkT: -1,
      hopT: -1,
      nextHop: 4 + Math.random() * 10,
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

  // 舞台：画布所在的区域（编排区音轨下面的空白）。角色在地板上站成一排，按舞台高度缩放，放不下的就不显示
  let aspect = 1
  const halfH = (z: number) => (CAMERA_Z - z) * Math.tan(THREE.MathUtils.degToRad(FOV / 2))
  const stage = canvas.parentElement ?? canvas
  const resize = () => {
    const w = Math.max(1, stage.clientWidth)
    const h = Math.max(1, stage.clientHeight)
    aspect = w / h
    renderer.setSize(w, h, false)
    camera.aspect = aspect
    camera.updateProjectionMatrix()
    const hh = halfH(0)
    const ppu = h / (2 * hh)
    const fit = Math.min(0.9, (h * 0.5) / (MASCOT_HEIGHT * ppu))
    const each = MASCOT_WIDTH * fit * ppu * 1.2 // 每个角色占多宽（像素）
    const count = h < 48 ? 0 : Math.min(mascots.length, Math.floor(w / each))
    mascots.forEach((m, i) => {
      m.outer.visible = i < count
      if (!m.outer.visible) return
      const px = ((i + 0.5) / count) * w
      m.nx = (px / w) * 2 - 1
      m.ny = -0.4
      m.outer.position.set(m.nx * hh * aspect, -hh + h * 0.12 / ppu, 0)
      m.outer.scale.setScalar(fit * (i === 0 ? 1.15 : 1))
    })
  }
  resize()
  const ro = new ResizeObserver(resize)
  ro.observe(stage)

  // 鼠标：角色看着鼠标（在舞台外也看）；点角色会跳
  const mouse = new THREE.Vector2()
  const toNdc = (e: PointerEvent) => {
    const r = canvas.getBoundingClientRect()
    return new THREE.Vector2(((e.clientX - r.left) / Math.max(1, r.width)) * 2 - 1, -((e.clientY - r.top) / Math.max(1, r.height)) * 2 + 1)
  }
  const onMove = (e: PointerEvent) => {
    const v = toNdc(e)
    mouse.set(Math.max(-3, Math.min(3, v.x)), Math.max(-3, Math.min(3, v.y)))
  }
  const ray = new THREE.Raycaster()
  const onDown = (e: PointerEvent) => {
    ray.setFromCamera(toNdc(e), camera)
    const hit = ray.intersectObjects(
      mascots.filter((m) => m.outer.visible).map((m) => m.outer),
      true,
    )[0]
    if (!hit) return
    const m = mascots.find((x) => x.outer === hit.object.parent?.parent)
    if (!m) return
    if (m.hopT < 0) m.hopT = 0
    const i = mascots.indexOf(m)
    meow(scaleFreq(i))
    if (!opts.reducedMotion) singLabel(m, SOLFEGE[i % 7])
  }

  // 点角色时头上冒出唱名（do re mi…），往上飘着消失
  const labels: { sprite: THREE.Sprite; tex: THREE.CanvasTexture; t: number }[] = []
  const singLabel = (m: Mascot, text: string) => {
    const c = document.createElement('canvas')
    c.width = 128
    c.height = 64
    const g = c.getContext('2d')!
    g.font = 'bold 40px system-ui, sans-serif'
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.lineWidth = 6
    g.strokeStyle = 'rgba(0,0,0,0.45)'
    g.strokeText(text, 64, 34)
    g.fillStyle = NOTE_COLORS[mascots.indexOf(m) % NOTE_COLORS.length]
    g.fillText(text, 64, 34)
    const tex = new THREE.CanvasTexture(c)
    tex.colorSpace = THREE.SRGBColorSpace
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }))
    const s = m.outer.scale.x
    sprite.scale.set(36 * s, 18 * s, 1)
    sprite.position.set(m.outer.position.x, m.outer.position.y + (MASCOT_HEIGHT + 8) * s, 20)
    scene.add(sprite)
    labels.push({ sprite, tex, t: 0 })
  }
  const dropLabel = (l: (typeof labels)[number]) => {
    scene.remove(l.sprite)
    l.sprite.material.dispose()
    l.tex.dispose()
  }
  addEventListener('pointermove', onMove)
  canvas.addEventListener('pointerdown', onDown)

  const timer = new THREE.Timer()
  timer.connect(document)
  const frame = () => {
    timer.update()
    const dt = Math.min(timer.getDelta(), 0.05)
    const t = timer.getElapsed()
    const beat = engine.heardBeat
    const playing = beat !== null

    for (const m of mascots) {
      const { inner } = m
      let y = Math.sin(t * 1.6 + m.phase) * 2.2
      let sy = 1 + Math.sin(t * 1.6 + m.phase + 1) * 0.015
      let spin = 0
      let lean = 0

      if (playing) {
        // 跟着节拍器跳：每一拍大家一起落地（落地的瞬间就是节拍器响的那一下），落地压扁一下；
        // 小节首拍跳得最高；每拍左右摇一下。beat 是"耳朵听到的"位置，已经算上了声音延迟
        const n = Math.floor(beat)
        const frac = beat - n
        const next = n + 1
        const big = engine.isDownbeat(next) // 这一跳落在下一个小节首拍上：跳高一点
        const h = big ? 20 : 11
        y += h * Math.sin(Math.PI * frac)
        // 落地（拍头）前后 0.12 拍压扁，越靠近拍头越扁
        const land = Math.min(frac, 1 - frac)
        if (land < 0.12) {
          const k = 1 - land / 0.12
          sy *= 1 - (engine.isDownbeat(frac < 0.5 ? n : next) ? 0.22 : 0.14) * k
        } else sy *= 1 + 0.05 * Math.sin(Math.PI * frac)
        lean = (n % 2 ? 1 : -1) * 0.12 * Math.sin(Math.PI * frac)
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
      inner.rotation.z = lean + Math.sin(t * 0.9 + m.phase) * 0.03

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
    for (let k = labels.length - 1; k >= 0; k--) {
      const l = labels[k]
      l.t += dt
      l.sprite.position.y += dt * 30 * (1 - l.t)
      l.sprite.material.opacity = Math.min(1, 3 * (1 - l.t))
      if (l.t >= 1) {
        dropLabel(l)
        labels.splice(k, 1)
      }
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
      ro.disconnect()
      removeEventListener('pointermove', onMove)
      canvas.removeEventListener('pointerdown', onDown)
      geometries.forEach((g) => g.dispose())
      materials.forEach((m) => m.dispose())
      textures.forEach((t) => t.dispose())
      notes.forEach((n) => n.sprite.material.dispose())
      labels.forEach(dropLabel)
      renderer.dispose()
    },
  }
}
