// 安裝程式：只寫入目前 Windows 帳號的資料夾與登錄，不需要系統管理員權限。
using System;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("OneNote 心智圖外掛安裝程式")]
[assembly: AssemblyVersion("1.0.0.0")]

static class Setup
{
    const string Clsid = "{7C1B3A52-5E0D-4E0B-9C5B-3D0B0F6A8E41}";
    const string ProgId = "OneNoteMindMap.Addin";
    const string AddinKey = @"Software\Microsoft\Office\OneNote\AddIns\" + ProgId;
    const string UninstallKey = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\OneNoteMindMap";
    const string Caption = "OneNote 心智圖外掛";
    static readonly string Local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    static readonly string Dir = Path.Combine(Local, "Programs", "OneNoteMindMap");

    [STAThread]
    static int Main(string[] args)
    {
        Application.EnableVisualStyles();
        bool remove = args.Contains("--uninstall");
        try
        {
            if (MessageBox.Show(remove ? "要移除心智圖外掛嗎？頁面上的心智圖圖片會保留。" : "要安裝心智圖外掛嗎？",
                Caption, MessageBoxButtons.OKCancel, MessageBoxIcon.Question) != DialogResult.OK) return 1;
            if (!WaitForClose()) return 1;
            if (remove) Uninstall(); else Install();
            MessageBox.Show(remove ? "已移除。" : "安裝完成。請開啟 OneNote，在「插入」分頁找到「心智圖」。",
                Caption, MessageBoxButtons.OK, MessageBoxIcon.Information);
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, Caption, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 2;
        }
    }

    // OneNote 開著時外掛檔案會被占用，由使用者自行關閉。
    static bool WaitForClose()
    {
        while (Process.GetProcessesByName("ONENOTE").Length > 0 || Process.GetProcessesByName("MindMapEditor").Length > 0)
            if (MessageBox.Show("請先關閉 OneNote 與心智圖編輯器，再按「重試」。", Caption,
                MessageBoxButtons.RetryCancel, MessageBoxIcon.Warning) != DialogResult.Retry) return false;
        return true;
    }

    static void Install()
    {
        Directory.CreateDirectory(Dir);
        using (var zip = new ZipArchive(Assembly.GetExecutingAssembly().GetManifestResourceStream("payload.zip")))
            foreach (var entry in zip.Entries.Where(e => e.Name.Length > 0))
            {
                string path = Path.Combine(Dir, entry.FullName.Replace('/', '\\'));
                Directory.CreateDirectory(Path.GetDirectoryName(path));
                entry.ExtractToFile(path, true);
            }
        string uninstaller = Path.Combine(Dir, "Uninstall.exe");
        File.Copy(Application.ExecutablePath, uninstaller, true);

        Set(@"Software\Classes\" + ProgId, null, Caption);
        Set(@"Software\Classes\" + ProgId + @"\CLSID", null, Clsid);
        string dll = Path.Combine(Dir, "OneNoteMindMap.dll");
        // 同時登錄 64 位元與 32 位元 Office 會讀取的位置。
        foreach (string root in new[] { @"Software\Classes\", @"Software\Classes\WOW6432Node\" })
        {
            string cls = root + @"CLSID\" + Clsid;
            Set(cls, null, Caption);
            Set(cls, "AppID", Clsid);
            Set(cls + @"\ProgId", null, ProgId);
            string server = cls + @"\InprocServer32";
            Set(server, null, "mscoree.dll");
            Set(server, "ThreadingModel", "Both");
            Set(server, "Class", "OneNoteMindMap.Addin");
            Set(server, "Assembly", AssemblyName.GetAssemblyName(dll).FullName);
            Set(server, "RuntimeVersion", "v4.0.30319");
            Set(server, "CodeBase", new Uri(dll).AbsoluteUri);
            Set(root + @"AppID\" + Clsid, "DllSurrogate", "");
        }
        Set(AddinKey, "FriendlyName", "心智圖");
        Set(AddinKey, "Description", "在 OneNote 建立與編輯心智圖");
        Set(AddinKey, "LoadBehavior", 3);

        Set(UninstallKey, "DisplayName", Caption);
        Set(UninstallKey, "DisplayVersion", "1.9.2");
        Set(UninstallKey, "InstallLocation", Dir);
        Set(UninstallKey, "UninstallString", "\"" + uninstaller + "\" --uninstall");
        Set(UninstallKey, "NoModify", 1);
        Set(UninstallKey, "NoRepair", 1);
    }

    static void Uninstall()
    {
        foreach (string key in new[]
        {
            AddinKey, UninstallKey, @"Software\Classes\" + ProgId,
            @"Software\Classes\CLSID\" + Clsid, @"Software\Classes\AppID\" + Clsid,
            @"Software\Classes\WOW6432Node\CLSID\" + Clsid, @"Software\Classes\WOW6432Node\AppID\" + Clsid
        }) Registry.CurrentUser.DeleteSubKeyTree(key, false);

        // 移除程式自己也在安裝資料夾內，所以延後幾秒再刪除資料夾。
        string data = Path.Combine(Local, "OneNoteMindMap");
        Process.Start(new ProcessStartInfo("cmd.exe",
            "/c for /l %i in (1,1,60) do @if exist \"" + Dir + "\" (ping -n 3 127.0.0.1 >nul & rmdir /s /q \"" + Dir + "\" 2>nul) & rmdir /s /q \"" + data + "\" 2>nul")
        { CreateNoWindow = true, UseShellExecute = false, WorkingDirectory = Path.GetTempPath() });
    }

    static void Set(string key, string name, object value)
    {
        using (var k = Registry.CurrentUser.CreateSubKey(key)) k.SetValue(name, value);
    }
}
