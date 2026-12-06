// 「Kagami Studio.exe」：只负责用自带的 pythonw 运行 app\launcher.py（不弹黑窗口）。
// 由 build.py 用 Windows 自带的 .NET Framework 编译器 csc.exe 编译，不需要装别的东西。
using System;
using System.Diagnostics;
using System.IO;
using System.Windows.Forms;

[assembly: System.Reflection.AssemblyTitle("Kagami Studio")]
[assembly: System.Reflection.AssemblyProduct("Kagami Studio")]

static class Program
{
    [STAThread]
    static void Main()
    {
        string dir = AppDomain.CurrentDomain.BaseDirectory;
        string python = Path.Combine(dir, "runtime", "pythonw.exe");
        string script = Path.Combine(dir, "app", "launcher.py");
        if (!File.Exists(python) || !File.Exists(script))
        {
            MessageBox.Show("程序文件不完整：找不到 runtime\\pythonw.exe 或 app\\launcher.py。\n请重新解压整个文件夹。",
                "Kagami Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return;
        }
        var psi = new ProcessStartInfo(python, "\"" + script + "\"");
        psi.UseShellExecute = false;
        psi.WorkingDirectory = dir;
        Process.Start(psi);
    }
}
