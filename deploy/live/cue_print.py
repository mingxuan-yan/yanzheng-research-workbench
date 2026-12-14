"""Render a single A4 operator card, using the same text and QR as the live kit."""
import html
import re
from pathlib import Path
from reportlab.lib.colors import HexColor
from reportlab.lib.pagesizes import A4
from reportlab.pdfgen.canvas import Canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from pypdf import PdfReader

HERE=Path(__file__).resolve().parent
OUT=HERE.parents[1]/"output"/"pdf"
OUT.mkdir(exist_ok=True,parents=True)
dst=OUT/"研证_VERITHEO_上台操作卡.pdf"
for font,f in [('text','msyh.ttc'),('bold','msyhbd.ttc'),('kai','simkai.ttf'),('digits','georgiai.ttf')]:
    pdfmetrics.registerFont(TTFont(font, str(Path("C:/Windows/Fonts")/f),subfontIndex=0))
source=(HERE/'cue.html').read_text(encoding='utf8')
def read(tag,s):
    return [html.unescape(re.sub(r"<[^>]+>","",m)).strip().replace("1–6","1-6") for m in re.findall(f'<{tag}>(.*?)</{tag}>',s,re.S)]
w,h=A4
c=Canvas(str(dst),pagesize=A4,pageCompression=1)
c.setTitle('研证 VERITHEO | 路演现场操作卡')
c.setAuthor('研证 VERITHEO')
ink='#132C43'
gold='#835722'
gray='#3F596E'
muted='#486074'
def line(x,y,s,f='text',size=10,color=ink):
    assert x+pdfmetrics.stringWidth(s,f,size)<=w-23,s
    c.setFillColor(HexColor(color))
    c.setFont(f,size)
    c.drawString(x,h-y,s)
def wrap(x,y,s,width,size=10,leading=15,color=ink):
    parts=re.findall(r"[a-zA-Z0-9_.]+(?: [a-zA-Z0-9_.]+)*|.",s)
    lines=[]
    for t in parts:
        if not lines:lines.append(t)
        elif pdfmetrics.stringWidth(lines[-1]+t,'text',size)>width and t not in "）。，、”」？":
            lines.append(t.strip())
        else:lines[-1]+=t
    for l in lines:
        line(x,y,l,'text',size,color)
        y+=leading
    return y
def rule(y,dark=False):
    c.setStrokeColor(HexColor(ink if dark else '#C5CFD6'))
    c.setLineWidth(1 if dark else .5)
    c.line(32,h-y,w-32,h-y)
line(32,35,'研证    V E R I T H E O     /     路演现场操作卡','bold',10,gold)
line(490,35,'2026.12.14','text',10,gold)
line(32,72,read('h1',source)[0],'kai',23)
y=wrap(33,97,read('aside',source)[0],w-66,10.1,16,gray)
rule(y,True)
top=y
for i,section in enumerate(readable:=re.findall(r'<section>(.*?)</section>',source,re.S)):
    y=top+i*96
    line(32,y+29,f'{i+1:02d}','digits',18,gold)
    line(69,y+25,read('h2',section)[0].replace('　','   '),'bold',11)
    ty=wrap(69,y+45,read('p',section)[0],w-103,10.1,15,ink)
    ty=wrap(69,ty+1,read('aside',section)[0],w-103,8.9,12.5,muted)
    assert ty<=y+104,(i,y,ty)
    rule(y+96)
footer=top+96*6
line(32,footer+23,'临场备用','bold',10.8,gold)
ty=wrap(32,footer+42,'断网可计算。遇故障点「操作提示 → 切换到排练回放」，或打开 02 离线回放。说明正在展示排练记录，先在第 3 步读取，再到第 6 步查看周报。关页前导出文件。',436,9.5,15,ink)
ty=wrap(32,ty+3,'资料夹含原论文、排练导出文件和旧案例视频。右侧为公网平台，与本机演示库独立。退出时在启动窗口按 Ctrl+C。',436,9.2,14,gray)
assert ty<=h-5,ty
svg=(HERE/'assets/site.svg').read_text(encoding='utf8')
modules=re.findall(r'M(\d+) (\d+)h1v1h-1z',svg)
assert len(modules)>300 and '0 0 41 41' in svg
c.setFillColor(HexColor('#091523'))
x0,y0=w-110,h-footer-91
for a,b in modules:
    c.rect(x0+int(a)*1.9,y0+(40-int(b))*1.9,1.93,1.93,stroke=0,fill=1)
c.linkURL('https://veritheo-research.leisurelykestrel2.chatgpt.site/',(x0,y0,x0+78,y0+78),relative=0)
c.showPage()
c.save()
result=PdfReader(dst)
assert len(result.pages)==1
text=result.pages[0].extract_text()
for phrase in ['多做一次幂迭代','确认条件并运行','0.583','Lean 4','离线题录','立项包','切换到排练回放']:
    assert phrase in text,phrase
print(dst,len(text))
