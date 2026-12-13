package studio.kagami.tablet;

import android.content.ComponentName;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * 切换桌面（启动器）图标。
 *
 * <p>原理：AndroidManifest 里注册了两个 {@code activity-alias}，都指向 MainActivity，
 * 各带一个图标 —— {@code .MainIconCrab}（小螃蟹）和 {@code .MainIconK}（K 标）。
 * 任意时刻只有一个 enabled，桌面上看到的就是它。切换靠
 * {@link PackageManager#setComponentEnabledSetting}。
 *
 * <p>几个必须注意的地方：
 * <ul>
 *   <li><b>先开新的再关旧的</b>：反过来会有一瞬间两个 alias 都关着，
 *       桌面图标直接消失，部分启动器会顺手把用户摆好的位置也清掉。</li>
 *   <li><b>用 DONT_KILL_APP</b>：否则切图标会把刚切完的进程杀掉，
 *       用户看到的就是「点了图标，App 自己退了」。</li>
 * </ul>
 *
 * <p><b>已知现象（小米 / 红米平板，实测确认，不改）：</b>
 * 禁用当前任务正在使用的那个 alias，系统会认为任务失效并直接销毁它，
 * 前台回到桌面，新图标落在工作区的空格里。用户点一下图标重新打开即可。
 *
 * <p>三种补救都试过、都无效，所以代码里没有再折腾：
 * <ol>
 *   <li>切完立即 startActivity 拉回前台 —— MIUI 是在 setComponentEnabledSetting
 *       返回之后才切桌面，会被它盖掉；</li>
 *   <li>延迟 600ms 再拉 —— 同上，那时任务已经被销毁；</li>
 *   <li>用新别名 CLEAR_TOP 重新拉起 —— 任务已销毁，且 Android 10+ 禁止后台启动 Activity。</li>
 * </ol>
 * 图标切换是「设置一次、长期有效」的动作，这个代价可以接受。
 *
 * <p>图标资源见 res/mipmap-*&#47;ic_launcher_crab*.png，由 tablet/make_crab_icons.py 生成。
 */
@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {

    private static final String TAG = "KagamiAppIcon";
    private static final String PREFS = "kagami_shell";
    private static final String KEY_ICON = "appIcon";

    private static final String ALIAS_CRAB = ".MainIconCrab";
    private static final String ALIAS_K = ".MainIconK";

    /**
     * 切换桌面图标。前端（theme.ts 的 setAppIcon）会调。
     *
     * <p>参数：{@code style} = "crab" | "k"
     */
    @PluginMethod
    public void apply(PluginCall call) {
        String style = call.getString("style", "crab");
        boolean crab = !"k".equals(style);
        try {
            applyStyle(crab);
            save(crab);

            JSObject ret = new JSObject();
            ret.put("style", crab ? "crab" : "k");
            call.resolve(ret);
        } catch (Throwable t) {
            Log.w(TAG, "apply failed style=" + style, t);
            call.reject("切换桌面图标失败：" + t.getMessage());
        }
    }

    /** 读当前应该用哪个（冷启动时前端用它对一下，避免显示和桌面不一致）。 */
    @PluginMethod
    public void current(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("style", isCrabEnabled() ? "crab" : "k");
        call.resolve(ret);
    }

    /**
     * 把 App 拉回前台。
     *
     * <p>实测：MIUI / HyperOS 的启动器一旦发现 LAUNCHER 组件变了，会主动把桌面切到前台，
     * 用户点一下图标，界面就「消失」了（App 进程还在，只是被盖住）。
     * 这里切完立刻把自己的任务提到前台，用户看到的就是原地换了个图标。
     *
     * <p>REORDER_TO_FRONT 而不是新建：不要多开一个 MainActivity。
     * 失败就算了，最多是用户需要自己切回来。
     */

    private void applyStyle(boolean crab) {
        // 先打开目标，再关掉另一个
        setEnabled(crab ? ALIAS_CRAB : ALIAS_K, true);
        setEnabled(crab ? ALIAS_K : ALIAS_CRAB, false);
    }

    private void setEnabled(String alias, boolean on) {
        ComponentName cn = new ComponentName(getContext(), getContext().getPackageName() + alias);
        int state = on
                ? PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                : PackageManager.COMPONENT_ENABLED_STATE_DISABLED;
        getContext()
                .getPackageManager()
                .setComponentEnabledSetting(cn, state, PackageManager.DONT_KILL_APP);
        Log.i(TAG, "alias " + alias + " -> " + (on ? "enabled" : "disabled"));
    }

    private boolean isCrabEnabled() {
        try {
            ComponentName cn = new ComponentName(getContext(), getContext().getPackageName() + ALIAS_CRAB);
            int st = getContext().getPackageManager().getComponentEnabledSetting(cn);
            if (st == PackageManager.COMPONENT_ENABLED_STATE_ENABLED) return true;
            if (st == PackageManager.COMPONENT_ENABLED_STATE_DISABLED) return false;
            // DEFAULT：看清单里的初始值，MainIconCrab 是 enabled=true
            return true;
        } catch (Throwable t) {
            return true;
        }
    }

    private void save(boolean crab) {
        try {
            SharedPreferences sp = getContext().getSharedPreferences(PREFS, 0);
            sp.edit().putString(KEY_ICON, crab ? "crab" : "k").apply();
        } catch (Throwable t) {
            // 只是备忘，写不进去无所谓
        }
    }
}
