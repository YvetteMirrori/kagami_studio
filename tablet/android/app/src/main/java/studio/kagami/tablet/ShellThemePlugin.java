package studio.kagami.tablet;

import android.app.Activity;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.os.Build;
import android.view.View;
import android.view.Window;
import android.view.WindowInsetsController;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 让 Android 的系统栏跟着 App 内的明暗主题走。
 *
 * <p>为什么需要：styles.xml 里把 windowBackground / statusBarColor / navigationBarColor
 * 写死成了深灰 #1F2024，而且 windowLightStatusBar=false。App 内的「个性化 → 主题」
 * 只改 WebView 里的 CSS 变量，改不到这一层——结果就是浅色界面上下各挂一条黑边。
 *
 * <p>Capacitor 的 adjustMarginsForEdgeToEdge=force 会把 WebView 内缩一圈，
 * 那两条露出来的就是 windowBackground，所以这里三样都要设：
 * 窗口底色、状态栏色、导航栏色，外加系统图标要浅色还是深色。
 *
 * <p>主题还会写进 SharedPreferences：冷启动时 WebView 还没跑起来，
 * {@link #applySaved} 在 MainActivity.onCreate 里先按上次的选择把窗口画好，
 * 否则浅色用户每次启动都会先闪一下深色底。
 */
@CapacitorPlugin(name = "ShellTheme")
public class ShellThemePlugin extends Plugin {

    private static final String PREFS = "kagami_shell";
    private static final String KEY_THEME = "theme";

    /** 深色主题：和 index.css 的 --bg0 一致 */
    private static final int DARK_BG = Color.parseColor("#17181B");
    /** 浅色主题：和 index.css 浅色的 --bg0 一致 */
    private static final int LIGHT_BG = Color.parseColor("#EEF0F3");

    private static boolean isLight(String theme) {
        return "light".equals(theme);
    }

    private static boolean readSaved(Context ctx) {
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            return isLight(p.getString(KEY_THEME, "dark"));
        } catch (Exception e) {
            return false;
        }
    }

    private static void save(Context ctx, String theme) {
        try {
            SharedPreferences p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            p.edit().putString(KEY_THEME, theme).apply();
        } catch (Exception e) {
            // 写不进去就下次启动闪一下，不影响使用
        }
    }

    /**
     * 只设窗口/状态栏/导航栏的底色，不碰 DecorView。
     *
     * <p>可以在 {@code super.onCreate} 之前调用——那时 DecorView 还没建，
     * 碰它一定空指针。颜色这几个 setter 只改窗口属性，是安全的。
     */
    static void applyBarColors(Activity activity, boolean light) {
        Window w = activity.getWindow();
        if (w == null) return;
        final int color = light ? LIGHT_BG : DARK_BG;
        w.setBackgroundDrawable(new ColorDrawable(color));
        // Android 15 (API 35) 起强制 edge-to-edge，这两个在 35+ 上会被忽略，
        // 但低版本还能用，而且设了不亏。
        w.setStatusBarColor(color);
        w.setNavigationBarColor(color);
    }

    /**
     * 设系统图标的深浅。必须有 DecorView，也就是要在 {@code super.onCreate} 之后调。
     *
     * <p>包一层 try/catch：部分 ROM 在窗口还没 attach 时 getWindowInsetsController()
     * 会抛 NPE，那种情况下静默跳过即可（WebView 起来后还会再调一次）。
     */
    static void applyIconAppearance(Activity activity, boolean light) {
        Window w = activity.getWindow();
        if (w == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                WindowInsetsController c = w.getInsetsController();
                if (c != null) {
                    int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                            | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    c.setSystemBarsAppearance(light ? mask : 0, mask);
                }
            } else {
                // API 24–29 的老办法
                View decor = w.getDecorView();
                int flags = decor.getSystemUiVisibility();
                if (light) {
                    flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                } else {
                    flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        flags &= ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                    }
                }
                decor.setSystemUiVisibility(flags);
            }
        } catch (Exception e) {
            // DecorView 还没建好，等下次再设
        }
    }

    /** 启动时按上次保存的主题先画窗口底色。super.onCreate 之前调。 */
    public static void applySavedColors(Activity activity) {
        if (activity == null) return;
        applyBarColors(activity, readSaved(activity));
    }

    /** 启动时按上次保存的主题设系统图标。super.onCreate 之后调。 */
    public static void applySavedIcons(Activity activity) {
        if (activity == null) return;
        applyIconAppearance(activity, readSaved(activity));
    }

    @PluginMethod
    public void apply(PluginCall call) {
        String theme = call.getString("theme", "dark");
        boolean light = isLight(theme);

        save(getContext(), theme);
        getActivity().runOnUiThread(() -> {
            applyBarColors(getActivity(), light);
            applyIconAppearance(getActivity(), light);
        });

        JSObject ret = new JSObject();
        ret.put("theme", theme);
        ret.put("color", String.format("#%06X", 0xFFFFFF & (light ? LIGHT_BG : DARK_BG)));
        call.resolve(ret);
    }
}
