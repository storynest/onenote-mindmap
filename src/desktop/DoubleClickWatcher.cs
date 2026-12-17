// 偵測在 OneNote 頁面上點兩下心智圖。
// OneNote 沒有提供圖片的點擊事件，所以接收 Windows 的滑鼠按下通知。
// 只看左鍵按下的時間與位置，不記錄、不攔截，也不接收鍵盤。
using System;
using System.Drawing;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace OneNoteMindMap
{
    public sealed class DoubleClickWatcher
    {
        readonly Action<string, string> open;   // 頁面代號、圖片代號
        readonly Thread thread;
        readonly ManualResetEvent ready = new ManualResetEvent(false);
        Sink sink;

        public DoubleClickWatcher(Action<string, string> open)
        {
            this.open = open;
            thread = new Thread(Run) { IsBackground = true };
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
        }

        public void Stop()
        {
            if (!ready.WaitOne(2000) || sink == null) return;
            PostMessage(sink.Handle, WmClose, IntPtr.Zero, IntPtr.Zero);
            thread.Join(2000);
        }

        void Run()
        {
            try
            {
                sink = new Sink(OnDoubleClick);
                ready.Set();
                Application.Run();
            }
            catch (Exception) { ready.Set(); }   // 偵測失敗時，功能區按鈕仍可使用。
        }

        void OnDoubleClick()
        {
            // 等 OneNote 處理完點擊、更新游標位置後再讀取。
            Thread.Sleep(120);
            try
            {
                var page = new OneNotePage(null);
                string link, image = page.MindMapAtCursor(out link);
                if (link != null) page.OpenLink(link);
                else if (image != null) open(page.PageId, image);
            }
            catch (Exception) { }   // OneNote 忙碌或沒有開啟頁面時略過這次點擊。
            finally
            {
                // 放開 OneNote 物件，避免影響 OneNote 關閉。
                GC.Collect();
                GC.WaitForPendingFinalizers();
            }
        }

        const int WmInput = 0x00FF, WmClose = 0x0010;

        sealed class Sink : NativeWindow
        {
            readonly Action doubleClick;
            int lastTime;
            Point lastPoint;
            bool armed;

            public Sink(Action doubleClick)
            {
                this.doubleClick = doubleClick;
                CreateHandle(new CreateParams { Parent = new IntPtr(-3) });
                var device = new RawInputDevice { Page = 1, Usage = 2, Flags = 0x100, Target = Handle };
                if (!RegisterRawInputDevices(new[] { device }, 1, Marshal.SizeOf(typeof(RawInputDevice))))
                    throw new InvalidOperationException("無法接收滑鼠通知");
            }

            protected override void WndProc(ref Message m)
            {
                if (m.Msg == WmInput && IsLeftDown(m.LParam)) Click();
                if (m.Msg == WmClose)
                {
                    DestroyHandle();
                    Application.ExitThread();
                    return;
                }
                base.WndProc(ref m);
            }

            void Click()
            {
                int now = Environment.TickCount;
                var at = Cursor.Position;
                var size = SystemInformation.DoubleClickSize;
                bool second = armed && unchecked(now - lastTime) <= SystemInformation.DoubleClickTime &&
                    Math.Abs(at.X - lastPoint.X) <= size.Width && Math.Abs(at.Y - lastPoint.Y) <= size.Height;
                armed = !second;
                lastTime = now;
                lastPoint = at;
                if (second && IsPageCanvas(at)) doubleClick();
            }

            static bool IsPageCanvas(Point at)
            {
                var name = new StringBuilder(64);
                GetClassName(WindowFromPoint(at), name, name.Capacity);
                return name.ToString() == "OneNote::DocumentCanvas";
            }

            static bool IsLeftDown(IntPtr handle)
            {
                int header = 8 + 2 * IntPtr.Size, size = 0;
                GetRawInputData(handle, 0x10000003, IntPtr.Zero, ref size, header);
                if (size < header + 6) return false;
                IntPtr buffer = Marshal.AllocHGlobal(size);
                try
                {
                    if (GetRawInputData(handle, 0x10000003, buffer, ref size, header) <= 0) return false;
                    // 標頭後面先是 4 個位元組的旗標，再來是按鍵旗標，左鍵按下是 1。
                    return Marshal.ReadInt32(buffer) == 0 && (Marshal.ReadInt16(buffer, header + 4) & 1) != 0;
                }
                finally { Marshal.FreeHGlobal(buffer); }
            }
        }

        [StructLayout(LayoutKind.Sequential)]
        struct RawInputDevice { public ushort Page, Usage; public int Flags; public IntPtr Target; }

        [DllImport("user32.dll", SetLastError = true)]
        static extern bool RegisterRawInputDevices(RawInputDevice[] devices, int count, int size);
        [DllImport("user32.dll")]
        static extern int GetRawInputData(IntPtr input, int command, IntPtr data, ref int size, int headerSize);
        [DllImport("user32.dll")]
        static extern IntPtr WindowFromPoint(Point point);
        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        static extern int GetClassName(IntPtr window, StringBuilder name, int max);
        [DllImport("user32.dll")]
        static extern bool PostMessage(IntPtr window, int message, IntPtr w, IntPtr l);
    }
}
