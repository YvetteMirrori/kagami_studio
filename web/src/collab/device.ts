/** 本机协同身份与能力描述（浏览器 / Capacitor 通用）。 */

import { isNativeApp } from '../platform/saveFile'
import { isNativeSeparationAvailable } from '../platform/nativeStems'
import type { DeviceInfo } from './protocol'

const ID_KEY = 'kagami.collab.deviceId'

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function randomId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    /* 老环境/非安全上下文 */
  }
  return `dev-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

export function deviceId(): string {
  const box = storage()
  try {
    const old = box?.getItem(ID_KEY)
    if (old) return old
    const id = randomId()
    box?.setItem(ID_KEY, id)
    return id
  } catch {
    return randomId()
  }
}

export function platformId(): string {
  if (isNativeApp()) return /Android/i.test(navigator.userAgent) ? 'android' : 'native'
  const ua = navigator.userAgent
  if (/Windows/i.test(ua)) return 'windows'
  if (/Mac OS X|Macintosh/i.test(ua)) return 'macos'
  if (/Linux/i.test(ua)) return 'linux'
  return 'web'
}

export function platformLabel(): string {
  switch (platformId()) {
    case 'android':
      return 'Android'
    case 'windows':
      return 'Windows'
    case 'macos':
      return 'macOS'
    case 'linux':
      return 'Linux'
    case 'native':
      return '移动设备'
    default:
      return '浏览器'
  }
}

export function deviceDisplayName(): string {
  return `${platformLabel()} 设备`
}

export function collectCapabilities(): Record<string, unknown> {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const nativeApp = isNativeApp()
  const nativeSeparation = isNativeSeparationAvailable()
  return {
    compute: {
      cores: typeof nav.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
      memoryMb: typeof nav.deviceMemory === 'number' ? nav.deviceMemory * 1024 : null,
      gpu: null,
    },
    io: {
      microphone: typeof navigator.mediaDevices?.getUserMedia === 'function',
      audioOutput: typeof AudioContext !== 'undefined' || typeof (globalThis as { webkitAudioContext?: unknown }).webkitAudioContext !== 'undefined',
      touch: typeof navigator.maxTouchPoints === 'number' && navigator.maxTouchPoints > 0,
      filePicker: typeof document !== 'undefined' && 'createElement' in document,
    },
    native: {
      app: nativeApp,
      onnxRuntime: nativeSeparation,
      separationModels: nativeSeparation ? ['htdemucs_6s_trunk.onnx'] : [],
    },
    roles: {
      canHost: !nativeApp,
      canControl: true,
      canUpload: true,
    },
  }
}

export function makeDeviceInfo(name?: string, id?: string): DeviceInfo {
  return {
    id: id || deviceId(),
    name: (name || deviceDisplayName()).slice(0, 128),
    platform: platformId(),
    appVersion: typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0',
    capabilities: collectCapabilities(),
  }
}

