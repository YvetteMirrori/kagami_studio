package studio.kagami.tablet;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;
import android.util.Log;

import java.nio.file.Paths;
import java.util.List;

import ai.onnxruntime.OrtEnvironment;
import ai.onnxruntime.OrtSession;

/**
 * 分轨前台服务。
 *
 * <p>为什么必须是前台服务：一首 285 秒的歌要跑 4 分钟左右，普通的后台线程在
 * 内存吃紧时会被 lowmemorykiller 直接干掉（实测 oom_score_adj 为 0 也照杀）。
 * 前台服务把进程的 oom_score_adj 压到 -200 左右，系统基本不会回收，
 * 用户切到别的 App 也能继续跑。
 *
 * <p>进度通过静态字段暴露给 {@link OnnxBenchPlugin} 轮询——这比 Binder 简单，
 * 而且同一进程内没有竞态问题。
 */
public class SeparationService extends Service {

    private static final String TAG = "KagamiSeparate";
    private static final String CHANNEL_ID = "separation";
    private static final int NOTIF_ID = 4711;

    public static final String EXTRA_INPUT = "input";
    public static final String EXTRA_OUTPUT_DIR = "outputDir";
    public static final String EXTRA_MODEL = "model";
    public static final String EXTRA_THREADS = "threads";

    // ── 供插件查询的状态 ──
    public static volatile boolean running;
    /** 插件置 true 表示要中止；分轨线程在下一个分段边界检查 */
    public static volatile boolean cancelRequested;
    /** 本次是被取消的（区别于失败） */
    public static volatile boolean cancelled;
    public static volatile String error;
    public static volatile int done;
    public static volatile int total;
    public static volatile long startedAt;
    /** 成功后是各 stem 的路径，失败时是 null */
    public static volatile List<String> resultPaths;

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) { stopSelf(); return START_NOT_STICKY; }

        final String input = intent.getStringExtra(EXTRA_INPUT);
        final String outDir = intent.getStringExtra(EXTRA_OUTPUT_DIR);
        final String model = intent.getStringExtra(EXTRA_MODEL);
        final int threads = intent.getIntExtra(EXTRA_THREADS, 4);
        if (input == null || outDir == null || model == null) {
            stopSelf();
            return START_NOT_STICKY;
        }

        createChannel();
        Notification n = buildNotification("正在准备…", 0, 0);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIF_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(NOTIF_ID, n);
        }

        running = true;
        cancelled = false;
        error = null;
        resultPaths = null;
        done = 0;
        total = 0;
        startedAt = System.currentTimeMillis();

        new Thread(() -> {
            OrtSession session = null;
            try {
                OrtEnvironment env = OrtEnvironment.getEnvironment();
                OrtSession.SessionOptions opts = new OrtSession.SessionOptions();
                opts.setIntraOpNumThreads(threads);
                opts.setOptimizationLevel(OrtSession.SessionOptions.OptLevel.BASIC_OPT);
                // 平板只有 5.8 GB 内存，实测开着这两项时进程 PSS 会涨到 2.6~3.3 GB，
                // 必然被 lowmemorykiller 干掉。关掉后峰值大幅下降，代价是每次推理
                // 重新分配中间缓冲区（稍慢一点，但活下来才谈得上快）。
                opts.setCPUArenaAllocator(false);
                opts.setMemoryPatternOptimization(false);
                session = env.createSession(model, opts);

                WavIo.Audio audio = WavIo.read(Paths.get(input));
                List<String> paths = Separator.separate(env, session, audio, Paths.get(outDir), threads,
                        (d, t, sec) -> {
                            // 分段边界是安全的取消点：此时 .partial 里的中间结果会在
                            // Separator 的 finally 里被整体删掉，不会留下半截文件
                            if (cancelRequested) throw new Separator.Cancelled();
                            done = d;
                            total = t;
                            updateNotification(String.format("正在分离：第 %d / %d 段", d, t), d, t);
                        });

                resultPaths = paths;
                running = false;
                notify("分轨完成", String.format("共 %d 段", Math.max(total, 1)));
            } catch (Separator.Cancelled ce) {
                cancelled = true;
                error = null;
                running = false;
                notify("分轨已取消", "未写入任何文件");
            } catch (Throwable e) {
                Log.w(TAG, "separation failed", e);
                error = String.valueOf(e);
                running = false;
                notify("分轨失败", String.valueOf(e));
            } finally {
                if (session != null) try { session.close(); } catch (Exception ignored) { }
                stopForeground(Service.STOP_FOREGROUND_DETACH);
                stopSelf();
            }
        }, "separate-worker").start();

        return START_NOT_STICKY;
    }

    // ───────────── 通知 ─────────────

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID, "分轨", NotificationManager.IMPORTANCE_LOW);
        ch.setDescription("端侧分轨进度");
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification buildNotification(String text, int d, int t) {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M
                ? PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
                : PendingIntent.FLAG_UPDATE_CURRENT;
        PendingIntent pi = PendingIntent.getActivity(this, 0, open, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        b.setContentTitle("Kagami Studio 分轨")
                .setContentText(text)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setOngoing(true)
                .setContentIntent(pi);
        if (t > 0) b.setProgress(t, d, false);
        return b.build();
    }

    private void updateNotification(String text, int d, int t) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm != null) nm.notify(NOTIF_ID, buildNotification(text, d, t));
    }

    /** 跑完/失败后换成不带进度的通知，用户可以划掉 */
    private void notify(String title, String text) {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        Notification.Builder b = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        b.setContentTitle(title)
                .setContentText(text)
                .setSmallIcon(android.R.drawable.stat_sys_download_done)
                .setOngoing(false)
                .setAutoCancel(true);
        nm.notify(NOTIF_ID + 1, b.build());
    }

    private static String stringsToJson(List<String> items) {
        StringBuilder sb = new StringBuilder("[");
        for (int i = 0; i < items.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append('"').append(items.get(i).replace("\\", "\\\\").replace("\"", "\\\"")).append('"');
        }
        return sb.append(']').toString();
    }
}
