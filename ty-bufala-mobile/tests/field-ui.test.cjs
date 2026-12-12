const TEST_BASE_URL=process.env.TEST_BASE_URL||'http://127.0.0.1:8000';
const test=require('node:test'),assert=require('node:assert/strict');
const {JSDOM}=require('jsdom'),{IDBFactory}=require('fake-indexeddb');
const fs=require('node:fs'),path=require('node:path'),base=path.join(__dirname,'..');
const wait=async(fn,label)=>{for(let i=0;i<500;i++){if(fn())return;await new Promise(r=>setTimeout(r,10));}throw Error('Timeout: '+label);};
test('field DOM: four groups, independent lactation, reproduction and a departed animal edit',async()=>{
 const dom=new JSDOM(fs.readFileSync(path.join(base,'index.html'),'utf8'),{url:TEST_BASE_URL+'/',runScripts:'outside-only',pretendToBeVisual:true});
 const w=dom.window;let cookie='',chain=Promise.resolve();
 Object.defineProperty(w,'indexedDB',{value:new IDBFactory()});
 Object.defineProperty(w.navigator,'locks',{value:{request(_name,fn){const next=chain.then(fn);chain=next.catch(()=>{});return next;}}});
 w.fetch=async(url,options={})=>{const r=await fetch(new URL(url,w.location.href),{...options,headers:{...options.headers,Cookie:cookie}});if(r.headers.get('set-cookie'))cookie=r.headers.get('set-cookie').split(';')[0];return r;};
 w.scrollTo=()=>{};w.confirm=()=>true;w.setInterval=()=>1;w.structuredClone=structuredClone;
 const failures=[];w.addEventListener('error',e=>failures.push(e.message));w.addEventListener('unhandledrejection',e=>failures.push(String(e.reason)));
 const click=s=>{const el=w.document.querySelector(s);assert.ok(el,'missing '+s);el.click();};
 const value=(n,v)=>{const el=w.document.querySelector('#editorForm [name="'+n+'"]');assert.ok(el,'field '+n);el.value=v;};
 const submit=async()=>{w.document.querySelector('#editorForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));await wait(()=>!w.document.querySelector('#editorForm'),'form saved: '+w.document.querySelector('#toast').textContent);};
 try{
  const scripts=[...fs.readFileSync(path.join(base,'index.html'),'utf8').matchAll(/<script defer src="([^"]+)"/g)].map(m=>m[1]);
  assert.ok(scripts.includes('field-work.js'));w.eval(scripts.map(f=>fs.readFileSync(path.join(base,f),'utf8')).join('\n'));
  await wait(()=>w.document.querySelector('#username'),'login');w.document.querySelector('#username').value='alice';w.document.querySelector('#password').value='local-test-only-password';
  w.document.querySelector('#loginForm').dispatchEvent(new w.Event('submit',{bubbles:true,cancelable:true}));
  await wait(()=>w.document.querySelector('.field-total strong')?.textContent==='1','field home');assert.equal(w.document.querySelectorAll('.field-group').length,4);
  click('#classifyNow');click('[data-select-animal="animal_test"]');click('#bulkClassify');click('[name="category"][value="bufflonnes"]');await submit();
  click('[data-field-animal="animal_test"]');assert.equal(w.document.querySelector('.group-chip').textContent,'Bufflonnes');assert.ok(w.document.querySelector('.field-family'));
  click('#fieldAnimalStage');click('[name="stage"][value="lactating"]');await submit();assert.equal(w.document.querySelector('.group-chip').textContent,'Bufflonnes');
  click('#animalInformation');value('description','TEST ONLY field observation');await submit();assert.match(w.document.querySelector('.animal-timeline').textContent,/field observation/);
  click('#fieldAnimalLabel');await submit();assert.match(w.document.querySelector('.field-followup-chips').textContent,/À échographier/);
  click('[data-field-quick="Échographie"]');value('result','positive');value('gestationWeeks','20');value('gestationMarginWeeks','1');await submit();
  assert.ok(!w.document.querySelector('.field-followup-chips').textContent.includes('À échographier'));
  click('[data-view="home"]');assert.ok(w.document.querySelector('.field-deadline'));click('[data-field-animal="animal_test"]');
  const scan=[...w.document.querySelectorAll('.timeline-card')].find(x=>x.querySelector('.timeline-event-title')?.textContent.startsWith('Échographie'));scan.querySelector('[data-event]').click();value('result','negative');await submit();
  click('#fieldAnimalStage');click('[name="stage"][value="dry"]');await submit();click('#fieldAnimalLabel');
  assert.match(w.document.querySelector('#fieldLabelTargets').textContent,/0 animal/);click('[name="includeDry"]');await submit();
  assert.match(w.document.querySelector('.field-followup-chips').textContent,/À échographier/);
  click('#addCalf');click('#fieldUnidentified');await submit();assert.match(w.document.querySelector('.animal-head .eyebrow').textContent,/Boucle à attribuer/);
  assert.ok(!w.document.querySelector('.animal-head').textContent.includes('PROV-'));
  w.document.querySelector('.field-family').open=true;click('#goMother');assert.equal(w.document.querySelectorAll('[data-child]').length,1);

  click('[data-view="home"]');click('#fieldRepro');assert.ok(w.document.querySelector('[data-view="herd"]').classList.contains('active'));assert.match(w.document.querySelector('#app').textContent,/10 mois calendaires/);assert.ok(w.document.querySelector('[data-field-event="Échographie"]'));
  click('[data-field-animal="animal_test"]');click('#fieldAnimalDeparture');click('[name="reason"][value="meat"]');await submit();assert.match(w.document.querySelector('#app').textContent,/Sorti/);
  const exitCard=[...w.document.querySelectorAll('.timeline-card')].find(x=>x.querySelector('.timeline-event-title')?.textContent.startsWith('Sortie'));exitCard.querySelector('[data-event]').click();click('[name="reason"][value="accidental_death"]');value('comment','TEST ONLY departure correction');await submit();
  assert.equal([...w.document.querySelectorAll('.timeline-card')].filter(x=>x.querySelector('.timeline-event-title')?.textContent.startsWith('Sortie')).length,1);
  click('#editAnimal');assert.equal(new w.FormData(w.document.querySelector('#editorForm')).get('status'),'sorti');value('notes','TEST ONLY departed correction');await submit();
  assert.match(w.document.querySelector('#app').textContent,/Sorti/);click('[data-view="home"]');assert.equal(w.document.querySelector('.field-total strong').textContent,'1');assert.deepEqual(failures,[]);
 }finally{dom.window.close();}
});
