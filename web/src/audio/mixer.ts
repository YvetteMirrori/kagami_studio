/** 调音台推子的范围（dB）；推到最下面当作静音 */
export const MIN_DB = -40
export const MAX_DB = 6

/** 每条轨的默认音量：节拍器默认小一点 */
export const defaultDb = (id: string) => (id === 'click' ? -6 : 0)

/** 推子的值 → 实际音量：最下面是静音 */
export const faderToDb = (db: number) => (db <= MIN_DB ? -Infinity : db)
