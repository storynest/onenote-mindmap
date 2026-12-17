// OneNote 功能區按鈕。由 OneNote 透過 dllhost 載入，只負責開啟編輯器程式。
using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Windows.Forms;

[assembly: AssemblyTitle("OneNote 心智圖外掛")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: ComVisible(false)]

namespace OneNoteMindMap
{
    [ComImport, Guid("B65AD801-ABAF-11D0-BB8B-00A0C90F2744"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    public interface IDTExtensibility2
    {
        [DispId(1)] void OnConnection([MarshalAs(UnmanagedType.IDispatch)] object application, int connectMode,
            [MarshalAs(UnmanagedType.IDispatch)] object addInInst, [MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_VARIANT)] ref Array custom);
        [DispId(2)] void OnDisconnection(int removeMode, [MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_VARIANT)] ref Array custom);
        [DispId(3)] void OnAddInsUpdate([MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_VARIANT)] ref Array custom);
        [DispId(4)] void OnStartupComplete([MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_VARIANT)] ref Array custom);
        [DispId(5)] void OnBeginShutdown([MarshalAs(UnmanagedType.SafeArray, SafeArraySubType = VarEnum.VT_VARIANT)] ref Array custom);
    }

    [ComImport, Guid("000C0396-0000-0000-C000-000000000046"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    public interface IRibbonExtensibility
    {
        [DispId(1)] [return: MarshalAs(UnmanagedType.BStr)] string GetCustomUI([MarshalAs(UnmanagedType.BStr)] string ribbonId);
    }

    [ComVisible(true), Guid("7C1B3A52-5E0D-4E0B-9C5B-3D0B0F6A8E41"), ProgId("OneNoteMindMap.Addin"),
     ClassInterface(ClassInterfaceType.AutoDispatch)]
    public class Addin : IDTExtensibility2, IRibbonExtensibility
    {
        const string Ui = @"<customUI xmlns='http://schemas.microsoft.com/office/2009/07/customui'>
  <ribbon><tabs><tab idMso='TabInsert'>
    <group id='mindMapGroup' label='心智圖'>
      <button id='mindNew' label='新增心智圖' size='large' getImage='GetIcon' onAction='OnNew' screentip='新增心智圖' supertip='開啟編輯視窗，完成後放進目前頁面。'/>
      <button id='mindEdit' label='編輯心智圖' size='large' getImage='GetIcon' onAction='OnEdit' screentip='編輯心智圖' supertip='修改選取的心智圖圖片。沒有選取時，列出這一頁的心智圖。'/>
      <button id='mindOutline' label='條列轉心智圖' size='large' getImage='GetIcon' onAction='OnOutline' screentip='條列轉心智圖' supertip='依縮排層級，把選取的條列或游標所在的文字區塊轉成心智圖。'/>
    </group>
  </tab></tabs></ribbon></customUI>";

        DoubleClickWatcher watcher;

        public void OnConnection(object application, int connectMode, object addInInst, ref Array custom)
        {
            watcher = new DoubleClickWatcher((page, image) => Open("edit \"" + page + "\" \"" + image + "\""));
        }
        public void OnDisconnection(int removeMode, ref Array custom)
        {
            if (watcher != null) watcher.Stop();
            watcher = null;
            Release();
        }
        public void OnAddInsUpdate(ref Array custom) { }
        public void OnStartupComplete(ref Array custom) { }
        public void OnBeginShutdown(ref Array custom) { Release(); }

        // 放開 OneNote 傳來的物件，讓 OneNote 能正常結束。
        static void Release()
        {
            GC.Collect();
            GC.WaitForPendingFinalizers();
        }

        public string GetCustomUI(string ribbonId) { return Ui; }

        [ComVisible(true)] public void OnNew(object control) { Open("new"); }
        [ComVisible(true)] public void OnEdit(object control) { Open("edit"); }
        [ComVisible(true)] public void OnOutline(object control) { Open("outline"); }

        [DllImport("user32.dll")] static extern bool AllowSetForegroundWindow(int processId);

        static void Open(string arguments)
        {
            try
            {
                string dir = Path.GetDirectoryName(new Uri(Assembly.GetExecutingAssembly().CodeBase).LocalPath);
                AllowSetForegroundWindow(-1);
                Process.Start(new ProcessStartInfo(Path.Combine(dir, "MindMapEditor.exe"), arguments) { UseShellExecute = false });
            }
            catch (Exception ex)
            {
                MessageBox.Show("無法開啟心智圖編輯器：" + ex.Message, "心智圖", MessageBoxButtons.OK, MessageBoxIcon.Error);
            }
        }

        [DllImport("ole32.dll", PreserveSig = false)]
        static extern void CreateStreamOnHGlobal(IntPtr memory, bool deleteOnRelease, out IStream stream);

        [ComVisible(true)]
        public IStream GetIcon(object control)
        {
            string id = (string)control.GetType().InvokeMember("Id", BindingFlags.GetProperty, null, control, null);
            using (var bmp = Icons.Draw(id))
            using (var ms = new MemoryStream())
            {
                bmp.Save(ms, ImageFormat.Png);
                IStream stream;
                CreateStreamOnHGlobal(IntPtr.Zero, true, out stream);
                stream.Write(ms.ToArray(), (int)ms.Length, IntPtr.Zero);
                stream.Seek(0, 0, IntPtr.Zero);
                return stream;
            }
        }
    }

    static class Icons
    {
        public static Bitmap Draw(string id)
        {
            var bmp = new Bitmap(32, 32, PixelFormat.Format32bppArgb);
            using (var g = Graphics.FromImage(bmp))
            using (var line = new Pen(Color.FromArgb(0x5B, 0x6B, 0x7F), 2))
            using (var dark = new SolidBrush(Color.FromArgb(0x27, 0x36, 0x4B)))
            using (var blue = new SolidBrush(Color.FromArgb(0x2F, 0x6F, 0xDE)))
            using (var red = new SolidBrush(Color.FromArgb(0xD9, 0x54, 0x2B)))
            using (var green = new SolidBrush(Color.FromArgb(0x2E, 0x8B, 0x57)))
            using (var mark = new Pen(green.Color, 3))
            {
                g.SmoothingMode = SmoothingMode.AntiAlias;
                if (id == "mindOutline")
                {
                    foreach (int y in new[] { 6, 16, 26 }) g.DrawLine(line, 2, y, y == 6 ? 12 : 10, y);
                    g.DrawLine(line, 13, 16, 18, 16);
                    g.DrawLine(line, 15, 13, 18, 16);
                    g.DrawLine(line, 15, 19, 18, 16);
                }
                else
                {
                    foreach (int y in new[] { 6, 16, 26 }) g.DrawBezier(line, 9, 16, 17, 16, 14, y, 20, y);
                    g.FillEllipse(dark, 2, 10, 12, 12);
                }
                g.FillRectangle(blue, 21, 3, 9, 6);
                g.FillRectangle(red, 21, 13, 9, 6);
                if (id == "mindNew") { g.DrawLine(mark, 20, 26, 30, 26); g.DrawLine(mark, 25, 21, 25, 31); }
                else if (id == "mindEdit") g.DrawLine(mark, 20, 30, 29, 22);
                else g.FillRectangle(green, 21, 23, 9, 6);
            }
            return bmp;
        }
    }
}
