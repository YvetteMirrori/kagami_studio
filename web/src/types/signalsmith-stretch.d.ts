// signalsmith-stretch（MIT）没有自带类型，这里只声明用到的部分
declare module 'signalsmith-stretch' {
  export interface StretchSchedule {
    output?: number
    /** 删掉这个时间之后排好的变化（默认是现在） */
    outputTime?: number
    active?: boolean
    input?: number
    rate?: number
    semitones?: number
    loopStart?: number
    loopEnd?: number
  }

  export interface StretchNode extends AudioWorkletNode {
    inputTime: number
    schedule(change: StretchSchedule): Promise<unknown>
    start(when?: number): Promise<unknown>
    stop(when?: number): Promise<unknown>
    addBuffers(channels: Float32Array[]): Promise<number>
    dropBuffers(): Promise<{ start: number; end: number }>
    latency(): Promise<number>
    setUpdateInterval(seconds: number, callback?: (inputTime: number) => void): void
    configure(config: { blockMs?: number; intervalMs?: number; splitComputation?: boolean; preset?: string }): Promise<unknown>
  }

  export default function SignalsmithStretch(context: BaseAudioContext, options?: AudioWorkletNodeOptions): Promise<StretchNode>
}
