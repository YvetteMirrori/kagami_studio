import { describe, expect, it } from 'vitest'

import type { Doc } from '../daw/types'
import { applyDocFieldPatch, docFieldPatch, sanitizeDocFieldPatch } from './sessionSync'
import {
  CARD_GAP,
  defaultWorkspace,
  directionCandidate,
  edgeDirection,
  inferDevicePosition,
  layoutPresetDevices,
  mergeWorkspaceDevices,
  modulesOwnedBy,
  normalizeStoredWorkspace,
  workspaceContentEqual,
  type WorkspaceState,
} from './workspace'

const HOST_ID = 'host-1'

function twoDevices(): WorkspaceState {
  const base = defaultWorkspace(HOST_ID, 'PC')
  return {
    ...base,
    devices: [
      ...base.devices,
      {
        id: 'tablet',
        name: '平板',
        kind: 'guest',
        online: true,
        canEdit: true,
        canReceive: true,
        nameCustom: false,
        x: 720 + CARD_GAP,
        y: 0,
        w: 720,
        h: 450,
      },
    ],
  }
}

describe('工作区布局', () => {
  it('默认所有模块归主机，新设备排在右边', () => {
    const base = defaultWorkspace(HOST_ID, 'PC')
    expect(modulesOwnedBy(base, HOST_ID)).toHaveLength(8)
    const merged = mergeWorkspaceDevices(base, HOST_ID, 'PC', [{ id: 'tablet', name: '平板', online: true, permissions: ['view', 'edit'] }])
    const tablet = merged.devices.find((d) => d.id === 'tablet')
    expect(tablet).toMatchObject({ x: 720 + CARD_GAP, y: 0, online: true, canReceive: true })
    expect(workspaceContentEqual(base, merged)).toBe(false)
    expect(workspaceContentEqual(merged, mergeWorkspaceDevices(merged, HOST_ID, 'PC', [{ id: 'tablet', name: '平板', online: true, permissions: ['view', 'edit'] }]))).toBe(true)
  })

  it('离线设备保留模块归属，失去 edit 权限才归还主机', () => {
    const base = twoDevices()
    const moved = { ...base, modules: { ...base.modules, lyrics: 'tablet' } }
    const offline = mergeWorkspaceDevices(moved, HOST_ID, 'PC', [{ id: 'tablet', name: '平板', online: false, permissions: ['view', 'edit'] }])
    expect(offline.modules.lyrics).toBe('tablet')
    expect(offline.devices.find((d) => d.id === 'tablet')).toMatchObject({ online: false, canEdit: true, canReceive: false })
    const noEdit = mergeWorkspaceDevices(moved, HOST_ID, 'PC', [{ id: 'tablet', name: '平板', online: true, permissions: ['view', 'control'] }])
    expect(noEdit.modules.lyrics).toBe(HOST_ID)
    expect(noEdit.devices.find((d) => d.id === 'tablet')).toMatchObject({ online: true, canEdit: false, canReceive: false })
  })

  it('自定义设备名不会被设备上报的通用名称覆盖，离线和规范化后仍保留', () => {
    const base = twoDevices()
    const renamed = {
      ...base,
      devices: base.devices.map((d) => {
        if (d.id === 'tablet') return { ...d, name: '主唱平板', nameCustom: true }
        if (d.id === HOST_ID) return { ...d, name: '录音室主机', nameCustom: true }
        return d
      }),
    }
    const merged = mergeWorkspaceDevices(renamed, HOST_ID, '新主机名', [{ id: 'tablet', name: 'Android 设备', online: false, permissions: ['view', 'edit'] }])
    expect(merged.devices.find((d) => d.id === 'tablet')?.name).toBe('主唱平板')
    expect(merged.devices.find((d) => d.id === HOST_ID)?.name).toBe('录音室主机')
    const normalized = normalizeStoredWorkspace(JSON.parse(JSON.stringify(merged)), HOST_ID, '新主机名')
    expect(normalized.devices.find((d) => d.id === 'tablet')).toMatchObject({ name: '主唱平板', nameCustom: true, canEdit: true })
    expect(normalized.devices.find((d) => d.id === HOST_ID)?.name).toBe('录音室主机')
  })

  it('横排/竖排/恢复默认把主机固定在原点，访客按顺序排列', () => {
    const ws = twoDevices()
    const row = layoutPresetDevices(ws.devices, 'row')
    expect(row[0]).toMatchObject({ kind: 'host', x: 0, y: 0 })
    expect(row[1]).toMatchObject({ x: 720 + CARD_GAP, y: 0 })
    const column = layoutPresetDevices(ws.devices, 'column')
    expect(column[1]).toMatchObject({ x: 0, y: 450 + CARD_GAP })
    const reset = layoutPresetDevices([ws.devices[1], ws.devices[0]], 'default')
    expect(reset[0].kind).toBe('host')
    expect(reset[0]).toMatchObject({ x: 0, y: 0 })
    expect(reset[1]).toMatchObject({ x: 720 + CARD_GAP, y: 0, w: 720, h: 450 })
  })

  it('方向候选选择已布置的邻居，只有一个其它设备时允许首次推断', () => {
    const ws = twoDevices()
    expect(directionCandidate(ws, HOST_ID, 'right')).toEqual({ deviceId: 'tablet', inferred: false })
    expect(directionCandidate(ws, HOST_ID, 'left')).toEqual({ deviceId: 'tablet', inferred: true })
    // 平板在主机右边，平板往右边缘拖时自动推断主机在它右边
    expect(directionCandidate(ws, 'tablet', 'right')).toEqual({ deviceId: HOST_ID, inferred: true })
    const third = {
      ...ws,
      devices: [
        ...ws.devices,
        { id: 'phone', name: '手机', kind: 'guest' as const, online: true, canEdit: true, canReceive: true, nameCustom: false, x: -700, y: 0, w: 720, h: 450 },
      ],
    }
    // 两个其它设备且没有一个在右边：不猜测
    expect(directionCandidate(third, 'tablet', 'right')).toBeNull()
    expect(directionCandidate(third, HOST_ID, 'right')).toEqual({ deviceId: 'tablet', inferred: false })
    // 主机手动摆过设备卡片后，朝没有设备的边缘拖不再自动移动目标设备
    const manual = { ...ws, layoutManual: true }
    expect(directionCandidate(manual, HOST_ID, 'left')).toBeNull()
  })

  it('首次推断把目标设备搬到所拖边缘方向；候选布局相等可比较', () => {
    const ws = twoDevices()
    const devices = inferDevicePosition(ws, HOST_ID, 'tablet', 'left')
    const host = devices.find((d) => d.id === HOST_ID)!
    const tablet = devices.find((d) => d.id === 'tablet')!
    expect(host.x - tablet.w - CARD_GAP).toBe(tablet.x)
    const next = { ...ws, devices }
    expect(workspaceContentEqual(ws, next)).toBe(false)
    const normalized = normalizeStoredWorkspace(JSON.parse(JSON.stringify(next)), HOST_ID, 'PC')
    expect(normalized.modules).toEqual(ws.modules)
    expect(normalized.devices).toHaveLength(2)
  })

  it('目标主机时推断改为移动 guest，主机卡片保持在原点', () => {
    const ws = twoDevices()
    // 平板在主机右边，却朝右边缘拖向主机：推断主机在右侧，等价于把平板搬到主机左侧
    const devices = inferDevicePosition(ws, 'tablet', HOST_ID, 'right')
    const host = devices.find((d) => d.id === HOST_ID)!
    const tablet = devices.find((d) => d.id === 'tablet')!
    expect(host.x).toBe(0)
    expect(tablet.x + tablet.w + CARD_GAP).toBe(host.x)
  })

  it('窗口边缘判定：底边更窄，避免从底部页签开始拖动误判', () => {
    expect(edgeDirection(4, 300, 1000, 700)).toBe('left')
    expect(edgeDirection(996, 300, 1000, 700)).toBe('right')
    expect(edgeDirection(500, 4, 1000, 700)).toBe('top')
    expect(edgeDirection(500, 660, 1000, 700)).toBeNull()
    expect(edgeDirection(500, 694, 1000, 700)).toBe('bottom')
    expect(edgeDirection(500, 300, 1000, 700)).toBeNull()
  })
})

describe('工程顶层字段同步', () => {
  it('只提取变化的顶层字段，并支持校验与合并', () => {
    const tracks = [{ id: 't' }]
    const prev = { name: 'a', tracks, lyrics: [{ text: 'x' }], tempo: { bpm: 120 } } as unknown as Doc
    const next = { ...prev, tracks, lyrics: [{ text: 'y' }] } as unknown as Doc
    const patch = docFieldPatch(prev, next)
    expect(Object.keys(patch)).toEqual(['lyrics'])
    expect(patch.lyrics).toEqual([{ text: 'y' }])
    expect(applyDocFieldPatch(prev, patch)).toEqual(next)
    expect(sanitizeDocFieldPatch({ lyrics: [{ text: 'y' }], __proto__: { hacked: true }, nope: 1 }, prev)).toEqual({ lyrics: [{ text: 'y' }] })
    expect(sanitizeDocFieldPatch(null, prev)).toEqual({})
  })
})
