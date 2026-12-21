// 編輯器視窗：用 WebView2 顯示共用的編輯器頁面，並負責和 OneNote 交換資料。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

[assembly: AssemblyTitle("心智圖編輯器")]
[assembly: AssemblyVersion("1.0.0.0")]

namespace OneNoteMindMap
{
    static class Program
    {
        [DllImport("user32.dll")] static extern bool SetProcessDPIAware();

        public static readonly string DataDir =
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "OneNoteMindMap");

        // 參數：new、edit 或 outline，後面可加頁面代號與圖片代號（省略時使用目前頁面與游標位置）。
        [STAThread]
        static void Main(string[] args)
        {
            SetProcessDPIAware();
            Application.EnableVisualStyles();
            try
            {
                string mode = args.Length > 0 ? args[0] : "new", pageId = args.Length > 1 ? args[1] : null, imageId = args.Length > 2 ? args[2] : null;
                // 從頁面點兩下開啟時已知道是哪一張圖；它已經在編輯時，請原本的視窗到最前面，不再開新視窗。
                if (mode == "edit" && !string.IsNullOrEmpty(pageId) && !string.IsNullOrEmpty(imageId) && !Claim(pageId, imageId)) return;
                Application.Run(Form = new EditorForm(mode, pageId, imageId));
            }
            catch (Exception ex) { Fail(ex); }
        }

        public static EditorForm Form;
        static EventWaitHandle claim;

        // 每張心智圖用一個以頁面與圖片代號命名的系統事件，代表它正在編輯。
        // 搶到的視窗等待這個事件，被觸發時跳到最前面；沒搶到的視窗觸發它後結束。
        // 傳回 false 表示同一張圖已經在另一個視窗編輯。
        public static bool Claim(string pageId, string imageId)
        {
            if (claim != null) return true;   // 一個視窗只編輯一張圖
            string key;
            using (var sha = SHA256.Create())
                key = @"Local\OneNoteMindMap-" + BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(pageId + "|" + imageId))).Replace("-", "").Substring(0, 32);
            bool created;
            EventWaitHandle handle;
            try { handle = new EventWaitHandle(false, EventResetMode.AutoReset, key, out created); }
            catch (Exception ex) when (ex is UnauthorizedAccessException || ex is IOException || ex is WaitHandleCannotBeOpenedException)
            {
                Log(ex);
                return true;   // 無法建立標記時照舊開新視窗，不影響編輯
            }
            if (!created) { handle.Set(); handle.Dispose(); return false; }
            claim = handle;
            new Thread(() =>
            {
                while (true)
                {
                    claim.WaitOne();
                    var f = Form;
                    if (f == null) continue;
                    try { f.BeginInvoke((Action)f.ComeToFront); } catch (InvalidOperationException) { }   // 視窗還沒建立或已關閉
                }
            }) { IsBackground = true }.Start();
            return true;
        }

        public static void Log(Exception ex)
        {
            try
            {
                Directory.CreateDirectory(DataDir);
                File.WriteAllText(Path.Combine(DataDir, "last-error.txt"), DateTime.Now + "\r\n" + ex);
            }
            catch (IOException) { }
        }

        public static void Fail(Exception ex)
        {
            Log(ex);
            string text = ex is WebView2RuntimeNotFoundException
                ? "這台電腦缺少 Microsoft Edge WebView2 Runtime，請從微軟網站安裝後再試。" : ex.Message;
            MessageBox.Show(text, "心智圖", MessageBoxButtons.OK, MessageBoxIcon.Error);
        }
    }

    class EditorForm : Form
    {
        readonly string mode, imageId;
        readonly OneNotePage page;
        readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = int.MaxValue };
        CoreWebView2Controller view;
        bool dirty;
        readonly Point start;   // 開啟時的滑鼠位置，也就是在 OneNote 點兩下的位置

        public EditorForm(string mode, string pageId, string imageId)
        {
            this.mode = mode;
            this.imageId = imageId;
            page = new OneNotePage(pageId);
            Text = "心智圖";
            start = Cursor.Position;
            // 沿用上次關閉時的位置和大小；沒有紀錄，或螢幕設定改變後視窗跑到螢幕外面時，改用預設：滑鼠所在螢幕的八成大、置中。
            var area = Screen.FromPoint(start).WorkingArea;
            var fallback = WindowPlace.Default(area);
            bool maximized;
            var saved = WindowPlace.Load(out maximized);
            var areas = Screen.AllScreens.Select(sc => sc.WorkingArea).ToArray();
            var place = saved.HasValue ? WindowPlace.Fit(saved.Value, areas) : null;
            StartPosition = FormStartPosition.Manual;
            MinimumSize = new Size(640, 420);
            Bounds = place ?? fallback;
            if (place.HasValue && maximized) WindowState = FormWindowState.Maximized;
            BackColor = Color.White;
        }

        protected override async void OnLoad(EventArgs e)
        {
            base.OnLoad(e);
            try
            {
                string dir = Path.GetDirectoryName(Application.ExecutablePath);
                CoreWebView2Environment.SetLoaderDllFolderPath(Path.Combine(dir, Environment.Is64BitProcess ? "x64" : "x86"));
                var env = await CoreWebView2Environment.CreateAsync(null, Path.Combine(Program.DataDir, "WebView2"));
                view = await env.CreateCoreWebView2ControllerAsync(Handle);
                view.Bounds = ClientRectangle;
                var web = view.CoreWebView2;
                web.Settings.AreDevToolsEnabled = false;
                web.Settings.AreDefaultContextMenusEnabled = false;
                web.Settings.AreBrowserAcceleratorKeysEnabled = false;
                web.Settings.IsZoomControlEnabled = false;
                web.Settings.IsStatusBarEnabled = false;
                web.SetVirtualHostNameToFolderMapping("mindmap.example", Path.Combine(dir, "editor"), CoreWebView2HostResourceAccessKind.Deny);
                web.NavigationStarting += (s, a) => { if (!a.Uri.StartsWith("https://mindmap.example/")) a.Cancel = true; };
                web.NewWindowRequested += (s, a) => a.Handled = true;
                web.WebMessageReceived += OnMessage;
                web.Navigate("https://mindmap.example/index.html");
                ComeToFront();
                view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            }
            catch (Exception ex) { Program.Fail(ex); Close(); }
        }

        protected override void OnShown(EventArgs e)
        {
            base.OnShown(e);
            ComeToFront();
        }

        // 外掛由 OneNote 透過 dllhost 載入，啟動編輯器的程式不是前景視窗，Windows 會讓新視窗留在 OneNote 後面。
        // 這裡暫時把輸入佇列接到目前的前景視窗再要求切換；仍然失敗時，至少把視窗疊到其他視窗上面。
        [DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
        [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, IntPtr processId);
        [DllImport("kernel32.dll")] static extern uint GetCurrentThreadId();
        [DllImport("user32.dll")] static extern bool AttachThreadInput(uint from, uint to, bool attach);
        [DllImport("user32.dll")] static extern bool SetForegroundWindow(IntPtr window);
        [DllImport("user32.dll")] static extern bool BringWindowToTop(IntPtr window);

        public void ComeToFront()
        {
            if (WindowState == FormWindowState.Minimized) WindowState = FormWindowState.Normal;
            IntPtr front = GetForegroundWindow();
            if (front != Handle)
            {
                uint other = GetWindowThreadProcessId(front, IntPtr.Zero), self = GetCurrentThreadId();
                bool attached = other != 0 && other != self && AttachThreadInput(other, self, true);
                try
                {
                    BringWindowToTop(Handle);
                    SetForegroundWindow(Handle);
                }
                finally { if (attached) AttachThreadInput(other, self, false); }
                if (GetForegroundWindow() != Handle) { TopMost = true; TopMost = false; }
            }
            Activate();
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (view != null && WindowState != FormWindowState.Minimized) view.Bounds = ClientRectangle;
        }

        protected override void OnActivated(EventArgs e)
        {
            base.OnActivated(e);
            if (view != null) view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            if (dirty && e.CloseReason == CloseReason.UserClosing &&
                MessageBox.Show(this, "心智圖還沒放進頁面，要捨棄修改嗎？", "心智圖", MessageBoxButtons.YesNo,
                    MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.Yes) e.Cancel = true;
            base.OnFormClosing(e);
        }

        // 關閉時記下位置和大小。放到最大或縮到最小時，記的是還原後的位置。
        protected override void OnFormClosed(FormClosedEventArgs e)
        {
            try { WindowPlace.Save(WindowState == FormWindowState.Normal ? Bounds : RestoreBounds, WindowState == FormWindowState.Maximized); }
            catch (Exception ex) { Program.Log(ex); }
            base.OnFormClosed(e);
        }

        void Send(object message) { view.CoreWebView2.PostWebMessageAsJson(json.Serialize(message)); }

        void OnMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e)
        {
            try
            {
                var m = json.Deserialize<Dictionary<string, object>>(e.TryGetWebMessageAsString());
                switch ((string)m["type"])
                {
                    case "ready": SendInit(); break;
                    case "dirty": dirty = (bool)m["value"]; break;
                    case "save": Save(m); break;
                    case "open": page.OpenLink((string)m["url"]); break;
                    case "opened":
                        // 從功能區開啟、在清單選了圖之後才知道是哪一張；已經在別的視窗編輯時，關掉這個視窗。
                        if (!Program.Claim(page.PageId, (string)m["id"])) { dirty = false; BeginInvoke((Action)Close); }
                        break;
                    case "pages":
                        Send(new { type = "pages", seq = m["seq"], items = page.FindPages((string)m["query"])
                            .Select(p => new { id = p.Id, title = p.Title, path = p.Path }).ToArray() });
                        break;
                    case "link":
                        var id = (string)m["id"];
                        Send(new { type = "link", title = m["title"], url = page.LinkTo(id), web = page.WebLinkTo(id) });
                        break;
                }
            }
            catch (Exception ex)
            {
                Program.Log(ex);
                Send(new { type = "error", message = "無法存取 OneNote 頁面：" + ex.Message });
            }
        }

        void SendInit()
        {
            string title = page.Title();
            if (mode == "edit")
            {
                Send(new { type = "init", mode, title, view = StartView(), images = page.MindMaps()
                    .Select(i => new { id = i.Id, png = i.Png, alt = i.Alt, selected = imageId == null ? i.Selected : i.Id == imageId }).ToArray() });
                return;
            }
            string outline = mode == "outline" ? page.Outline() : "";
            Send(new { type = "init", mode, title, outline,
                note = mode == "outline" && outline.Length == 0 ? "這一頁沒有可轉換的文字" : "" });
        }

        // 圖片在頁面上的寬高（點）、點擊處在圖上的比例位置，以及滑鼠在編輯器網頁裡的位置（CSS 像素）。
        // 編輯器用這些資料，讓心智圖以和 OneNote 裡差不多的大小、在差不多的位置開啟。
        object StartView()
        {
            try
            {
                var v = page.ViewOf(imageId);
                if (v == null) return null;
                double scale;
                using (var g = CreateGraphics()) scale = g.DpiX / 96.0;
                var origin = PointToScreen(Point.Empty);
                bool known = !double.IsNaN(v[2]);
                return new
                {
                    width = v[0], height = v[1],
                    fx = known ? (double?)v[2] : null, fy = known ? (double?)v[3] : null,
                    cx = (start.X - origin.X) / scale, cy = (start.Y - origin.Y) / scale
                };
            }
            catch (Exception ex) { Program.Log(ex); return null; }   // 讀不到時改用顯示全部
        }

        void Save(Dictionary<string, object> m)
        {
            var id = (string)m["id"];
            string png = (string)m["png"], alt = (string)m["alt"];
            double w = Convert.ToDouble(m["width"]), h = Convert.ToDouble(m["height"]);
            if (id == null) page.Insert(png, alt, w, h); else page.Replace(id, png, alt, w, h);
            dirty = false;
            // 等這次訊息處理完再關閉視窗。
            BeginInvoke((Action)Close);
        }
    }

    // 編輯器視窗的位置與大小紀錄，存在 %LOCALAPPDATA%\OneNoteMindMap\window.txt。
    static class WindowPlace
    {
        static string FilePath { get { return Path.Combine(Program.DataDir, "window.txt"); } }

        public static Rectangle Default(Rectangle area)
        {
            int w = area.Width * 80 / 100, h = area.Height * 80 / 100;
            return new Rectangle(area.X + (area.Width - w) / 2, area.Y + (area.Height - h) / 2, w, h);
        }

        public static Rectangle? Load(out bool maximized)
        {
            maximized = false;
            try
            {
                if (!File.Exists(FilePath)) return null;
                var v = File.ReadAllText(FilePath).Trim().Split(',').Select(t => int.Parse(t.Trim())).ToArray();
                if (v.Length < 4 || v[2] <= 0 || v[3] <= 0) return null;
                maximized = v.Length > 4 && v[4] == 1;
                return new Rectangle(v[0], v[1], v[2], v[3]);
            }
            catch (Exception) { return null; }   // 紀錄壞掉時當作沒有紀錄
        }

        public static void Save(Rectangle r, bool maximized)
        {
            if (r.Width <= 0 || r.Height <= 0) return;
            Directory.CreateDirectory(Program.DataDir);
            File.WriteAllText(FilePath, string.Join(",", r.X, r.Y, r.Width, r.Height, maximized ? 1 : 0));
        }

        // 檢查上次的位置在目前的螢幕上還看得到：標題列要有一段（至少 160×16）在某個螢幕內，
        // 而且視窗在螢幕內的部分，至少是「縮到螢幕大小後」面積的一半。看不到時回傳 null，改用預設位置。
        // 看得到但比所在螢幕還大（例如解析度調低）時，縮到螢幕大小並移進螢幕內。
        public static Rectangle? Fit(Rectangle r, Rectangle[] areas)
        {
            if (areas.Length == 0) return null;
            var title = new Rectangle(r.X + 8, r.Y, Math.Max(0, r.Width - 16), 32);
            bool titleSeen = areas.Any(a => { var i = Rectangle.Intersect(a, title); return i.Width >= 160 && i.Height >= 16; });
            if (!titleSeen) return null;
            var home = areas.OrderByDescending(a => { var i = Rectangle.Intersect(a, r); return (long)i.Width * i.Height; }).First();
            long seen = areas.Sum(a => { var i = Rectangle.Intersect(a, r); return (long)i.Width * i.Height; });
            if (seen * 2 < (long)Math.Min(r.Width, home.Width) * Math.Min(r.Height, home.Height)) return null;
            int w = Math.Min(r.Width, home.Width), h = Math.Min(r.Height, home.Height);
            int x = Math.Max(home.X, Math.Min(r.X, home.Right - w)), y = Math.Max(home.Y, Math.Min(r.Y, home.Bottom - h));
            if (w == r.Width && h == r.Height) { x = r.X; y = Math.Max(home.Y, r.Y); }   // 大小沒變時只把標題列移回螢幕內
            return new Rectangle(x, y, w, h);
        }
    }
}
