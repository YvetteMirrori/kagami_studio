/** 纯函数：把设备 hello / host_state 上报的能力整理成一行中文摘要。 */

function obj(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** 给设备列表看的能力摘要：算力 + 输入/端侧能力。 */
export function capabilitySummary(capabilities: Record<string, unknown> | undefined): string {
  if (!capabilities) return ''
  const parts: string[] = []
  const compute = obj(capabilities.compute)
  const server = obj(capabilities.server)
  if (typeof compute.cores === 'number') parts.push(`${compute.cores} 核`)
  if (typeof compute.memoryMb === 'number') parts.push(`${Math.round(compute.memoryMb / 1024)} GB 内存`)
  if (server.cuda === true) parts.push('CUDA')
  else if (typeof server.gpu === 'string' && server.gpu) parts.push(server.gpu)
  if (typeof server.backend === 'string' && !parts.some((p) => p === server.backend)) parts.push(`后端 ${server.backend}`)
  const io = obj(capabilities.io)
  if (io.microphone === true) parts.push('麦克风')
  if (io.touch === true) parts.push('触控')
  const native = obj(capabilities.native)
  if (native.onnxRuntime === true) parts.push('本机 ONNX 分轨')
  return parts.join(' · ')
}
