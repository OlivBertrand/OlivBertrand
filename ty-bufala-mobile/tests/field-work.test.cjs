const test=require('node:test');
const assert=require('node:assert/strict');
const field=require('../field-work.js');
const today='2026-12-04';
const female={id:'f',sex:'F',status:'present',birthDate:'2020-06-01',herdCategory:'bufflonnes',productionStatus:'dry',reproductiveStatus:'pregnant'};

test('four groups remain independent from biological stage and a physical assignment',()=>{
 assert.deepEqual(field.GROUPS.map(g=>g.id),['bufflonnes','taureaux','genisses','taurillons']);
 const a={...female,herdCategory:'genisses',productionStatus:'',reproductiveStatus:'heifer',placeId:'test-place'};
 const [changed]=field.categoryPlan([a],[],['f'],'bufflonnes',today);
 assert.equal(changed.placeId,'test-place');assert.equal(changed.productionStatus,'');
 assert.equal(a.herdCategory,'genisses');
 assert.throws(()=>field.categoryPlan([female],[],['f'],'genisses',today),/vêlage|lactation/);
 assert.throws(()=>field.categoryPlan([female],[],['f'],'taureaux',today),/sexe/);
});

test('male colours distinguish ages and uncertain birth never invents age',()=>{
 const young={sex:'M',birthDate:'2026-10-04'},older={sex:'M',birthDate:'2024-06-04'};
 assert.notEqual(field.color(young,today),field.color(older,today));
 assert.equal(field.category({...young,birthDateUncertain:true},[],today),null);
 assert.equal(field.color({...young,birthDateUncertain:true},today),'#979C91');
});

test('observed mating places forecast at ten calendar months, not a fixed number of days',()=>{
 const event={id:'mating',animalId:'f',type:'Saillie naturelle',date:'2026-03-31',confirmation:'confirmed'};
 const forecast=field.estimate(female,[event],today);
 assert.equal(forecast.date,'2027-01-31');assert.equal(forecast.gestationMonths,10);
 assert.equal(field.estimate({...female,sex:'M'},[event],today),null);
});

test('a later negative diagnosis invalidates both observed and manually entered forecasts',()=>{
 const mating={id:'mating',animalId:'f',type:'Saillie naturelle',date:'2026-03-31',confirmation:'confirmed'};
 const negative={id:'negative',animalId:'f',type:'Échographie',date:'2026-11-25',confirmation:'confirmed',result:'negative'};
 const a={...female,expectedCalving:'2027-01-31',expectedCalvingRecordedAt:'2026-10-01',matingDate:'2026-03-31'};
 assert.equal(field.estimate(a,[mating,negative],today),null);
 assert.equal(field.estimate(a,[negative],today),null);
 assert.equal(field.estimate(a,[{...negative,cancelled:true}],today).unconfirmed,true);
});

test('only present females may receive an ultrasound follow-up',()=>{
 assert.equal(field.eligible(female,'À échographier'),true);
 assert.equal(field.eligible({...female,sex:'M'},'À échographier'),false);
 assert.equal(field.eligible({...female,status:'sorti'},'À surveiller'),false);
 assert.equal(field.eligible({...female,sex:'M'},'À peser'),true);
});

test('departure retains history and atomically closes active group and label per animal',()=>{
 const assignments=[{id:'g',animalId:'f',groupId:'g1'},{id:'old',animalId:'f',endedAt:'2025-01-01'}];
 const labels=[{id:'l',animalId:'f',labelId:'scan'}];
 const before=JSON.stringify({female,assignments,labels});
 const [plan]=field.departurePlan([female],assignments,labels,['f','f'],today,'meat','',today,'2026-12-04T12:00:00Z',{f:'exit-f'});
 assert.deepEqual(plan.map(r=>r.kind),['events','animals','animalGroupAssignments','animalLabelAssignments']);
 assert.equal(plan[1].data.status,'sorti');assert.equal(plan[0].data.id,'exit-f');
 assert.ok(plan[2].data.endedAt);assert.ok(plan[3].data.completedAt);
 assert.equal(JSON.stringify({female,assignments,labels}),before);
 assert.throws(()=>field.departurePlan([female],[],[],['f'],'2026-12-05','meat','',today,'stamp',{f:'exit-f'}),/Date/);
 assert.throws(()=>field.departurePlan([female],[],[],['f'],today,'other','',today,'stamp',{f:'exit-f'}),/motif/);
});
test('departure corrections update the same event and never reopen old memberships',()=>{
 const a={...female,status:'sorti',exitDate:'2026-12-01',exitReason:'meat'},e={id:'exit-test',animalId:'f',type:'Sortie',date:'2026-12-01',confirmation:'confirmed',exitReason:'meat',revision:4,createdAt:'2026-12-01T10:00:00Z'};
 const before=JSON.stringify({a,e}),changes=field.departureCorrection(a,e,'2026-12-02','accidental_death','TEST ONLY',today,'2026-12-04T10:00:00Z');
 assert.deepEqual(changes.map(r=>r.kind),['events','animals']);assert.equal(changes[0].data.id,e.id);assert.equal(changes[0].data.revision,4);assert.equal(changes[0].data.createdAt,e.createdAt);
 assert.equal(changes[1].data.exitDate,'2026-12-02');assert.equal(changes[1].data.status,'sorti');assert.equal(JSON.stringify({a,e}),before);
 assert.throws(()=>field.departureCorrection({...a,status:'present'},e,today,'meat','',today,'stamp'),/plus l’état actuel/);
});


test('an import timestamp cannot resurrect a forecast after an empty or doubtful diagnosis',()=>{
 const scan={id:'TEST-ONLY-EMPTY',animalId:'f',type:'Échographie',date:'2026-11-01',confirmation:'confirmed',result:'negative'};
 const original=JSON.stringify(female);
 for(const stamp of ['', '2026-10-01', '2026-11-30'])for(const result of ['negative','uncertain']){
  const a={...female,expectedCalving:'2027-03-13',expectedCalvingRecordedAt:stamp,lastCalving:'2026-03-13'};
  assert.equal(field.estimate(a,[{...scan,result}],today),null);
 }
 assert.equal(JSON.stringify(female),original);
});

test('only a new dated mating or positive scan restarts the estimate after a negative diagnosis',()=>{
 const scan={id:'TEST-ONLY-EMPTY',animalId:'f',type:'Échographie',date:'2026-11-01',confirmation:'confirmed',result:'negative'};
 const a={...female,expectedCalving:'2027-03-13',expectedCalvingRecordedAt:'2026-11-30'};
 for(const matingDate of ['2026-10-15','2026-11-01','2026-11-15']){
  const value=field.estimate({...a,matingDate},[scan],today);
  assert.equal(value?.date??null,matingDate>'2026-11-01'?'2027-09-15':null);
 }
 const mating={id:'TEST-ONLY-MATING',animalId:'f',type:'Saillie naturelle',date:'2026-11-15',confirmation:'confirmed'};
 assert.equal(field.estimate(a,[scan,mating],today).eventId,mating.id);
 const positive={...scan,id:'TEST-ONLY-POSITIVE',date:'2026-11-20',result:'positive',gestationWeeks:4};
 assert.equal(field.estimate(a,[scan,positive],today).date,'2027-08-23');
 assert.equal(field.estimate(a,[{...scan,date:positive.date},positive],today),null);
});

test('cancelled future unconfirmed and unrelated findings keep a source forecast',()=>{
 const a={...female,expectedCalving:'2027-03-13',expectedCalvingRecordedAt:'2026-11-30'};
 const scan={id:'TEST-ONLY-EMPTY',animalId:'f',type:'Échographie',date:'2026-11-01',confirmation:'confirmed',result:'negative'};
 for(const changes of [{cancelled:true},{date:'2027-01-01'},{confirmation:'uncertain'},{dateUnknown:true},{animalId:'TEST-ONLY-OTHER'}]){
  assert.equal(field.estimate(a,[{...scan,...changes}],today).date,'2027-03-13');
 }
 assert.equal(field.estimate({...a,expectedCalvingRecordedAt:''},[{...scan,type:'Vêlage'}],today),null);
});
