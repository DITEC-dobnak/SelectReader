using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Windows.Forms;

public sealed class ReaderTray : IDisposable
{
    readonly Form console = new Form { Text = "Select Reader", Width = 900, Height = 500 };
    readonly TextBox log = new TextBox { Dock = DockStyle.Fill, Multiline = true, ReadOnly = true,
        ScrollBars = ScrollBars.Both, WordWrap = false, BackColor = Color.FromArgb(25, 30, 40),
        ForeColor = Color.White };
    readonly NotifyIcon tray = new NotifyIcon { Text = "Select Reader" };
    readonly ContextMenuStrip menu = new ContextMenuStrip();
    readonly Timer timer = new Timer { Interval = 200 };
    readonly ConcurrentQueue<string> output = new ConcurrentQueue<string>();
    readonly Icon icon;
    Process server;
    readonly bool portable;
    readonly HashSet<IntPtr> windows = new HashSet<IntPtr>();
    readonly Dictionary<IntPtr, Guid> registeredPages = new Dictionary<IntPtr, Guid>();
    bool sawWindow, sentClose;

    delegate bool WindowVisitor(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(WindowVisitor visitor, IntPtr data);
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int limit);

    void CheckWindows()
    {
        string title = "Select Reader [" + server.Id + ":";
        var current = new HashSet<IntPtr>();
        var text = new StringBuilder(512);
        EnumWindows(delegate(IntPtr hwnd, IntPtr unused) {
            if (IsWindowVisible(hwnd)) {
                // Remember the HWND through a reload or a temporary change of caption.
                if (windows.Contains(hwnd)) current.Add(hwnd);
                if (GetWindowText(hwnd, text, text.Capacity) > 0) {
                    string caption = text.ToString();
                    Guid page, previous;
                    if (caption.StartsWith(title, StringComparison.Ordinal) && caption.Length > title.Length + 36 &&
                        caption[title.Length + 36] == ']' && Guid.TryParseExact(caption.Substring(title.Length, 36), "D", out page)) {
                        current.Add(hwnd);
                        if (!registeredPages.TryGetValue(hwnd, out previous) || previous != page) {
                            try { server.StandardInput.WriteLine("window-seen " + page); }
                            catch (IOException) { if (!server.HasExited) throw; return true; }
                            registeredPages[hwnd] = page;
                        }
                    }
                }
            }
            return true;
        }, IntPtr.Zero);
        foreach (var hwnd in windows) if (!current.Contains(hwnd)) registeredPages.Remove(hwnd);
        windows.Clear();
        windows.UnionWith(current);
        if (windows.Count != 0) sawWindow = true;
        else if (sawWindow && !sentClose) {
            sentClose = true;
            try { server.StandardInput.WriteLine("last-window-closed"); server.StandardInput.Close(); }
            catch (IOException) { if (!server.HasExited) throw; }
        }
    }

    [DllImport("user32.dll")]
    static extern bool DestroyIcon(IntPtr handle);

    static Icon MakeIcon()
    {
        using (var bitmap = new Bitmap(32, 32))
        using (var g = Graphics.FromImage(bitmap))
        using (var font = new Font("Segoe UI", 22, FontStyle.Bold, GraphicsUnit.Pixel))
        using (var format = new StringFormat { Alignment = StringAlignment.Center, LineAlignment = StringAlignment.Center })
        {
            g.Clear(Color.RoyalBlue);
            g.DrawString("S", font, Brushes.White, new RectangleF(0, 0, 32, 32), format);
            IntPtr handle = bitmap.GetHicon();
            try { using (var borrowed = Icon.FromHandle(handle)) return (Icon)borrowed.Clone(); }
            finally { DestroyIcon(handle); }
        }
    }

    ReaderTray(bool portable)
    {
        this.portable = portable;
        icon = MakeIcon();
        console.Icon = tray.Icon = icon;
        console.Controls.Add(log);
        console.Resize += delegate { if (console.WindowState == FormWindowState.Minimized) console.Hide(); };
        console.FormClosing += (s, e) => {
            if (e.CloseReason == CloseReason.UserClosing) { e.Cancel = true; console.Hide(); }
        };
        tray.MouseClick += (s, e) => { if (e.Button == MouseButtons.Left) ShowConsole(); };
        menu.Items.Add("Show console", null, (s, e) => ShowConsole());
        menu.Items.Add("Exit Reader", null, (s, e) => RequestStop());
        tray.ContextMenuStrip = menu;
        timer.Tick += (s, e) => CheckServer();
    }

    void ShowConsole()
    {
        console.WindowState = FormWindowState.Normal;
        console.Show();
        console.Activate();
    }

    void Launch(bool open)
    {
        windows.Clear();
        registeredPages.Clear();
        sawWindow = sentClose = false;
        string node = portable ? Path.Combine(Environment.CurrentDirectory, "runtime", "node.exe") : "node.exe";
        var start = new ProcessStartInfo(node, "server.mjs --serve" + (portable ? " --desktop-mode" : "") +
            (open ? (portable ? " --desktop" : " --open") : "")) {
            WorkingDirectory = Environment.CurrentDirectory, UseShellExecute = false, CreateNoWindow = true,
            RedirectStandardOutput = true, RedirectStandardError = true, RedirectStandardInput = portable,
            StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
        };
        server = new Process { StartInfo = start };
        DataReceivedEventHandler receive = (s, e) => { if (e.Data != null) output.Enqueue(e.Data); };
        server.OutputDataReceived += receive;
        server.ErrorDataReceived += receive;
        server.Start();
        server.BeginOutputReadLine();
        server.BeginErrorReadLine();
    }

    void RequestStop()
    {
        if (server == null || server.HasExited) return;
        const string origin = "http://127.0.0.1:4317";
        var request = (HttpWebRequest)WebRequest.Create(origin + "/api/reader/stop");
        request.Method = "POST";
        request.Proxy = null;
        request.ContentType = "application/json";
        request.Headers["Origin"] = origin;
        request.Timeout = request.ReadWriteTimeout = 3000;
        request.ContentLength = 2;
        try {
            using (var body = request.GetRequestStream()) body.Write(Encoding.ASCII.GetBytes("{}"), 0, 2);
            using (request.GetResponse()) { }
        } catch (WebException error) {
            using (var response = error.Response as HttpWebResponse) {
                string reason = response != null && response.StatusCode == HttpStatusCode.Conflict
                    ? "Finish or stop the export and close the folder picker first." : error.Message;
                MessageBox.Show(reason, "Could not exit Reader", MessageBoxButtons.OK, MessageBoxIcon.Warning);
            }
        }
    }

    void CheckServer()
    {
        bool done = server.HasExited;
        if (done) server.WaitForExit(); // Drain both redirected streams before reading the final lines.
        string line;
        while (output.TryDequeue(out line)) log.AppendText(line + Environment.NewLine);
        if (log.TextLength > 120000) log.Text = log.Text.Substring(log.TextLength - 80000);
        if (!done) { if (portable) CheckWindows(); return; }
        int code = server.ExitCode;
        server.Dispose();
        server = null;
        if (code == 75) { Launch(false); return; }
        timer.Stop();
        tray.Visible = false;
        if (code != 0) {
            ShowConsole();
            MessageBox.Show(console, "Reader could not start or was interrupted. Check the console output.",
                "Select Reader", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
        Application.ExitThread();
    }

    public static void Run()
    {
        Run(false);
    }

    [STAThread]
    static int Main()
    {
        try {
            Environment.CurrentDirectory = AppDomain.CurrentDomain.BaseDirectory;
            Run(true);
            return 0;
        } catch (Exception error) {
            MessageBox.Show(error.Message, "Select Reader", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static void Run(bool portable)
    {
        Application.EnableVisualStyles();
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.ThrowException);
        using (var running = new System.Threading.Mutex(false, @"Local\SelectReader.Desktop"))
        using (var host = new ReaderTray(portable)) {
            host.Launch(true);
            host.tray.Visible = !portable;
            host.timer.Start();
            Application.Run();
        }
    }

    public void Dispose()
    {
        timer.Dispose();
        tray.Visible = false;
        tray.Dispose();
        menu.Dispose();
        console.Dispose();
        icon.Dispose();
        if (server != null) server.Dispose();
    }
}
