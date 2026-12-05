const test=require('node:test');
const assert=require('node:assert/strict');
const {IDBFactory}=require('fake-indexeddb');
const {CloudSync}=require('../sync.js');
const {randomUUID}=require('node:crypto');
Object.defineProperty(globalThis,'crypto',{value:{randomUUID},configurable:true});
Object.defineProperty(globalThis,'navigator',{value:{locks:{request:(_name,fn)=>fn()}},configurable:true});
async function client(){
 const db=await new Promise((resolve,reject)=>{const r=new IDBFactory().open('test-only');r.onupgradeneeded=()=>{for(const n of ['animals','events','outbox','meta','conflicts'])r.result.createObjectStore(n,{keyPath:'id'});};r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 const sync=new CloudSync(db,{id:'test-only',role:'admin'},'test-only');sync.run=async()=>{};return sync;
}
test('a stale open form cannot replace a newer local or synchronized animal',async()=>{
 const sync=await client();
 for(const current of [{id:'test-a',revision:4,notes:'remote update'},{id:'test-a',revision:4,_localRevision:5,notes:'offline update'}]){
  await sync.transaction(['animals'],tx=>tx.objectStore('animals').put(current));
  await assert.rejects(sync.save([{kind:'animals',data:{id:'test-a',revision:3,notes:'stale form'}}]),/fiche a changé/);
  assert.deepEqual((await sync.all('animals'))[0],current);assert.equal((await sync.all('outbox')).length,0);
 }
});
test('a fresh edit queues once and a failed multi-record validation queues nothing',async()=>{
 const sync=await client(),current={id:'test-a',revision:2,notes:'original'};
 await sync.transaction(['animals'],tx=>tx.objectStore('animals').put(current));
 await assert.rejects(sync.save([{kind:'events',data:{id:'new-event'}},{kind:'animals',data:{...current,revision:1}}]),/fiche a changé/);
 assert.equal((await sync.all('events')).length,0);assert.equal((await sync.all('outbox')).length,0);
 await sync.save([{kind:'animals',data:{...current,notes:'current edit'}}]);
 assert.equal((await sync.all('outbox')).length,1);const updated=(await sync.all('animals'))[0];assert.equal(updated._localRevision,3);
 await sync.save([{kind:'animals',data:{...updated,notes:'next edit'}}]);assert.equal((await sync.all('outbox')).length,2);
});
test('duplicate identities and internal stores are refused before any write',async()=>{
 const sync=await client();
 await assert.rejects(sync.save([{kind:'animals',data:{id:'test-a'}},{kind:'animals',data:{id:'test-a'}}]),/deux fois/);
 await assert.rejects(sync.save([{kind:'meta',data:{id:'device'}}]),/incorrecte/);
 assert.equal((await sync.all('meta')).length,0);assert.equal((await sync.all('animals')).length,0);
});
const plans=()=>Array.from({length:63},(_,i)=>[{kind:'animals',data:{id:'test-'+i}},{kind:'events',data:{id:'event-'+i,animalId:'test-'+i}}]);
test('a collective action is locally atomic and keeps every animal with its event',async()=>{
 const sync=await client();await sync.savePlans(plans());
 const batches=(await sync.all('outbox')).sort((a,b)=>a.order-b.order);
 assert.deepEqual(batches.map(b=>b.operations.length),[100,26]);
 assert.equal((await sync.all('animals')).length,63);assert.equal((await sync.all('events')).length,63);
 for(const b of batches)for(let i=0;i<b.operations.length;i+=2)assert.equal(b.operations[i].data.id,b.operations[i+1].data.animalId);
 const restarted=new CloudSync(sync.db,sync.user,sync.csrf);assert.deepEqual(await restarted.all('outbox'),await sync.all('outbox'));
});
test('failure at the end of local storage rolls back the entire collective action',async()=>{
 const sync=await client(),transaction=sync.transaction.bind(sync);
 sync.transaction=(stores,fn)=>transaction(stores,tx=>{fn(tx);tx.abort();});
 await assert.rejects(sync.savePlans(plans()));
 for(const kind of ['animals','events','outbox','meta'])assert.equal((await sync.all(kind)).length,0,kind);
});
test('a stale animal in the last plan prevents all earlier plans being queued',async()=>{
 const sync=await client();await sync.transaction(['animals'],tx=>tx.objectStore('animals').put({id:'test-62',revision:4}));
 await assert.rejects(sync.savePlans(plans()),/fiche a changé/);
 assert.deepEqual(await sync.all('animals'),[{id:'test-62',revision:4}]);assert.equal((await sync.all('outbox')).length,0);
});
