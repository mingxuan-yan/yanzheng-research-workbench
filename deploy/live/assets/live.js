"use strict";
(() => {
const $=id=>document.getElementById(id), C=window.VERITHEO_CAPTURE;
const portable=window.VERITHEO_PORTABLE;
let embeddedPDF="",leanInstalled=true;
function paperURL(){
 if(embeddedPDF)return embeddedPDF;
 const source=$("paper-file");
 if(!source)return fromFile?"资料/原论文.pdf":"/api/showcase/cases/a/paper";
 const data=atob(source.textContent),bytes=new Uint8Array(data.length);
 for(let i=0;i<data.length;i++)bytes[i]=data.charCodeAt(i);
 embeddedPDF=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));
 source.remove();
 return embeddedPDF;
}
const fromFile=!portable&&(location.protocol==="file:"||document.documentElement.hasAttribute("data-replay")), key="veritheo.stage.v1";
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const labels=["候选方向","原文与复现","参数实验","协议核验","研究心跳","组会与立项"];
let step=0, p=4,q=1,page=27,topic=0,article=0,total=45,proof=null,checks=[],live=!fromFile, run=null, project, draft,proposal,archive, busy=false,revisionText="",qText="",planText="",revisionSaved=false,proofStored=false,toastTimer,loadIssue="";
const button=(action,label,cls="link",attrs="")=>`<button class="${cls}" data-do="${action}" ${attrs}>${label}</button>`;
const next=(index,label,cls="cta")=>button("go:"+index,label,cls);
const link=(url,label,cls="link")=>`<a href="${esc(url)}" class="${cls}" target="_blank" rel="noopener noreferrer">${label}</a>`;
const row=(name,value)=>`<div class="row"><span>${name}</span><strong>${value}</strong></div>`;
const choices=(action,values,current)=>`<div class="choice">${values.map(v=>button(action+":"+v,v,"",`aria-pressed="${v===current}"`)).join("")}</div>`;
const eyebrow=s=>`<div class="eyebrow">${s}</div>`;
const date=s=>new Date(s).toLocaleString("zh-CN",{timeZone:"Asia/Shanghai",hour12:false,month:"numeric",day:"numeric",year:"numeric",hour:"2-digit",minute:"2-digit"});
const repo=()=>C.runs[p+"_"+q],base=()=>"/api/projects/"+project.id;
const exportBtn=(type,label,cls="outline")=>button("export:"+type,label,cls);
const active=()=>live && project;
const shanghaiDay=stamp=>new Date((stamp?Date.parse(stamp):Date.now())+8*3600000).toISOString().slice(0,10);
function saveSession(){
 if(fromFile||portable||!live||!project)return;
 try{
  sessionStorage.setItem(key,JSON.stringify({id:project?.id,p,q,step,page,revisionText,run:run?.id,report:archive?.id,total,day:shanghaiDay(project.created_at)}));
  if(project)localStorage.setItem("yanzheng.activeProject",project.id);
 }catch{}
}
function toast(msg,delay=4300){
 clearTimeout(toastTimer);$("notice").textContent=msg;$("notice").hidden=!msg;
 if(msg&&delay)toastTimer=setTimeout(()=>{$("notice").hidden=true;},delay);
}
function show(content){$("details").innerHTML=content;if(!$("dialog").open)$("dialog").showModal();$("dialog").scrollTop=0;}
const glossary=()=>`<h2>现场操作</h2><div class="rows">${row("路演全览","按 0 进入更多实验、反例和评测")+row("切换环节","点击顶部，或按数字 1 至 6") + row("前后浏览","←  /  →") + row("全屏","F") + row("重新开始","右上角「重新演示」")}</div>
<p>先从第一项进入论文，确定参数后点击「${live?"确认条件并运行":"读取实测记录"}」。${portable||!live||!leanInstalled?"第四步分别回放 45 与 81 的已核验记录。":"第四步先核验 45，再点「改为 81 并核验」。"}在最后一步预览修订，核对周报后归档。</p>
<p>本页使用预置公开案例和已采集的心跳简报。${portable&&live?"实验由浏览器重算，Lean 记录仅供回放。关闭或刷新前先导出。":"可进入路演全览查看四类实验。"}</p>`;
function help(){
 show(glossary()+`<hr><div class="flex gap">${!fromFile&&!portable?.error?button(live?"replay":"resume",live?"切换到排练回放":"返回实机","outline"):""}${button("expand","路演全览")}${button("finish","展示二维码")}${link("https://veritheo-research.leisurelykestrel2.chatgpt.site/","公网工作台")}</div><p>回放仅显示排练时取得的结果。关闭提示可继续演示。</p>`);
}
async function api(path,data,ms=15000){
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),ms);
 try{
  const r=await fetch(path,{method:data===undefined?"GET":"POST",headers:data===undefined?{}:{"Content-Type":"application/json"},body:data===undefined?undefined:JSON.stringify(data),cache:"no-store",signal:ctrl.signal});
  const result=await r.json();
  if(!r.ok)throw new Error(result.detail||"请求未完成，请重新打开本页");
  return result;
 }catch(err){if(err.name==="AbortError")throw new Error("等待超时，请先刷新核对记录，或从操作提示切换到回放");throw err;}
 finally{clearTimeout(timer);}
}
function resetReport(){draft=proposal=archive=null;revisionText=qText=planText="";revisionSaved=false;}
function clearRun(){run=null;resetReport();}
function mode(){
 const text=fromFile||!live?"排练实测回放":project?(portable?"实机 · 浏览器计算":"实机 · 独立演示库"):"正在准备公开案例";
 $("mode").textContent=text;$("mode").classList.toggle("replay",!live);$("bench").hidden=!active();
}
function setBusy(flag,msg){
 busy=flag;
 document.querySelectorAll("header button,nav button,main button,footer button").forEach(b=>b.disabled=flag);
 $("main").setAttribute("aria-busy",flag);
 if(msg!==undefined)toast(msg,0);
}
async function begin(fresh=false){
 project=null;topic=0;page=27;p=4;q=1;step=0;checks=[];proof=null;proofStored=false;total=45;article=0;clearRun();mode();
 if(live){
  let old;
  if(!portable){
   if(!fresh){try{old=JSON.parse(sessionStorage.getItem(key));}catch{}}
   try{leanInstalled=(await api("/stage-info",undefined,2000)).lean_installed!==false;}catch{}
  }
  if(old?.day===shanghaiDay()&&old?.id&&/^[a-f0-9]{32}$/.test(old.id)){
   try{project=await api("/api/projects/"+old.id);}catch{}
  }
  if(project&&project.example_provenance?.id==="task_a_rsvd"){
   step=labels[old.step]?old.step:0;
   p=[4,8,16].includes(old.p)?old.p:4;q=old.q===2?2:1;page=old.page===26?26:27;
   checks=project.lean_sketch_runs?.filter(s=>s.template_id==="grid_cardinality_check")||[];
   proof=checks.at(-1)||null;total=proof?.parameters.claimed_total||45;
   run=project.experiments?.find(r=>r.id===old.run&&r.status==="success")||null;
   if(run){
    const saved=project.experiment_revisions?.findLast(r=>r.run_id===run.id);
    revisionText=saved?.text||old.revisionText||"";revisionSaved=!!saved;
    archive=project.weekly_reports?.find(r=>r.id===old.report);
    if(!archive&&revisionSaved)await preview();
    if(!revisionText){proposal=await api(base()+"/experiments/"+run.id+"/revision");revisionText=proposal.suggestion;}
   }
  }else{
   project=await api("/api/evaluation/tasks/task_a_rsvd/create",{},portable?105000:30000);
  }
  if(!project.paper_documents?.length||!project.reading_notes?.[1]?.document_anchor)throw new Error("案例原文尚未就绪");
 }
 render();
}
function surface(){
 // Sample spectra of the two analytical synthetic matrix families in the fixed worker.
 const w=595,h=340;
 let lines="",labels="";
 function pt(u,v){
  const a=Math.pow(1+u*57,-.6),b=Math.exp(-u*57/6);
  return [57+u*380+v*119,315-92*v-213*((1-v)*b+v*a)];
 }
 function path(points,stroke,opacity,width){
  return `<path d="M${points.map(pair=>pair.map(t=>t.toFixed(1)).join(",")).join(" L")}" stroke="${stroke}" stroke-width="${width}" stroke-opacity="${opacity}" fill="none"/>`;
 }
 for(let i=0;i<=57;i++) lines+=path([pt(i/57,0),pt(i/57,1)],"#a6c8e9",i%4===0?.4:.18,.8);
 for(let j=0;j<=20;j++){
  const v=j/20;
  lines+=path(Array.from({length:170},(_,i)=>pt(i/169,v)),j===0?"#f0d5a3":"#9cd4f6",j%20===0?1:.3,j%20===0?2.4:1);
 }
 for(const v of [0,1]){
  const [x,y]=pt(8/57,v);
  labels+=`<circle cx="${x}" cy="${y}" r="4.5" fill="${v?"#9dd9f8":"#efd5a2"}"/><path d="M${x} ${y-6}v-41h27" stroke="currentColor" opacity=".6" fill="none"/><text x="${x+35}" y="${y-41}" font-size="17" fill="${v?"#acdffc":"#efd5a2"}">${v?"缓慢衰减":"快速衰减"}</text>`;
 }
 return `<figure class="sky"><svg viewBox="0 -8 ${w} ${h}" role="img" aria-label="两类合成矩阵的理论奇异值谱示意">${lines}${labels}</svg><div class="under flex between"><span class="mono tiny">SINGULAR VALUES &nbsp; / &nbsp; k = 8</span><span class="tiny">两类合成谱示意</span></div></figure>`;
}
function opening(){
 const titles=["幂迭代轮数与误差","固定预算，怎样分配采样","舍入误差会丢失哪些信息"];
 return `<div class="hero"><div class="stage">
 <div>${eyebrow("01 &nbsp; / &nbsp; Randomized SVD")}<h1>多做一次幂迭代，<br><em>误差能降多少？</em></h1>
 <p class="lead">一台普通电脑，一周时间。先用同一批矩阵做对照，看看精度提升需要多少次额外访问。</p>
 <div class="rows">${titles.map((t,i)=>button("topic:"+i,`<span class="index">0${i+1}</span>${t}<span>${i===0?"本次主线":"查看"}</span>`,"pick",`aria-pressed="${topic===i}"`)).join("")}</div></div>
 <div>${topic===0?surface():`<section class="panel">${eyebrow("方向 0"+(topic+1))}<h2 class="space">${esc(C.directions[topic].title)}</h2><p class="lead space">${esc(C.directions[topic].question)}</p><hr>${button("topic:0","回到第一项对照")}</section>`}</div></div></div>`;
}
function anchors(){return active()?project.reading_notes.map(n=>n.document_anchor):C.paper.anchors;}
function paper(){
 const a=anchors()[page===26?0:1], quote=a.quote;
 const pdf=paperURL();
 const text=page===27?esc(quote).replace(/3 for j[\s\S]+?6 end/,m=>"<mark>"+m+"</mark>"):esc(quote.split("This problem")[0])+"<mark>"+esc(("This problem"+quote.split("This problem")[1]).split(".")[0])+".</mark>";
 return `<div class="stage paper"><div>${eyebrow("02 &nbsp; / &nbsp; Paper replication")}<h1>回到论文，<br><em>核对每一步</em></h1>
 <p class="lead">${page===27?"第 27 页的算法在两次矩阵乘法后分别做 QR 正交化。轮数 q 由我们选择。":"第 26 页指出，浮点运算中的舍入误差会抹去部分奇异方向的信息。"}</p>
 <div class="space flex gap">${choices("page",[26,27],page)}${link(pdf+"#page="+page,"打开 PDF 第 "+page+" 页")}</div>
 <div class="rows">${row("论文依据","Algorithm 4.4 · 子空间迭代") + row("本地补充","3 类合成矩阵，精确截断 SVD 基线") + row("评价指标","相对 Frobenius 误差")}</div>
 ${button("checklist","查看复现条件与原文指纹")}</div>
 <div class="sheet"><div class="stamp flex between"><span>HALKO · MARTINSSON · TROPP</span><span>p. ${page}</span></div>
 <div class="excerpt">${text}</div><div class="cite"><span>原文字符区间 [${a.start}, ${a.end})</span>${button("quote","核对完整摘录","")}</div></div></div>`;
}

function bars(){
 const runRows=run.groups;
 return run.datasets.map(ds=>{
  const pair=runRows.filter(g=>g.dataset_id===ds.id);
  const delta=(1-pair[1].relative_error.median/pair[0].relative_error.median)*100;
  return `<div class="pair"><div class="flex between"><h3>${esc(ds.name)}</h3><span class="gold">误差${delta>=0?"降低":"增加"} ${Math.abs(delta).toFixed(2)}%</span></div>${pair.map(g=>`<div class="track ${g.q?"after":""}"><span>q=${g.q}</span><i style="width:${Math.min(100,g.relative_error.median*100)}%"></i><strong>${g.relative_error.median.toFixed(5)}</strong></div>`).join("")}</div>`;
 }).join("");
}
function experiment(){
 return `<div class="stage wide"><div>${eyebrow("03 &nbsp; / &nbsp; Live experiment")}<h1>改一个参数，<br><em>看误差与代价</em></h1>
 <p class="lead">固定矩阵、秩与采样种子。对比<span style="white-space:nowrap"> q = 0 </span>和<span style="white-space:nowrap"> q = ${q} </span>的精度与代价。</p>
 <div class="params rows"><div class="labeled"><span>过采样宽度 p</span>${choices("p",[4,8,16],p)}</div><div class="labeled"><span>幂迭代轮数 q</span>${choices("q",[1,2],q)}</div>
 ${row("矩阵与目标秩","120 × 80 · k = 8") + row("矩阵访问次数","2 次 → "+(2*q+2)+" 次")}</div>
 <div class="flex space gap">${button("compute",run?(live?"再次运行":"重看记录"):(live?"确认条件并运行":"读取实测记录"),run?"outline":"cta")}${run?exportBtn("csv","下载 CSV","link"):button("checklist","核对清单")}${button("lab","更多实验")}</div>
 </div>
 <div class="panel">${run?`<div class="flex between"><h2>相对误差中位数</h2><span class="${live?"good":"gold"}">${live?"本次实测":"排练数据"}</span></div>${bars()}<div class="callout flex between gap"><span class="tiny">${run.metrics.randomized_run_count} 次随机运行 · ${run.metrics.baseline_run_count} 次精确基线</span>${button("timings","耗时与基线")}</div>`:`${eyebrow("Experiment design")}<h2 class="space">一次对照，三类矩阵</h2><div class="stat"><div><b class="big">3</b><span>矩阵谱型</span></div><div><b class="big">2</b><span>迭代设置</span></div><div><b class="big">3</b><span>重复采样</span></div></div><hr><p class="lead">共 18 次随机运行，另有 9 次精确截断 SVD。比较每组误差和耗时的中位数。</p><p class="space tiny">${!live?"当前为排练回放，读取所选配置已保存的实验记录":portable?"浏览器内置 Python 与 NumPy 在独立工作线程运行":"点击后由本机 Python / NumPy 隔离进程执行"}</p>`}</div></div>`;
}
function matrix(count=81){
 return `<div class="gridpic"><svg viewBox="0 0 442 95" role="img" aria-label="三个数据集，每个有三行三列设置，每格重复三次">${Array.from({length:81},(_,i)=>{
 const block=Math.floor(i/27),j=i%27;return `<circle cx="${10+block*158+Math.floor(j/9)*47+(j%3)*10}" cy="${13+Math.floor((j%9)/3)*34}" r="4" opacity="${i<count?1:.18}" fill="${["#d6ba8d","#92c3e7","#9ed4c3"][block]}"/>`;}).join("")}</svg></div>`;
}
function protocol(){
 const proven=proof?.status==="passed", rejected=proof?.status==="refuted";
 const demoProof=Boolean(portable||!live||!leanInstalled);
 const savedOnly=demoProof||proofStored||proof?.status==="unavailable";
 const buttons=savedOnly
  ?button("record45","回放 Lean · 45","cta")+button("record81","回放 Lean · 81","outline")+(demoProof?"":button("verify","重试实机"))
  :button("verify","用 Lean 4 核验","cta")+button(total===81?"verify:45":"verify:81",total===81?"再试 45":"改为 81 并核验","outline");
 return `<div class="stage"><div>${eyebrow("04 &nbsp; / &nbsp; Lean 4")}<h1>计划里写了 45 次，<br><em>够不够？</em></h1><p class="lead">独立协议包含 3 个数据集、3 个秩和 3 种参数组合，每组重复 3 次。</p>
 <div class="equation">3 × 3 × 3 × 3 = <input type="number" aria-label="声称的总次数" id="total" min="1" max="500000" value="${total}" ></div>
 <div class="flex gap">${buttons}</div><p class="space tiny">输入次数可即时计数，Lean 只核验整数命题。　${button("probe","试试反例")}</p>
 </div>
 <div class="panel">${proof?`<div class="flex between gap"><span class="eyebrow">${proofStored?"排练核验记录":"本次核验"}</span><span class="mono tiny">${(proof.duration_ms/1000).toFixed(2)} s</span></div>
 <h2 class="space ${proven?"good":rejected?"bad":"gold"}">${proven?"通过 · 81 次":rejected?"已驳回 · 总数应为 81":"当前核验未完成"}</h2>
 <p class="space">${proven?"Lean 4 通过原命题。":rejected?"Lean 4 已核验原命题的否定，计数条件不成立。":proof.error_code==="toolchain_missing"?"此机未安装指定的 Lean 4，点左侧按钮可回放排练时的核验。":"未取得通过记录，可查看排练时的两条核验。"}</p>
 <pre class="proof">${esc(proof.synthesized_lean?.split("theorem ")[1]?.split("end Veritheo")[0].trim()||proof.statement)}</pre>
 <div class="flex gap">${button("audit","查看核验明细")}${!proven&&!rejected&&!savedOnly?button("record45","回放 45")+button("record81","回放 81"):""}${proofStored&&live?`<span class="tiny">回放仅供展示，不写入实机周报</span>`:checks.length?`<span class="tiny">本轮记录 ${checks.length} 条</span>`:""}</div>`:`${eyebrow("Independent protocol")}${matrix()}<h2>每个点代表一次执行</h2><p class="space lead">每个方阵对应一个数据集，行和列分别代表秩与参数组合。每格的三个点表示三次重复。</p><p class="tiny space">${demoProof?"当前使用 45 和 81 两条 Lean 实测回放。也可以改写左侧次数，直接数出差距。":"固定命题模板 · 不接收任意证明代码"}</p>`}</div></div>`;
}
const beat=C.heartbeat;
const papers=beat.items.slice().sort((a,b)=>score(b)-score(a));
function score(a){return (a.related_projects.some(x=>x.needs_review)?5:0)+(/randomiz/i.test(a.title)?2:0)+(/rank/i.test(a.title)?1:0);}
function heartbeat(){
 const s=beat.summary,it=papers[article],r=it.related_projects[0];
 return `<div class="stage"><div>${eyebrow("05 &nbsp; / &nbsp; Research heartbeat")}<h1>有新论文，<br><em>哪些值得回头看？</em></h1>
 <div class="stat"><div><b class="big">${s.query_count}</b><span>次检索</span></div><div><b class="big">${s.new_count}</b><span>条新题录</span></div><div><b class="big">${s.review_count}</b><span>条建议复核</span></div></div>
 <div class="story-list">${papers.map((it,i)=>button("paper:"+i,`<span>${String(i+1).padStart(2,"0")}</span>${esc(it.title.slice(0,45))}${it.title.length>45?"…":""}${/opticaopen\./.test(it.url)?` · ${it.url.match(/\.v\d+$/)?.[0].slice(1)||"主记录"}`:""}`,"",`aria-pressed="${i===article}"`)).join("")}</div>
 <p class="tiny space">已采集的简报 · ${date(beat.created_at)} · ${button("logs","检索记录")}</p>
 </div><div class="panel"><div class="flex between gap">${eyebrow(esc(it.provider)+" / "+esc(it.year))}<span class="gold">${r?.needs_review?"建议复核":"新题录"}</span></div>
 <h2 class="title-en space">${esc(it.title)}</h2><p class="space tiny">${esc(it.authors.join(", "))}</p><hr>
 <h3>为什么关联到这个课题？</h3>
 <ul class="reasons">${(r?.reasons||["仅匹配订阅关键词"]).map(t=>`<li>${esc(t)}</li>`).join("")}</ul>
 <p class="tiny">标题关键词或标识符只是复核线索，仍需阅读原文。</p>
 <div class="flex gap space">${link(it.url,"出版页 · 需联网")}${button("metadata","离线题录")}</div>
 </div></div>`;
}

function conclusion(){
 if(!run)return `<div class="stage"><div>${eyebrow("06 &nbsp; / &nbsp; Research briefing")}<h1>先有记录，<br><em>再开组会</em></h1><p class="lead">本轮还没有可写入周报的对照实验。请先完成第三步，再核对修订和下周计划。</p></div><div class="panel"><h2>这份报告将保留什么？</h2><div class="rows">${row("已完成","实验条件、误差与计时")+row("未通过","核验记录与失效条件")+row("下一步","讨论问题与待补条件")}</div><div class="space">${next(2,"前往实验")}</div></div></div>`;
 const items=archive?.items||draft?.items.filter(x=>!x.example)||[],locked=Boolean(archive);
 const a=run.groups.find(g=>g.dataset_id==="slow_decay"&&g.q===0),b=run.groups.find(g=>g.dataset_id==="slow_decay"&&g.q===q);
 return `<div class="stage"><div>${eyebrow("06 &nbsp; / &nbsp; Research briefing")}<h1>带着结果，<br><em>决定下一步</em></h1>
 <div class="rows">${row("慢衰减谱 · 相对误差",a.relative_error.median.toFixed(5)+" → "+b.relative_error.median.toFixed(5))+row("矩阵访问次数","2 次 → "+b.matrix_passes+" 次")}</div>
 <p class="space">${revisionSaved||locked?"已确认的计划修订":"待确认的修订建议 · 可编辑"}</p>
 <textarea id="revision" aria-label="计划修订" maxlength="800" rows="2" ${revisionSaved||locked?"readonly":""}>${esc(revisionText||proposal?.suggestion||"")}</textarea>
 <p class="tiny">这组对照的访问次数不同，不能据此判断同一预算下谁更优。</p>
 </div>
 <div class="panel">${locked?`${eyebrow((live?"已确认":"排练回放")+" · "+esc(archive.start)+" — "+esc(archive.end))}<h2 class="space">研究周报已归档</h2>
 <div class="rows">${row("可追溯记录",items.length+" 条")+row("其中未通过",items.filter(i=>i.failed).length+" 条")}</div>
 <p class="space">下周计划</p><h3 class="space">${esc(archive.plans?.[0]?.text||revisionText)}</h3>
 <div class="flex gap space2">${exportBtn("tex","导出 LaTeX 立项包","cta")}${exportBtn("week","下载周报")}</div><div class="flex gap space">${button("report","查看周报全文") + exportBtn("csv","实验 CSV","link")}</div>`:
 draft?`<div class="flex between gap"><h2>组会简报预览</h2>${button("records",items.length+" 条依据")}</div>
 <p class="space">${esc(draft.start)} 至 ${esc(draft.end)} · ${portable?"仅采用本轮真实记录，回放不写入周报。":"归档选定周的实验与修订，保留未通过的核验。"}</p>
 <label class="block space">待讨论问题<textarea rows="2" maxlength="300" id="question">${esc(qText)}</textarea></label>
 <label class="block">下周任务<textarea rows="2" maxlength="300" id="plan">${esc(planText)}</textarea></label>
 <p class="tiny">待补条件 · 统一计算预算与基线</p>`:
 `${eyebrow("Evidence → Decision")}<h2 class="space">先确认修订，再生成周报</h2><p class="lead space">${portable||!leanInstalled?"本轮实验和修订会进入组会简报。回放的 Lean 记录不计入本轮工作。":"本次实验和实机核验记录会进入组会简报。"}下一步计划与已完成的工作分开记录。</p>
 <div class="rows">${row("实验来源",portable?"浏览器本地计算":"本机隔离重算")+row("运行编号",esc(run.id.slice(0,12)))+row("已执行","18 次随机 SVD + 9 次基线")}</div>`}</div></div>`;
}
function render(){
 mode();
 $("nav").innerHTML=labels.map((s,i)=>button("go:"+i,`<span>0${i+1}</span>${s}`,"",step===i?'aria-current="step"':"")).join("");
 $("main").innerHTML=[opening,paper,experiment,protocol,heartbeat,conclusion][step]();
 const captions=["公开案例 A · 预置候选，现场聚焦第一个方向","固定版本 arXiv 0909.4061v2 · 字符区间左闭右开",run?"误差越小越好 · 三次采样取中位数":"本地受控对照 · 仅检验选定条件","独立计数例 · 核验范围限于当前整数命题","离线简报 · 关键词关联需人工复核",archive?"记录已保存，导出后可继续编辑":"确认后写入当前演示项目"];
 $("caption").innerHTML=`<b>0${step+1} / 06</b><span>${captions[step]}</span>`;
 let forward=[next(1,"核对论文原句"),next(2,"设置复现实验"),run?next(3,"检查实验协议"):next(3,"先看协议核验","link"),next(4,"查看研究心跳"),next(5,"修订与导出"),!run?next(2,"回到实验","link"):archive?button("finish","完成演示","cta"):draft?button("archive","确认周报并归档","cta"):button("apply",revisionSaved?"继续生成周报":"确认修订并预览周报","cta")][step];
 $("actions").innerHTML=(step?next(step-1,"上一步",""):"")+forward;
 saveSession();
}
function go(n){
 if(!labels[n])return;
 step=n;render();window.scrollTo(0,0);
}
async function compute(){
 clearRun();
 saveSession();
 if(live){
  const anchor=anchors()[1];
  const fields=Object.fromEntries(["data","preprocessing","parameters","baseline","metric","split","environment","budget"].map(k=>[k,{use_template:true}]));
  fields.parameters.anchor=anchor;
  const payload={document_id:anchor.document_id,first_page:26,last_page:27,target:"Algorithm 4.4 · 幂迭代与相对误差",template:"randomized_svd",fields,config:{p_values:[p],q_values:[0,q]}};
  const saved=await api(base()+"/replications",payload);
  const task=saved.project.replication_tasks.find(t=>t.id===saved.task_id);
  if(!task||task.missing.length)throw new Error("复现清单存在待补条件，请到完整工作台核对");
  project=await api(base()+"/replications/"+task.id+"/run",{revision:task.revision,confirmed:true},35000);
  const measured=project.experiments.find(r=>r.replication_task_id===task.id);
  if(measured?.status!=="success"||measured.checks.passed!==true)throw new Error(measured?.error?.message||"实验未通过数值检查");
  run=measured;saveSession();
  proposal=await api(base()+"/experiments/"+run.id+"/revision");
  revisionText=proposal.suggestion;
 }else{
  run=repo().run;revisionText=repo().revision;archive=repo();
 }
}
async function verify(n){
 if(!Number.isInteger(n)||n<1||n>500000)throw new Error("请填写 1 到 500000 之间的整数");
 proofStored=!live||!!portable;total=n;proof=null;
 if(portable){proof=C.proofs[n]||null;if(!proof)throw new Error("浏览器保留 45 和 81 两次 Lean 实测。其他数字请在装有 Lean 的 Windows 本机版核对");return;}
 if(live){
  const data=await api(base()+"/lean/sketch",{template:"grid_cardinality_check",claimed_total:n},115000);
  proof=data.sketch;checks=data.runs;draft=null;archive=null;
 }else proof=C.proofs[n];
 if(!proof)throw new Error("回放仅保留 45 与 81 两次核验");
}
async function preview(){
 const week=await api(base()+"/weekly-reports/preview?day="+shanghaiDay(run.created_at));
 if(!week.items.some(i=>i.run_id===run.id))throw new Error("未在该周找到实验，请从第 3 步重新运行");
 draft=week;
 qText="误差改善来自更多的矩阵访问，还是更合适的采样宽度？";
 planText=revisionText.slice(0,300);
}
async function apply(){
 if(shanghaiDay(run.created_at)!==shanghaiDay())throw new Error("当前是前一天的实验。请回到第 3 步重新运行，或点击右上角「重新演示」开始新一轮");
 if(!revisionSaved){
  if(!revisionText.trim())throw new Error("请填写计划修订");
  const path=base()+"/experiments/"+run.id+"/revision";
  if(!proposal)proposal=await api(path);
  project=await api(path,{confirmed:true,text:revisionText.trim(),revision:proposal.revision});
  revisionSaved=true;saveSession();
 }
 await preview();
}
async function confirmWeek(){
 if(shanghaiDay(run.created_at)!==shanghaiDay())throw new Error("日期已切换，请重新演示并使用今天的实验生成周报");
 if(!qText.trim()||!planText.trim())throw new Error("请分别填写问题和下周任务");
 const selected=draft.items.filter(i=>!i.example).map(i=>i.key),source="experiment/"+run.id;
 const data=await api(base()+"/weekly-reports",{confirmed:true,revision:draft.revision,start:draft.start,selected,
 questions:[{text:qText.trim(),source}],plans:[{text:planText.trim(),source,needs:"统一计算预算与基线"}]});
 project=data;archive=data.weekly_reports.at(-1);
}
async function download(type,inline=false){
 const names={week:"组会周报.md",tex:"立项决策包.tex",csv:"实测对照.csv"};
 let content;
 if(live){
  const url=type==="week"?"/weekly-reports/"+archive.id+"/export":type==="tex"?"/decision-package?format=tex":"/experiments/"+run.id+"/export?format=csv";
  const res=await fetch(base()+url,{cache:"no-store"});
  if(!res.ok)throw new Error("导出未完成，请先核对记录");
  content=await res.text();
 }else content=type==="week"?repo().report:repo()[type];
 if(inline){show(`<h2>研究周报</h2><pre>${esc(content)}</pre>`);return;}
 const url=URL.createObjectURL(new Blob([type==="csv"?"\ufeff":"",content],{type:"application/octet-stream"}));
 const a=document.createElement("a");a.href=url;a.download="研证_"+(live?"现场_":"排练_")+run.id.slice(0,8)+"_"+names[type];document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
}

function popup(action){
 const a=anchors()[page===26?0:1];
 if(action==="quote")return `<h2>原文第 ${page} 页</h2><p>${esc(C.paper.title)}</p><div class="excerpt">${esc(a.quote)}</div><p>字符区间 [${a.start}, ${a.end}) · 页指纹</p><code>${esc(a.page_sha256)}</code>`;
 if(action==="checklist")return `<h2>复现任务单</h2><p>第 26–27 页是方法依据。本文没有为本轮合成矩阵给出同条件目标值，保留原文结果为空，仅做本地对照。</p>
 ${row("算法依据","第 27 页 Algorithm 4.4")+row("数据","120 × 80 合成矩阵，三类谱")+row("预处理","按指定秩构造，固定数据种子")+row("参数","k = 8，p = "+p+"，q = 0 / "+q)+row("对照基线","同一矩阵的精确截断 SVD")+row("评价指标","相对 Frobenius 误差")+row("数据划分","直接评估合成数据，无训练集划分")+row("依赖","Python / NumPy 隔离进程")+row("计算预算","6 组 × 3 次 + 9 次精确基线")}
 <p>原文文件 SHA-256</p><code>${esc(a.file_sha256)}</code>`;
 if(action==="timings")return `<h2>实测误差与耗时</h2><p>${live?"本轮运行":"排练记录"} · ${date(run.created_at)} · p = ${p} · 每组 3 次的中位数</p>${run.datasets.map(ds=>`<h3>${esc(ds.name)}</h3>`+row("精确基线",ds.baseline.relative_error.toFixed(6)+" · "+ds.baseline.timing_ms.median.toFixed(4)+" ms")+run.groups.filter(g=>g.dataset_id===ds.id).map(g=>row("q = "+g.q,g.relative_error.median.toFixed(6)+" · "+g.timing_ms.median.toFixed(4)+" ms")).join("")).join("")}<p>计时包含采样、分解和重构，不含数据构造和导出。不同工作量下的耗时仅供本次对照。</p>`;
 if(action==="audit")return `<h2>Lean 4 核验记录</h2><p>${proofStored?"排练回放":"本次执行"} · ${date(proof.created_at)} · ${esc(proof.status)}</p><pre>${esc(proof.synthesized_lean)}</pre><p>核验方向 · ${proof.checked_polarity==="negation"?"原命题的否定":"原命题"}</p><code>${esc(proof.synthesized_sha256)}</code><p>${esc(proof.error_code)}</p>${checks.map(s=>row(esc(s.statement),esc(s.status))).join("")}`;
 if(action==="metadata"){
  const it=papers[article];return `<h2>题录原始信息</h2><p>${esc(it.title)}</p><p>${esc(it.authors.join(", "))}</p><p>${esc(it.abstract||"本次题录未附摘要")}</p><code>${esc(it.url)}</code><p>来源 · ${esc(it.provider)} · ${date(beat.created_at)}</p>`;
 }
 if(action==="logs")return `<h2>研究心跳 · 采集实录</h2><p>采集时间 ${date(beat.created_at)}，按标识符去重。同一作品的不同版本可能有独立 DOI，题录数不等于独立论文数。</p>${beat.search_log.map(it=>row(esc(it.interest)+" · "+esc(it.provider),it.status==="failed"?"未完成":it.result_count+" 条")).join("")}<p>每个方向每个来源最多取 5 条。arXiv 限近 3 天，Crossref 限当年；题名接近可能误报，需要人工判断。</p>`;
 if(action==="records")return `<h2>周报依据</h2>${draft.items.filter(i=>!i.example).map(i=>`<h3>${esc(i.label)}</h3><p>${esc(i.summary)}</p><code>${esc(i.key)}</code><hr>`).join("")}`;
 if(action==="finish")return `<img alt="研证公网体验二维码" src="./site.svg" style="float:right;width:min(33vw,11rem);background:white;margin:2.6rem 0 1rem 1.1rem">${eyebrow("VERITHEO &nbsp; / &nbsp; 天外来物")}<h1>让每一次科学判断<br><em>有迹可循</em></h1><p>从论文原句到实验结果，再从核验记录到下一轮计划。</p><hr><div class="flex gap">${button("expand","反例与历史评测")}${link("https://veritheo-research.leisurelykestrel2.chatgpt.site/","公网体验 · 需联网")}</div>`;
}
async function busyAction(label,fn){
 setBusy(true,label);
 try{await fn();toast("");}
 catch(e){
  toast("");
  show(`<h2>这一步还没有完成</h2><p>${esc(e.message)}</p><div class="flex gap">${live?button("replay","打开排练回放","outline")+button("fresh","重新演示"):""}${button("expand","查看路演全览")}</div>`);
 }finally{setBusy(false);render();}
}
async function act(name){
 if(busy)return;
 const [action,value]=name.split(":"),n=Number(value);
 if(action==="expand"){$("dialog").close();tour.open();return;}
 if(action==="lab"){tour.open(1);return;}
 if(action==="probe"){tour.open(2);return;}
 if(action==="go"){go(n);return;}
 if(action==="topic")topic=n;
 else if(action==="page")page=n;
 else if(action==="paper"){article=n;const y=document.querySelector(".story-list").scrollTop;render();document.querySelector(".story-list").scrollTop=y;return;}
 else if(action==="p"||action==="q"){
  if(action==="p"?p!==n:q!==n){if(action==="p")p=n;else q=n;clearRun();}
 }
 else if(action==="compute")return busyAction(live?"已确认条件，正在本机执行数值对照…":"正在读取排练记录…",compute);
 else if(action==="verify"){
  const number=value?n:Number($("total").value);
  return busyAction(live?"正在核验整数命题，首次使用可能需要编译…":"读取 Lean 4 核验记录…",()=>verify(number));
 }
 else if(action==="apply")return busyAction("正在保存修订并整理本周记录…",apply);
 else if(action==="archive")return busyAction("正在核对记录并归档…",confirmWeek);
 else if(action==="report"||action==="export")return busyAction("正在准备文件…",()=>download(value||"week",action==="report"));
 else if(action==="replay"||action==="resume"||action==="fresh"){
  $("dialog").close();
  tour.clear();
  if(action==="replay"){live=false;checks=[];proof=null;total=45;project=null;clearRun();if(step>=2)await compute();if(step===3){proofStored=true;proof=C.proofs[45];}render();return;}
  live=!fromFile&&!portable?.error;return busyAction("正在准备独立项目…",()=>begin(action==="fresh"));
 }
 else if(action==="record45"||action==="record81"){total=action==="record45"?45:81;proof=C.proofs[total];proofStored=true;}
 else {const content=popup(action);if(content)show(content);return;}
 render();
}
document.addEventListener("click",ev=>{const item=ev.target.closest("[data-do]");if(item)act(item.dataset.do);});
document.addEventListener("input",ev=>{
 const field=ev.target;
 if(field.id==="revision")revisionText=field.value;
 if(field.id==="plan")planText=field.value;
 if(field.id==="question")qText=field.value;
 if(field.id==="total"){
  proof=null;proofStored=false;
  const area=$("main").querySelector(".panel"),v=Number(field.value);
  const ok=Number.isInteger(v)&&v>0&&v<=500000;
  const n=3**4;
  area.innerHTML=eyebrow("即时计数 · 本地算术")+matrix(ok?v:0)
    +'<h2 class="space">'+(!ok?"填入 1 到 500000 之间的整数":v===n?"正好覆盖全部 "+n+" 次":(v<n?"还缺 ":"超出 ")+Math.abs(n-v)+" 次")+'</h2>'
    +'<p class="space">每组重复 3 次，共有 27 组。这次计数未调用 Lean，也不会写入周报。</p>';
 }
});
function workplace(view="explore"){
 if($("dialog").open)$("dialog").close();
 if(!active()||document.querySelector(".embedded-book"))return;
 const pid=view==="new"?"":project.id;
 if(view==="new")view="explore";
 const restore=async()=>{
    if(!active())return;
    saveSession();
    try{project=await api(base());render();}catch{toast("未能同步工作台，仍保留路演中的数据。");}
 };
 if(portable){portable.open(view,pid,restore);return;}
 try{
   if(pid)localStorage.setItem("yanzheng.activeProject",pid);
   else localStorage.removeItem("yanzheng.activeProject");
 }catch{}
 const panel=document.createElement("section");
 panel.className="embedded-book";
 panel.innerHTML='<div><button type="button">← 返回路演</button><span>完整工作台　 / 　本机演示库，请在退出前保存并导出</span></div><iframe title="研证完整工作台"></iframe>';
 panel.querySelector("button").onclick=()=>{panel.remove();restore();};
 panel.querySelector("iframe").src="/#"+view;
 document.body.append(panel);
}
function downloadCsv(content,filename){
 const url=URL.createObjectURL(new Blob(["\ufeff",content],{type:"text/csv;charset=utf-8"}));
 const a=document.createElement("a");a.href=url;a.download="研证_"+filename;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
const tour=window.veritheoTour({api,base,active,go,workplace,esc,date,portable,link,downloadCsv,
 snapshot:()=>({run,p,q,proof,proofStored,archive}),attach:data=>{project=data;if(draft&&!archive)draft=null;}});
$("tour").onclick=()=>{if(!busy)tour.open();};
$("bench").onclick=ev=>{ev.preventDefault();if(!busy)workplace();};
$("reset").onclick=()=>show(`<h2>从头演示</h2><p>${fromFile||portable?.error?"回到离线回放的开场页。":"实机存档会保留，新的演示使用独立项目。"}</p>${button("fresh","重新开始","cta")}`);
$("help").onclick=help;
$("screen").onclick=async()=>{try{if(document.fullscreenElement)await document.exitFullscreen();else await document.documentElement.requestFullscreen();}catch{toast("请按 F11 切换全屏");}};
document.addEventListener("fullscreenchange",()=>{$("screen").textContent=document.fullscreenElement?"退出全屏":"全屏";});
document.addEventListener("keydown",ev=>{
 if(busy||tour.visible||tour.working||document.querySelector(".embedded-book")||$("dialog").open||ev.ctrlKey||ev.metaKey||ev.altKey)return;
 if(ev.target.id==="total"&&ev.key==="Enter"){if(live&&!portable&&leanInstalled)act("verify");else ev.target.blur();return;}
 if(/INPUT|TEXTAREA|SELECT/.test(ev.target.tagName))return;
 if(ev.key==="0"){tour.open();return;}
 if(ev.key==="ArrowRight")go(step+1);
 if(ev.key==="ArrowLeft")go(step-1);
 if(/^[1-6]$/.test(ev.key))go(Number(ev.key)-1);
 if(ev.key.toLowerCase()==="f")$("screen").click();
 if(ev.key==="?")help();
});
if(portable){$("main").innerHTML='<div class="hero"><div class="stage"><div>'+eyebrow("VERITHEO &nbsp; / &nbsp; RESEARCH WORKSPACE")+'<h1>研证<br><em>从一个问题开始</em></h1><p class="lead">正在这台电脑上准备论文与计算工具。无需安装，关页前请导出本次记录。</p></div><div>'+surface()+'</div></div></div>';}
if(!C){$("main").textContent="缺少排练材料，请解压完整演示包。";return;}
busyAction(live?"正在核对论文指纹并建立独立项目…":"",async()=>{
 try{await begin();}catch(e){live=false;await begin(true);show(`<h2>已切换到排练回放</h2><p>${esc(e.message)}</p>${portable&&portable.error?"<p>可继续查看所有排练结果，或改用 01 Windows 启动器。</p>":button("resume","重试实机","outline")}`);}
});
})();
