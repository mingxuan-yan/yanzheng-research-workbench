"""Make a Windows x64 kit from an approved build_bundle.py stage and the clean venv.
Invoke through webapp/.venv/Scripts/python.exe. No personal files or pip cache are read.
"""
from pathlib import Path
import argparse
import base64
import hashlib
import json
import shutil
import sys
import zipfile

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[1]
ASSETS=HERE/"assets"
BINS=("python.exe","python3.dll","python312.dll","vcruntime140.dll","vcruntime140_1.dll","LICENSE.txt")
PACKAGES=set("annotated_doc annotated_types anyio certifi click fastapi h11 httpcore httpx idna numpy numpy.libs opentelemetry opentelemetry_api pydantic pydantic_core pypdf starlette typing_extensions typing_extensions.py typing_inspection uvicorn".split())


def checksum(f):
    return hashlib.sha256(f.read_bytes()).hexdigest()


def copy(src,dest):
    if src.is_symlink() or not src.is_file():
        raise ValueError(str(src))
    dest.parent.mkdir(parents=True,exist_ok=True)
    if dest.exists() and dest.stat().st_size==src.stat().st_size and checksum(dest)==checksum(src):
        return
    shutil.copyfile(src,dest)


def runtime(to):
    prefix=Path(sys.base_prefix)
    assert sys.version_info[:2]==(3,12) and sys.platform=="win32"
    for name in BINS:
        copy(prefix/name,to/name)
    for f in (prefix/'DLLs').glob('*'):
        if f.suffix not in ('.dll','.pyd') or f.name.startswith(('_test','_tk','tcl','tk','_ctypes_test')):
            continue
        copy(f,to/'DLLs'/f.name)
    # The embeddable search path also applies inside the app's isolated workers.
    (to/"python312._pth").write_text("python312.zip\nDLLs\n.\nLib\\site-packages\n",encoding="ascii")
    lib=prefix/'Lib'
    if not (to/'python312.zip').exists():
        with zipfile.ZipFile(to/'python312.zip','w',zipfile.ZIP_DEFLATED) as z:
            for f in sorted(lib.rglob("*.py")):
                if any(k in f.relative_to(lib).parts for k in ("site-packages","test","tests","tkinter","idlelib","turtledemo","ensurepip","venv","__pycache__","lib2to3")):
                    continue
                z.write(f,f.relative_to(lib).as_posix())
    site=Path(sys.prefix)/'Lib/site-packages'
    for source in sorted(site.iterdir()):
        key=source.name.split('-')[0] if source.name.endswith(".dist-info") else source.name
        if key not in PACKAGES: continue
        for f in (source.rglob('*') if source.is_dir() else [source]):
            if not f.is_file() or any(x in f.relative_to(site).parts for x in ('__pycache__','tests','test')): continue
            if f.name in ('direct_url.json','RECORD','INSTALLER','REQUESTED') or f.suffix=='.pyc': continue
            copy(f,to/'Lib/site-packages'/f.relative_to(site))


def prepare(stage,dest):
    app=dest/"engine"
    assets=app/"deploy/live/assets"
    dest.mkdir(parents=True,exist_ok=True)
    manifest=json.loads((stage/"SOURCE-MANIFEST.json").read_bytes())
    assert manifest["schema"]=="yanzheng-modelscope-public-bundle-v1"
    for root in ["webapp","skills","output","lean"]:
        for f in (stage/'runtime'/root).rglob("*"):
            if not f.is_file():continue
            path=f.relative_to(stage/"runtime")
            if f.suffix.lower() in (".db",".sqlite",".sqlite3",".pyc",".pem",".key") or ".env" in f.name:
                raise ValueError(path)
            if (ROOT/path).is_file() and checksum(ROOT/path)!=checksum(f):
                raise ValueError("Build a fresh stage for "+str(path))
            copy(f,app/path)
    copy(ROOT/"scripts/start_competition_demo.py",app/"scripts/start_competition_demo.py")
    for name in ["index.html","live.css","history.js","road-data.js","road.js","live.js","site.svg"]:
        copy(ASSETS/name,assets/name)
    runtime(app/'runtime')
    def read(name):return (ASSETS/name).read_text(encoding="utf-8")
    replay=read("index.html").replace('<link rel="stylesheet" href="live.css">','<style>'+read("live.css")+'</style>')
    replay=replay.replace('<html lang="zh-CN">','<html lang="zh-CN" data-replay>')
    for asset in ["history.js","road-data.js","road.js","live.js"]:
        replay=replay.replace(f'<script src="{asset}" defer></script>','')
    js=read("live.js").replace("./site.svg","data:image/svg+xml;base64,"+base64.b64encode((ASSETS/'site.svg').read_bytes()).decode("ascii"))
    replay=replay.replace("</body>","<script>"+'\n'.join([read("history.js"),read("road-data.js"),read("road.js"),js]).replace('</script','<\\/script')+"</script></body>")
    from make_portable import write, embedded_paper
    replay=replay.replace('<body>','<body>'+embedded_paper(app/'output/public-cases/20261023/sources/0909.4061v2.pdf'),1)
    write(stage.parent/'veritheo/dist',dest/'00 研证路演 · 双击打开.html')
    (dest/'02 离线回放.html').write_text(replay,encoding="utf8")
    copy(app/'output/public-cases/20261023/sources/0909.4061v2.pdf',dest/'资料/原论文.pdf')
    copy(ROOT/'docs/assets/研证-决赛演示.mp4',dest/'资料/备用视频 · PCA 与随机 SVD.mp4')
    copy(ASSETS/'site.svg',dest/'资料/公网体验二维码.svg')
    # Pin a known successful run as an editable fallback. Keep every source tag.
    rec=json.loads(read("history.js").split("=",1)[1].strip().removesuffix(";"))["runs"]["8_1"]
    for f,key in [("排练周报.md","report"),("排练立项决策包.tex","tex"),("排练实验记录.csv","csv")]:
        (dest/'资料'/f).write_text(rec[key],encoding="utf-8-sig" if key=="csv" else "utf8")
    if (HERE/'cue.html').exists():
        copy(HERE/'cue.html',dest/'03 上台操作卡.html')
    (dest/'路演说明.txt').write_text((HERE/'roadshow.txt').read_text(encoding='utf8'),encoding='utf-8-sig')
    card=ROOT/'output/pdf/研证_VERITHEO_上台操作卡.pdf'
    if card.is_file():
        copy(card,dest/'03 上台操作卡.pdf')
    (dest/'01 双击启动现场演示.cmd').write_text(
        '@echo off\nsetlocal\nchcp 65001 >nul\ncd /d "%~dp0"\n'
        'if not exist "engine\\runtime\\python.exe" goto fallback\n'
        '"%~dp0engine\\runtime\\python.exe" -X utf8 -B "%~dp0engine\\scripts\\start_competition_demo.py" %*\n'
        'if not errorlevel 1 exit /b 0\n:fallback\n'
        'echo Cannot start. Open file 00 in Chrome or Edge, or file 02 for offline replay.\npause\nexit /b 1\n',encoding='ascii',newline='\r\n')


def archive(dest):
    files=sorted(f for f in dest.rglob('*') if f.is_file())
    cert=dest/'engine/runtime/Lib/site-packages/certifi/cacert.pem'
    if cert.exists():
        import certifi
        assert checksum(cert)==checksum(Path(certifi.where())) and b'PRIVATE KEY' not in cert.read_bytes()
    assert not any(f.suffix.lower() in ('.sqlite','.sqlite3','.db','.pyc','.key','.pfx','.p12') or (f.suffix.lower()=='.pem' and f!=cert) or '.env' in f.name or f.is_symlink() for f in files)
    out=dest.with_suffix('.zip')
    with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED,compresslevel=6) as z:
        for f in files:z.write(f,f.relative_to(dest.parent).as_posix())
    with zipfile.ZipFile(out) as z:
        assert z.testzip() is None and len(z.namelist())==len(files)
    print("Kit archive OK",len(files),out.stat().st_size,checksum(out))


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument("stage",type=Path)
    parser.add_argument("destination",type=Path)
    parser.add_argument('--zip',action='store_true')
    args=parser.parse_args()
    prepare(args.stage.resolve(),args.destination.resolve())
    if args.zip:archive(args.destination.resolve())
