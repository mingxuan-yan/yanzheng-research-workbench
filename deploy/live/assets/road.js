"use strict";
window.veritheoTour=({api,base,active,go,workplace,snapshot,attach,esc,date,portable,link,downloadCsv})=>{
 const DATA=window.VERITHEO_ROAD;
 const dlg=document.createElement('dialog');
 dlg.className='tour';
 dlg.setAttribute('aria-label','路演全览');
 document.body.append(dlg);
 const tabNames=['研究路径','四类实验','红蓝审查','验证过程','评测与论文'];
 let tab=0,kind=1,level=1,probe=0,angle=0,mode='base',work={},review=null,red=null,loading=false,memo='';
 function current(){return snapshot();}
 function saved(){return !active();}
 function btn(key,label,css='link',on=false){
   return `<button data-tour="${key}" class="${css}" ${on?'aria-pressed="true"':''}>${label}</button>`;
 }
 const options=(keys,pick,selected)=>`<div class="tour-options">${keys.map((name,n)=>btn(pick+':'+n,name,"",n===selected)).join("")}</div>`;
 const next=(i,s)=>btn("jump:"+i,s);
 const desk=(id,name)=>saved()?"":btn("open:"+id,name,"tour-desk");
 const mark=(s)=>`<div class="eyebrow">${s}</div>`;
 const r=(number,title,body,controls)=>`<div class="tour-line"><span class="mono">${number}</span><div><h3>${title}</h3><p>${body}</p></div><div class="tour-links">${controls}</div></div>`;
 function journey(){
   return `<h2>一个想法，怎样变成一份研究计划？</h2>
   ${r("01","提出问题","给出目标、时间和算力，比较三个候选方向和对照基线。",next(0,"比较方向")+desk("new","自己写想法"))}
   ${r("02","从文献到复现","定位页码、原句与 SHA-256 指纹，标明数据、预处理、指标和待补条件。",next(1,"看论文")+desk("literature","检索与导入")+desk("replication","复现任务单"))}
   ${r("03","先做对照，再挑错","修改参数，计算误差和耗时。换一组条件，检查原来的判断还能否成立。",btn("tab:1","四类实验")+btn("tab:2","反例")+btn("tab:3","协议与预算"))}
   ${r("04","跟进新论文","最多订阅六个方向。按标识符去重，对照课题和笔记，给出建议复核的理由。",next(4,"查看心跳")+desk("heartbeat","管理订阅"))}
   ${r("05","准备组会，决定下一步","确认方案修订，分别记录进展、失败、疑问和下周计划，导出 CSV、周报与 LaTeX。",next(5,"修订与导出")+desk("weekly","周报工作台"))}
   <p class="tour-foot">${saved()?"排练实测回放，材料取自公开案例。":"可导入文字版 PDF、TXT 和 Markdown。实时检索需联网。"+(portable?"启用每日心跳时请保持页面打开，关页前请导出。":"本机演示使用手动心跳，自动检索请在 00 浏览器版中开启。")} </p>`;
 }
 const labels=['随机 SVD','凸优化','LoRA','核近似'];
 const labNames=['','多走几步，哪种方法收敛更快？','噪声越大，秩越高就越好吗？','换一种采样方法，核矩阵误差能降多少？'];
 const labBody=['','同一个条件数为 50 的强凸二次问题。比较三种算法的最终目标值与初始目标值之比。','对带噪的线性低秩增量做拟合，真实秩为 6。比较估计增量与真实增量之间的相对误差。','100 个样本，分别取 10 和 30 个地标。比较均匀与加权采样的相对重构误差。'];
 const paramNames=['','迭代步数','噪声比例','RBF 核参数 γ'];
 function fmt(x){return x!==0&&(Math.abs(x)<.0001||Math.abs(x)>=10000)?x.toExponential(2):x.toFixed(5);}
 function more(){
   const top=options(labels,'kind',kind);
   if(!kind)return top+`<h2>多做一次幂迭代，误差能降多少？</h2><p class="lead">改变过采样宽度和幂迭代轮数，在三种矩阵谱上用同一批随机种子做 18 次随机运行，另比较 9 次精确截断基线。</p><div class="flex gap">${btn("jump:2","设置随机 SVD 参数","cta")}${desk("experiments","完整实验工作台")}</div>`;
   const configs=DATA.templates[kind-1];
   const opts=configs.map(c=>kind===2?c.level+"%":kind===3?(c.level/10).toFixed(1):c.level);
   const result=work[kind+"_"+level], cfg=configs[level].cfg;
   const summary=result?`<div><table class="tour-table"><thead><tr><th>对照方法</th><th>${kind===1?"目标值之比":"相对误差"}</th><th>耗时 / ms</th></tr></thead><tbody>${result.groups.map(g=>`<tr><td>${esc(g.setting)}</td><td>${fmt(g.primary.median)}</td><td>${g.time_ms.median.toFixed(4)}</td></tr>`).join("")}</tbody></table>
   <p class="tiny">${result.cached?"排练实测":"本次实测"}　${date(result.created_at)}　每种设置取 3 次运行的中位数。</p></div>`:`<div class="tour-invite">${mark("EXPERIMENT  /  0"+(kind+1))}<h2>${[0,'3 种优化方法','5 种拟合设置','4 组采样设置'][kind]}</h2><p>每组运行 3 次，以中位数比较误差与耗时。</p><p class="tiny">${saved()?"读取排练中这一组参数的实测记录。":portable?"由浏览器中的 Python 和 NumPy 重算。":"由本机的 Python 隔离进程重算。"}</p></div>`;
   return top+`<h2>${labNames[kind]}</h2><div class="tour-columns"><div><p>${labBody[kind]}</p><h3>${paramNames[kind]}</h3>${options(opts,"level",level)}<div class="flex gap">${btn("run",saved()?"读取实测记录":result?"重新计算":"运行对照实验","cta")}${result?btn('csv','下载 CSV'):""}</div></div>${summary}</div><p class="tour-foot">固定合成数据实验，结果只适用于这里的条件。${desk('experiments','打开完整工作台调整更多参数')}</p>`;
 }
 async function compute(){
    const config=DATA.templates[kind-1][level],k=kind+'_'+level;
    if(saved()){work[k]={...config,cached:true};return;}
    const project=await api(base()+'/micro-experiments',config.cfg,37000);
    const run=project.experiments.filter(r=>r.experiment_type===config.cfg.template).at(-1);
    if(!run||run.status!=='success'||!run.checks.passed)throw Error("没有得到可核验的运行记录，请在完整工作台核对实验。");
    attach(project);
    work[k]=run;
 }
 async function csv(){
   const item=work[kind+"_"+level];
   if(!item)return;
   let content=item.csv;
   if(!item.cached){
     const res=await fetch(base()+"/experiments/"+item.id+"/export?format=csv");
     if(!res.ok)throw Error("下载失败，请重试");
     content=await res.text();
   }
   downloadCsv(content,(item.cached?"排练_":"实测_")+labels[kind]+".csv");
 }

 const claims=['重奇异值旋转','步长越界','LoRA 含噪拟合','高相干采样','PCA 反例'];
 const questions=['重构误差最小，方向一定唯一吗？','凸函数上，固定步长就能稳定下降吗？','放宽秩预算，测试误差总会变小吗？','均匀采样能保留主要信息吗？','误差相同，提取的信息也相同吗？'];
 const blue=['两个主方向的奇异值均为 10，选取它们张成的平面进行重构。','从相同初始点出发，在最大曲率为 100 的二次函数上做 15 步梯度下降。','真实增量秩为 2。在带噪观测上分别用秩 2 和秩 16 拟合，比较测试误差。','矩阵共有 60 行，主要能量集中在一行。每次采样 6 行，比较 40 次运行的中位数。'];
 const guards=['基向量旋转 45° 后，整个平面没变。比较投影误差，别要求同一组基向量。','稳定区间的上界是 0.02。仅超出 5%，目标值就会快速增长。','高秩可能把观测噪声也学进去。比较测试误差，再决定是否加大秩。','均匀抽取容易遗漏关键行。检查能量分布，再比较加权采样。'];
 const ratio=(name,v,unit="")=>`<div><span>${name}</span><b>${v}${unit}</b></div>`;
 function falsify(){
   let head=options(claims,'probe',probe)+`<h2>${questions[probe]}</h2>`;
   if(probe===4){
     const theta=angle*Math.PI/180,energy=18*Math.cos(theta)**2+2*Math.sin(theta)**2;
     return head+`<div class="tour-columns"><div><p>把投影方向从第一轴转向第三轴，看看谱残差和保留的能量是否一起变化。</p>${options(['0°','45°','90°'],'angle',angle/45)}<p class="tiny">受 Musco 与 Musco 的论文启发，使用独立构造的矩阵，AᵀA = diag(18, 18, 2)。</p></div>
       <div class="tour-invite"><div class="tour-ratios">${ratio("谱残差平方",18)}${ratio("投影能量",energy.toFixed(0))}</div>
       <div class="tour-bar"><i style="width:${(100*energy/18).toFixed(2)}%"></i></div><p>${angle===0?"尝试旋转投影方向，观察能量变化。":"谱残差没有改变，但只保留了原方向能量的 "+(energy/18*100).toFixed(1)+"%。"}</p></div></div>`;
   }
   const report=review||DATA.probes,g=report.probes[probe].observed_metrics;
   const val=[
    [['最优残差',g.exact_eckart_young_optimum],['旋转后残差',g.subspace_frobenius_residual],['方向余弦',g.single_vector_canonical_cosine]],
    [['初始值',g.initial_objective],['步长 0.01',g.step_0010_after_15_iters],['步长 0.021',g.step_0021_after_15_iters]],
    [['秩为 2',g.matched_rank_r2_test_error],['秩为 16',g.inflated_rank_r16_test_error],['误差比',g.generalization_degradation_ratio]],
    [['均匀采样误差',g.uniform_sampling_median_error],['加权采样误差',g.leverage_sampling_median_error]]
   ][probe];
   const critic=red||DATA.red;
   return head+`<p>${blue[probe]}</p><div class="tour-ratios">${val.map(a=>ratio(...a)).join("")}</div><p class="tour-guard">${guards[probe]}</p>
    <div class="flex gap">${saved()?"":btn("challenge","重算四组反例","outline")}<span class="tiny">${review?"本次计算":"公开案例的排练记录"}　${date(report.evaluated_at)}　规则审查</span></div>
    <details><summary>审稿人的质疑与建议　${critic.challenges.length} 项</summary>${critic.challenges.map(it=>`<h3>${esc(it.dimension)}</h3><p>${esc(it.challenge)}</p><p class="tiny">${esc(it.counter_experiment)}</p>`).join("")}</details>`;
 }
 function validation(){
   const {run,proof,proofStored,p,q,archive}=current();
   const s=proof?.status;
   const title=proof?(proofStored?"排练记录":"实机记录")+(s==="passed"?" · 命题通过":s==="refuted"?" · 已驳回":" · 未完成"):"可核对计数命题";
   return `<h2>一项建议，怎样接受五次检查？</h2>
    ${r('01','契约校验','核对题录与来源。历史回放中，九份输出有八份通过结构检查。',btn("tab:4","历史样本"))}
    ${r('02','原文锚定','核对文件与页面指纹、原句、字符区间。案例依据是固定版本第 26、27 页。',next(1,'定位原句'))}
    ${r('03','协议检查',`p = ${p}，q = 0 / ${q}。矩阵访问次数为 2 / ${2*q+2}，任务预算不同，不能直接宣称同预算下更优。`,btn("tab:2","反例审查"))}
    ${r('04','隔离实验',run?`${saved()?"已读取排练记录":"本轮实验完成"}，18 次随机运行和 9 次精确基线。${archive?"周报已归档。":"可以继续确认计划修订。"}`:"固定模板和随机种子，对最优截断结果进行比较。",next(2,'调整参数'))}
    ${r('05','Lean 4 核验',title+'。只检查登记的数学条件，研究结论仍需研究者确认。',next(3,'核对总数')+desk("benchmark","实证评估"))}`;
 }
 function evidence(){
   return `<h2>从哪一组实验得出这些数字？</h2>
    <div class="tour-ratios">${ratio("Lean 预编译提速","19.9×")}${ratio("结构检查通过率","88.9%")}${ratio("实验执行","540 次")}${ratio("自动化测试通过","254 项")}</div>
    <p>Lean 的既有验收耗时从 24,725 毫秒降至 1,245 毫秒。同一批 9 份历史输出，从 5 份通过增至 8 份，即 55.6% 至 88.9%。结构检查不能代替科学判断。</p>
    <p>曾测试的伪造外链样本全部拦截，拦截率 100%。这些数字仅代表对应的历史测试。</p>
    <p>围绕随机 SVD 论文，90 组配置 × 2 种 QR 策略 × 3 次重复。CSV 中 180 行各汇总 3 次执行。两种策略的谱残差比最大绝对差约为 2.44 × 10⁻¹⁵。</p>
    <div class="flex gap">${btn("history","下载历史实验 CSV","outline")}${btn("pca","操作 PCA 反例")}${desk("benchmark","打开实证评估")}</div>
    <p class="tour-foot">文献基础　Halko 等，SIAM Review，2011　/　Musco 与 Musco，NeurIPS，2015<br>de Moura 与 Ullrich，CADE-28，2021　/　Hu 等，LoRA，ICLR，2022</p>`;
 }
 function draw(){
    dlg.innerHTML=`<div class="tour-head"><div class="flex gap">${mark("VERITHEO &nbsp; / &nbsp; 路演全览")}<span class="tiny">${saved()?"排练实测回放":portable?"浏览器内置计算":"本机计算"}</span></div>${btn('close','返回路演 ×','')}</div>
     <div class="tour-tabs">${options(tabNames,"tab",tab)}</div>
     <div class="tour-inner">${[journey,more,falsify,validation,evidence][tab]()}</div>
     <div class="tour-msg" role="status" ${memo?"":"hidden"}>${esc(memo)}</div>`;
    if(!dlg.open)dlg.showModal();
    dlg.querySelectorAll('button').forEach(b=>{if(loading&&b.dataset.tour!=="close")b.disabled=true;});
    dlg.scrollTop=0;
 }
 function hide(){if(dlg.open)dlg.close();}
 function open(n=0){
    if(loading){draw();return;}
    memo="";tab=n;draw();
 }
 async function execute(job){
   loading=true;memo="正在计算，请稍候…";draw();
   try{await job();memo="";}
   catch(e){memo=e.message||"未能完成本次操作";}
   finally{loading=false;if(dlg.open)draw();}
 }
 dlg.onclick=e=>{
   const item=e.target.closest("[data-tour]");if(!item)return;
   const [cmd,value]=item.dataset.tour.split(":"),n=Number(value);
   if(cmd==="close"){hide();return;}
   if(loading)return;
   memo="";
   if(cmd==="jump"){hide();go(n);return;}
   if(cmd==="open"){hide();workplace(value);return;}
   if(cmd==="history")return downloadCsv(DATA.results,"历史实验_90组_两种QR策略.csv");
   if(cmd==="tab")tab=n;
   if(cmd==="kind"){kind=n;level=1;}
   if(cmd==="level")level=n;
   if(cmd==="probe")probe=n;
   if(cmd==="pca"){tab=2;probe=4;}
   if(cmd==="angle")angle=n*45;
   if(cmd==="run")return execute(compute);
   if(cmd==="csv")return execute(csv);
   if(cmd==="challenge")return execute(async()=>{
     const target=base();
     const fresh=await api(target+"/falsification",undefined,35000);
     const response=await api(target+"/falsification/red-team",{use_model:false},35000);
     if(target===base()){review=fresh;red=response;}
   });
   draw();
 };
 return {open,clear(){work={};red=review=null;kind=1;level=1;probe=0;angle=0;},get visible(){return dlg.open;},get working(){return loading;}};
};
