package studio.kagami.tablet;

/**
 * htdemucs 的 STFT / iSTFT 复刻。
 *
 * <p>要和 demucs 的 {@code demucs.spec.spectro/ispectro} 逐位对齐，关键在于：
 * <ul>
 *   <li>torch.stft 用 {@code normalized=True}（整体乘 1/√n_fft）、{@code center=True}
 *       （两端各反射补 n_fft/2）、hann 窗（periodic）</li>
 *   <li>demucs 在算幅度谱前还会 {@code pad1d} 补 {@code hop/2*3 = 1536} 的反射边界</li>
 *   <li>取谱时先砍掉最后一个频点（Nyquist），再取第 2..(2+le) 帧</li>
 * </ul>
 *
 * <p>这个类是纯 Java（无 Android 依赖），方便先在 PC 上用参考数据校正。
 */
public final class DemucsDsp {

    public static final int NFFT = 4096;
    public static final int HOP = 1024;
    /** 丢掉 Nyquist 之后的频点数：4096/2 + 1 - 1 = 2048 */
    public static final int FREQ = NFFT / 2;
    /** demucs 在 STFT 之前自己补的反射边界 */
    public static final int PAD = HOP / 2 * 3;

    private static final double[] WINDOW = hann(NFFT);

    private DemucsDsp() {}

    // ───────────────────────── 基础构件 ─────────────────────────

    /** periodic hann，等价于 torch.hann_window(n) */
    public static double[] hann(int n) {
        double[] w = new double[n];
        for (int i = 0; i < n; i++) {
            w[i] = 0.5 * (1.0 - Math.cos(2.0 * Math.PI * i / n));
        }
        return w;
    }

    /** 反射填充，等价于 torch.nn.functional.pad(mode='reflect') */
    public static float[] reflectPad(float[] x, int left, int right) {
        int n = x.length;
        float[] y = new float[left + n + right];
        for (int i = 0; i < left; i++) {
            y[i] = x[left - i];
        }
        System.arraycopy(x, 0, y, left, n);
        for (int i = 0; i < right; i++) {
            y[left + n + i] = x[n - 2 - i];
        }
        return y;
    }

    /** 原地复数 FFT（radix-2，长度必须是 2 的幂） */
    public static void fft(double[] re, double[] im, boolean inverse) {
        int n = re.length;
        for (int i = 1, j = 0; i < n; i++) {
            int bit = n >> 1;
            for (; (j & bit) != 0; bit >>= 1) j ^= bit;
            j ^= bit;
            if (i < j) {
                double t = re[i]; re[i] = re[j]; re[j] = t;
                t = im[i]; im[i] = im[j]; im[j] = t;
            }
        }
        for (int len = 2; len <= n; len <<= 1) {
            double ang = 2.0 * Math.PI / len * (inverse ? 1.0 : -1.0);
            double wr = Math.cos(ang), wi = Math.sin(ang);
            int half = len >> 1;
            for (int i = 0; i < n; i += len) {
                double cr = 1.0, ci = 0.0;
                for (int k = 0; k < half; k++) {
                    int a = i + k, b = i + k + half;
                    double br = re[b], bi = im[b];
                    double xr = br * cr - bi * ci;
                    double xi = br * ci + bi * cr;
                    re[b] = re[a] - xr;
                    im[b] = im[a] - xi;
                    re[a] += xr;
                    im[a] += xi;
                    double ncr = cr * wr - ci * wi;
                    ci = cr * wi + ci * wr;
                    cr = ncr;
                }
            }
        }
        if (inverse) {
            for (int i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
        }
    }

    // ───────────────────────── 前向：音频 → mag ─────────────────────────

    /**
     * 复刻 export_onnx.py 的 stft_mag（单声道）。
     *
     * @return 展平的 [FREQ][T] 的「实部/虚部交错」结果，长度 2*FREQ*T
     *         （输出里 real 放在 0..FREQ*T-1，imag 放在 FREQ*T..2*FREQ*T-1）
     */
    public static float[] stftChannel(float[] x, int len, int[] outT) {
        int le = (int) Math.ceil(len / (double) HOP);
        int right = PAD + le * HOP - len;

        float[] padded = reflectPad(x, PAD, right);
        // center=True：两端再各补 n_fft/2，沿用 reflect（torch.stft 的 pad_mode）
        int half = NFFT / 2;
        float[] centered = reflectPad(padded, half, half);

        int frames = 1 + (padded.length / HOP);   // torch.stft(center=True) 的帧数
        int usable = frames - 1;                  // 砍掉最后一帧之前先砍频点，这里帧数不变
        // 实际取帧 2 .. 2+le-1
        int t = Math.min(le, usable - 2);
        outT[0] = t;

        float[] mag = new float[2 * FREQ * t];
        double[] re = new double[NFFT];
        double[] im = new double[NFFT];
        double norm = 1.0 / Math.sqrt(NFFT);

        for (int k = 0; k < t; k++) {
            int start = (k + 2) * HOP;
            for (int i = 0; i < NFFT; i++) {
                re[i] = centered[start + i] * WINDOW[i];
                im[i] = 0.0;
            }
            fft(re, im, false);
            for (int f = 0; f < FREQ; f++) {     // 丢掉最后一个（Nyquist）
                mag[f * t + k] = (float) (re[f] * norm);
                mag[FREQ * t + f * t + k] = (float) (im[f] * norm);
            }
        }
        return mag;
    }

    // ───────────────────────── 反向：谱 → 音频 ─────────────────────────

    /**
     * 复刻 export_onnx.py 的 ispec（单声道）。
     *
     * @param zRe 长度 2049*340 的实部（按 [freq][frame] 排列）
     * @param zIm 同长度的虚部
     * @param length 期望输出样本数
     */
    public static float[] istftChannel(double[] zRe, double[] zIm, int frames, int length) {
        int half = NFFT / 2;
        int total = (frames - 1) * HOP + NFFT;
        double[] acc = new double[total];
        double[] env = new double[total];

        double[] re = new double[NFFT];
        double[] im = new double[NFFT];
        double norm = Math.sqrt(NFFT);   // normalized=True 的反向缩放

        for (int k = 0; k < frames; k++) {
            for (int f = 0; f < NFFT; f++) {
                int bin = f <= NFFT / 2 ? f : NFFT - f;   // 用 Hermitian 对称补齐
                re[f] = zRe[bin * frames + k];
                im[f] = f <= NFFT / 2 ? zIm[bin * frames + k] : -zIm[bin * frames + k];
            }
            fft(re, im, true);
            int off = k * HOP;
            for (int i = 0; i < NFFT; i++) {
                double w = WINDOW[i];
                acc[off + i] += re[i] * w * norm;
                env[off + i] += w * w;
            }
        }

        // 除掉窗平方包络
        for (int i = 0; i < total; i++) {
            if (env[i] > 1e-11) acc[i] /= env[i];
        }

        // center=True：两端各去掉 n_fft/2
        float[] out = new float[length];
        int le = 1024 * (int) Math.ceil(length / (double) HOP) + 2 * PAD;
        for (int i = 0; i < length; i++) {
            int src = half + PAD + i;
            out[i] = src < total ? (float) acc[src] : 0f;
        }
        return out;
    }
}
