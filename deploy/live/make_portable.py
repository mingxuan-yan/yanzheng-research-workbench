"""One-file offline booth edition. Build from the approved public browser distribution."""
from pathlib import Path
import base64, re, json, zipfile, sys
HERE=Path(__file__).resolve().parent
ASSETS=HERE/'assets'
def encoded(data):
    return base64.b64encode(data).decode('ascii')
def read(path):
    return path.read_text(encoding='utf8')
def embedded_paper(path):
    import hashlib
    raw=path.read_bytes()
    assert hashlib.sha256(raw).hexdigest()=="d5d99d95b3d9657de6413f4c26d635238103ef9cf1a28ff1b7fde531cf11f6be"
    return '<script type="application/octet-stream" id="paper-file">'+encoded(raw)+'</script>'
def inline_app(dist):
    html=read(dist/'index.html')
    css=[]
    scripts=[]
    for url in re.findall(r'<link rel="stylesheet" href="/([^"]+)"',html):
        css.append(read(dist/url.split('?')[0]))
    html=re.sub(r'<link rel="(?:stylesheet|icon)"[^>]*>', '',html)
    for url in re.findall(r'<script[^>]*src="/([^"]+)"',html):
        if url=='browser.js':continue
        script=read(dist/url.split('?')[0])
        script=re.sub(r'if \(updateHash && location\.hash.*?history\.replaceState\(.*?;', '', script)
        script=script.replace('setView(location.hash.slice(1) || "explore");','setView(parent.VERITHEO_PORTABLE.view || "explore",false);')
        script=script.replace('/static/assets/icons.svg#','#')
        script=script.replace('localStorage.', 'window.__deskStore.').replace('sessionStorage.', 'window.__deskStore.')
        script=script.replace('浏览器保存：简报、回答、选择、题录、阅读笔记与实验可恢复导出','窗口临时保存，关页前请导出研究记录')
        script=script.replace('浏览器工作空间','临时工作空间')
        scripts.append('<script>'+script.replace('</script','<\\/script')+'</script>')
    html=re.sub(r'<script[^>]*src="[^"]+"[^>]*></script>','',html)
    icons=read(dist/'static/assets/icons.svg').replace('<svg ','<svg style="display:none" ',1)
    bridge="""<script>
window.fetch=parent.VERITHEO_PORTABLE.fetch;
parent.VERITHEO_PORTABLE.links(document);
window.__deskStore=parent.VERITHEO_PORTABLE.cache ||= (()=>{
 const map=new Map();return {getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};
})();
if(parent.VERITHEO_PORTABLE.activeId)window.__deskStore.setItem('yanzheng.activeProject',parent.VERITHEO_PORTABLE.activeId);
else window.__deskStore.removeItem('yanzheng.activeProject');
</script>"""
    html=html.replace('</head>','<style>'+'\n'.join(css)+'</style></head>').replace('<body>','<body>'+icons)
    html=html.replace('</body>',bridge+''.join(scripts)+'</body>')
    # The public edition persists in the browser. The copy on a USB stick does not.
    for old,new in (
        ('网页体验 · 固定规则','路演演示 · 固定规则'),
        ('项目仅保存在此浏览器，请及时导出','临时项目，请在刷新或关闭前导出'),
        ('清除网站数据会删除浏览器里的项目。','本页关闭或刷新后项目将清空。'),
        ('研究记录只保存在此浏览器。','研究记录只保留到关闭或刷新页面时。'),
        ('研究记录仅存于当前设备和浏览器。清理网站数据前请先导出备份。','项目只存在于本窗口。刷新或关闭前请先导出。'),
    ):
        html=html.replace(old,new)
    return html.encode()

def write(dist,destination):
    rt=dist/'runtime'
    libs={}
    for p in sorted(rt.iterdir()):
        if p.suffix not in ('.whl','.json','.zip','.wasm','.py'):continue
        if p.name=='workbench.zip':
            with zipfile.ZipFile(p) as z:
                assert not any(n.lower().endswith(('.db','.sqlite','.env','.key','.sqlite3')) for n in z.namelist())
        libs[p.name]=encoded(p.read_bytes())
    assert {'runtime.py','workbench.zip','libraries.zip','python_stdlib.zip','pyodide.asm.wasm'}<=set(libs)
    engine=b'\n;\n'.join(p.read_bytes() for p in [rt/'pyodide.js',rt/'pyodide.asm.js',HERE/'offline_worker.js'])
    def inert(id,value):return '<script type="application/octet-stream" id="'+id+'">'+value+'</script>'
    packed=inert('python-engine',encoded(engine))+inert('embedded-libs',json.dumps(libs,separators=(',',':')))+inert('full-app',encoded(inline_app(dist)))
    def script(p):return '<script>'+read(p).replace('</script','<\\/script').replace('./site.svg','data:image/svg+xml;base64,'+encoded((ASSETS/'site.svg').read_bytes()))+'</script>'
    template=read(ASSETS/'index.html')
    template=template.replace('<link rel="stylesheet" href="live.css">','<style>'+read(ASSETS/'live.css')+'</style>')
    scripts=re.findall(r'<script src="([^"]+)" defer></script>',template)
    template=re.sub(r'<script src="([^"]+)" defer></script>','',template)
    assert 'live.js' in scripts
    template=template.replace('</body>',embedded_paper(dist/'exhibits/a-paper.pdf')+packed+script(HERE/'portable.js')+''.join(script(ASSETS/n) for n in scripts)+'</body>')
    template=template.replace('<title>研证 VERITHEO · 决赛现场</title>','<title>研证 VERITHEO · 路演</title>')
    assert 'src="live.js"' not in template and 'href="live.css"' not in template
    destination.parent.mkdir(parents=True,exist_ok=True)
    destination.write_text(template,encoding='utf8')
    print('Built single-file booth demo',destination.stat().st_size,destination.name)
if __name__=='__main__':
    write(Path(sys.argv[1]).resolve(),Path(sys.argv[2]).resolve())
