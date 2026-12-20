package studio.kagami.tablet;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.FloatBuffer;
import java.nio.file.Files;
import java.nio.file.Path;

/**
 * 极简 WAV 读写。只支持本项目需要的两种：PCM 16bit 和 IEEE float32，都是立体声。
 *
 * <p>刻意不引第三方库：Android 上多一个依赖就多一份体积和不确定性，而 RIFF 头解析
 * 只有几十行。
 */
public final class WavIo {

    private WavIo() {}

    public static final class Audio {
        public final float[][] ch;   // [声道][采样]，取值范围 [-1, 1]
        public final int sampleRate;

        Audio(float[][] ch, int sampleRate) {
            this.ch = ch;
            this.sampleRate = sampleRate;
        }

        public int length() { return ch[0].length; }
        public int channels() { return ch.length; }
    }

    public static Audio read(Path path) throws IOException {
        byte[] data = Files.readAllBytes(path);
        ByteBuffer buf = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN);
        if (buf.getInt(0) != 0x46464952) throw new IOException("不是 RIFF 文件");    // 'RIFF'
        if (buf.getInt(8) != 0x45564157) throw new IOException("不是 WAVE 文件");    // 'WAVE'

        int pos = 12;
        int format = 0;
        int channels = 0;
        int sampleRate = 0;
        int bitsPerSample = 0;
        int dataOffset = -1;
        int dataLength = 0;

        while (pos + 8 <= data.length) {
            int id = buf.getInt(pos);
            int size = buf.getInt(pos + 4);
            int body = pos + 8;
            if (id == 0x20746d66) {                       // 'fmt '
                format = buf.getShort(body) & 0xFFFF;
                channels = buf.getShort(body + 2) & 0xFFFF;
                sampleRate = buf.getInt(body + 4);
                bitsPerSample = buf.getShort(body + 14) & 0xFFFF;
            } else if (id == 0x61746164) {                // 'data'
                dataOffset = body;
                dataLength = Math.min(size, data.length - body);
                break;
            }
            pos = body + size + (size & 1);
        }
        if (dataOffset < 0) throw new IOException("没有 data 块");

        boolean isFloat = format == 3;
        if (format != 1 && !isFloat) throw new IOException("不支持的格式 " + format);
        int bytesPerSample = bitsPerSample / 8;
        int frames = dataLength / (bytesPerSample * channels);

        float[][] ch = new float[channels][frames];
        for (int i = 0; i < frames; i++) {
            for (int c = 0; c < channels; c++) {
                int off = dataOffset + (i * channels + c) * bytesPerSample;
                float v;
                if (isFloat) {
                    v = buf.getFloat(off);
                } else if (bitsPerSample == 16) {
                    v = buf.getShort(off) / 32768f;
                } else if (bitsPerSample == 24) {
                    int b0 = data[off] & 0xFF, b1 = data[off + 1] & 0xFF, b2 = data[off + 2] & 0xFF;
                    int v24 = (b2 << 16) | (b1 << 8) | b0;
                    if ((v24 & 0x800000) != 0) v24 |= 0xFF000000;
                    v = v24 / 8388608f;
                } else {
                    throw new IOException("不支持的位深 " + bitsPerSample);
                }
                ch[c][i] = v;
            }
        }
        return new Audio(ch, sampleRate);
    }

    /** 写 32 位浮点 WAV（保真，方便和 PC 后端结果比对） */
    public static void writeFloat(Path path, float[][] ch, int sampleRate) throws IOException {
        int channels = ch.length;
        int frames = ch[0].length;
        int dataBytes = frames * channels * 4;
        ByteBuffer buf = ByteBuffer.allocate(44 + dataBytes).order(ByteOrder.LITTLE_ENDIAN);

        buf.putInt(0x46464952);                 // 'RIFF'
        buf.putInt(36 + dataBytes);
        buf.putInt(0x45564157);                 // 'WAVE'
        buf.putInt(0x20746d66);                 // 'fmt '
        buf.putInt(16);
        buf.putShort((short) 3);                // IEEE float
        buf.putShort((short) channels);
        buf.putInt(sampleRate);
        buf.putInt(sampleRate * channels * 4);  // byte rate
        buf.putShort((short) (channels * 4));   // block align
        buf.putShort((short) 32);               // bits per sample
        buf.putInt(0x61746164);                 // 'data'
        buf.putInt(dataBytes);
        for (int i = 0; i < frames; i++)
            for (int c = 0; c < channels; c++)
                buf.putFloat(ch[c][i]);

        Files.write(path, buf.array());
    }
}
