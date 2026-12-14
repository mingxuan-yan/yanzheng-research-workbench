"use strict";
// The packed libraries all come from the verified public workbench release.
// No path, server or network resolution is needed to bootstrap Python or NumPy.
(() => {
 const runtime="https://veritheo.invalid/runtime/";
 const note=(what,detail)=>postMessage({what,detail});
 const bins=Object.create(null);
 const bytes=s=>{
    const t=atob(s),a=new Uint8Array(t.length);
    for(let i=0;i<t.length;i++)a[i]=t.charCodeAt(i);
    return a;
 };
 self.fetch=async address=>{
   let url=new URL(typeof address==="string"?address:address.url||address.href,runtime);
   const file=url.pathname.split("/").pop();
   if(!bins[file])throw Error("Missing embedded library "+file);
   const type=file.endsWith(".wasm")?"application/wasm":file.endsWith(".json")?"application/json":"application/octet-stream";
   const result=new Response(bins[file],{headers:{"Content-Type":type}});
   Object.defineProperty(result,"url",{value:runtime+file});
   return result;
 };
 let py,dispatch,queue=Promise.resolve();
 async function boot(files) {
    note('progress','正在解包本地计算工具');
    for(const [k,v] of Object.entries(files))bins[k]=bytes(v);
    note('progress','正在加载 Python');
    py=await loadPyodide({indexURL:runtime});
    note('progress','正在加载数值与文献工具');
    await py.loadPackage(['sqlite3','ssl','pydantic-core','numpy']);
    py.unpackArchive(bins['libraries.zip'],'zip',{extractDir:'/libraries'});
    py.unpackArchive(bins['workbench.zip'],'zip',{extractDir:'/app'});
    py.FS.mkdir('/workspace');
    note('progress','正在核对论文与实验模板');
    await py.runPythonAsync(new TextDecoder().decode(bins['runtime.py']));
    for(const f of Object.keys(bins))delete bins[f];
    dispatch=py.globals.get('dispatch');
    note('ready',true);
 }
 async function respond(msg) {
    if(msg.tick){py.globals.get("tick")();return;}
    const result=JSON.parse(await dispatch(JSON.stringify(msg)));
    postMessage({id:msg.id,result});
 }
 self.onmessage=({data})=>{
    if(data.files) {
      queue=boot(data.files).catch(e=>{
        console.error('研证启动',String(e).slice(-360));
        note('failed',String(e).slice(-230));
      });
    }else queue=queue.then(()=>respond(data)).catch(e=>{
      console.error('研证操作',String(e).slice(-190));
      if(data.id)postMessage({id:data.id,error:"本次操作未完成，请重新尝试",status:500});
    });
 };
})();
