# 音频解码器

往这个目录放一个 `.ts` 文件，它就会被自动加载（`decoders.ts` 里用
`import.meta.glob('./decoders/*.ts', { eager: true })` 收），并且立刻对
「文件 → 导入音频」和拖拽导入生效。

**不需要改任何共享文件** —— 不用动 `clip.ts`、`ops.ts`、`MenuBar.tsx`。

## 什么时候需要放这里

默认链路已经覆盖：

| 情况 | 走哪条路 |
|---|---|
| WAV / MP3 / M4A / FLAC / OGG / AAC | 浏览器 `decodeAudioData` 直接解 |
| APE / WMA / AIFF / DSD / AMR / CAF … | 浏览器解不了 → 后端 ffmpeg 转 WAV |
| 加密容器（.ncm / .qmc 等） | **必须在这里注册解码器** |

加密格式的共同点：文件本身不是音频容器，要先解密出 mp3/flac 字节，
再交给正常解码流程。ffmpeg 也解不了它们。

> 解码器文件会被 `import.meta.glob` 提前加载，所以注册函数要从 `../decoderRegistry`
> 导入，**不要**从 `../decoders` 反向导入（后者是本目录的自动加载入口，会形成循环初始化）。

## 怎么写

```ts
import { decodeAudioFile } from '../clip'
import { registerAudioDecoder } from '../decoderRegistry'

registerAudioDecoder('.ncm', async (file, ctx) => {
  ctx?.report?.('正在解密「' + file.name + '」…')
  const raw = await decryptNcm(await file.arrayBuffer())
  // 解密出来是 mp3 或 flac 的原始字节，包装成 File 交给默认链路
  const ext = raw.format === 'flac' ? '.flac' : '.mp3'
  const name = file.name.replace(/\.ncm$/i, ext)
  return decodeAudioFile(new File([raw.audio], name, { type: raw.format === 'flac' ? 'audio/flac' : 'audio/mpeg' }))
})
```

## 接口约定

```ts
type AudioDecoder = (file: File, ctx?: DecodeContext) => Promise<AudioClip>

interface DecodeContext {
  report?: (text: string) => void   // 状态栏文字
}
```

- 返回 `AudioClip`（`{ name, file, buffer }`），和 `decodeAudioFile` 的返回值一致
- `ctx.report` 可以随时调用，用来显示进度文字；不调用也可以
- 抛错会冒到 `ops.ts`，由它显示错误提示
- 注册的扩展名会**自动出现在文件选择框**里（`audioAccept()`）

## 注意

- 文件名用**解密后的真实扩展名**（`.mp3` / `.flac`），否则浏览器解不了
- `clip.file` 会成为工程里存下来的那份音频；想减小工程体积可以在这里转码，
  但要注意那是有损的（见 `docs/project-format.md` 里对 `.kagami` 的说明）
- 想临时停用某个解码器：删掉对应文件即可，注册表会自动少一项
