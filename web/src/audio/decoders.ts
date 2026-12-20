/**
 * 解码器自动加载入口。
 *
 * 默认链路是「浏览器 decodeAudioData → 失败再让后端 ffmpeg 转一道」，见 `clip.ts`。
 * 有些格式既不是浏览器能解的、ffmpeg 也救不了 —— 典型是**加密容器**
 * （网易云 .ncm、QQ 音乐 .qmc 之类），必须先解密再解码。
 *
 * 这类格式不塞进 `clip.ts` 的 if-else，而是在 `web/src/audio/decoders/` 放一个文件：
 *
 *     // web/src/audio/decoders/ncm.ts
 *     import { registerAudioDecoder } from '../decoderRegistry'
 *     registerAudioDecoder('.ncm', async (file, ctx) => {
 *       const { audio, format } = await decrypt(file)
 *       return decodeAudioFile(new File([audio], file.name.replace(/\.ncm$/i, `.${format}`)))
 *     })
 *
 * 放进目录即可**自动生效**（下面用 import.meta.glob 收），不需要改 `clip.ts`、
 * `MenuBar.tsx`。注意注册函数必须从 `decoderRegistry.ts` 导入，不能从本文件反向
 * 导入：自动加载的文件会先于本模块 body 执行。
 *
 * 这样做的好处是「加一种格式 = 加一个文件」，和 i18n 的语言包是同一套思路；
 * 反过来，想删掉某种格式只要删那个文件。
 */

// 注册表拆在独立模块，避免自动加载的解码器反向导入本文件时出现循环初始化。
export * from './decoderRegistry'

/**
 * 自动加载 `decoders/` 下的所有模块 —— 它们在被导入时会自己调 registerAudioDecoder。
 * 空目录也安全（glob 返回空对象）。
 */
import.meta.glob('./decoders/*.ts', { eager: true })
