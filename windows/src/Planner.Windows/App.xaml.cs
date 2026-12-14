using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows;

namespace Planner.Windows;

public partial class App : Application
{
    private Mutex? _instanceMutex;

    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

    protected override void OnStartup(StartupEventArgs e)
    {
        // 单实例：同一用户同时只允许一个可写实例，避免两个进程各持内存快照互相覆盖。
        // 这不是并发保护的全部：仓库层仍做跨进程互斥 + 版本核对。
        _instanceMutex = new Mutex(true, @"Local\MaolingRixu.Desktop.Instance", out var created);
        if (!created)
        {
            ActivateExisting();
            Shutdown(0);
            return;
        }
        base.OnStartup(e);
    }

    /// <summary>把已在运行的窗口带到前台，然后本进程退出。</summary>
    private static void ActivateExisting()
    {
        var self = Environment.ProcessId;
        foreach (var process in Process.GetProcessesByName("MaolingRixu"))
        {
            if (process.Id == self) continue;
            if (process.MainWindowHandle == IntPtr.Zero) { process.Dispose(); continue; }
            ShowWindow(process.MainWindowHandle, 9);      // SW_RESTORE
            SetForegroundWindow(process.MainWindowHandle);
            process.Dispose();
            return;
        }
    }

    protected override void OnExit(ExitEventArgs e)
    {
        try { _instanceMutex?.ReleaseMutex(); } catch (ApplicationException) { /* 未持有 */ }
        _instanceMutex?.Dispose();
        base.OnExit(e);
    }
}
