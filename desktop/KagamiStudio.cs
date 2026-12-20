// 「Kagami Studio.exe」：用自带的 pythonw 运行 app\launcher.py（不弹黑窗口）。
// 启动 Python 之前顺便完成自动更新（见 updater.py）：
//   app.new\.ready 在 → 把 app 改名成 app.old，app.new 改名成 app，标上 app\.pending
//   app\.pending 还在（上次换上的新版本没能启动起来）且有 app.old → 换回旧版
//   刚换上新版本时等一会儿：Python 没确认启动成功（没删 .pending）就退出了 → 马上换回旧版再开
// 由 build.py 用 Windows 自带的 .NET Framework 编译器 csc.exe 编译，不需要装别的东西。
using System;
using System.Diagnostics;
using System.IO;
using System.Threading;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Kagami Studio")]
[assembly: System.Reflection.AssemblyProduct("Kagami Studio")]

static class Program
{
    const string Title = "Kagami Studio";

    [STAThread]
    static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string app = Path.Combine(dir, "app");
        string neu = Path.Combine(dir, "app.new");
        string old = Path.Combine(dir, "app.old");
        string pending = Path.Combine(app, ".pending");
        bool swapped = false;

        try
        {
            if (File.Exists(pending) && Directory.Exists(old))
            {
                RollBack(dir);
            }
            else if (File.Exists(Path.Combine(neu, ".ready")))
            {
                // 刚点了「现在重启」：旧进程可能还没完全退出，等它一会儿
                Retry(() => { Delete(old); Directory.Move(app, old); });
                try
                {
                    Retry(() => Directory.Move(neu, app));
                }
                catch
                {
                    Directory.Move(old, app);
                    throw;
                }
                File.Delete(Path.Combine(app, ".ready"));
                File.WriteAllText(pending, "");
                swapped = true;
            }
        }
        catch (Exception e)
        {
            MessageBox.Show("更新没装上（这次还用旧版本）：" + e.Message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }

        Process p = Launch(dir);
        if (p == null || !swapped) return;

        // 新版本启动成功会删掉 app\.pending；没删就退出了，说明新版本坏了
        var sw = Stopwatch.StartNew();
        while (!p.HasExited && File.Exists(pending) && sw.Elapsed.TotalSeconds < 120) Thread.Sleep(300);
        if (p.HasExited && File.Exists(pending) && Directory.Exists(old))
        {
            try
            {
                RollBack(dir);
            }
            catch (Exception e)
            {
                MessageBox.Show("新版本没能正常启动，换回旧版本也失败了：" + e.Message + "\n请重新下载完整包。",
                    Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            Launch(dir);
        }
    }

    static Process Launch(string dir)
    {
        string python = Path.Combine(dir, "runtime", "pythonw.exe");
        string script = Path.Combine(dir, "app", "launcher.py");
        string models = Path.Combine(dir, "runtime", "models");

        // 这个文件夹必须整体保留：exe 只是壳，真正干活的是 app\ 和 runtime\。
        // 用户最容易犯的错是「只把 exe 拷到桌面」，那样 python 都找不到。
        if (!File.Exists(python) || !File.Exists(script))
        {
            MessageBox.Show(
                "程序文件不完整：找不到 runtime\\pythonw.exe 或 app\\launcher.py。\n\n" +
                "这个文件夹要整体保留，不能只把「Kagami Studio.exe」单独拷出来。\n" +
                "请重新解压整个文件夹，再双击里面的 exe。\n\n" +
                "当前位置：" + dir,
                Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return null;
        }

        // 模型单独检查：它们现在在 runtime\models\ 下（和依赖一起，不参与增量更新）。
        // 缺了文件的话程序能启动，但每次分析都失败，报错还藏在日志里 —— 不如这里直接拦住。
        string[] need = {
            "htdemucs6s_trunk.onnx", "htdemucs_trunk.onnx",
            "htdemucs_ft_trunk0.onnx", "htdemucs_ft_trunk1.onnx",
            "htdemucs_ft_trunk2.onnx", "htdemucs_ft_trunk3.onnx",
            "beat_final0.onnx", "crepe_full.onnx", "crepe_tiny.onnx", "btc_chords.onnx",
        };
        var missing = new System.Collections.Generic.List<string>();
        foreach (string name in need)
            if (!File.Exists(Path.Combine(models, name))) missing.Add(name);
        if (missing.Count > 0)
        {
            MessageBox.Show(
                "模型文件缺失，没法分析和分轨。\n\n" +
                "缺少（" + missing.Count + " 个）：\n  " + string.Join("\n  ", missing) + "\n\n" +
                "应该在 runtime\\models\\ 下面。请重新解压完整包（不要用增量更新包装首次安装）。",
                Title, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return null;
        }

        var psi = new ProcessStartInfo(python, "\"" + script + "\"");
        psi.UseShellExecute = false;
        psi.WorkingDirectory = dir;
        return Process.Start(psi);
    }

    /// 新版本坏了：app → app.bad，app.old → app（app.bad 等下次正常启动时删掉）
    static void RollBack(string dir)
    {
        string app = Path.Combine(dir, "app");
        string bad = Path.Combine(dir, "app.bad");
        Retry(() => { Delete(bad); Directory.Move(app, bad); });
        Retry(() => Directory.Move(Path.Combine(dir, "app.old"), app));
        MessageBox.Show("新版本没能正常启动，已经换回旧版本。", Title, MessageBoxButtons.OK, MessageBoxIcon.Warning);
    }

    static void Delete(string path)
    {
        if (Directory.Exists(path)) Directory.Delete(path, true);
    }

    /// 文件夹还被占着（旧进程没退出）时最多等 15 秒
    static void Retry(Action action)
    {
        for (int i = 0; ; i++)
        {
            try { action(); return; }
            catch (IOException) { if (i >= 30) throw; }
            catch (UnauthorizedAccessException) { if (i >= 30) throw; }
            Thread.Sleep(500);
        }
    }
}
