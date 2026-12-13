package studio.kagami.tablet;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.nio.FloatBuffer;
import java.nio.file.Paths;
import java.util.HashMap;
import java.util.Map;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * 原生 ONNX Runtime 插件。
 *
 * <p>为什么不走 WebView 里的 onnxruntime-web：Android WebView 要到 152 才支持
 * 跨源隔离白名单，才拿得到 {@code SharedArrayBuffer}，才能跑多线程 WASM。
 * 走原生 ORT 不依赖浏览器的这个限制，而且能用上 NEON 和多核，实测快 4 倍
 * （平板 htdemucs 从 14.6 分钟降到 3.7 分钟）。
 */
@CapacitorPlugin(name = "OnnxBench")
public class OnnxBenchPlugin extends Plugin {

    private static final int SEG = 343980;   // 7.8 秒 @ 44.1k
    private static final int F = 2048;
    private static final int T = 336;

    /** APK assets 里内置的模型文件名 */
    private static final String BUNDLED_MODEL = "htdemucs6s_trunk.onnx";

    /**
     * 决定这次用哪个模型文件。
     *
     * <p>优先级：
     * <ol>
     *   <li>调用方给了路径且文件存在 → 用它（方便调试时替换模型）</li>
     *   <li>私有目录里已经解过 → 用那份</li>
     *   <li>否则从 APK 的 assets 解出来（109 MB，约 1 秒）</li>
     * </ol>
     *
     * <p>为什么不在每次推理时直接从 assets 读进 byte[]：那样要多占 109 MB 堆内存，
     * 这台设备本来就在 165 MB 的 PSS 上跑得很紧，解到磁盘只占存储不占运行内存。
     */
    static String resolveModel(android.content.Context ctx, String requested) throws java.io.IOException {
        if (requested != null && !requested.isEmpty()) {
            java.io.File f = new java.io.File(requested);
            if (f.isFile() && f.length() > 0) return f.getAbsolutePath();
        }
        java.io.File out = new java.io.File(ctx.getFilesDir(), BUNDLED_MODEL);
        // 长度对得上就认为解好了；对不上（上次解到一半）就重解
        if (out.isFile() && out.length() > 0) return out.getAbsolutePath();

        java.io.File tmp = new java.io.File(out.getAbsolutePath() + ".part");
        try (java.io.InputStream in = ctx.getAssets().open(BUNDLED_MODEL);
             java.io.OutputStream os = new java.io.FileOutputStream(tmp)) {
            byte[] buf = new byte[1 << 20];
            int n;
            while ((n = in.read(buf)) > 0) os.write(buf, 0, n);
        }
        // 先写 .part 再改名：中途被杀掉不会留下一个看起来完整、实际残缺的模型
        if (out.exists() && !out.delete()) {
            throw new java.io.IOException("无法覆盖旧模型: " + out);
        }
        if (!tmp.renameTo(out)) {
            throw new java.io.IOException("模型改名失败: " + tmp + " → " + out);
        }
        return out.getAbsolutePath();
    }

    /** 只测推理速度：固定输入跑若干轮，报告耗时。 */
    @PluginMethod
    public void benchmark(PluginCall call) {
        final String modelPath;
        try {
            modelPath = resolveModel(getContext(), call.getString("modelPath"));
        } catch (java.io.IOException e) {
            call.reject("准备模型失败: " + e.getMessage());
            return;
        }
        final int reps = call.getInt("reps", 5);
        final int threads = call.getInt("threads", Runtime.getRuntime().availableProcessors());
        if (modelPath == null || modelPath.isEmpty()) {
            call.reject("缺少 modelPath");
            return;
        }

        new Thread(() -> {
            OrtEnvironment env = null;
            OrtSession session = null;
            long tStart = System.currentTimeMillis();
            try {
                env = OrtEnvironment.getEnvironment();
                OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
                opts.setIntraOpNumThreads(threads);
                opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT);
                session = env.createSession(modelPath, opts);
                double loadMs = System.currentTimeMillis() - tStart;

                FloatBuffer mix = FloatBuffer.allocate(2 * SEG);
                java.util.Random rnd = new java.util.Random(1234);
                for (int i = 0; i < 2 * SEG; i++) mix.put((rnd.nextFloat() - 0.5f) * 0.2f);
                FloatBuffer mag = FloatBuffer.allocate(4 * F * T);
                for (int i = 0; i < 4 * F * T; i++) mag.put(rnd.nextFloat());
                // put() 之后 position 停在末尾，createTensor 用的是「剩余」元素，
                // 不 rewind 会报 "buffer has 0 elements"
                mix.rewind();
                mag.rewind();

                Map<String, OnnxTensor> inputs = new HashMap<>();
                long[] mixShape = {1, 2, SEG};
                long[] magShape = {1, 4, F, T};
                inputs.put("mix", OnnxTensor.createTensor(env, mix, mixShape));
                inputs.put("mag", OnnxTensor.createTensor(env, mag, magShape));

                JSArray times = new JSArray();
                double firstMs = -1;
                for (int i = 0; i < reps; i++) {
                    long t0 = System.nanoTime();
                    OrtSession.Result out = session.run(inputs);
                    double ms = (System.nanoTime() - t0) / 1e6;
                    // 必须及时释放：输出张量加起来约 83 MB，攒着会把平板内存吃穿
                    out.close();
                    if (i == 0) firstMs = ms;
                    times.put(ms);
                }
                for (OnnxTensor t : inputs.values()) t.close();

                JSObject ret = new JSObject();
                ret.put("loadMs", loadMs);
                ret.put("threads", threads);
                ret.put("reps", reps);
                ret.put("times", times);
                ret.put("firstMs", firstMs);
                ret.put("inputs", new JSArray(session.getInputNames().toArray()));
                ret.put("outputs", new JSArray(session.getOutputNames().toArray()));
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("原生推理失败: " + e, e.toString(), e);
            } finally {
                if (session != null) try { session.close(); } catch (Exception ignored) { }
            }
        }, "onnx-bench").start();
    }

    /**
     * 端侧完整分轨：读一个 44.1kHz 立体声 WAV，写出六个 stem 的 WAV。
     *
     * <p>真正的计算跑在 {@link SeparationService} 前台服务里——一首歌要好几分钟，
     * 放在 Activity 的线程里会被 lowmemorykiller 回收。这里只负责启动服务并轮询进度。
     *
     * @param inputPath 输入 wav 绝对路径
     * @param outputDir 输出目录（会自动创建）
     * @param modelPath ONNX 模型路径
     * @param threads   intra-op 线程数，实测 4 最优（这颗 SoC 是 4×A78 + 4×A55）
     */
    @PluginMethod
    public void separate(PluginCall call) {
        final String inputPath = call.getString("inputPath");
        final String outputDir = call.getString("outputDir");
        final String modelPath;
        try {
            modelPath = resolveModel(getContext(), call.getString("modelPath"));
        } catch (java.io.IOException e) {
            call.reject("准备模型失败: " + e.getMessage());
            return;
        }
        final int threads = call.getInt("threads", 4);
        if (inputPath == null || outputDir == null || modelPath == null) {
            call.reject("需要 inputPath / outputDir");
            return;
        }
        if (SeparationService.running) {
            call.reject("已经有一个分轨任务在跑了");
            return;
        }

        final android.content.Context ctx = getContext();
        SeparationService.running = true;
        SeparationService.cancelRequested = false;
        SeparationService.cancelled = false;
        SeparationService.error = null;
        SeparationService.resultPaths = null;
        SeparationService.done = 0;
        SeparationService.total = 0;
        SeparationService.startedAt = System.currentTimeMillis();

        android.content.Intent it = new android.content.Intent(ctx, SeparationService.class);
        it.putExtra(SeparationService.EXTRA_INPUT, inputPath);
        it.putExtra(SeparationService.EXTRA_OUTPUT_DIR, outputDir);
        it.putExtra(SeparationService.EXTRA_MODEL, modelPath);
        it.putExtra(SeparationService.EXTRA_THREADS, threads);
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.O) {
            ctx.startForegroundService(it);
        } else {
            ctx.startService(it);
        }

        new Thread(() -> {
            int lastDone = -1;
            long lastProgressAt = System.currentTimeMillis();
            // 用「多久没有进展」判卡死，而不是固定总时长：一小时长的音频本来就该
            // 跑几十分钟，固定超时会把它误判成失败。
            final long stuckMs = 10 * 60 * 1000L;
            try {
                while (true) {
                    if (SeparationService.cancelled) {
                        call.reject("已取消");
                        return;
                    }
                    if (SeparationService.error != null) {
                        call.reject("分轨失败: " + SeparationService.error);
                        return;
                    }
                    if (!SeparationService.running) {
                        if (SeparationService.resultPaths == null) {
                            call.reject("分轨意外结束");
                            return;
                        }
                        break;
                    }
                    if (SeparationService.done != lastDone) {
                        lastDone = SeparationService.done;
                        lastProgressAt = System.currentTimeMillis();
                        if (SeparationService.total > 0) {
                            JSObject p = new JSObject();
                            p.put("done", SeparationService.done);
                            p.put("total", SeparationService.total);
                            notifyListeners("progress", p);
                        }
                    }
                    if (System.currentTimeMillis() - lastProgressAt > stuckMs) {
                        call.reject("分轨似乎卡住了（10 分钟没有进展）");
                        return;
                    }
                    Thread.sleep(400);
                }
                JSObject ret = new JSObject();
                // 逐项 put：new JSArray(Object[]) 会抛受检的 JSONException
                JSArray stems = new JSArray();
                for (String s : SeparationService.resultPaths) stems.put(s);
                ret.put("stems", stems);
                ret.put("totalMs", System.currentTimeMillis() - SeparationService.startedAt);
                call.resolve(ret);
            } catch (InterruptedException e) {
                call.reject("等待被中断");
            }
        }, "separate-waiter").start();
    }

    /**
     * 取消正在跑的分轨。
     *
     * <p>取消在分段边界生效（每段约 10 秒），已经写出的内容都在 .partial 临时目录里，
     * 会被一并删掉，所以不会留下损坏的 WAV。
     */
    @PluginMethod
    public void cancel(PluginCall call) {
        JSObject ret = new JSObject();
        if (!SeparationService.running) {
            ret.put("cancelled", false);
            ret.put("reason", "没有正在运行的任务");
            call.resolve(ret);
            return;
        }
        SeparationService.cancelRequested = true;
        ret.put("cancelled", true);
        call.resolve(ret);
    }

    /**
     * 调试用：把流水线每一步的中间值取出来，和 PC 端的参考数据比对。
     * 只跑一个 chunk，不写文件。
     */
    @PluginMethod
    public void debug(PluginCall call) {
        final String inputPath = call.getString("inputPath");
        final String modelPath;
        try {
            modelPath = resolveModel(getContext(), call.getString("modelPath"));
        } catch (java.io.IOException e) {
            call.reject("准备模型失败: " + e.getMessage());
            return;
        }
        final int threads = call.getInt("threads", 4);
        new Thread(() -> {
            OrtSession session = null;
            try {
                OrtEnvironment env = OrtEnvironment.getEnvironment();
                OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
                opts.setIntraOpNumThreads(threads);
                opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT);
                session = env.createSession(modelPath, opts);

                WavIo.Audio audio = WavIo.read(Paths.get(inputPath));
                int[] tOut = new int[1];
                float[] m0 = DemucsDsp.stftChannel(audio.ch[0], SEG, tOut);
                int frames = tOut[0];
                float[] m1 = DemucsDsp.stftChannel(audio.ch[1], SEG, tOut);

                int freq = DemucsDsp.FREQ;
                float[] mag = new float[4 * freq * frames];
                System.arraycopy(m0, 0, mag, 0, freq * frames);
                System.arraycopy(m0, freq * frames, mag, freq * frames, freq * frames);
                System.arraycopy(m1, 0, mag, 2 * freq * frames, freq * frames);
                System.arraycopy(m1, freq * frames, mag, 3 * freq * frames, freq * frames);

                JSObject ret = new JSObject();
                ret.put("sampleRate", audio.sampleRate);
                ret.put("frames", audio.length());
                ret.put("channels", audio.channels());
                ret.put("T", frames);

                Map<String, OnnxTensor> feeds = new HashMap<>();
                // [1,2,SEG] 是声道优先：先 ch0 全部，再 ch1 全部（不是交错）
                float[] planar = new float[2 * SEG];
                System.arraycopy(audio.ch[0], 0, planar, 0, SEG);
                System.arraycopy(audio.ch[1], 0, planar, SEG, SEG);
                feeds.put("mix", OnnxTensor.createTensor(env, FloatBuffer.wrap(planar), new long[]{1, 2, SEG}));
                feeds.put("mag", OnnxTensor.createTensor(env, FloatBuffer.wrap(mag), new long[]{1, 4, freq, frames}));
                try (OrtSession.Result res = session.run(feeds)) {
                    FloatBuffer spec = ((OnnxTensor) res.get(0)).getFloatBuffer();
                    FloatBuffer tim = ((OnnxTensor) res.get(1)).getFloatBuffer();
                    JSObject o = new JSObject();
                    o.put("spec0", spec.get(0));
                    o.put("spec1", spec.get(1));
                    o.put("specMid", spec.get(1000));
                    o.put("time0", tim.get(0));
                    o.put("timeMid", tim.get(1000));
                    ret.put("modelProbes", o);
                } finally {
                    for (OnnxTensor t : feeds.values()) t.close();
                }
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("调试失败: " + e, e.toString(), e);
            } finally {
                if (session != null) try { session.close(); } catch (Exception ignored) { }
            }
        }, "onnx-debug").start();
    }
}
