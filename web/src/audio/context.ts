/**
 * 用浏览器原生的 AudioContext 给 Tone.js：Tone 默认用 standardized-audio-context 包一层，
 * 包过的 context 建不了 AudioWorkletNode（实时变速的 Signalsmith Stretch 要用）。
 * 这个模块要在其它用到 Tone 的代码之前加载（main.tsx 第一个 import）。
 */
import * as Tone from 'tone'

Tone.setContext(new Tone.Context(new AudioContext({ latencyHint: 'interactive' })))

/** 原生的 AudioContext */
export const nativeContext = () => Tone.getContext().rawContext as AudioContext
