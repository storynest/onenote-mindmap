// 讀寫 OneNote 頁面。
using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using System.Net;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;
using System.Xml.Linq;

namespace OneNoteMindMap
{
    class PageImage
    {
        public string Id, Png, Alt;
        public bool Selected;
    }

    class PageLink
    {
        public string Id, Title, Path;
    }

    enum PageInfo { Basic = 0, BinaryData = 1, Selection = 2, BinaryDataSelection = 3 }

    // OneNote 的 COM 介面。只宣告用到的方法，Unused 是沒有用到的位置，順序不能變動。
    // 自行宣告後，安裝程式不必附上微軟的 Interop 元件。
    [ComImport, Guid("452AC71A-B655-4967-A208-A4CC39DD7949"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    interface IOneNote
    {
        void GetHierarchy(string startId, int scope, out string xml, int schema);
        void Unused1();
        void Unused2();
        void Unused3();
        void Unused4();
        void Unused5();
        void Unused6();
        void GetPageContent(string pageId, out string xml, int info, int schema);
        void UpdatePageContent(string xml, DateTime expectedLastModified, int schema, [MarshalAs(UnmanagedType.VariantBool)] bool force);
        void GetBinaryPageContent(string pageId, string callbackId, out string base64);
        void Unused10();
        void Unused11();
        void NavigateToUrl(string url, [MarshalAs(UnmanagedType.VariantBool)] bool newWindow);
        void Unused13();
        void Unused14();
        void GetHyperlinkToObject(string id, string contentId, out string link);
        void Unused16();
        void Unused17();
        void Unused18();
        void Unused19();
        void Unused20();
        void Unused21();
        void Unused22();
        IOneNoteWindows Windows();
        void Unused24();
        void Unused25();
        void Unused26();
        void Unused27();
        void GetWebHyperlinkToObject(string id, string contentId, out string link);
    }

    [ComImport, Guid("6D4B9C3E-CC05-493F-85E2-43D1006DF96A"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    interface IOneNoteWindows
    {
        void Unused0();
        void Unused1();
        void Unused2();
        IOneNoteWindow CurrentWindow();
    }

    [ComImport, Guid("8E8304B8-CBD1-44F8-B0E8-89C625B2002E"), InterfaceType(ComInterfaceType.InterfaceIsDual)]
    interface IOneNoteWindow
    {
        ulong WindowHandle();
        string CurrentPageId();
    }

    class OneNoteApp
    {
        const int Schema2013 = 2, ScopePages = 4;
        readonly IOneNote app = (IOneNote)Activator.CreateInstance(Type.GetTypeFromCLSID(new Guid("D7FAC39E-7FF1-49AA-98CF-A1DDD316337E"), true));

        public string CurrentPageId()
        {
            var w = app.Windows().CurrentWindow();
            return w == null ? null : w.CurrentPageId();
        }
        public string PageContent(string page, PageInfo info) { string s; app.GetPageContent(page, out s, (int)info, Schema2013); return s; }
        public string BinaryContent(string page, string id) { string s; app.GetBinaryPageContent(page, id, out s); return s; }
        public string AllPages() { string s; app.GetHierarchy("", ScopePages, out s, Schema2013); return s; }
        public string Link(string id) { string s; app.GetHyperlinkToObject(id, "", out s); return s; }
        public string WebLink(string id) { string s; app.GetWebHyperlinkToObject(id, "", out s); return s; }
        public void Update(string xml) { app.UpdatePageContent(xml, DateTime.MinValue, Schema2013, false); }
        public void Navigate(string url) { app.NavigateToUrl(url, false); }
    }

    class OneNotePage
    {
        const string AltPrefix = "心智圖：";
        static readonly XNamespace Ns = "http://schemas.microsoft.com/office/onenote/2013/onenote";

        readonly OneNoteApp app = new OneNoteApp();
        readonly string pageId;
        List<PageLink> pages;
        string sectionPath;

        public OneNotePage(string id)
        {
            pageId = id ?? Retry(() => app.CurrentPageId());
            if (string.IsNullOrEmpty(pageId)) throw new InvalidOperationException("請先在 OneNote 開啟一個頁面，再按心智圖按鈕。");
        }

        // OneNote 忙碌時會暫時拒絕呼叫，稍等後重試。
        static T Retry<T>(Func<T> call)
        {
            for (int i = 0; ; i++)
            {
                try { return call(); }
                catch (COMException ex)
                {
                    bool busy = ex.ErrorCode == unchecked((int)0x8001010A) || ex.ErrorCode == unchecked((int)0x80010001);
                    if (!busy || i >= 10) throw;
                    Thread.Sleep(300);
                }
            }
        }

        XElement Load(PageInfo info)
        {
            string xml = Retry(() => app.PageContent(pageId, info));
            return XElement.Parse(xml, LoadOptions.PreserveWhitespace);
        }

        void Update(XElement content)
        {
            var page = new XElement(Ns + "Page", new XAttribute(XNamespace.Xmlns + "one", Ns), new XAttribute("ID", pageId), content);
            Retry(() =>
            {
                app.Update(page.ToString(SaveOptions.DisableFormatting));
                return 0;
            });
        }

        // 圖片沒有自己的代號時，改用所在段落的代號。
        static string IdOf(XElement image)
        {
            return image.AncestorsAndSelf().Select(e => (string)e.Attribute("objectID")).FirstOrDefault(s => s != null);
        }

        static bool IsSelected(XElement e) { return (string)e.Attribute("selected") == "all"; }

        public string Title()
        {
            var title = Load(PageInfo.Basic).Element(Ns + "Title");
            return title == null ? "" : string.Join(" ", title.Descendants(Ns + "T").Select(t => Plain(t.Value))).Trim();
        }

        // 找出使用者指的是哪一張圖片。
        // 單擊圖片時，OneNote 會標示為已選取。點兩下時不會選取，而是在點擊處放一個空白文字區塊，所以改用座標對應。
        static XElement ImageAtCursor(XElement page)
        {
            var selected = page.Descendants(Ns + "Image").Where(i => IsSelected(i) || IsSelected(i.Parent) && i.Parent.Name == Ns + "OE").ToList();
            if (selected.Count > 0) return selected.Count == 1 ? selected[0] : null;

            var caret = Caret(page);
            if (caret == null) return null;
            double x = CaretX(caret), y = CaretY(caret);
            const double slack = 8;   // OneNote 放置游標時會對齊行距，容許少量誤差。
            foreach (var top in page.Elements().Where(e => e != caret && (e.Name == Ns + "Image" || e.Name == Ns + "Outline")).Reverse())
            {
                var pos = top.Element(Ns + "Position");
                var size = top.Element(Ns + "Size");
                double left = Number(pos, "x"), head = Number(pos, "y");
                if (x < left - slack || x > left + Number(size, "width") + slack || y < head - slack || y > head + Number(size, "height") + slack) continue;
                var found = top.Name == Ns + "Image" ? top : ImageInOutline(top, y - head);
                if (found != null) return found;
            }
            return null;
        }

        // OneNote 不提供段落的座標。圖片高度已知，其餘高度平均分給文字段落，估算出最接近的圖片。
        static XElement ImageInOutline(XElement outline, double y)
        {
            var rows = outline.Descendants(Ns + "OE").ToList();
            Func<XElement, double> height = r => Number(r.Elements(Ns + "Image").Elements(Ns + "Size").FirstOrDefault(), "height");
            int unknown = rows.Count(r => height(r) == 0);
            double rest = Math.Max(0, Number(outline.Element(Ns + "Size"), "height") - rows.Sum(height)), at = 0, best = double.MaxValue;
            XElement found = null;
            foreach (var row in rows)
            {
                double h = height(row);
                if (h == 0) h = rest / unknown;
                double gap = Math.Max(0, Math.Max(at - y, y - at - h));
                var image = row.Element(Ns + "Image");
                if (image != null && gap < best) { best = gap; found = image; }
                at += h;
            }
            return found;
        }

        // 游標落在心智圖的連結節點上時，傳回該連結。位置無法確定時傳回 null，由編輯器開啟。
        static string LinkAtCursor(XElement image, XElement page, Func<string, string> binary)
        {
            var caret = Caret(page);
            var top = image.AncestorsAndSelf().First(e => e.Parent.Name == Ns + "Page");
            var size = image.Element(Ns + "Size");
            if (caret == null || size == null) return null;
            double left = Number(top.Element(Ns + "Position"), "x"), head = Number(top.Element(Ns + "Position"), "y");
            double width = Number(size, "width"), height = Number(size, "height");
            if (top != image)
            {
                // 文字段落的高度無從得知，只有圖片是文字區塊的第一段或最後一段時，位置才算得準。
                var rows = top.Descendants(Ns + "OE").ToList();
                if (rows.Any(r => r.Ancestors(Ns + "OE").Any())) return null;
                int at = rows.IndexOf(image.Parent);
                if (at == rows.Count - 1) head += Number(top.Element(Ns + "Size"), "height") - height;
                else if (at != 0) return null;
            }
            var callback = image.Element(Ns + "CallbackID");
            if (callback == null || width <= 0 || height <= 0) return null;
            string json = ReadLinks(Convert.FromBase64String(binary((string)callback.Attribute("callbackID"))));
            if (json == null) return null;

            double x = CaretX(caret) - left, y = CaretY(caret) - head, best = 5;   // 容許 5 點的座標誤差。
            string found = null;
            foreach (object[] spot in new JavaScriptSerializer { MaxJsonLength = int.MaxValue }.Deserialize<object[][]>(json))
            {
                double l = Convert.ToDouble(spot[0]) * width, t = Convert.ToDouble(spot[1]) * height;
                double r = l + Convert.ToDouble(spot[2]) * width, b = t + Convert.ToDouble(spot[3]) * height;
                double gap = Math.Max(Math.Max(l - x, x - r), Math.Max(t - y, y - b));
                if (gap < best) { best = gap; found = (string)spot[4]; }
            }
            return found;
        }

        // 從 PNG 的 iTXt 區塊讀出連結位置。
        static string ReadLinks(byte[] png)
        {
            const string keyword = "onenote-mindmap-links\0";
            for (int p = 8; p + 12 <= png.Length;)
            {
                int length = png[p] << 24 | png[p + 1] << 16 | png[p + 2] << 8 | png[p + 3];
                if (length < 0 || length > png.Length - p - 12) return null;
                int head = keyword.Length + 4;
                if (Encoding.ASCII.GetString(png, p + 4, 4) == "iTXt" && length >= head && Encoding.ASCII.GetString(png, p + 8, keyword.Length) == keyword)
                    return Encoding.UTF8.GetString(png, p + 8 + head, length - head);
                p += 12 + length;
            }
            return null;
        }

        static XElement Caret(XElement page)
        {
            return page.Elements(Ns + "Outline").FirstOrDefault(o => o.Attribute("selected") != null && Plain(o.Value).Length == 0 && !o.Descendants(Ns + "Image").Any());
        }
        static double CaretX(XElement caret) { return Number(caret.Element(Ns + "Position"), "x"); }
        static double CaretY(XElement caret) { return Number(caret.Element(Ns + "Position"), "y") + Number(caret.Element(Ns + "Size"), "height") / 2; }

        // 傳回游標所指心智圖的代號，指的不是心智圖時傳回 null。不讀圖片內容，速度較快。
        // 游標落在連結節點上時，link 是該連結。
        public string MindMapAtCursor(out string link)
        {
            link = null;
            var page = Load(PageInfo.Selection);
            var image = ImageAtCursor(page);
            if (image == null || !((string)image.Attribute("alt") ?? "").StartsWith(AltPrefix)) return null;
            link = LinkAtCursor(image, page, id => Retry(() => app.BinaryContent(pageId, id)));
            return IdOf(image);
        }

        public string PageId { get { return pageId; } }

        public List<PageImage> MindMaps()
        {
            var list = new List<PageImage>();
            var page = Load(PageInfo.BinaryDataSelection);
            var target = ImageAtCursor(page);
            foreach (var image in page.Descendants(Ns + "Image"))
            {
                string alt = (string)image.Attribute("alt") ?? "", data = (string)image.Element(Ns + "Data") ?? "", id = IdOf(image);
                if (id == null || (!alt.StartsWith(AltPrefix) && !HasMapData(data))) continue;
                list.Add(new PageImage { Id = id, Png = data, Alt = alt, Selected = image == target });
            }
            return list;
        }

        // 心智圖資料固定放在 PNG 開頭，檢查前 198 個位元組即可。
        static bool HasMapData(string base64)
        {
            string head = Regex.Replace(base64.Substring(0, Math.Min(base64.Length, 400)), @"\s", "");
            head = head.Substring(0, Math.Min(264, head.Length / 4 * 4));
            try { return Encoding.ASCII.GetString(Convert.FromBase64String(head)).Contains("onenote-mindmap"); }
            catch (FormatException) { return false; }
        }

        // ---- 頁面連結 ----

        // 沒有輸入關鍵字時列出同一分區的頁面，有輸入時搜尋所有已開啟筆記本的頁面名稱。
        public List<PageLink> FindPages(string query)
        {
            if (pages == null) LoadPages();
            var words = (query ?? "").Split(new[] { ' ', '\u3000' }, StringSplitOptions.RemoveEmptyEntries);
            var hits = words.Length == 0
                ? pages.Where(p => p.Path == sectionPath && p.Id != pageId)
                : pages.Where(p => words.All(w => Has(p.Title, w) || Has(p.Path, w))).OrderBy(p => words.All(w => Has(p.Title, w)) ? 0 : 1);
            return hits.Take(60).ToList();
        }

        static bool Has(string text, string word) { return text.IndexOf(word, StringComparison.OrdinalIgnoreCase) >= 0; }

        void LoadPages()
        {
            string xml = Retry(() => app.AllPages());
            pages = XElement.Parse(xml).Descendants(Ns + "Page")
                .Where(p => !p.AncestorsAndSelf().Any(a => (string)a.Attribute("isInRecycleBin") == "true" || (string)a.Attribute("isRecycleBin") == "true"))
                .Select(p => new PageLink
                {
                    Id = (string)p.Attribute("ID"),
                    Title = (string)p.Attribute("name") ?? "",
                    Path = string.Join(" > ", p.Ancestors().Reverse().Select(a => (string)a.Attribute("name")).Where(n => n != null))
                }).ToList();
            sectionPath = pages.Where(p => p.Id == pageId).Select(p => p.Path).FirstOrDefault();
        }

        public string LinkTo(string id)
        {
            return Retry(() => app.Link(id));
        }

        // 存在本機的筆記本沒有網頁版連結。
        public string WebLinkTo(string id)
        {
            try { return Retry(() => app.WebLink(id)); }
            catch (COMException) { return null; }
        }

        // 只開啟網頁、郵件與 OneNote 連結，其他類型一律略過。
        public void OpenLink(string url)
        {
            Uri uri;
            if (url.StartsWith("onenote:", StringComparison.OrdinalIgnoreCase)) Retry(() => { app.Navigate(url); return 0; });
            else if (Uri.TryCreate(url, UriKind.Absolute, out uri) && (uri.Scheme == "https" || uri.Scheme == "http" || uri.Scheme == "mailto"))
                System.Diagnostics.Process.Start(uri.AbsoluteUri);
        }

        // ---- 條列 ----

        // 段落含有連結時，把第一個連結附在文字後面，格式和心智圖的文字大綱相同。
        static string WithLink(string html)
        {
            string text = Plain(html);
            var m = Regex.Match(html, "<a\\s[^>]*?href\\s*=\\s*[\"']([^\"']+)[\"']", RegexOptions.IgnoreCase);
            return text.Length == 0 || !m.Success ? text
                : text + " <" + Regex.Replace(WebUtility.HtmlDecode(m.Groups[1].Value).Trim(), @"\s", "%20") + ">";
        }

        static string Plain(string html)
        {
            html = Regex.Replace(html, @"\s*\r?\n\s*", " ");
            html = Regex.Replace(html, @"<br\s*/?>", " ⏎ ", RegexOptions.IgnoreCase);
            return WebUtility.HtmlDecode(Regex.Replace(html, "<[^>]+>", "")).Replace(' ', ' ').Trim();
        }

        static bool HasSelectedText(XElement oe)
        {
            return oe.Elements(Ns + "T").Any(t => IsSelected(t) && Plain(t.Value).Length > 0);
        }

        static void Collect(XElement parent, int depth, Func<XElement, bool> include, StringBuilder sb)
        {
            foreach (var oe in parent.Elements(Ns + "OE"))
            {
                string text = WithLink(string.Concat(oe.Elements(Ns + "T").Select(t => t.Value)));
                if (text.Length > 0 && include(oe)) sb.Append('\t', depth).Append(text).Append('\n');
                int next = text.Length > 0 ? depth + 1 : depth;
                foreach (var cell in oe.Elements(Ns + "Table").Elements(Ns + "Row").Elements(Ns + "Cell"))
                    foreach (var c in cell.Elements(Ns + "OEChildren")) Collect(c, next, include, sb);
                foreach (var c in oe.Elements(Ns + "OEChildren")) Collect(c, next, include, sb);
            }
        }

        // 選取兩段以上時只轉選取範圍，否則轉游標所在的文字區塊，再沒有就轉整頁。
        public string Outline()
        {
            var outlines = Load(PageInfo.Selection).Elements(Ns + "Outline").ToList();
            var chosen = new HashSet<XElement>(outlines.Descendants(Ns + "OE").Where(HasSelectedText));
            Func<XElement, bool> include = oe => true;
            if (chosen.Count >= 2) include = chosen.Contains;
            else
            {
                var here = outlines.Where(o => o.DescendantsAndSelf().Any(e => e.Attribute("selected") != null)).ToList();
                if (here.Count > 0) outlines = here;
            }
            var sb = new StringBuilder();
            foreach (var c in outlines.Elements(Ns + "OEChildren")) Collect(c, 0, include, sb);
            return sb.ToString();
        }

        // ---- 寫入 ----

        static string Text(double v) { return v.ToString("0.##", CultureInfo.InvariantCulture); }

        static double Number(XElement e, string name)
        {
            double v;
            return e != null && double.TryParse((string)e.Attribute(name), NumberStyles.Float, CultureInfo.InvariantCulture, out v) ? v : 0;
        }

        static XElement SizeOf(double w, double h)
        {
            return new XElement(Ns + "Size", new XAttribute("width", Text(w)), new XAttribute("height", Text(h)), new XAttribute("isSetByUser", "true"));
        }

        // 放在現有內容下方，避免蓋到筆記。
        public void Insert(string png, string alt, double width, double height)
        {
            double bottom = 72;
            foreach (var e in Load(PageInfo.Basic).Elements())
            {
                var pos = e.Element(Ns + "Position");
                if (pos != null) bottom = Math.Max(bottom, Number(pos, "y") + Number(e.Element(Ns + "Size"), "height"));
            }
            Update(new XElement(Ns + "Image", new XAttribute("format", "png"), new XAttribute("alt", alt),
                new XElement(Ns + "Position", new XAttribute("x", "36"), new XAttribute("y", Text(bottom + 18))),
                SizeOf(width, height), new XElement(Ns + "Data", png)));
        }

        public void Replace(string id, string png, string alt, double width, double height)
        {
            var image = Load(PageInfo.BinaryData).Descendants(Ns + "Image").FirstOrDefault(i => IdOf(i) == id);
            if (image == null) throw new InvalidOperationException("頁面上找不到原本的心智圖，它可能已被刪除或搬走。");
            var top = image.AncestorsAndSelf().First(e => e.Parent.Name == Ns + "Page");
            var position = image.Element(Ns + "Position");
            image.SetAttributeValue("alt", alt);
            image.SetAttributeValue("format", "png");
            image.RemoveNodes();
            image.Add(position, SizeOf(width, height), new XElement(Ns + "Data", png));
            top.Remove();
            Update(top);
        }
    }
}
