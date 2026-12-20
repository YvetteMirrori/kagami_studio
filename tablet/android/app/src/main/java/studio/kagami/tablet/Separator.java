package studio.kagami.tablet;

import java.io.BufferedOutputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import ai.onnxruntime.OnnxTensor;
import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * 平板上的完整分轨流水线：WAV 进，六个 stem 的 WAV 出。
 *
 * <p>和 PC 后端 demucs 的 {@code apply_model} 对齐：
 * <ul>
 *   <li>每次处理 {@code segment = 7.8s = 343980} 采样，步长 {@code (1-0.25)*segment = 257985}</li>
 *   <li>重叠区用三角权重加权平均（{@code transition_power = 1}）</li>
 *   <li>最后一段不够长时按 TensorChunk.padded 的方式居中补零</li>
 * </ul>
 *
 * <p>内存策略：不把整首歌的输出都留在内存里（285 秒歌要 600 MB），而是维护一个
 * {@code segment + stride} 的滑动窗口，每处理完一段就把已确定的前缀写进 WAV。
 * 这样峰值只有约 29 MB。
 */
public final class Separator {

    public static final int SEG = 343980;
    public static final int STRIDE = 257985;          // (1 - 0.25) * SEG
    public static final String[] NAMES = {"drums", "bass", "other", "vocals", "guitar", "piano"};
    private static final int NSRC = 6;

    private Separator() {}

    public interface Progress {
        void onChunk(int done, int total, double elapsedSeconds);
    }

    /**
     * 在 {@link Progress#onChunk} 里抛出来即可中止分轨。
     *
     * <p>选异常而不是返回值，是为了让 {@link #separate} 的 finally 统一走清理分支
     * （删掉 .partial 临时目录），调用方不需要在每个循环里判断。
     */
    public static final class Cancelled extends RuntimeException {
        public Cancelled() { super("已取消"); }
    }

    /** 单个声道写 WAV 的流式写入器（先写头，再逐块追加）。 */
    private static final class StemWriter implements AutoCloseable {
        final OutputStream out;
        final int channels;

        StemWriter(Path path, int channels, int frames) throws IOException {
            this.channels = channels;
            this.out = new BufferedOutputStream(Files.newOutputStream(path), 1 << 20);
            int dataBytes = frames * channels * 4;
            ByteBuffer h = ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN);
            h.putInt(0x46464952);
            h.putInt(36 + dataBytes);
            h.putInt(0x45564157);
            h.putInt(0x20746d66);
            h.putInt(16);
            h.putShort((short) 3);
            h.putShort((short) channels);
            h.putInt(44100);
            h.putInt(44100 * channels * 4);
            h.putShort((short) (channels * 4));
            h.putShort((short) 32);
            h.putInt(0x61746164);
            h.putInt(dataBytes);
            out.write(h.array());
        }

        /** 写入交错区间的多声道数据；buf 按 [声道][窗口] 摆放 */
        void writeBlock(float[][] buf, int from, int to) throws IOException {
            int n = to - from;
            ByteBuffer bb = ByteBuffer.allocate(n * channels * 4).order(ByteOrder.LITTLE_ENDIAN);
            for (int i = 0; i < n; i++)
                for (int c = 0; c < channels; c++)
                    bb.putFloat(buf[c][from + i]);
            out.write(bb.array());
        }

        @Override public void close() throws IOException { out.close(); }
    }

    /**
     * @param audio    输入音频（本实现按 44.1kHz 立体声处理）
     * @param outDir   输出目录
     * @param threads  ONNX intra-op 线程数（实测 4 最好，别用满 8）
     */
    public static List<String> separate(OrtEnvironment env, OrtSession session,
                                        WavIo.Audio audio, Path outDir, int threads,
                                        Progress cb) throws Exception {
        if (audio.sampleRate != 44100) throw new IllegalArgumentException("需要 44.1kHz");
        final int length = audio.length();
        final int total = (int) Math.ceil(length / (double) STRIDE);

        Files.createDirectories(outDir);

        // 滑动窗口：每段覆盖 [offset, offset+SEG)，窗口长度 SEG + STRIDE
        final int winLen = SEG + STRIDE;
        float[][][] acc = new float[NSRC][2][winLen];
        float[] sumW = new float[winLen];
        long flushed = 0;                        // 已经写出的采样数
        int base = 0;                            // acc 下标 0 对应的绝对采样位置

        // 三角权重（demucs: weight/weight.max()^1）
        float[] w = new float[SEG];
        float wmax = SEG / 2f;
        for (int i = 0; i < SEG; i++) w[i] = Math.min(i + 1, SEG - i) / wmax;

        List<StemWriter> writers = new ArrayList<>();
        List<String> paths = new ArrayList<>();
        // 先写到 .partial/，全部成功后再改名。否则进程被系统杀掉时，
        // 输出目录里会留下「头部声明 N 字节、实际只有几 MB」的损坏 WAV。
        final Path tmpDir = outDir.resolve(".partial");
        deleteDir(tmpDir);
        Files.createDirectories(tmpDir);
        boolean complete = false;
        try {
            for (int s = 0; s < NSRC; s++) {
                Path p = tmpDir.resolve(String.format("%d_%s.wav", s + 1, NAMES[s]));
                writers.add(new StemWriter(p, 2, length));
            }

            float[] mix0 = new float[SEG];
            float[] mix1 = new float[SEG];
            FloatBufferPool pool = new FloatBufferPool();
            // iSTFT 的输入（2049 频点 × (336+4) 帧），整轮复用不重复分配
            double[] zRe = new double[2049 * 340];
            double[] zIm = new double[2049 * 340];

            for (int k = 0; k < total; k++) {
                final int offset = k * STRIDE;
                long t0 = System.nanoTime();

                // —— 取块：不足 SEG 时按 TensorChunk.padded 居中补零 ——
                int delta = 0;
                int start = offset;
                if (offset + SEG > length) {
                    delta = SEG - (length - offset);
                    start = offset - delta / 2;
                }
                Arrays.fill(mix0, 0f);
                Arrays.fill(mix1, 0f);
                int copyFrom = Math.max(0, start);
                int copyTo = Math.min(length, start + SEG);
                int dst = copyFrom - start;
                for (int i = copyFrom; i < copyTo; i++, dst++) {
                    mix0[dst] = audio.ch[0][i];
                    if (audio.channels() > 1) mix1[dst] = audio.ch[1][i];
                    else mix1[dst] = audio.ch[0][i];
                }

                // —— 前向 STFT → mag [4][2048][336] ——
                int[] tOut = new int[1];
                float[] m0 = DemucsDsp.stftChannel(mix0, SEG, tOut);
                int T = tOut[0];
                float[] m1 = DemucsDsp.stftChannel(mix1, SEG, tOut);
                int F = DemucsDsp.FREQ;
                float[] mag = new float[4 * F * T];
                System.arraycopy(m0, 0, mag, 0, F * T);
                System.arraycopy(m0, F * T, mag, F * T, F * T);
                System.arraycopy(m1, 0, mag, 2 * F * T, F * T);
                System.arraycopy(m1, F * T, mag, 3 * F * T, F * T);

                // —— 跑模型 ——
                Map<String, OnnxTensor> feeds = new HashMap<>();
                feeds.put("mix", OnnxTensor.createTensor(env, pool.of(mix0, mix1), new long[]{1, 2, SEG}));
                feeds.put("mag", OnnxTensor.createTensor(env, java.nio.FloatBuffer.wrap(mag), new long[]{1, 4, F, T}));

                // 内存要点：谱输出有 16.5M 个 float（66 MB），绝不能再物化一份到 Java 数组，
                // 平板本来就吃紧，多这 66 MB 会被 lowmemorykiller 直接干掉。
                // 这里直接对 FloatBuffer 做绝对索引读取，零拷贝。
                java.nio.FloatBuffer specBuf;
                java.nio.FloatBuffer timeBuf;
                final int winOff = offset - base;
                // demucs 的 TensorChunk：尾段先居中补零到整段长度再推理，
                // 推理完再用 center_trim 裁回实际长度。少了这一步，尾段的
                // 输出会整体错位 (SEG - chunkLen)/2 个采样。
                final int chunkLen = Math.min(SEG, length - offset);
                final int trimStart = (SEG - chunkLen) / 2;
                try (OrtSession.Result res = session.run(feeds)) {
                    specBuf = ((OnnxTensor) res.get(0)).getFloatBuffer();
                    timeBuf = ((OnnxTensor) res.get(1)).getFloatBuffer();

                    final int zLen = 2049 * (T + 4);
                    for (int s = 0; s < NSRC; s++) {
                        for (int c = 0; c < 2; c++) {
                            int chBase = ((s * 2 + c) * F) * T * 2;
                            // zRe/zIm 复用到外层的两个数组，避免每源每声道重新分配 11 MB
                            java.util.Arrays.fill(zRe, 0.0);
                            java.util.Arrays.fill(zIm, 0.0);
                            for (int f = 0; f < F; f++) {
                                int rowBase = chBase + f * T * 2;
                                int zRow = f * (T + 4) + 2;
                                for (int t = 0; t < T; t++) {
                                    int idx = rowBase + t * 2;
                                    zRe[zRow + t] = specBuf.get(idx);
                                    zIm[zRow + t] = specBuf.get(idx + 1);
                                }
                            }
                            float[] y = DemucsDsp.istftChannel(zRe, zIm, T + 4, SEG);
                            float[] dstBuf = acc[s][c];
                            int tbase = (s * 2 + c) * SEG;
                            for (int i = 0; i < chunkLen; i++) {
                                float v = y[trimStart + i] + timeBuf.get(tbase + trimStart + i);
                                int p = winOff + i;
                                if (p >= 0 && p < winLen) dstBuf[p] += v * w[i];
                            }
                        }
                    }
                } finally {
                    for (OnnxTensor t : feeds.values()) t.close();
                }
                // demucs 用的是 weight[:chunk_length]，即三角权重的前 chunkLen 个
                for (int i = 0; i < chunkLen; i++) {
                    int p = winOff + i;
                    if (p >= 0 && p < winLen) sumW[p] += w[i];
                }

                // —— 把已确定的前缀写出去 ——
                long finalUpTo = Math.min((long) (k + 1) * STRIDE, length);
                int flushTo = (int) (finalUpTo - base);
                if (flushTo > 0) {
                    float[][] tmp = new float[2][flushTo];
                    for (int s = 0; s < NSRC; s++) {
                        for (int c = 0; c < 2; c++) {
                            for (int i = 0; i < flushTo; i++) {
                                float sw = sumW[i];
                                tmp[c][i] = sw > 1e-8f ? acc[s][c][i] / sw : 0f;
                            }
                        }
                        writers.get(s).writeBlock(tmp, 0, flushTo);
                    }
                    // 窗口左移
                    int remain = winLen - flushTo;
                    if (remain > 0) {
                        for (int s = 0; s < NSRC; s++)
                            for (int c = 0; c < 2; c++)
                                System.arraycopy(acc[s][c], flushTo, acc[s][c], 0, remain);
                        System.arraycopy(sumW, flushTo, sumW, 0, remain);
                    }
                    Arrays.fill(sumW, Math.max(0, remain), winLen, 0f);
                    for (int s = 0; s < NSRC; s++)
                        for (int c = 0; c < 2; c++)
                            Arrays.fill(acc[s][c], Math.max(0, remain), winLen, 0f);
                    base += flushTo;
                    flushed += flushTo;
                }

                if (cb != null) cb.onChunk(k + 1, total, (System.nanoTime() - t0) / 1e9);
            }
            complete = true;
        } finally {
            for (StemWriter sw : writers) try { sw.close(); } catch (IOException ignored) { }
            if (complete) {
                for (int s = 0; s < NSRC; s++) {
                    String name = String.format("%d_%s.wav", s + 1, NAMES[s]);
                    Path target = outDir.resolve(name);
                    Files.move(tmpDir.resolve(name), target, java.nio.file.StandardCopyOption.REPLACE_EXISTING);
                    paths.add(target.toString());
                }
            }
            deleteDir(tmpDir);
        }
        return paths;
    }

    private static void deleteDir(Path dir) {
        if (!Files.exists(dir)) return;
        try (java.util.stream.Stream<Path> walk = Files.walk(dir)) {
            walk.sorted(java.util.Comparator.reverseOrder()).forEach(p -> {
                try { Files.deleteIfExists(p); } catch (IOException ignored) { }
            });
        } catch (IOException ignored) {
        }
    }

    private static float[] flatten(Object o) {
        if (o instanceof float[]) return (float[]) o;
        if (o instanceof java.nio.FloatBuffer) {
            java.nio.FloatBuffer fb = ((java.nio.FloatBuffer) o).duplicate();
            float[] a = new float[fb.remaining()];
            fb.get(a);
            return a;
        }
        throw new IllegalStateException("意外的输出类型: " + (o == null ? "null" : o.getClass()));
    }

    /**
     * 把两个声道拼成 [1, 2, SEG] 的 FloatBuffer。
     *
     * <p>注意布局：张量是 {@code (batch, channel, length)}，所以内存里是
     * <b>声道优先</b>（先 ch0 的全部采样，再 ch1 的全部），不是左右交错。
     * 拼成交错会让时域分支拿到完全错乱的输入。
     */
    private static final class FloatBufferPool {
        java.nio.FloatBuffer of(float[] c0, float[] c1) {
            java.nio.FloatBuffer fb = java.nio.FloatBuffer.allocate(c0.length * 2);
            fb.put(c0);
            fb.put(c1);
            fb.rewind();
            return fb;
        }
    }
}
