/**
 * 在 canvas 上画歌词（带可选的注音/振假名）。
 *
 * 为什么单独一个模块：编排区的歌词轨和音高线的歌词条都要画，
 * 两边逻辑一样；而且注音要按片段量宽度才能把读音对准汉字，
 * 不能简单用 fillText 一句画完。
 */
import { hasRuby, parseRuby } from '../daw/lyrics'
import { fillTextDir } from './textDir'

/** 画布上歌词用的字体族（和原来的保持一致） */
export const LYRIC_FAMILY = '-apple-system, "Microsoft YaHei", sans-serif'

/**
 * 画一行歌词。
 *
 * @param baseY  正文基线
 * @param rubyY  注音基线；传 null 就不画注音
 * @param size   正文字号
 * @param rubySize 注音字号
 *
 * 时间线上的位置语义不变：文字**左边缘**贴 x（歌词块的起点 = 开始唱的时刻）。
 */
export function drawLyric(
  g: CanvasRenderingContext2D,
  text: string,
  x: number,
  baseY: number,
  rubyY: number | null,
  size: number,
  rubySize: number,
): void {
  const family = LYRIC_FAMILY
  if (rubyY === null || !hasRuby(text)) {
    g.font = `${size}px ${family}`
    fillTextDir(g, text, x, baseY, 'left')
    return
  }

  g.font = `${size}px ${family}`
  let cx = x
  for (const seg of parseRuby(text)) {
    const w = g.measureText(seg.base).width
    if (seg.ruby) {
      // 读音比汉字窄/宽都常见，居中放在这段汉字上方
      g.font = `${rubySize}px ${family}`
      const rw = g.measureText(seg.ruby).width
      g.fillText(seg.ruby, cx + (w - rw) / 2, rubyY)
      g.font = `${size}px ${family}`
    }
    g.fillText(seg.base, cx, baseY)
    cx += w
  }
}
