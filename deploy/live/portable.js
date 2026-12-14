"use strict";
(() => {
 const $=k=>document.getElementById(k);
 const ctx=window.VERITHEO_PORTABLE={loading:true,activeId:"",view:"explore",error:""};
 const pending=new Map();
 let id=0,worker,timer,finish;
 const ready=new Promise(r=>{finish=r;});
 const native=window.fetch.bind(window);
 function fail(info){
   if(ctx.error)return;
   clearTimeout(timer);ctx.error=String(info);ctx.loading=false;worker?.terminate();
   console.warn("研证的本机计算未启动",ctx.error);
   finish(false);
   for (const f of pending.values()) f({error:"本机计算未就绪，可切换到实测回放"});
   pending.clear();
 }
 function readNode(key) {
   const el=$(key),s=el.textContent;
   if(key!=="full-app")el.remove();
   return s;
 }
 const decode=txt=>{
   const str=atob(txt),bin=new Uint8Array(str.length);
   for(let i=0;i<str.length;i++)bin[i]=str.charCodeAt(i);
   return bin;
 };
 function start(){
   try{
     const executable=readNode("python-engine");
     const u=URL.createObjectURL(new Blob([decode(executable)],{type:"text/javascript"}));
     worker=new Worker(u);URL.revokeObjectURL(u);
     timer=setTimeout(()=>fail('启动超时'),90000);
     worker.onerror=e=>fail(e.message||'该浏览器未启用本地计算');
     worker.onmessage=({data})=>{
       if(data.what==="progress"){
          if($("notice")&&!$("notice").hidden)$("notice").textContent=data.detail+"…";
       } else if(data.what==="failed") fail(data.detail);
       else if(data.what==="ready"){
          clearTimeout(timer);ctx.loading=false;finish(true);
          // Heartbeat is off by default. It only runs while this page is open and enabled by its owner.
          setInterval(()=>{if(!ctx.error&&pending.size===0)worker.postMessage({tick:true});},60000);
       }else if(data.id){
          const cb=pending.get(data.id);
          pending.delete(data.id);cb?.(data);
       }
     };
     worker.postMessage({files:JSON.parse(readNode("embedded-libs"))});
   }catch(e){fail(e.message);}
 }
 const toBase64=raw=>{
   let s="";
   for(let i=0;i<raw.length;i+=16384)s+=String.fromCharCode(...raw.subarray(i,i+16384));
   return btoa(s);
 };
 const address=(value)=>{
   const raw=typeof value==="string"?value:value?.url||value?.href||"";
   if(raw.startsWith("/api/"))return raw.split("#")[0];
   try{
     const u=new URL(raw,location.href);
     if(u.origin!==location.origin)return "";
     const p=u.pathname.replace(/^\/[a-z]:\//i,"/");
     return p.startsWith("/api/")?p+u.search:"";
   }catch{return "";}
 };
 ctx.fetch=window.fetch=async(input,opts={})=>{
   const path=address(input);
   if(!path)return native(input,opts);
   const error=(msg,status=503)=>new Response(JSON.stringify({detail:msg}),{status,headers:{"content-type":"application/json"}});
   if(!await ready || ctx.error)return error("该浏览器未能加载计算工具。可直接使用排练记录，或改用新版 Chrome、Edge。");
   const req=new Request("https://veritheo.invalid"+path,opts);
   if(req.signal.aborted)throw new DOMException("已取消","AbortError");
   const headers={};
   for(const k of ['content-type','accept','if-match','x-requested-with'])if(req.headers.has(k))headers[k]=req.headers.get(k);
   const raw=req.body?new Uint8Array(await req.arrayBuffer()):null;
   if(raw&&raw.length>64*1024*1024)return error("文件过大",413);
   const message={id:++id,method:req.method,path,headers,body:raw?toBase64(raw):""};
   const reply=await new Promise(resolve=>{
     const t=setTimeout(()=>fail("运行超时"),path.includes("heartbeat")?200000:65000);
     pending.set(message.id,r=>{clearTimeout(t);resolve(r);});
     worker.postMessage(message);
   });
   if(reply.error)return error(reply.error,reply.status||503);
   const [code,header,body]=reply.result;
   return new Response([204,205,304].includes(code)?null:decode(body),{status:code,headers:header});
 };
 ctx.links=doc=>doc.addEventListener("click",async e=>{
   const a=e.target.closest?.("a[href]");
   if(!a)return;
   const href=a.getAttribute("href");
   if(href==="/showcase/"||href==="/showcase"){
      e.preventDefault();ctx.hide?.();document.getElementById("tour")?.click();return;
   }
   const path=address(href);
   if(!path)return;
   e.preventDefault();e.stopImmediatePropagation();
   try{
     const r=await ctx.fetch(path);
     if(!r.ok)throw Error('该记录暂时不可用');
     const disposition=r.headers.get("content-disposition")||"";
     const url=URL.createObjectURL(await r.blob()),out=document.createElement("a");
     out.href=url+(href.includes("#")?"#"+href.split("#")[1]:"");
     if(disposition.startsWith("inline")||path.endsWith("/paper")){
       out.target="_blank";out.rel="noopener";
     }else out.download=disposition.match(/filename="([^"]+)"/i)?.[1]||a.download||"veritheo-record";
     document.body.appendChild(out);out.click();out.remove();setTimeout(()=>URL.revokeObjectURL(url),120000);
   }catch(err){alert("读取资料失败，请回到路演页查看原文摘录");}
 },true);
 ctx.links(document);
 ctx.open=(view,pid,after)=>{
   ctx.view=view;ctx.activeId=pid||"";
   const panel=document.createElement("section");
   panel.className="embedded-book";
   panel.innerHTML='<div><button type="button">← 返回路演</button><span>完整工作台　 / 　当前窗口的临时项目，刷新前请导出</span></div><iframe title="研证完整工作台"></iframe>';
   const frame=panel.querySelector("iframe");
   ctx.hide=()=>{panel.remove();ctx.hide=null;after?.();};
   panel.querySelector("button").onclick=ctx.hide;
   document.body.append(panel);
   frame.srcdoc=new TextDecoder().decode(decode(readNode("full-app")));
 };
 start();
})();
