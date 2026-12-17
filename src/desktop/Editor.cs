// 編輯器視窗：用 WebView2 顯示共用的編輯器頁面，並負責和 OneNote 交換資料。
using System;
using System.Collections.Generic;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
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
                Application.Run(new EditorForm(args.Length > 0 ? args[0] : "new", args.Length > 1 ? args[1] : null, args.Length > 2 ? args[2] : null));
            }
            catch (Exception ex) { Fail(ex); }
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

        public EditorForm(string mode, string pageId, string imageId)
        {
            this.mode = mode;
            this.imageId = imageId;
            page = new OneNotePage(pageId);
            Text = "心智圖";
            var area = Screen.FromPoint(Cursor.Position).WorkingArea;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(area.Width * 80 / 100, area.Height * 80 / 100);
            Location = new Point(area.X + (area.Width - Width) / 2, area.Y + (area.Height - Height) / 2);
            MinimumSize = new Size(640, 420);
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
                Activate();
                view.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
            }
            catch (Exception ex) { Program.Fail(ex); Close(); }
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
                Send(new { type = "init", mode, title, images = page.MindMaps()
                    .Select(i => new { id = i.Id, png = i.Png, alt = i.Alt, selected = imageId == null ? i.Selected : i.Id == imageId }).ToArray() });
                return;
            }
            string outline = mode == "outline" ? page.Outline() : "";
            Send(new { type = "init", mode, title, outline,
                note = mode == "outline" && outline.Length == 0 ? "這一頁沒有可轉換的文字" : "" });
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
}
