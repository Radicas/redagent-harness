using Microsoft.Web.WebView2.Core;
using System.IO;
using System.Runtime.InteropServices;

internal sealed class EmbeddedView : ApplicationContext
{
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetClientRect(nint hwnd, out Rectangle rect);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint hwnd);

    readonly nint parent;
    readonly uint owner;
    readonly System.Windows.Forms.Timer timer = new() { Interval = 150 };
    CoreWebView2Controller? controller;
    bool starting;

    static bool Allowed(string url) => Uri.TryCreate(url, UriKind.Absolute, out var uri)
        && uri.GetLeftPart(UriPartial.Authority) == "http://127.0.0.1:3081" && uri.UserInfo == "";

    [STAThread]
    static int Main(string[] args)
    {
        var home = args.Length == 3 && args[2] == "home";
        var url = home ? "http://127.0.0.1:3081/" : Environment.GetEnvironmentVariable("REDAGENT_DESIGN_URL") ?? "";
        if ((!home && args.Length != 2) || !nint.TryParse(args[0], out var hwnd) || !uint.TryParse(args[1], out var pid)
            || !Allowed(url) || (!home && !url.StartsWith("http://127.0.0.1:3081/#rededaDesign=", StringComparison.Ordinal))) return 2;
        System.Windows.Forms.Application.SetHighDpiMode(HighDpiMode.PerMonitorV2);
        using var app = new EmbeddedView(hwnd, pid, url);
        System.Windows.Forms.Application.Run(app);
        return Environment.ExitCode;
    }

    EmbeddedView(nint hwnd, uint pid, string url)
    {
        parent = hwnd;
        owner = pid;
        timer.Tick += async (_, _) => {
            try
            {
                if (!Alive()) { ExitThread(); return; }
                if (!starting) { starting = true; await Start(url); }
                if (controller == null || !GetClientRect(parent, out var rect)) return;
                if (controller.Bounds != rect) controller.Bounds = rect;
                var visible = IsWindowVisible(parent);
                if (controller.IsVisible != visible) controller.IsVisible = visible;
            }
            catch (Exception) { Environment.ExitCode = 3; ExitThread(); }
        };
        timer.Start();
    }

    bool Alive() => GetWindowThreadProcessId(parent, out var pid) != 0 && pid == owner;

    async Task Start(string url)
    {
        var data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "RedAgent", "WebView2");
        var env = await CoreWebView2Environment.CreateAsync(null, data);
        if (!Alive()) return;
        controller = await env.CreateCoreWebView2ControllerAsync(parent);
        var web = controller.CoreWebView2;
        web.Settings.AreHostObjectsAllowed = false;
        web.Settings.IsPasswordAutosaveEnabled = false;
        web.NavigationStarting += (_, e) => e.Cancel = !Allowed(e.Uri);
        web.NewWindowRequested += (_, e) => e.Handled = true;
        web.NavigationCompleted += (_, e) => {
            var state = e.HttpStatusCode == 401 ? "login" : e.IsSuccess && e.HttpStatusCode == 200 ? "loaded" : "failed";
            Console.WriteLine(state);
        };
        web.Navigate(url);
    }

    protected override void ExitThreadCore()
    {
        timer.Stop();
        controller?.Close();
        timer.Dispose();
        base.ExitThreadCore();
    }
}
