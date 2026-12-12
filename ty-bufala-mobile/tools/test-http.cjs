/* Each scenario gets its own synthetic server and database. Never deletes data. */
'use strict';
const fs=require('node:fs'),path=require('node:path'),net=require('node:net');
const {spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..');
const allowed=['tests/sync.test.cjs','tests/ui.test.cjs','tests/field-ui.test.cjs'];
const requested=process.argv.slice(2);const files=requested.length?requested:allowed;
if(files.some(f=>!allowed.includes(f)))throw Error('Unknown test scenario.');
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function port(){const s=net.createServer();await new Promise((resolve,reject)=>{s.once('error',reject);s.listen(0,'127.0.0.1',resolve);});const n=s.address().port;await new Promise(resolve=>s.close(resolve));return n;}
const result=child=>new Promise(resolve=>{child.once('error',()=>resolve(1));child.once('exit',code=>resolve(code??1));});
async function main(){
 for(const file of files){
  fs.mkdirSync(path.join(root,'.test-runtime'),{recursive:true});
  const folder=fs.mkdtempSync(path.join(root,'.test-runtime','synthetic-'));
  const n=await port(),origin='http://127.0.0.1:'+n;
  const env={...process.env};for(const key of Object.keys(env))if(key==='DATABASE_URL'||key==='APP_ORIGIN'||key.startsWith('TB_')||key.startsWith('MS_')||key.startsWith('RENDER'))delete env[key];
  Object.assign(env,{PYTHONPATH:root,TB_BROWSER_DB:path.join(folder,'fictitious.db'),TB_BROWSER_PORT:String(n),TB_BROWSER_AUTOSTOP:'1',TEST_BASE_URL:origin});
  const server=spawn(process.env.TB_TEST_PYTHON||'python',['-B','tests/browser_server.py'],{cwd:root,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
  const stopped=result(server);let tail='';for(const out of [server.stdout,server.stderr])out.on('data',bytes=>{tail=(tail+bytes).slice(-6000);});
  try{
   let ready=false;for(let i=0;i<200;i++){if(server.exitCode!==null)break;try{const r=await fetch(origin+'/healthz');if(r.ok){ready=true;break;}}catch{}await wait(100);}
   if(!ready)throw Error('Synthetic server did not start. '+tail);
   const run=spawn(process.execPath,['--test',file],{cwd:root,env,windowsHide:true,stdio:'inherit'});
   if(await result(run)!==0)throw Error('Scenario failed: '+file);
  }finally{
   server.stdin.end();const timeout=wait(5000).then(()=>{if(server.exitCode===null)server.kill();});
   await Promise.race([stopped,timeout]);fs.writeFileSync(path.join(folder,'server.log'),tail);
  }
 }
}
main().catch(error=>{console.error(error.message);process.exitCode=1;});
