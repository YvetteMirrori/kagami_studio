/** 乐理小工具：按调拼写音名（升号 / 降号）、和弦级数、移调 */
import type { ChordSegment, KeyInfo } from '../daw/types'

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B']
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B']

/** 用降号写的大调主音（F、Bb、Eb、Ab、Db、Gb）；小调看它的关系大调 */
const FLAT_MAJORS = new Set([5, 10, 3, 8, 1, 6])

export function usesFlats(key: KeyInfo | null): boolean {
  if (!key) return true
  const major = key.mode === 'major' ? key.root : (key.root + 3) % 12
  return FLAT_MAJORS.has(major)
}

export const noteName = (pc: number, flats: boolean) => (flats ? FLATS : SHARPS)[((pc % 12) + 12) % 12]

export function keyName(key: KeyInfo, transpose = 0): string {
  const root = (key.root + transpose + 12) % 12
  const k = { ...key, root }
  return `${noteName(root, usesFlats(k))} ${key.mode === 'major' ? '大调' : '小调'}`
}

/** 移调的说明文字，比如 "升 2 个半音" */
export const transposeText = (v: number) => (v === 0 ? '原调' : `${v > 0 ? '升' : '降'} ${Math.abs(v)} 个半音`)

/** 和弦名：按调拼写，可以移调 */
export function chordName(c: ChordSegment, key: KeyInfo | null, transpose = 0): string {
  if (c.root === null) return c.label === 'N' ? '—' : c.label
  const k = key ? { ...key, root: (key.root + transpose + 12) % 12 } : null
  const flats = usesFlats(k)
  const root = noteName(c.root + transpose, flats)
  const bass = c.bass !== null ? `/${noteName(c.bass + transpose, flats)}` : ''
  return root + (c.quality ?? '') + bass
}

const ROMAN = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♯IV', 'V', '♭VI', 'VI', '♭VII', 'VII']

/** 级数：相对关系大调的主音（1=C 的写法）；小三和弦用小写 */
export function chordDegree(c: ChordSegment, key: KeyInfo | null): string {
  if (c.root === null || !key) return c.label === 'N' ? '—' : c.label
  const major = key.mode === 'major' ? key.root : (key.root + 3) % 12
  let r = ROMAN[(c.root - major + 12) % 12]
  const q = c.quality ?? ''
  const minor = q.startsWith('m') && !q.startsWith('maj')
  if (minor || q.startsWith('dim')) r = r.toLowerCase()
  const suffix = q.replace(/^m(?!aj)/, '')
  const bass = c.bass !== null ? `/${ROMAN[(c.bass - major + 12) % 12]}` : ''
  return r + suffix + bass
}

/** 解析手动输入的和弦名（C、F#m7、Bb/D、N） */
export function parseChord(text: string): Pick<ChordSegment, 'label' | 'root' | 'quality' | 'bass'> | null {
  const t = text.trim()
  if (!t || t === '-' || t === '—' || t.toUpperCase() === 'N') return { label: 'N', root: null, quality: null, bass: null }
  const m = /^([A-Ga-g])([#b♯♭]?)([^/]*)(?:\/([A-Ga-g])([#b♯♭]?))?$/.exec(t)
  if (!m) return null
  const pc = (letter: string, acc: string) => {
    const base = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[letter.toUpperCase() as 'C'] ?? 0
    return (base + (acc === '#' || acc === '♯' ? 1 : acc === 'b' || acc === '♭' ? -1 : 0) + 12) % 12
  }
  const root = pc(m[1], m[2])
  const bass = m[4] ? pc(m[4], m[5]) : null
  return { label: t, root, quality: m[3], bass }
}

/** 和弦移调 n 个半音（根音、低音都移；label 用升号重新拼） */
export function transposeChord<C extends Pick<ChordSegment, 'label' | 'root' | 'quality' | 'bass'>>(c: C, n: number): C {
  if (c.root === null || !n) return c
  const root = (c.root + n + 120) % 12
  const bass = c.bass === null ? null : (c.bass + n + 120) % 12
  const label = noteName(root, false) + (c.quality ?? '') + (bass === null ? '' : `/${noteName(bass, false)}`)
  return { ...c, root, bass, label }
}
