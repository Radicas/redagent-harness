using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

// Win32 operations for the follower process only. No shell hooks, parent changes or system-wide settings.
public static class RededaWindows {
    [StructLayout(LayoutKind.Sequential)] public struct Rect { public int Left, Top, Right, Bottom; }
    [StructLayout(LayoutKind.Sequential)] struct Monitor { public int Size; public Rect Bounds, Work; public uint Flags; }
    delegate bool WindowVisitor(IntPtr hwnd, IntPtr param);
    [DllImport("user32")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr param);
    [DllImport("user32")] static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr hwnd, StringBuilder text, int length);
    [DllImport("user32")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flag);
    [DllImport("user32")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("user32")] public static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32")] static extern bool GetWindowRect(IntPtr hwnd, out Rect rect);
    [DllImport("user32")] static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
    [DllImport("user32", CharSet=CharSet.Unicode)] static extern bool GetMonitorInfo(IntPtr handle, ref Monitor info);
    [DllImport("user32")] public static extern bool ShowWindowAsync(IntPtr hwnd, int command);
    [DllImport("user32")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int w, int h, uint flags);
    [DllImport("user32")] public static extern bool PostMessage(IntPtr hwnd, uint message, IntPtr wparam, IntPtr lparam);
    [DllImport("user32")] public static extern IntPtr SetThreadDpiAwarenessContext(IntPtr context);
    [DllImport("user32")] static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
    [DllImport("kernel32")] static extern uint GetCurrentThreadId();
    // Transfer only from the selected editor, never from another application or an editor modal.
    public static bool FocusCompanion(IntPtr editor, IntPtr side) {
        if (GetForegroundWindow()!=editor || !IsWindowVisible(side) || IsIconic(editor)) return false;
        if (SetForegroundWindow(side)) return true;
        uint pid; uint active=GetWindowThreadProcessId(editor,out pid), current=GetCurrentThreadId();
        if (GetForegroundWindow()!=editor || !AttachThreadInput(current,active,true)) return false;
        try { return GetForegroundWindow()==editor && SetForegroundWindow(side); }
        finally { AttachThreadInput(current,active,false); }
    }
    public static uint Pid(IntPtr hwnd) { uint id; GetWindowThreadProcessId(hwnd,out id); return id; }
    public static string Title(IntPtr hwnd) { var s=new StringBuilder(32768); GetWindowText(hwnd,s,s.Capacity); return s.ToString(); }
    public static IntPtr[] ForProcesses(uint[] ids, bool edge) {
        var wanted=new HashSet<uint>(ids); var found=new List<IntPtr>();
        EnumWindows((hwnd,unused)=>{
            if(wanted.Contains(Pid(hwnd))) {
                if (!edge) { if(IsWindowVisible(hwnd)) found.Add(hwnd); }
                else {
                    var s=new StringBuilder(128); GetClassName(hwnd,s,s.Capacity);
                    // Chromium can create an empty helper of the same class and can replace its startup HWND.
                    if (s.ToString()=="Chrome_WidgetWin_1" && Title(hwnd).Length!=0 && GetAncestor(hwnd,3)==hwnd) {
                        if(IsWindowVisible(hwnd)) found.Insert(0,hwnd); else found.Add(hwnd);
                    }
                }
            }
            return true;
        },IntPtr.Zero);
        return found.ToArray();
    }
    // Never use enumeration order as an identity: an Edge PID can own a sign-in dialog or a different site.
    public static IntPtr BoundWindow(uint process, string expectedTitle) {
        IntPtr match=IntPtr.Zero;
        foreach(var hwnd in ForProcesses(new uint[]{process},true)) {
            var title=Title(hwnd);
            // Guest mode appends a localized profile suffix to the attested title.
            if(title!=expectedTitle && !(title.StartsWith(expectedTitle+" - [",StringComparison.Ordinal) && title.EndsWith("]",StringComparison.Ordinal))) continue;
            if(match!=IntPtr.Zero) return IntPtr.Zero;
            match=hwnd;
        }
        return match;
    }
    public static Rect[] Geometry(IntPtr hwnd) {
        Rect bounds; var monitor=new Monitor { Size=Marshal.SizeOf(typeof(Monitor)) };
        if(!GetWindowRect(hwnd,out bounds) || !GetMonitorInfo(MonitorFromWindow(hwnd,2),ref monitor)) return null;
        return new Rect[]{bounds,monitor.Work};
    }
}
