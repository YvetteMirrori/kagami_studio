// 和 Python 的 demucs_onnx.stft_channel / istft_channel 做逐位对照。
//
// **不进 Android 包**，只在本机 / CI 里跑，用来保证两套实现没有悄悄跑偏。
// 编译时直接用 Android 的源码目录，不保留副本（副本一定会漂）：
//
//     javac -d <out> tablet/android/app/src/main/java/studio/kagami/tablet/DemucsDsp.java DspParity.java
//
// 输入输出都是裸的 little-endian float32，Python 侧读写同样的格式。

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.Paths;

import studio.kagami.tablet.DemucsDsp;

public final class DspParity {

    static float[] readF32(Path p) throws IOException {
        byte[] b = Files.readAllBytes(p);
        FloatBuffer fb = ByteBuffer.wrap(b).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer();
        float[] a = new float[fb.remaining()];
        fb.get(a);
        return a;
    }

    static void writeF32(Path p, float[] a) throws IOException {
        ByteBuffer bb = ByteBuffer.allocate(a.length * 4).order(ByteOrder.LITTLE_ENDIAN);
        for (float v : a) {
            bb.putFloat(v);
        }
        Files.write(p, bb.array());
    }

    static double[] toDouble(float[] a) {
        double[] d = new double[a.length];
        for (int i = 0; i < a.length; i++) {
            d[i] = a[i];
        }
        return d;
    }

    public static void main(String[] args) throws Exception {
        Path dir = Paths.get(args.length > 0 ? args[0] : ".");
        long t0 = System.currentTimeMillis();

        // ── 前向 STFT ──
        float[] x = readF32(dir.resolve("input.f32"));
        int[] tk = new int[1];
        float[] mag = DemucsDsp.stftChannel(x, x.length, tk);
        writeF32(dir.resolve("stft_java.f32"), mag);
        Files.write(dir.resolve("stft_T.txt"), Integer.toString(tk[0]).getBytes("UTF-8"));

        // ── 反向 iSTFT ──
        // Python 那边把 Nyquist 置 0，这里也把第 2049 个 bin 清零，比较的才是同一件事。
        int frames = Integer.parseInt(
                Files.readString(dir.resolve("frames.txt")).trim());
        int length = Integer.parseInt(
                Files.readString(dir.resolve("length.txt")).trim());
        int bins = DemucsDsp.FREQ + 1;

        float[] zreSmall = readF32(dir.resolve("zre.f32"));
        float[] zimSmall = readF32(dir.resolve("zim.f32"));
        double[] zre = new double[bins * frames];
        double[] zim = new double[bins * frames];
        for (int f = 0; f < DemucsDsp.FREQ; f++) {
            for (int k = 0; k < frames; k++) {
                zre[f * frames + k] = zreSmall[f * frames + k];
                zim[f * frames + k] = zimSmall[f * frames + k];
            }
        }
        // 第 FREQ 个 bin（Nyquist）保持 0

        float[] y = DemucsDsp.istftChannel(zre, zim, frames, length);
        writeF32(dir.resolve("istft_java.f32"), y);

        System.out.printf("[java] stft T=%d, %d ms%n", tk[0], System.currentTimeMillis() - t0);
    }
}
