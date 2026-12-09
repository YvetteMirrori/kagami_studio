import math, struct, wave
sr = 44100
dur = 6.0
n = int(sr * dur)
frames = bytearray()
for i in range(n):
    t = i / sr
    f = 220 * (2 ** (t / 3))          # 6 秒里升两个八度
    v = int(12000 * math.sin(2 * math.pi * f * t))
    frames += struct.pack('<hh', v, v)
with wave.open(r'D:\Code\DSH\kagami_studio\kagami_studio\tablet\test-tone.wav', 'wb') as w:
    w.setnchannels(2); w.setsampwidth(2); w.setframerate(sr)
    w.writeframes(bytes(frames))
print('ok')
