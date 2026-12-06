// pixleswallpapers: animated pixel-art wallpapers (web/*.js scenes) behind the
// desktop icons on every monitor, plus an app window to pick a scene per monitor.
//
// How it works:
//  * A tiny HTTP server on 127.0.0.1 serves web/ and a small API:
//      GET /api/events  (server-sent events: the full state on every change)
//      POST /api/set    (JSON: {monitor, scene} | {fps} | {auto} | {startup} | {paused} | {fx} | {quit})
//      SSE "a" events   music levels "bass,mid,high,beats" from AudioMeter
//  * A private-profile Edge app window shows wall.html, is re-parented into the
//    desktop WorkerW and stretched over the whole virtual screen; the page draws
//    one canvas per monitor.
//  * A monitor hidden by a maximized / fullscreen window is marked "covered" and
//    its canvas stops drawing (no flicker, almost no CPU).
//  * The app window (app.html) is a second Edge app window in the same browser.
// Build: build.ps1 (csc.exe from .NET Framework 4).
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Management;
using System.Net;
using System.Net.Sockets;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

static class Program
{
    public const string Name = "pixleswallpapers";
    public const string OpenEventName = "pixleswallpapers.OpenApp";

    [STAThread]
    static void Main(string[] args)
    {
        bool startup = Array.IndexOf(args, "--startup") >= 0;
        bool created;
        Mutex mutex = new Mutex(true, "pixleswallpapers.SingleInstance", out created);
        if (!created)
        {
            // Already running: ask that copy to show its window.
            try { EventWaitHandle.OpenExisting(OpenEventName).Set(); } catch { }
            return;
        }
        try { if (!Native.SetProcessDpiAwarenessContext(new IntPtr(-4))) Native.SetProcessDPIAware(); }
        catch { try { Native.SetProcessDPIAware(); } catch { } }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new WallpaperApp(!startup));
        GC.KeepAlive(mutex);
    }
}

class Mon
{
    public string Id;
    public int Index;
    public bool Primary;
    public Rectangle B;
    public string Scene;
    public bool Covered;
    public IntPtr HMon;
}

class WallpaperApp : ApplicationContext
{
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string RunName = Program.Name;
    const string WallTitle = "PXW-WALL";
    const string AppTitle = Program.Name;
    static readonly string[] Scenes = { "lake", "snow", "tokyo", "rooftop" };
    const int AutoSwitchMinutes = 60;

    readonly string baseDir, webDir, dataDir, profileDir, appProfileDir, iniPath, edgePath;
    readonly SynchronizationContext ui;
    readonly JavaScriptSerializer json = new JavaScriptSerializer();
    TinyServer server;

    // settings
    readonly Dictionary<string, string> sceneByMon = new Dictionary<string, string>();
    string defaultScene = "lake";
    bool paused, autoSwitch;
    int fps = 60;
    int fx = 1;           // music effects: 0 off, 1 normal, 2 strong
    readonly AudioMeter meter = new AudioMeter();
    DateTime lastSwitch = DateTime.Now;

    // runtime
    List<Mon> mons = new List<Mon>();
    Rectangle virt;
    string screensKey = "";
    Process edge, appProc;
    IntPtr wallWnd = IntPtr.Zero, workerW = IntPtr.Zero, appWnd = IntPtr.Zero;
    DateTime launchedAt = DateTime.MinValue;
    int failures;
    bool appWanted, appLaunched, quitting;
    DateTime appLaunchedAt;
    int tickNo;
    // Test switch: PXW_NOCOVER=1 keeps every monitor drawing even under maximized windows.
    readonly bool noCover = Environment.GetEnvironmentVariable("PXW_NOCOVER") == "1";

    NotifyIcon tray;
    ToolStripMenuItem miPause;
    System.Windows.Forms.Timer tick;
    EventWaitHandle openEvent;

    public WallpaperApp(bool openApp)
    {
        ui = new WindowsFormsSynchronizationContext();
        SynchronizationContext.SetSynchronizationContext(ui);
        baseDir = AppDomain.CurrentDomain.BaseDirectory;
        webDir = Path.Combine(baseDir, "web");
        dataDir = Path.Combine(baseDir, "data");
        profileDir = Path.Combine(dataDir, "edge-profile");
        appProfileDir = Path.Combine(dataDir, "edge-app");
        iniPath = Path.Combine(dataDir, "settings.ini");
        Directory.CreateDirectory(dataDir);
        edgePath = FindEdge();
        LoadSettings();
        RefreshMonitors(true);
        BuildTray();

        if (edgePath == null)
        {
            MessageBox.Show("مش لاقي متصفح Microsoft Edge على الجهاز، والبرنامج محتاجه عشان يرسم الخلفية.",
                Program.Name, MessageBoxButtons.OK, MessageBoxIcon.Error,
                MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
            Quit();
            return;
        }

        // Old Edge windows of ours (e.g. after a crash) go first: they would hold the port.
        KillProfileLeftovers(profileDir);
        KillProfileLeftovers(appProfileDir);
        server = new TinyServer(webDir, ui, StateJson, OnSet);
        server.Start();
        meter.OnLevels = delegate (string lv) { server.SendEvent("a", lv); };
        UpdateMeter();

        openEvent = new EventWaitHandle(false, EventResetMode.AutoReset, Program.OpenEventName);
        Thread waiter = new Thread(delegate ()
        {
            while (true)
            {
                try { openEvent.WaitOne(); } catch { return; }
                ui.Post(delegate { OpenApp(); }, null);
            }
        });
        waiter.IsBackground = true;
        waiter.Start();

        tick = new System.Windows.Forms.Timer();
        tick.Interval = 250;
        tick.Tick += OnTick;
        tick.Start();

        SystemEvents.DisplaySettingsChanged += delegate { ui.Post(delegate { RefreshMonitors(true); }, null); };
        SystemEvents.SessionEnding += delegate { Quit(); };

        LaunchWall();
        if (openApp) appWanted = true;
    }

    // ================= state =================

    string StateJson()
    {
        List<object> ms = new List<object>();
        foreach (Mon m in mons)
        {
            Dictionary<string, object> d = new Dictionary<string, object>();
            d["id"] = m.Id; d["index"] = m.Index; d["primary"] = m.Primary;
            d["x"] = m.B.X - virt.X; d["y"] = m.B.Y - virt.Y; d["w"] = m.B.Width; d["h"] = m.B.Height;
            d["scene"] = m.Scene; d["covered"] = m.Covered;
            ms.Add(d);
        }
        Dictionary<string, object> s = new Dictionary<string, object>();
        s["monitors"] = ms;
        s["scenes"] = Scenes;
        s["paused"] = paused;
        s["fps"] = fps;
        s["auto"] = autoSwitch;
        s["startup"] = IsStartup();
        s["fx"] = fx;
        return json.Serialize(s);
    }

    void Push() { if (server != null) server.Broadcast(StateJson()); }

    void OnSet(Dictionary<string, object> q)
    {
        object v;
        if (q.TryGetValue("scene", out v) && q.ContainsKey("monitor"))
        {
            string scene = Convert.ToString(v), mon = Convert.ToString(q["monitor"]);
            if (Array.IndexOf(Scenes, scene) >= 0)
            {
                foreach (Mon m in mons)
                    if (mon == "all" || m.Id == mon) { m.Scene = scene; sceneByMon[m.Id] = scene; }
                if (mon == "all") defaultScene = scene;
                lastSwitch = DateTime.Now;
                if (paused) SetPaused(false);
            }
        }
        if (q.TryGetValue("fps", out v)) { int f = Convert.ToInt32(v); fps = f >= 50 ? 60 : 30; }
        if (q.TryGetValue("auto", out v)) { autoSwitch = Convert.ToBoolean(v); lastSwitch = DateTime.Now; }
        if (q.TryGetValue("startup", out v)) SetStartup(Convert.ToBoolean(v));
        if (q.TryGetValue("paused", out v)) SetPaused(Convert.ToBoolean(v));
        if (q.TryGetValue("fx", out v)) { fx = Math.Max(0, Math.Min(2, Convert.ToInt32(v))); UpdateMeter(); }
        SaveSettings();
        Push();
        if (q.ContainsKey("quit")) ui.Post(delegate { Quit(); }, null);
    }

    void RefreshMonitors(bool force)
    {
        Screen[] all = Screen.AllScreens;
        StringBuilder key = new StringBuilder();
        foreach (Screen s in all) key.Append(s.DeviceName).Append(s.Bounds).Append(s.Primary).Append(';');
        if (!force && key.ToString() == screensKey) return;
        screensKey = key.ToString();

        List<Screen> ordered = new List<Screen>(all);
        ordered.Sort(delegate (Screen a, Screen b)
        {
            if (a.Primary != b.Primary) return a.Primary ? -1 : 1;
            return a.Bounds.X != b.Bounds.X ? a.Bounds.X.CompareTo(b.Bounds.X) : a.Bounds.Y.CompareTo(b.Bounds.Y);
        });
        List<Mon> list = new List<Mon>();
        Rectangle v = Rectangle.Empty;
        for (int i = 0; i < ordered.Count; i++)
        {
            Screen s = ordered[i];
            Mon m = new Mon();
            m.Id = s.DeviceName; m.Index = i + 1; m.Primary = s.Primary; m.B = s.Bounds;
            string sc;
            m.Scene = sceneByMon.TryGetValue(m.Id, out sc) ? sc : (i == 0 ? defaultScene : Scenes[i % Scenes.Length]);
            m.HMon = Native.MonitorFromPoint(new Point(s.Bounds.X + s.Bounds.Width / 2, s.Bounds.Y + s.Bounds.Height / 2), 2);
            list.Add(m);
            v = v.IsEmpty ? s.Bounds : Rectangle.Union(v, s.Bounds);
        }
        mons = list;
        virt = v;
        workerW = IntPtr.Zero;
        Place();
        Push();
    }

    // ================= tray =================

    void BuildTray()
    {
        ContextMenuStrip menu = new ContextMenuStrip();
        menu.RightToLeft = RightToLeft.Yes;
        menu.ShowImageMargin = false;
        ToolStripMenuItem miOpen = new ToolStripMenuItem("اختيار الخلفيات…", null, delegate { OpenApp(); });
        miOpen.Font = new Font(miOpen.Font, FontStyle.Bold);
        miPause = new ToolStripMenuItem("إيقاف مؤقت", null, delegate { SetPaused(!paused); SaveSettings(); Push(); });
        ToolStripMenuItem miExit = new ToolStripMenuItem("خروج", null, delegate { Quit(); });
        menu.Items.Add(miOpen);
        menu.Items.Add(miPause);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add(miExit);
        menu.Opening += delegate { miPause.Text = paused ? "تشغيل الخلفية" : "إيقاف مؤقت"; };

        tray = new NotifyIcon();
        tray.Icon = LoadIcon();
        tray.Text = Program.Name;
        tray.ContextMenuStrip = menu;
        tray.MouseClick += delegate (object s, MouseEventArgs e) { if (e.Button == MouseButtons.Left) OpenApp(); };
        tray.Visible = true;
    }

    Icon LoadIcon()
    {
        try
        {
            Stream s = typeof(WallpaperApp).Assembly.GetManifestResourceStream("pxw.ico");
            if (s != null) return new Icon(s, SystemInformation.SmallIconSize);
        }
        catch { }
        return SystemIcons.Application;
    }

    // ================= actions =================

    // The music meter only runs while effects are on and the wallpaper is drawing.
    void UpdateMeter()
    {
        if (fx > 0 && !paused && !quitting) meter.Start(); else meter.Stop();
    }

    void SetPaused(bool p)
    {
        paused = p;
        UpdateMeter();
        if (wallWnd != IntPtr.Zero && Native.IsWindow(wallWnd))
            Native.ShowWindow(wallWnd, paused ? Native.SW_HIDE : Native.SW_SHOWNA);
        if (paused) RestoreWallpaper();
    }

    void OpenApp()
    {
        if (quitting) return;
        if (appWnd != IntPtr.Zero && Native.IsWindow(appWnd))
        {
            if (Native.IsIconic(appWnd)) Native.ShowWindow(appWnd, 9 /*SW_RESTORE*/);
            Native.SetForegroundWindow(appWnd);
            return;
        }
        appWanted = true;   // launched by the tick once the browser is up
    }

    void Quit()
    {
        if (quitting) return;
        quitting = true;
        if (tick != null) tick.Stop();
        meter.Stop();
        if (appWnd != IntPtr.Zero && Native.IsWindow(appWnd)) Native.PostMessage(appWnd, Native.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
        CloseBrowser();
        try { if (appProc != null && !appProc.HasExited && !appProc.WaitForExit(1500)) KillTree(appProc.Id); } catch { }
        KillProfileLeftovers(appProfileDir);
        RestoreWallpaper();
        if (server != null) server.Stop();
        if (tray != null) { tray.Visible = false; tray.Dispose(); }
        ExitThread();
    }

    // ================= browser =================

    bool BrowserAlive()
    {
        try { return edge != null && !edge.HasExited; } catch { return false; }
    }

    string Url(string page) { return "http://127.0.0.1:" + server.Port + "/" + page; }

    void LaunchWall()
    {
        if (quitting) return;
        Rectangle p = Screen.PrimaryScreen.Bounds;
        string args =
            "--app=\"" + Url("wall.html") + "\"" +
            " --user-data-dir=\"" + profileDir + "\"" +
            " --start-fullscreen --no-first-run --no-default-browser-check" +
            " --disable-session-crashed-bubble --hide-crash-restore-bubble" +
            " --disable-features=CalculateNativeWinOcclusion,Translate,msEdgeSidebarV2,msImplicitSignin" +
            " --disable-backgrounding-occluded-windows --disable-renderer-backgrounding" +
            " --disable-extensions --disable-sync --mute-audio --no-proxy-server" +
            " --disable-background-networking --disable-component-update --disable-domain-reliability" +
            " --no-pings --disable-breakpad --renderer-process-limit=2" +
            " --window-position=" + p.Left + "," + p.Top +
            " --window-size=" + p.Width + "," + p.Height;
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo(edgePath, args);
            psi.UseShellExecute = false;
            edge = Process.Start(psi);
            wallWnd = IntPtr.Zero;
            launchedAt = DateTime.Now;
        }
        catch (Exception ex)
        {
            edge = null;
            tray.ShowBalloonTip(4000, Program.Name, "مقدرتش أشغّل Edge: " + ex.Message, ToolTipIcon.Error);
        }
    }

    // The app window runs in its own small browser (separate profile) so it
    // never inherits the wallpaper's fullscreen mode and exits when closed.
    void LaunchApp()
    {
        try
        {
            if (appProc != null && !appProc.HasExited) { appLaunched = true; appLaunchedAt = DateTime.Now; return; }
            KillProfileLeftovers(appProfileDir);
            Rectangle wa = Screen.PrimaryScreen.WorkingArea;
            int w = Math.Min(wa.Width - 40, 1040), hh = Math.Min(wa.Height - 40, 860);
            ProcessStartInfo psi = new ProcessStartInfo(edgePath,
                "--app=\"" + Url("app.html") + "\" --user-data-dir=\"" + appProfileDir + "\"" +
                " --no-first-run --no-default-browser-check --disable-session-crashed-bubble --hide-crash-restore-bubble" +
                " --disable-features=Translate,msEdgeSidebarV2,msImplicitSignin --disable-extensions --disable-sync" +
                " --disable-background-networking --disable-component-update --no-pings --disable-breakpad" +
                " --window-size=" + w + "," + hh +
                " --window-position=" + (wa.X + (wa.Width - w) / 2) + "," + (wa.Y + (wa.Height - hh) / 2));
            psi.UseShellExecute = false;
            appProc = Process.Start(psi);
            appLaunched = true;
            appLaunchedAt = DateTime.Now;
        }
        catch { }
    }

    void CloseBrowser()
    {
        Process p = edge;
        IntPtr w = wallWnd;
        edge = null; wallWnd = IntPtr.Zero;
        try
        {
            if (w != IntPtr.Zero && Native.IsWindow(w)) Native.PostMessage(w, Native.WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
            if (p != null && !p.HasExited && !p.WaitForExit(2000)) KillTree(p.Id);
        }
        catch { }
        KillProfileLeftovers();
    }

    void KillTree(int pid)
    {
        try
        {
            ProcessStartInfo psi = new ProcessStartInfo("taskkill", "/T /F /PID " + pid);
            psi.CreateNoWindow = true; psi.UseShellExecute = false;
            Process k = Process.Start(psi); k.WaitForExit(3000);
        }
        catch { }
    }

    // Any msedge.exe still using our private profile (after a crash, say) would
    // swallow the next launch, so end it. The user's own Edge is untouched.
    void KillProfileLeftovers() { KillProfileLeftovers(profileDir); }

    void KillProfileLeftovers(string dir)
    {
        try
        {
            string needle = dir.ToLowerInvariant();
            using (ManagementObjectSearcher q = new ManagementObjectSearcher(
                "SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'msedge.exe'"))
            {
                foreach (ManagementObject o in q.Get())
                {
                    object cl = o["CommandLine"];
                    if (cl != null && cl.ToString().ToLowerInvariant().Contains(needle))
                        try { Process.GetProcessById(Convert.ToInt32(o["ProcessId"])).Kill(); } catch { }
                }
            }
        }
        catch { }
    }

    // A window of our browser process with this exact title (top level or already under WorkerW).
    IntPtr FindBrowserWindow(Process proc, string title)
    {
        int pid = -1;
        try { if (proc != null && !proc.HasExited) pid = proc.Id; } catch { }
        if (pid < 0) return IntPtr.Zero;
        IntPtr found = IntPtr.Zero;
        Native.EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (Native.ClassOf(h) != "Chrome_WidgetWin_1") return true;
            uint wp; Native.GetWindowThreadProcessId(h, out wp);
            if (wp != pid) return true;
            if (Native.TextOf(h) == title) { found = h; return false; }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    IntPtr GetWorkerW()
    {
        IntPtr progman = Native.FindWindow("Progman", null);
        IntPtr res;
        Native.SendMessageTimeout(progman, 0x052C, IntPtr.Zero, IntPtr.Zero, 0, 1000, out res);
        Native.SendMessageTimeout(progman, 0x052C, new IntPtr(0xD), new IntPtr(1), 0, 1000, out res);
        IntPtr worker = IntPtr.Zero;
        Native.EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (Native.FindWindowEx(h, IntPtr.Zero, "SHELLDLL_DefView", null) != IntPtr.Zero)
                worker = Native.FindWindowEx(IntPtr.Zero, h, "WorkerW", null);
            return true;
        }, IntPtr.Zero);
        if (worker == IntPtr.Zero) worker = Native.FindWindowEx(progman, IntPtr.Zero, "WorkerW", null); // Windows 11 24H2+
        if (worker == IntPtr.Zero) worker = progman;
        return worker;
    }

    void Attach(IntPtr h)
    {
        workerW = GetWorkerW();
        int style = Native.GetWindowLong(h, Native.GWL_STYLE);
        style &= ~(Native.WS_CAPTION | Native.WS_THICKFRAME | Native.WS_SYSMENU |
                   Native.WS_MINIMIZEBOX | Native.WS_MAXIMIZEBOX | Native.WS_POPUP);
        style |= Native.WS_CHILD;
        Native.SetWindowLong(h, Native.GWL_STYLE, style);
        int ex = Native.GetWindowLong(h, Native.GWL_EXSTYLE);
        ex &= ~(Native.WS_EX_APPWINDOW | Native.WS_EX_WINDOWEDGE | Native.WS_EX_CLIENTEDGE | Native.WS_EX_DLGMODALFRAME);
        Native.SetWindowLong(h, Native.GWL_EXSTYLE, ex);
        Native.SetParent(h, workerW);
        wallWnd = h;
        Place();
        if (paused) Native.ShowWindow(h, Native.SW_HIDE);
    }

    // Stretch the wallpaper window over the whole virtual screen (all monitors).
    void Place()
    {
        IntPtr h = wallWnd;
        if (h == IntPtr.Zero || !Native.IsWindow(h)) return;
        if (workerW == IntPtr.Zero || !Native.IsWindow(workerW))
        {
            workerW = GetWorkerW();
            Native.SetParent(h, workerW);
        }
        Native.RECT wr;
        Native.GetWindowRect(workerW, out wr);
        Native.SetWindowPos(h, IntPtr.Zero, virt.X - wr.Left, virt.Y - wr.Top, virt.Width, virt.Height,
            Native.SWP_NOZORDER | Native.SWP_NOACTIVATE | Native.SWP_FRAMECHANGED |
            (paused ? 0 : Native.SWP_SHOWWINDOW));
    }

    bool PlacedRight()
    {
        Native.RECT r;
        if (!Native.GetWindowRect(wallWnd, out r)) return true;
        return r.Left == virt.X && r.Top == virt.Y && r.Right - r.Left == virt.Width && r.Bottom - r.Top == virt.Height;
    }

    // ================= tick: watchdog, app window, covered monitors =================

    void OnTick(object sender, EventArgs e)
    {
        if (quitting) return;
        tickNo++;

        if (tickNo % 12 == 0) RefreshMonitors(false);

        if (autoSwitch && (DateTime.Now - lastSwitch).TotalMinutes >= AutoSwitchMinutes)
        {
            lastSwitch = DateTime.Now;
            foreach (Mon m in mons)
            {
                int i = Array.IndexOf(Scenes, m.Scene);
                m.Scene = Scenes[(i + 1) % Scenes.Length];
                sceneByMon[m.Id] = m.Scene;
            }
            SaveSettings();
            Push();
        }

        bool alive = BrowserAlive();

        // app window
        if (appWnd != IntPtr.Zero && !Native.IsWindow(appWnd)) appWnd = IntPtr.Zero;
        if (appWanted)
        {
            if (!appLaunched) LaunchApp();
            IntPtr a = FindBrowserWindow(appProc, AppTitle);
            if (a != IntPtr.Zero)
            {
                appWnd = a; appWanted = false; appLaunched = false;
                Native.SetForegroundWindow(a);
            }
            else if ((DateTime.Now - appLaunchedAt).TotalSeconds > 15) appLaunched = false;   // try again
        }


        // wallpaper window
        if (wallWnd == IntPtr.Zero)
        {
            IntPtr h = alive ? FindBrowserWindow(edge, WallTitle) : IntPtr.Zero;
            if (h != IntPtr.Zero) { Attach(h); failures = 0; }
            else
            {
                if ((!alive || (DateTime.Now - launchedAt).TotalSeconds > 20) &&
                    (DateTime.Now - launchedAt).TotalSeconds > 3 && failures < 5)
                {
                    failures++;
                    CloseBrowser();
                    LaunchWall();
                }
                return;
            }
        }
        else if (!alive || !Native.IsWindow(wallWnd))
        {
            // Explorer restarted or the browser closed: start over.
            if (failures < 5) { failures++; CloseBrowser(); LaunchWall(); }
            return;
        }
        else if (tickNo % 8 == 0 && !PlacedRight()) Place();

        // covered monitors
        if (!paused && tickNo % 2 == 0)
        {
            bool changed = false;
            bool[] cov = CoveredMonitors();
            for (int i = 0; i < mons.Count; i++)
                if (mons[i].Covered != cov[i]) { mons[i].Covered = cov[i]; changed = true; }
            if (changed) Push();
        }
    }

    // A monitor is covered when a visible maximized or fullscreen window sits on it.
    bool[] CoveredMonitors()
    {
        bool[] cov = new bool[mons.Count];
        if (noCover) return cov;
        IntPtr wall = wallWnd;
        Native.EnumWindows(delegate (IntPtr h, IntPtr l)
        {
            if (h == wall || !Native.IsWindowVisible(h) || Native.IsIconic(h)) return true;
            int ex = Native.GetWindowLong(h, Native.GWL_EXSTYLE);
            if ((ex & (Native.WS_EX_TOOLWINDOW | Native.WS_EX_TRANSPARENT | Native.WS_EX_NOACTIVATE)) != 0) return true;
            if (Native.IsCloaked(h)) return true;
            string cls = Native.ClassOf(h);
            if (cls == "Progman" || cls == "WorkerW" || cls == "Shell_TrayWnd" || cls == "Shell_SecondaryTrayWnd") return true;
            bool zoomed = Native.IsZoomed(h);
            Native.RECT r;
            if (!Native.GetWindowRect(h, out r)) return true;
            IntPtr hm = zoomed ? Native.MonitorFromWindow(h, 2) : IntPtr.Zero;
            for (int i = 0; i < mons.Count; i++)
            {
                if (cov[i]) continue;
                Rectangle b = mons[i].B;
                if (zoomed) { if (hm == mons[i].HMon) cov[i] = true; }
                else if (r.Left <= b.Left && r.Top <= b.Top && r.Right >= b.Right && r.Bottom >= b.Bottom) cov[i] = true;
            }
            return true;
        }, IntPtr.Zero);
        return cov;
    }

    // ================= system =================

    static void RestoreWallpaper()
    {
        // Re-applying the current wallpaper makes Explorer repaint the desktop.
        StringBuilder sb = new StringBuilder(520);
        Native.SystemParametersInfo(0x0073 /*SPI_GETDESKWALLPAPER*/, sb.Capacity, sb, 0);
        Native.SystemParametersInfo(0x0014 /*SPI_SETDESKWALLPAPER*/, 0, sb, 0);
    }

    static string FindEdge()
    {
        List<string> c = new List<string>();
        try
        {
            object v = Registry.GetValue(@"HKEY_LOCAL_MACHINE\SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\msedge.exe", "", null);
            if (v != null) c.Add(v.ToString());
        }
        catch { }
        c.Add(Environment.ExpandEnvironmentVariables(@"%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"));
        c.Add(Environment.ExpandEnvironmentVariables(@"%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"));
        c.Add(Environment.ExpandEnvironmentVariables(@"%LocalAppData%\Microsoft\Edge\Application\msedge.exe"));
        foreach (string p in c) if (!string.IsNullOrEmpty(p) && File.Exists(p)) return p;
        return null;
    }

    bool IsStartup()
    {
        try
        {
            using (RegistryKey k = Registry.CurrentUser.OpenSubKey(RunKey))
                return k != null && k.GetValue(RunName) != null;
        }
        catch { return false; }
    }

    void SetStartup(bool on)
    {
        try
        {
            using (RegistryKey k = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                if (on) k.SetValue(RunName, "\"" + Application.ExecutablePath + "\" --startup");
                else if (k.GetValue(RunName) != null) k.DeleteValue(RunName);
            }
        }
        catch (Exception ex)
        {
            tray.ShowBalloonTip(4000, Program.Name, "مقدرتش أغيّر التشغيل مع الويندوز: " + ex.Message, ToolTipIcon.Error);
        }
    }

    void LoadSettings()
    {
        try
        {
            if (!File.Exists(iniPath)) return;
            foreach (string line in File.ReadAllLines(iniPath, Encoding.UTF8))
            {
                int i = line.IndexOf('=');
                if (i < 0) continue;
                string k = line.Substring(0, i).Trim(), v = line.Substring(i + 1).Trim();
                if (k == "scene") { if (Array.IndexOf(Scenes, v) >= 0) defaultScene = v; }
                else if (k.StartsWith("scene:")) { if (Array.IndexOf(Scenes, v) >= 0) sceneByMon[k.Substring(6)] = v; }
                else if (k == "paused") paused = v == "1";
                else if (k == "auto") autoSwitch = v == "1";
                else if (k == "fps") fps = v == "30" ? 30 : 60;
                else if (k == "fx") { int f; if (int.TryParse(v, out f)) fx = Math.Max(0, Math.Min(2, f)); }
            }
        }
        catch { }
    }

    void SaveSettings()
    {
        try
        {
            StringBuilder sb = new StringBuilder();
            sb.Append("scene=").Append(defaultScene).Append("\r\n");
            sb.Append("paused=").Append(paused ? "1" : "0").Append("\r\n");
            sb.Append("auto=").Append(autoSwitch ? "1" : "0").Append("\r\n");
            sb.Append("fps=").Append(fps).Append("\r\n");
            sb.Append("fx=").Append(fx).Append("\r\n");
            foreach (KeyValuePair<string, string> kv in sceneByMon) sb.Append("scene:").Append(kv.Key).Append('=').Append(kv.Value).Append("\r\n");
            File.WriteAllText(iniPath, sb.ToString(), new UTF8Encoding(false));
        }
        catch { }
    }
}

// Listens to what the PC is playing (WASAPI loopback on the default speakers)
// and reports bass / mid / high levels ~60 times a second, auto-gained to 0..1,
// plus a beat counter that goes up on every kick.
class AudioMeter
{
    public Action<string> OnLevels;          // "bass,mid,high,beats"
    volatile bool run;
    Thread th;

    public void Start()
    {
        if (run) return;
        run = true;
        th = new Thread(Loop);
        th.IsBackground = true;
        th.Start();
    }

    public void Stop() { run = false; }

    void Loop()
    {
        while (run)
        {
            try { Capture(); } catch { }
            for (int i = 0; i < 20 && run; i++) Thread.Sleep(100);   // device gone / changed: retry
        }
    }

    static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }

    void Capture()
    {
        IMMDeviceEnumerator en = (IMMDeviceEnumerator)new MMDeviceEnumeratorCo();
        IMMDevice dev;
        Check(en.GetDefaultAudioEndpoint(0 /*eRender*/, 1 /*eMultimedia*/, out dev));
        string devId; dev.GetId(out devId);
        Guid iidClient = new Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2");
        object o;
        Check(dev.Activate(ref iidClient, 23 /*CLSCTX_ALL*/, IntPtr.Zero, out o));
        IAudioClient ac = (IAudioClient)o;
        IntPtr fmt;
        Check(ac.GetMixFormat(out fmt));
        int tag = (ushort)Marshal.ReadInt16(fmt, 0), ch = Marshal.ReadInt16(fmt, 2), rate = Marshal.ReadInt32(fmt, 4), bits = Marshal.ReadInt16(fmt, 14);
        bool isFloat = tag == 3 || (tag == 0xFFFE && Marshal.ReadInt32(fmt, 24) == 3);
        int hr = ac.Initialize(0 /*shared*/, 0x00020000 /*LOOPBACK*/, 2000000, 0, fmt, IntPtr.Zero);
        Marshal.FreeCoTaskMem(fmt);
        Check(hr);
        Guid iidCap = new Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317");
        Check(ac.GetService(ref iidCap, out o));
        IAudioCaptureClient cap = (IAudioCaptureClient)o;
        if (ch < 1 || (!isFloat && bits != 16)) return;
        int bytesPer = bits / 8;

        BassAnalyzer an = new BassAnalyzer(rate);
        Stopwatch clock = Stopwatch.StartNew();
        long lastEmit = 0, lastDevCheck = 0;
        bool quiet = false;
        float[] tmp = new float[0];

        Check(ac.Start());
        try
        {
            while (run)
            {
                Thread.Sleep(5);
                uint packet;
                Check(cap.GetNextPacketSize(out packet));
                while (packet > 0)
                {
                    IntPtr data; uint frames, flags; ulong p1, p2;
                    Check(cap.GetBuffer(out data, out frames, out flags, out p1, out p2));
                    int count = (int)frames * ch;
                    bool silent = (flags & 2) != 0;
                    if (!silent)
                    {
                        if (isFloat && bits == 32)
                        {
                            if (tmp.Length < count) tmp = new float[count];
                            Marshal.Copy(data, tmp, 0, count);
                        }
                        else
                        {
                            if (tmp.Length < count) tmp = new float[count];
                            for (int i = 0; i < count; i++) tmp[i] = Marshal.ReadInt16(data, i * bytesPer) / 32768f;
                        }
                    }
                    for (int f = 0; f < frames; f++)
                    {
                        double x = 0;
                        if (!silent) { for (int c = 0; c < ch; c++) x += tmp[f * ch + c]; x /= ch; }
                        an.Add(x);
                    }
                    Check(cap.ReleaseBuffer(frames));
                    Check(cap.GetNextPacketSize(out packet));
                }

                long now = clock.ElapsedMilliseconds;
                if (now - lastEmit < 16) continue;
                double dtS = (now - lastEmit) / 1000.0;
                lastEmit = now;
                bool isQuiet;
                string lv = an.Emit(dtS, now, out isQuiet);
                if (isQuiet && quiet) { if (now - lastDevCheck > 2000) { lastDevCheck = now; if (DeviceChanged(en, devId)) return; } continue; }
                quiet = isQuiet;
                Action<string> cb = OnLevels;
                if (cb != null) cb(lv);
                if (now - lastDevCheck > 2000) { lastDevCheck = now; if (DeviceChanged(en, devId)) return; }
            }
        }
        finally
        {
            try { ac.Stop(); } catch { }
            Marshal.ReleaseComObject(cap); Marshal.ReleaseComObject(ac); Marshal.ReleaseComObject(dev); Marshal.ReleaseComObject(en);
        }
    }

    static bool DeviceChanged(IMMDeviceEnumerator en, string id)
    {
        IMMDevice d;
        if (en.GetDefaultAudioEndpoint(0, 1, out d) < 0) return true;
        string now; d.GetId(out now);
        Marshal.ReleaseComObject(d);
        return now != id;
    }
}

// Turns mono samples into "bass,mid,high,beats" every ~16 ms: band filters,
// RMS per block, auto gain against a slowly falling peak, and beat detection
// on the bass (a jump well above its recent average, while it's actually loud).
class BassAnalyzer
{
    // two-pole filters (RBJ biquads)
    struct Biquad
    {
        double b0, b1, b2, a1, a2, x1, x2, y1, y2;
        public static Biquad Make(string kind, double f, double q, double rate)
        {
            Biquad b = new Biquad();
            double w = 2 * Math.PI * f / rate, c = Math.Cos(w), al = Math.Sin(w) / (2 * q), a0 = 1 + al;
            if (kind == "lp") { b.b0 = (1 - c) / 2; b.b1 = 1 - c; b.b2 = (1 - c) / 2; }
            else if (kind == "hp") { b.b0 = (1 + c) / 2; b.b1 = -(1 + c); b.b2 = (1 + c) / 2; }
            else { b.b0 = al; b.b1 = 0; b.b2 = -al; }                  // band pass
            b.a1 = -2 * c; b.a2 = 1 - al;
            b.b0 /= a0; b.b1 /= a0; b.b2 /= a0; b.a1 /= a0; b.a2 /= a0;
            return b;
        }
        public double Run(double x)
        {
            double y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
            x2 = x1; x1 = x; y2 = y1; y1 = y;
            return y;
        }
    }

    Biquad lo1, lo2, mid, hi;
    double sb, sm, sh; int n;
    double pb = 0.02, pm = 0.02, ph = 0.012, avg;
    long lastBeat = -1000;
    public int Beats;

    public BassAnalyzer(int rate)
    {
        lo1 = Biquad.Make("lp", 140, 0.707, rate); lo2 = Biquad.Make("lp", 140, 0.707, rate);
        mid = Biquad.Make("bp", 1000, 0.6, rate);
        hi = Biquad.Make("hp", 5000, 0.707, rate);
    }

    public void Add(double x)
    {
        double b = lo2.Run(lo1.Run(x)), m = mid.Run(x), h = hi.Run(x);
        sb += b * b; sm += m * m; sh += h * h; n++;
    }

    public string Emit(double dtS, long nowMs, out bool quiet)
    {
        double rb = n > 0 ? Math.Sqrt(sb / n) : 0, rm = n > 0 ? Math.Sqrt(sm / n) : 0, rh = n > 0 ? Math.Sqrt(sh / n) : 0;
        sb = sm = sh = 0; n = 0;
        // auto gain: divide by a slowly falling peak (never below a floor, so silence stays 0)
        double fall = Math.Pow(0.5, dtS / 6.0);
        pb = Math.Max(Math.Max(rb, pb * fall), 0.015);
        pm = Math.Max(Math.Max(rm, pm * fall), 0.01);
        ph = Math.Max(Math.Max(rh, ph * fall), 0.012);
        double vb = Shape(rb / pb), vm = Shape(rm / pm), vh = Shape(rh / ph);
        // beat: bass jumps well above its recent average and is loud right now
        if (vb > 0.3 && rb > avg * 1.4 && nowMs - lastBeat > 220) { Beats++; lastBeat = nowMs; }
        avg += (rb - avg) * (1 - Math.Pow(0.5, dtS / 0.35));
        quiet = vb < 0.005 && vm < 0.005 && vh < 0.005;
        System.Globalization.CultureInfo inv = System.Globalization.CultureInfo.InvariantCulture;
        return vb.ToString("0.00", inv) + "," + vm.ToString("0.00", inv) + "," + vh.ToString("0.00", inv) + "," + Beats;
    }

    // 0..1 with a soft gate: quiet parts stay low, kicks reach the top.
    static double Shape(double v)
    {
        v = (v - 0.18) / 0.82;
        if (v <= 0) return 0;
        return Math.Min(1, Math.Pow(v, 1.4));
    }
}

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class MMDeviceEnumeratorCo { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDeviceEnumerator
{
    [PreserveSig] int EnumAudioEndpoints(int dataFlow, int stateMask, out IntPtr devices);
    [PreserveSig] int GetDefaultAudioEndpoint(int dataFlow, int role, out IMMDevice endpoint);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMMDevice
{
    [PreserveSig] int Activate(ref Guid iid, int clsCtx, IntPtr activationParams, [MarshalAs(UnmanagedType.IUnknown)] out object iface);
    [PreserveSig] int OpenPropertyStore(int access, out IntPtr store);
    [PreserveSig] int GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
    [PreserveSig] int GetState(out int state);
}

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient
{
    [PreserveSig] int Initialize(int shareMode, int streamFlags, long bufferDuration, long periodicity, IntPtr format, IntPtr sessionGuid);
    [PreserveSig] int GetBufferSize(out uint frames);
    [PreserveSig] int GetStreamLatency(out long latency);
    [PreserveSig] int GetCurrentPadding(out uint padding);
    [PreserveSig] int IsFormatSupported(int shareMode, IntPtr format, out IntPtr closest);
    [PreserveSig] int GetMixFormat(out IntPtr format);
    [PreserveSig] int GetDevicePeriod(out long def, out long min);
    [PreserveSig] int Start();
    [PreserveSig] int Stop();
    [PreserveSig] int Reset();
    [PreserveSig] int SetEventHandle(IntPtr h);
    [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient
{
    [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong devicePosition, out ulong qpcPosition);
    [PreserveSig] int ReleaseBuffer(uint frames);
    [PreserveSig] int GetNextPacketSize(out uint frames);
}

// Minimal HTTP/1.1 server on 127.0.0.1 for the pages and the API.
class TinyServer
{
    readonly string root;
    readonly SynchronizationContext ui;
    readonly Func<string> state;
    readonly Action<Dictionary<string, object>> onSet;
    readonly List<Stream> clients = new List<Stream>();
    TcpListener listener;
    System.Threading.Timer ping;
    public int Port;

    public TinyServer(string root, SynchronizationContext ui, Func<string> state, Action<Dictionary<string, object>> onSet)
    {
        this.root = Path.GetFullPath(root);
        this.ui = ui; this.state = state; this.onSet = onSet;
    }

    public void Start()
    {
        foreach (int p in new int[] { 47851, 47852, 47853, 0 })
        {
            try
            {
                listener = new TcpListener(IPAddress.Loopback, p);
                listener.Start();
                // Child processes (Edge) must not inherit the listening socket.
                Native.SetHandleInformation(listener.Server.Handle, 1 /*HANDLE_FLAG_INHERIT*/, 0);
                break;
            }
            catch { listener = null; }
        }
        Port = ((IPEndPoint)listener.LocalEndpoint).Port;
        Thread t = new Thread(AcceptLoop);
        t.IsBackground = true;
        t.Start();
        ping = new System.Threading.Timer(delegate { Send(": ping\n\n"); }, null, 15000, 15000);
    }

    public void Stop()
    {
        try { listener.Stop(); } catch { }
        lock (clients) { foreach (Stream s in clients) try { s.Close(); } catch { } clients.Clear(); }
    }

    public void Broadcast(string json) { Send("data: " + json + "\n\n"); }
    public void SendEvent(string name, string data) { Send("event: " + name + "\ndata: " + data + "\n\n"); }

    void Send(string text)
    {
        byte[] b = Encoding.UTF8.GetBytes(text);
        lock (clients)
        {
            for (int i = clients.Count - 1; i >= 0; i--)
            {
                try { clients[i].Write(b, 0, b.Length); clients[i].Flush(); }
                catch { try { clients[i].Close(); } catch { } clients.RemoveAt(i); }
            }
        }
    }

    void AcceptLoop()
    {
        while (true)
        {
            TcpClient c;
            try { c = listener.AcceptTcpClient(); } catch { return; }
            ThreadPool.QueueUserWorkItem(delegate { Handle(c); });
        }
    }

    string GetState()
    {
        string st = null;
        ui.Send(delegate { st = state(); }, null);
        return st;
    }

    void Handle(TcpClient c)
    {
        NetworkStream s = null;
        bool keep = false;
        try
        {
            c.NoDelay = true;
            s = c.GetStream();
            s.ReadTimeout = 5000;
            List<byte> head = new List<byte>();
            int n = 0;
            while (head.Count < 32768)
            {
                int b = s.ReadByte();
                if (b < 0) return;
                head.Add((byte)b);
                n = (b == '\n' || b == '\r') ? n + 1 : 0;
                if (n == 4) break;
            }
            string[] lines = Encoding.UTF8.GetString(head.ToArray()).Split(new string[] { "\r\n" }, StringSplitOptions.None);
            string[] req = lines[0].Split(' ');
            if (req.Length < 2) return;
            string method = req[0], path = req[1];
            Dictionary<string, string> h = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            for (int i = 1; i < lines.Length; i++)
            {
                int k = lines[i].IndexOf(':');
                if (k > 0) h[lines[i].Substring(0, k).Trim()] = lines[i].Substring(k + 1).Trim();
            }
            string host;
            h.TryGetValue("Host", out host);
            if (host != "127.0.0.1:" + Port && host != "localhost:" + Port) { Reply(s, 403, "text/plain", "forbidden"); return; }
            int q = path.IndexOf('?');
            if (q >= 0) path = path.Substring(0, q);

            if (path == "/api/events" && method == "GET")
            {
                s.ReadTimeout = Timeout.Infinite;
                byte[] hdr = Encoding.ASCII.GetBytes("HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\nConnection: keep-alive\r\n\r\n");
                s.Write(hdr, 0, hdr.Length);
                byte[] first = Encoding.UTF8.GetBytes("retry: 1500\ndata: " + GetState() + "\n\n");
                s.Write(first, 0, first.Length);
                lock (clients) clients.Add(s);
                keep = true;
                return;
            }
            if (path == "/api/state" && method == "GET") { Reply(s, 200, "application/json; charset=utf-8", GetState()); return; }
            if (path == "/api/set" && method == "POST")
            {
                string x;
                if (!h.TryGetValue("X-PXW", out x) || x != "1") { Reply(s, 403, "text/plain", "forbidden"); return; }
                int len = 0; string cl;
                if (h.TryGetValue("Content-Length", out cl)) int.TryParse(cl, out len);
                len = Math.Max(0, Math.Min(len, 65536));
                byte[] body = new byte[len];
                int got = 0;
                while (got < len) { int r = s.Read(body, got, len - got); if (r <= 0) break; got += r; }
                Dictionary<string, object> d = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(Encoding.UTF8.GetString(body, 0, got));
                if (d != null) ui.Post(delegate { onSet(d); }, null);
                Reply(s, 200, "application/json", "{\"ok\":true}");
                return;
            }
            if (method != "GET") { Reply(s, 405, "text/plain", "method"); return; }
            if (path == "/") path = "/app.html";
            string file = Path.GetFullPath(Path.Combine(root, Uri.UnescapeDataString(path.TrimStart('/')).Replace('/', '\\')));
            if (!file.StartsWith(root + "\\", StringComparison.OrdinalIgnoreCase) || !File.Exists(file)) { Reply(s, 404, "text/plain", "not found"); return; }
            string ext = Path.GetExtension(file).ToLowerInvariant();
            string type = ext == ".html" ? "text/html; charset=utf-8" : ext == ".js" ? "text/javascript; charset=utf-8" :
                ext == ".css" ? "text/css; charset=utf-8" : ext == ".png" ? "image/png" : ext == ".ico" ? "image/x-icon" : "application/octet-stream";
            Reply(s, 200, type, File.ReadAllBytes(file));
        }
        catch { }
        finally
        {
            if (!keep) { try { if (s != null) s.Close(); } catch { } try { c.Close(); } catch { } }
        }
    }

    static void Reply(Stream s, int code, string type, string body) { Reply(s, code, type, Encoding.UTF8.GetBytes(body)); }

    static void Reply(Stream s, int code, string type, byte[] body)
    {
        string status = code == 200 ? "OK" : code == 403 ? "Forbidden" : code == 404 ? "Not Found" : "Error";
        byte[] hdr = Encoding.ASCII.GetBytes("HTTP/1.1 " + code + " " + status + "\r\nContent-Type: " + type +
            "\r\nContent-Length: " + body.Length + "\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n");
        s.Write(hdr, 0, hdr.Length);
        s.Write(body, 0, body.Length);
        s.Flush();
    }
}

static class Native
{
    public const int GWL_STYLE = -16, GWL_EXSTYLE = -20;
    public const int WS_CHILD = 0x40000000, WS_POPUP = unchecked((int)0x80000000), WS_CAPTION = 0x00C00000,
        WS_THICKFRAME = 0x00040000, WS_SYSMENU = 0x00080000, WS_MINIMIZEBOX = 0x00020000, WS_MAXIMIZEBOX = 0x00010000;
    public const int WS_EX_APPWINDOW = 0x40000, WS_EX_WINDOWEDGE = 0x100, WS_EX_CLIENTEDGE = 0x200, WS_EX_DLGMODALFRAME = 0x1,
        WS_EX_TOOLWINDOW = 0x80, WS_EX_TRANSPARENT = 0x20, WS_EX_NOACTIVATE = 0x08000000;
    public const uint SWP_NOZORDER = 0x4, SWP_NOACTIVATE = 0x10, SWP_FRAMECHANGED = 0x20, SWP_SHOWWINDOW = 0x40, SWP_HIDEWINDOW = 0x80;
    public const int SW_HIDE = 0, SW_SHOWNA = 8;
    public const uint WM_CLOSE = 0x10;

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left, Top, Right, Bottom; }

    public delegate bool EnumProc(IntPtr h, IntPtr l);

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr ctx);
    [DllImport("user32.dll")] static extern uint GetDpiForWindow(IntPtr h);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindow(string cls, string title);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string cls, string title);
    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr SendMessageTimeout(IntPtr h, uint msg, IntPtr w, IntPtr l, uint flags, uint timeout, out IntPtr result);
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint msg, IntPtr w, IntPtr l);
    [DllImport("user32.dll")] public static extern IntPtr SetParent(IntPtr child, IntPtr parent);
    [DllImport("user32.dll")] public static extern int GetWindowLong(IntPtr h, int idx);
    [DllImport("user32.dll")] public static extern int SetWindowLong(IntPtr h, int idx, int v);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr h, IntPtr after, int x, int y, int w, int hh, uint flags);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int cmd);
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
    [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr h);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromWindow(IntPtr h, uint flags);
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(Point p, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetClassName(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr h, StringBuilder sb, int max);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool SystemParametersInfo(uint action, int param, StringBuilder v, uint winIni);
    [DllImport("kernel32.dll")] public static extern bool SetHandleInformation(IntPtr h, uint mask, uint flags);
    [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int attr, out int value, int size);

    public static string ClassOf(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetClassName(h, sb, sb.Capacity); return sb.ToString(); }
    public static string TextOf(IntPtr h) { StringBuilder sb = new StringBuilder(256); GetWindowText(h, sb, sb.Capacity); return sb.ToString(); }
    public static bool IsCloaked(IntPtr h) { int v; try { return DwmGetWindowAttribute(h, 14, out v, 4) == 0 && v != 0; } catch { return false; } }
    public static float DpiScale(IntPtr h) { try { uint d = GetDpiForWindow(h); return d > 0 ? d / 96f : 1f; } catch { return 1f; } }
}
