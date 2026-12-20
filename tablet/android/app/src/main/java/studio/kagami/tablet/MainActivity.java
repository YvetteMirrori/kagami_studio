package studio.kagami.tablet;

import android.content.pm.ActivityInfo;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.util.Log;
import android.webkit.WebSettings;

import androidx.webkit.Profile;
import androidx.webkit.ProfileStore;
import androidx.webkit.WebViewFeature;

import com.getcapacitor.BridgeActivity;

import java.util.Collections;
import java.util.HashSet;

public class MainActivity extends BridgeActivity {

    private static final String TAG = "KagamiCoop";
    private static final int REQ_NOTIFICATIONS = 4711;
    /** Capacitor 的 androidScheme 是 https，页面来源就是它 */
    private static final String ORIGIN = "https://localhost";

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // registerPlugin 必须发生在 super.onCreate 之前，否则 Bridge 建好后看不到它
        registerPlugin(OnnxBenchPlugin.class);
        registerPlugin(ShellThemePlugin.class);
        registerPlugin(AppIconPlugin.class);
        registerPlugin(LanDiscoveryPlugin.class);
        // 手机连接后是面板控制台，不能沿用平板的 sensorLandscape 锁定。
        // 最小宽度 < 600dp 的设备跟随系统方向/自动旋转；平板仍保持横屏，避免
        // 主机的编排与检查器被强制挤进竖屏。网页侧会按短边自行切换手机面板外壳。
        if (getResources().getConfiguration().smallestScreenWidthDp < 600) {
            setRequestedOrientation(ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED);
        }
        // 在 super.onCreate 之前按上次保存的主题把窗口底色画好：WebView 还没跑起来，
        // 这段窗口期露出来的就是这里的颜色。不设的话浅色用户每次启动先闪一下深色。
        // 注意只能设颜色——DecorView 这会儿还不存在，碰 getInsetsController() 会崩。
        ShellThemePlugin.applySavedColors(this);
        super.onCreate(savedInstanceState);
        // DecorView 建好了，现在才能设系统图标的深浅
        ShellThemePlugin.applySavedIcons(this);
        // alpha 测试版故意打开 WebView 远程调试：release 构建默认是关的，
        // 那样在 PC 上 chrome://inspect 看不到页面，出问题只能靠 App 内的日志。
        // 正式发布前应改成 if (BuildConfig.DEBUG) 或直接删掉这一行。
        android.webkit.WebView.setWebContentsDebuggingEnabled(true);
        requestNotificationPermission();
    }

    /**
     * 前台服务的常驻通知需要 POST_NOTIFICATIONS（Android 13+ 是运行时权限）。
     * 只声明不申请的话，App 的通知重要度会是 NONE，通知根本发不出去——
     * 前台服务虽然还在跑，但用户看不到进度。
     */
    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) return;
        if (checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED) {
            return;
        }
        Log.i(TAG, "requesting POST_NOTIFICATIONS");
        requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, REQ_NOTIFICATIONS);
    }

    /**
     * Capacitor 在 {@code super.load()} 里先 create 出 Bridge（此时 WebView 已挂上
     * 默认的 WebViewClient），再开始加载页面。所以这里在 load 之后：
     * <ol>
     *   <li>把本应用来源加入 WebView 的「跨源隔离白名单」——这是 AndroidX WebKit 1.18
     *       才提供的 {@code Profile#setCrossOriginIsolatedAllowlist}，不加这一步，
     *       光有 COOP/COEP 响应头也拿不到 SharedArrayBuffer；</li>
     *   <li>换上会给本地资源补 COOP/COEP/Document-Isolation-Policy 的 WebViewClient；</li>
     *   <li>清掉首次加载的缓存再重载一次。</li>
     * </ol>
     */
    @Override
    protected void load() {
        super.load();
        if (bridge == null || bridge.getWebView() == null) {
            Log.w(TAG, "bridge or webview is null, skip");
            return;
        }
        enableCrossOriginIsolation();
        bridge.setWebViewClient(new CoopCoepWebViewClient(bridge));
        bridge.getWebView().getSettings().setCacheMode(WebSettings.LOAD_NO_CACHE);
        Log.i(TAG, "webviewclient swapped, reloading with isolation headers");
        bridge.getWebView().reload();
    }

    private void enableCrossOriginIsolation() {
        try {
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.MULTI_PROFILE)) {
                Log.w(TAG, "MULTI_PROFILE unsupported on this WebView");
                return;
            }
            if (!WebViewFeature.isFeatureSupported(WebViewFeature.CROSS_ORIGIN_ISOLATED_ALLOWLIST)) {
                Log.w(TAG, "CROSS_ORIGIN_ISOLATED_ALLOWLIST unsupported on this WebView");
                return;
            }
            ProfileStore store = ProfileStore.getInstance();
            Profile profile = store.getOrCreateProfile(Profile.DEFAULT_PROFILE_NAME);
            profile.setCrossOriginIsolatedAllowlist(new HashSet<>(Collections.singletonList(ORIGIN)));
            Log.i(TAG, "allowlist now = " + profile.getCrossOriginIsolatedAllowlist());
        } catch (Throwable t) {
            Log.w(TAG, "enableCrossOriginIsolation failed", t);
        }
    }
}
