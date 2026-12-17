using Microsoft.Web.WebView2.Core;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

internal sealed class EmbeddedView : ApplicationContext
{
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(nint hwnd, out uint pid);
    [DllImport("user32.dll")] static extern bool GetClientRect(nint hwnd, out Rectangle rect);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(nint hwnd);
    [DllImport("iphlpapi.dll")]
    static extern uint GetExtendedTcpTable(nint table, ref int size, bool sort, int family, int kind, int reserved);
    [DllImport("ntdll.dll")]
    static extern int NtQueryInformationProcess(nint process, int kind, out ProcessInfo info, int size, out int returned);

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo { public nint Status, Peb, Affinity, Priority, Pid, Parent; }
    [StructLayout(LayoutKind.Sequential)]
    struct TcpRow { public uint State, Local, Port, Remote, PeerPort, Pid; }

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

    // Check both the listener and the accepted socket before sending any request bytes.
    static bool OwnsConnection(int pid, int peerPort)
    {
        const int ipv4 = 2, ownerPidAll = 5;
        int size = 0;
        if (GetExtendedTcpTable(0, ref size, false, ipv4, ownerPidAll, 0) != 122 || size < 4) return false;
        var table = Marshal.AllocHGlobal(size);
        try
        {
            if (GetExtendedTcpTable(table, ref size, false, ipv4, ownerPidAll, 0) != 0) return false;
            int count = Marshal.ReadInt32(table), stride = Marshal.SizeOf<TcpRow>();
            if (count < 0 || count > (size - 4) / stride) return false;
            bool listening = false, connected = false;
            const uint loopback = 0x0100007f;
            for (int i = 0; i < count; i++)
            {
                var row = Marshal.PtrToStructure<TcpRow>(table + 4 + i * stride);
                if (row.Port != (ushort)IPAddress.HostToNetworkOrder((short)3081)) continue;
                if (row.State == 2)
                {
                    if (row.Local != loopback || row.Pid != pid) return false;
                    listening = true;
                }
                if (row.State == 5 && row.Local == loopback && row.Remote == loopback && row.Pid == pid
                    && row.PeerPort == (ushort)IPAddress.HostToNetworkOrder((short)peerPort)) connected = true;
            }
            return listening && connected;
        }
        finally { Marshal.FreeHGlobal(table); }
    }

    async Task SignIn(CoreWebView2 web)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(15));
        using var input = new StreamReader(Console.OpenStandardInput(), Encoding.ASCII);
        var token = await input.ReadLineAsync(timeout.Token);
        if (token == null || !Regex.IsMatch(token, @"\A[A-Za-z0-9_-]{43}\z")
            || !int.TryParse(await input.ReadLineAsync(timeout.Token), out var pid) || pid <= 0)
            throw new InvalidDataException();
        using var server = Process.GetProcessById(pid);
        if (!Alive() || !string.Equals(server.ProcessName, "node", StringComparison.OrdinalIgnoreCase)
            || NtQueryInformationProcess(server.Handle, 0, out var info, Marshal.SizeOf<ProcessInfo>(), out _) != 0
            || info.Pid != pid || info.Parent != owner) throw new InvalidOperationException();
        var root = new Uri("http://127.0.0.1:3081/");
        using var handler = new SocketsHttpHandler {
            AllowAutoRedirect = false, UseProxy = false,
            ConnectCallback = async (_, cancellation) => {
                var socket = new Socket(AddressFamily.InterNetwork, SocketType.Stream, ProtocolType.Tcp);
                try
                {
                    await socket.ConnectAsync(IPAddress.Loopback, root.Port, cancellation);
                    if (socket.LocalEndPoint is not IPEndPoint local || !OwnsConnection(pid, local.Port) || server.HasExited)
                        throw new InvalidOperationException();
                    return new NetworkStream(socket, ownsSocket: true);
                }
                catch { socket.Dispose(); throw; }
            }
        };
        using var client = new HttpClient(handler);
        using var response = await client.GetAsync(new Uri(root, "?token=" + token), HttpCompletionOption.ResponseHeadersRead, timeout.Token);
        if (response.StatusCode != HttpStatusCode.SeeOther || response.Headers.Location?.OriginalString != "./"
            || !Alive() || server.HasExited) throw new InvalidOperationException();
        var hash = SHA256.HashData(Encoding.ASCII.GetBytes(root.Authority));
        var name = "dsh-auth-" + Convert.ToBase64String(hash).TrimEnd('=').Replace('+', '-').Replace('/', '_');
        var cookie = handler.CookieContainer.GetCookies(root)[name];
        if (cookie == null || !cookie.HttpOnly || cookie.Domain != root.Host || cookie.Path != "/"
            || cookie.Expires.ToUniversalTime() <= DateTime.UtcNow) throw new InvalidDataException();
        var native = web.CookieManager.CreateCookie(name, cookie.Value, root.Host, "/");
        native.IsHttpOnly = true;
        native.IsSecure = cookie.Secure;
        native.SameSite = CoreWebView2CookieSameSiteKind.Strict;
        native.Expires = cookie.Expires.ToUniversalTime();
        web.CookieManager.AddOrUpdateCookie(native);
    }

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
        if (url == "http://127.0.0.1:3081/") await SignIn(web);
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
