#!/usr/bin/env python3
"""讀取與產生 OneNote 心智圖。只用 Python 標準函式庫；build 另外需要 Edge 或 Chrome。

  read  <心智圖.png | 頁面.xml | 大綱.txt> [--json]   輸出大綱，或完整資料
  build <大綱.txt | 資料.json> -o 輸出.png [--theme 名稱] [--layout both|right] [--page-id ID]
        [--keep 原圖.png|頁面.xml] [--replace 頁面.xml] [--object-id ID] [--push]
  fetch <頁面代號> -o 頁面.xml                         透過 OneNote MCP 讀取頁面（含圖片資料）
  onenote <工具名稱> [參數=值 ...]                     直接呼叫 OneNote MCP 的工具

--push、fetch、onenote 會自行啟動 OneNote MCP 程式，位置用 --mcp 或環境變數 ONENOTE_MCP_EXE 指定。
"""
import argparse, base64, html, json, os, re, shutil, struct, subprocess, sys, tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

KEYWORD = b"onenote-mindmap\0"
PREFIX = "心智圖："
NS = "http://schemas.microsoft.com/office/onenote/2013/onenote"
THEMES = {"標準": "", "沉穩": "calm", "柔和": "soft", "大地": "earth", "藍色": "blue", "灰階": "mono"}


def map_data(png):
    """從 PNG 的 iTXt 區塊取出完整資料，不是外掛產生的圖片時傳回 None。"""
    if png[:8] != b"\x89PNG\r\n\x1a\n":
        return None
    p = 8
    while p + 12 <= len(png):
        size, kind = struct.unpack(">I4s", png[p:p + 8])
        body = png[p + 8:p + 8 + size]
        if kind == b"iTXt" and body.startswith(KEYWORD):
            return json.loads(body[len(KEYWORD) + 4:].decode("utf-8"))
        p += 12 + size
    return None


def outline(data):
    """把完整資料轉成大綱，格式與外掛寫入替代文字的內容相同。"""
    order, count, lines = [], {}, []
    flat = lambda n: " ".join(n.get("text", "").split()) or ("[圖片]" if n.get("img") else "[空白]")

    def visit(n, depth, path):
        full = path + [flat(n)]
        order.append((flat(n), " ＞ ".join(full)))
        count[flat(n)] = count.get(flat(n), 0) + 1
        text = n.get("text", "")
        line = "\t" * depth + {"done": "[x] ", "todo": "[ ] "}.get(n.get("task"), "")
        line += text.replace("\n", " ⏎ ") if text.strip() else flat(n)
        if n.get("tags"):
            line += " 〔標籤：" + "、".join(n["tags"]) + "〕"
        if n.get("link"):
            line += " <" + n["link"] + ">"
        lines.append(line)
        if n.get("note"):
            lines.append("\t" * (depth + 1) + "※備註：" + re.sub(r"\r?\n", " ⏎ ", n["note"].strip()))
        for c in n.get("children", []):
            visit(c, depth + 1, full)

    visit(data["root"], 0, [])
    name = lambda i: order[i][1] if count[order[i][0]] > 1 else order[i][0]
    for r in data.get("rels", []):
        lines.append("〔關聯〕'%s' → '%s'" % (name(r["from"]), name(r["to"])) + ("：'%s'" % " ".join(r["text"].split()) if r.get("text") else ""))
    return "\n".join(lines)


def nodes(n):
    yield n
    for c in n.get("children", []):
        yield from nodes(c)


def parse_page(text):
    """解析頁面 XML。OneNote 把替代文字裡的 Tab 原樣輸出，直接解析會變成空白，縮排就不見了。"""
    keep = lambda m: m.group(0).replace("\t", "&#9;").replace("\r", "").replace("\n", "&#10;")
    return ET.fromstring(re.sub(r'\balt="[^"]*"', keep, text))


def find_maps(path):
    """傳回 [(代號, 完整資料或 None, 大綱)]。"""
    raw = Path(path).read_bytes()
    if raw[:4] == b"\x89PNG":
        data = map_data(raw)
        return [("", data, outline(data))] if data else []
    text = raw.decode("utf-8-sig")
    if not text.lstrip().startswith("<"):
        return [("", None, text.removeprefix(PREFIX).strip("\n"))]
    found = []

    def visit(e, object_id):
        object_id = e.get("objectID") or object_id
        if e.tag.endswith("}Image"):
            alt, node = e.get("alt") or "", e.find("{*}Data")
            data = map_data(base64.b64decode(node.text)) if node is not None and node.text else None
            if data or alt.startswith(PREFIX):
                found.append((object_id, data, outline(data) if data else alt.removeprefix(PREFIX)))
        for c in e:
            visit(c, object_id)

    visit(parse_page(text), "")
    return found


def pick(maps, object_id, what):
    """選出要處理的那一張，同頁有多張時必須指定代號。"""
    if object_id:
        maps = [m for m in maps if m[0] == object_id]
    if len(maps) != 1:
        sys.exit("%s：找到 %d 張心智圖，請用 --object-id 指定其中一張" % (what, len(maps)))
    return maps[0]


def replace_xml(page, object_id, out):
    """產生只更新這張心智圖的頁面 XML，同一文字區塊的其他內容保留。"""
    ET.register_namespace("one", NS)
    root = parse_page(Path(page).read_text("utf-8-sig"))
    target = pick(find_maps(page), object_id, "要更新的頁面")[0]
    parents = {c: e for e in root.iter() for c in e}

    def id_of(e):
        while e is not None and not e.get("objectID"):
            e = parents.get(e)
        return e.get("objectID") if e is not None else ""

    image = next(e for e in root.iter("{%s}Image" % NS) if id_of(e) == target and (e.get("alt") or "").startswith(PREFIX))
    position = image.find("{*}Position")
    image.set("alt", out["alt"])
    image.set("format", "png")
    for c in list(image):
        image.remove(c)
    if position is not None:
        image.append(position)
    ET.SubElement(image, "{%s}Size" % NS, width="%.2f" % out["width"], height="%.2f" % out["height"], isSetByUser="true")
    ET.SubElement(image, "{%s}Data" % NS).text = out["png"]
    top = image
    while parents[top] is not root:
        top = parents[top]
    missing = [e for e in top.iter("{%s}Image" % NS) if e.find("{*}Data") is None]
    if missing:
        sys.exit("頁面 XML 沒有圖片資料，請用 fetch 指令或 all 等級重新讀取，否則同區塊的其他圖片可能遺失")
    page_out = ET.Element(root.tag, ID=root.get("ID"))
    page_out.append(top)
    return ET.tostring(page_out, encoding="unicode")


class OneNote:
    """直接和 OneNote MCP 程式對話，圖片資料不必經過 AI 的對話內容。"""

    def __init__(self, exe):
        exe = exe or os.environ.get("ONENOTE_MCP_EXE")
        if not exe or not os.path.exists(exe):
            sys.exit("找不到 OneNote MCP 程式，請用 --mcp 或環境變數 ONENOTE_MCP_EXE 指定 OneNoteMcp.exe 的完整路徑")
        self.p = subprocess.Popen([exe], stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
        self.n = 0
        self.ask("initialize", {"protocolVersion": "2025-06-18", "capabilities": {}, "clientInfo": {"name": "onenote-mindmap", "version": "1"}})
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized"})
        # OneNote 沒開時，任何讀寫都會在背景啟動一個沒有視窗的 OneNote，
        # 使用者之後會打不開 OneNote，所以先確認它已經開著。
        if "running no" in self.call("onenote_diagnostics"):
            self.close()
            sys.exit("OneNote 沒有開啟。請使用者先開啟 OneNote 視窗，再重新執行。")

    def send(self, message):
        self.p.stdin.write(json.dumps(message).encode("utf-8") + b"\n")
        self.p.stdin.flush()

    def ask(self, method, params):
        self.n += 1
        self.send({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params})
        while True:
            line = self.p.stdout.readline()
            if not line:
                sys.exit("OneNote MCP 程式沒有回應")
            reply = json.loads(line)
            if reply.get("id") == self.n:
                if "error" in reply:
                    sys.exit("OneNote MCP 回報錯誤：" + str(reply["error"].get("message")))
                return reply["result"]

    def call(self, tool, **args):
        result = self.ask("tools/call", {"name": tool, "arguments": args})
        text = "".join(c.get("text", "") for c in result.get("content", []))
        if result.get("isError") or text.startswith("OneNote error"):
            sys.exit("OneNote 沒有完成 %s：%s" % (tool, text[:500]))
        return text

    def close(self):
        self.p.kill()
        self.p.wait()


def bottom_of(page_xml):
    """頁面現有內容的最下緣，新圖放在它下面才不會蓋住筆記。"""
    bottom = 72.0
    for e in ET.fromstring(page_xml):
        pos, size = e.find("{*}Position"), e.find("{*}Size")
        if pos is not None:
            bottom = max(bottom, float(pos.get("y", 0)) + (float(size.get("height", 0)) if size is not None else 0))
    return bottom + 18


def browser():
    names = ["msedge", "google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "chrome", "microsoft-edge"]
    roots = [os.environ.get(k) for k in ("ProgramFiles(x86)", "ProgramFiles", "LOCALAPPDATA")]
    paths = [os.environ.get("MINDMAP_BROWSER")] + [shutil.which(n) for n in names]
    paths += [os.path.join(r, p) for r in roots if r for p in (r"Microsoft\Edge\Application\msedge.exe", r"Google\Chrome\Application\chrome.exe")]
    paths += ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
    for p in paths:
        if p and os.path.exists(p):
            return p
    sys.exit("找不到 Edge 或 Chrome，無法產生圖片。可用環境變數 MINDMAP_BROWSER 指定瀏覽器路徑。")


def render(job):
    """用瀏覽器在背景執行外掛的繪圖程式，結果與外掛存檔的格式相同。"""
    core = (Path(__file__).parent.parent / "assets" / "core.js").read_text("utf-8")
    page = """<!DOCTYPE html><meta charset="utf-8"><body><script>%s</script><script>
// 把原圖的外觀與圖片套到新大綱。先比對同一層的文字，再處理改名與搬移的節點。
function keepLook(map, old) {
  map.layout = old.layout;
  if (old.theme) map.theme = old.theme;
  if (old.hideNotes) map.hideNotes = true;
  const used = new Set(), left = [];
  const copy = (n, o, moved) => {
    used.add(o);
    if (o.img) { n.img = o.img; if (n.text === '[圖片]') n.text = ''; }
    if (n.text === '[空白]' && !o.text) n.text = '';
    if (o.collapsed) n.collapsed = true;
    if (o.web && o.link === n.link) n.web = o.web;
    if (!moved) ['color', 'side', 'pos'].forEach(k => { if (o[k]) n[k] = o[k]; });
  };
  const label = o => o.text.trim() ? o.text : o.img ? '[圖片]' : '[空白]';
  const pair = (n, o) => {
    copy(n, o);
    const olds = o.children.slice(), rest = [];
    n.children.forEach(c => {
      const i = olds.findIndex(x => label(x) === c.text);
      if (i < 0) rest.push(c); else pair(c, olds.splice(i, 1)[0]);
    });
    if (rest.length === olds.length) rest.forEach((c, i) => pair(c, olds[i])); else left.push(...rest);
  };
  pair(map.root, old.root);
  const free = [];
  MindCore.walk(old.root, o => { if (!used.has(o)) free.push(o); });
  left.forEach(top => MindCore.walk(top, n => {
    const same = free.filter(o => !used.has(o) && label(o) === n.text);
    if (same.length === 1) copy(n, same[0], true);
  }));
}
(async () => {
  const job = JSON.parse(new TextDecoder().decode(MindCore.b64ToBytes('%s')));
  let out;
  try {
    const map = job.data ? MindCore.normalize(job.data) : MindCore.fromAlt(MindCore.ALT_PREFIX + job.outline);
    if (!map) throw new Error('沒有可用的心智圖內容');
    if (job.keep) keepLook(map, MindCore.normalize(job.keep));
    if (job.layout) map.layout = job.layout;
    if (job.theme != null) { MindCore.layout(map); MindCore.applyTheme(map, job.theme); }
    out = await MindCore.exportImage(map);
  } catch (e) { out = { error: String(e.message || e) }; }
  const pre = document.createElement('pre');
  pre.id = 'result';
  pre.textContent = MindCore.bytesToB64(new TextEncoder().encode(JSON.stringify(out)));
  document.body.replaceChildren(pre);
})();
</script></body>""" % (core.replace("</script", "<\\/script"), base64.b64encode(json.dumps(job, ensure_ascii=False).encode()).decode())
    tmp = tempfile.mkdtemp(prefix="mindmap-")
    try:
        f = Path(tmp) / "render.html"
        f.write_text(page, "utf-8")
        args = [browser(), "--headless=new", "--disable-gpu", "--no-first-run", "--user-data-dir=" + os.path.join(tmp, "profile"),
                "--virtual-time-budget=20000", "--dump-dom", f.as_uri()]
        dom = subprocess.run(args, capture_output=True, timeout=120).stdout.decode("utf-8", "replace")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)
    m = re.search(r'<pre id="result">([^<]+)</pre>', dom)
    if not m:
        sys.exit("瀏覽器沒有產生結果")
    out = json.loads(base64.b64decode(m.group(1)))
    if "error" in out:
        sys.exit("產生失敗：" + out["error"])
    return out


def main():
    for s in (sys.stdout, sys.stderr):
        s.reconfigure(encoding="utf-8", newline="\n")
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)
    r = sub.add_parser("read")
    r.add_argument("input")
    r.add_argument("--json", action="store_true", help="輸出完整資料，含顏色、位置與圖片")
    b = sub.add_parser("build")
    b.add_argument("input")
    b.add_argument("-o", "--output", required=True)
    b.add_argument("--theme", choices=list(THEMES) + [v for v in THEMES.values() if v])
    b.add_argument("--layout", choices=["both", "right"])
    b.add_argument("--page-id", help="另外產生可寫入這個 OneNote 頁面的 XML")
    b.add_argument("--keep", help="沿用這張原圖的顏色、位置、收合狀態與圖片")
    b.add_argument("--replace", help="頁面 XML（binaryData 等級）。產生更新原圖用的 XML")
    b.add_argument("--object-id", help="頁面有多張心智圖時，指定要處理的那一張")
    b.add_argument("--x", type=float, default=36)
    b.add_argument("--y", type=float, help="省略時：有 --push 就放在現有內容下方，否則為 90")
    b.add_argument("--push", action="store_true", help="直接寫入 OneNote，需搭配 --page-id 或 --replace")
    b.add_argument("--mcp", help="OneNoteMcp.exe 的完整路徑")
    f = sub.add_parser("fetch")
    f.add_argument("page_id")
    f.add_argument("-o", "--output", required=True)
    f.add_argument("--mcp")
    o = sub.add_parser("onenote")
    o.add_argument("tool")
    o.add_argument("args", nargs="*", help="參數=值")
    o.add_argument("--mcp")
    a = ap.parse_args()

    if a.cmd == "read":
        maps = find_maps(a.input)
        if not maps:
            sys.exit("找不到心智圖")
        if a.json:
            if any(d is None for _, d, _ in maps):
                print("提醒：有心智圖只剩文字大綱，沒有顏色、位置與圖片資料", file=sys.stderr)
            print(json.dumps([{"objectID": i, "data": d, "outline": o} for i, d, o in maps], ensure_ascii=False, indent=1))
        else:
            pictures = [n.get("text") or "[圖片]" for _, d, _ in maps if d for n in nodes(d["root"]) if n.get("img")]
            if pictures:
                print("提醒：這些節點有圖片，大綱不含圖片內容：" + "、".join(pictures), file=sys.stderr)
            print("\n\n".join(("【" + i + "】\n" if i else "") + o for i, _, o in maps))
        return

    if a.cmd in ("fetch", "onenote"):
        note = OneNote(a.mcp)
        try:
            if a.cmd == "fetch":
                Path(a.output).write_text(note.call("onenote_get_page", pageId=a.page_id, detail="all"), "utf-8")
                print("頁面 XML：", a.output)
                maps = find_maps(a.output)
                print("\n\n".join("【" + i + "】\n" + o for i, _, o in maps) if maps else "這一頁沒有心智圖")
            else:
                bad = [x for x in a.args if "=" not in x]
                if bad:
                    sys.exit("參數要寫成 名稱=值：" + " ".join(bad))
                print(note.call(a.tool, **dict(x.split("=", 1) for x in a.args)))
        finally:
            note.close()
        return

    if a.push and not (a.page_id or a.replace):
        sys.exit("--push 需要 --page-id（新增到該頁）或 --replace（更新原圖）")
    text = Path(a.input).read_text("utf-8-sig")
    job = {"layout": a.layout, "theme": THEMES.get(a.theme, a.theme) if a.theme else None}
    if re.match(r"\s*(\{|\[\s*\{)", text):
        data = json.loads(text)
        if isinstance(data, list):
            if len(data) != 1:
                sys.exit("檔案裡有多張心智圖，請只留一張")
            data = data[0]
        data = data.get("data", data)
        if not data or "root" not in data:
            sys.exit("資料缺少 root")
        job["data"] = data
    else:
        # read 的輸出可以直接拿來改，開頭的【代號】行在這裡略過。
        text = re.sub(r"\A\s*【[^】\n]*】\r?\n", "", text.removeprefix(PREFIX))
        tops = [l for l in text.splitlines() if l.strip() and not l[0].isspace() and not l.startswith("〔關聯〕")]
        if len(tops) != 1:
            sys.exit("大綱只能有一個最上層節點，目前有 %d 個：%s" % (len(tops), "、".join(tops[:5])))
        job["outline"] = text
    if a.keep:
        job["keep"] = pick(find_maps(a.keep), a.object_id, "原圖")[1]
        if not job["keep"]:
            sys.exit("原圖只剩文字大綱，沒有外觀資料可以沿用")
    out = render(job)
    png = base64.b64decode(out["png"])
    target = Path(a.output)
    target.write_bytes(png)
    print("圖片：", target)
    note = OneNote(a.mcp) if a.push else None
    y = a.y if a.y is not None else bottom_of(note.call("onenote_get_page", pageId=a.page_id, detail="basic")) if note and not a.replace else 90
    if a.replace:
        x = target.with_suffix(".xml")
        x.write_text(replace_xml(a.replace, a.object_id, out), "utf-8")
        print("頁面 XML：", x)
    elif a.page_id:
        q = lambda s: html.escape(str(s), quote=True).replace("\n", "&#10;").replace("\t", "&#9;")
        xml = ('<one:Page xmlns:one="%s" ID="%s"><one:Image format="png" alt="%s"><one:Position x="%s" y="%s" z="0"/>'
               '<one:Size width="%.2f" height="%.2f" isSetByUser="true"/><one:Data>%s</one:Data></one:Image></one:Page>'
               % (NS, q(a.page_id), q(out["alt"]), a.x, y, out["width"], out["height"], out["png"]))
        x = target.with_suffix(".xml")
        x.write_text(xml, "utf-8")
        print("頁面 XML：", x)
    if note:
        try:
            xml = x.read_text("utf-8")
            page_id = ET.fromstring(xml).get("ID")
            note.call("onenote_update_page", pageXml=xml)
            # 寫入後重新讀取頁面，確認 OneNote 裡的大綱就是剛產生的這一份。
            back = parse_page(note.call("onenote_get_page", pageId=page_id, detail="basic"))
            if not any(e.get("alt") == out["alt"] for e in back.iter("{%s}Image" % NS)):
                sys.exit("已送出，但重新讀取頁面時找不到這張心智圖，請檢查頁面")
            print("已寫入 OneNote 並重新讀取確認：", page_id)
        finally:
            note.close()
    print("\n" + outline(map_data(png)))


if __name__ == "__main__":
    main()
