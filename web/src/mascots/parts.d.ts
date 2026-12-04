// parts.js 的类型（parts.js 和本机的 clawd-3d 预览页共用，所以保持 JS）
type Range = [number, number]

export interface Character {
  name: string
  group: string
  colors: Record<string, string>
  features: string[]
}

export interface Part {
  name: string
  x: Range
  y: Range
  z: Range
  role: string
  color: string
}

export const CHARACTERS: Record<string, Character>
export const GROUPS: string[]
export function resolve(who: string): { name: string; parts: Part[] }
