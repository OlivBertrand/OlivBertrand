/* Terrain : projections sans écriture ; opérations via la file partagée existante. */
(function(root,factory){
 const kit=typeof module==='object'&&module.exports?require('./ui-kit.js'):root.TyBufalaUI;
 const field=factory(kit);if(typeof module==='object'&&module.exports)module.exports=field;
 else {root.TyBufalaField=field;Object.assign(field,field.install());}
})(globalThis,function(kit){
 'use strict';
 const GROUPS=Object.freeze([
  {id:'bufflonnes',label:'Bufflonnes',sex:'F',icon:'◒',color:'#9A765B'},
  {id:'taureaux',label:'Taureaux',sex:'M',icon:'♉︎',color:'#516E85'},
  {id:'genisses',label:'Génisses',sex:'F',icon:'❧',color:'#B1A06A'},
  {id:'taurillons',label:'Taurillons',sex:'M',icon:'♂',color:'#889CAE'}
 ].map(Object.freeze));
 const REASONS={natural_death:'Mort naturelle',accidental_death:'Mort accidentelle',meat:'Départ viande',other:'Autre départ'};
 const fold=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
 const validDay=x=>typeof x==='string'&&kit.calendarMonths(x,0)===x;
 function age(a,today){if(a.birthDateUncertain||!validDay(a.birthDate)||a.birthDate>today)return null;return (+today.slice(0,4)- +a.birthDate.slice(0,4))*12+(+today.slice(5,7)- +a.birthDate.slice(5,7))-(today.slice(8)<a.birthDate.slice(8)?1:0);}
 function category(a,events=[],today){
  if(a.sex==='F'&&(a.productionStatus==='lactating'||a.productionStatus==='dry'||a.lastCalving||a.reproductiveStatus==='calved'||events.some(e=>e.animalId===a.id&&e.type==='Vêlage'&&e.confirmation==='confirmed'&&!e.cancelled)))return 'bufflonnes';
  const explicit=GROUPS.find(g=>g.id===a.herdCategory);if(explicit)return explicit.sex===a.sex?explicit.id:null;
  if(a.sex==='F')return a.reproductiveStatus==='heifer'?'genisses':null;
  if(a.sex==='M'){if(a.maleRole==='breeding_bull')return 'taureaux';const months=age(a,today);return months===null?null:months>=24?'taureaux':'taurillons';}
  return null;
 }
 function color(a,today){
  const months=age(a,today);if(months===null||!['F','M'].includes(a.sex))return '#979C91';
  if(a.sex==='F')return ['#D8BC66','#CDA365','#BD875F','#AD6E58','#99574E'][[12,24,48,96].filter(n=>months>=n).length];
  const ages=[0,3,6,12,24,48,96],colors=['#C8C3D4','#ADBED1','#91AFC7','#7298B4','#557D9B','#40677F','#2D5068'];
  for(let i=0;i<ages.length-1;i++)if(months<=ages[i+1]){const ratio=(months-ages[i])/(ages[i+1]-ages[i]);return '#'+[1,3,5].map(n=>Math.round(parseInt(colors[i].slice(n,n+2),16)*(1-ratio)+parseInt(colors[i+1].slice(n,n+2),16)*ratio).toString(16).padStart(2,'0')).join('');}
  return colors.at(-1);
 }
 const factEstimate=kit.calvingEstimate;
 function estimate(a,events,today){
  if(a.sex!=='F')return null;
  const known=factEstimate(a,events,today);if(known)return known;
  const diagnosis=e=>['Échographie','Diagnostic de gestation'].includes(e.type);
  const ending=e=>['Vêlage','Avortement','Naissance de veau mort-né'].includes(e.type)||diagnosis(e)&&e.result!=='positive';
  const endings=events.filter(e=>e.animalId===a.id&&!e.cancelled&&e.confirmation==='confirmed'&&!e.dateUnknown&&validDay(e.date)&&e.date<=today&&ending(e));
  let expected=a.expectedCalving,reference=a.expectedCalvingRecordedAt||'',source='Date prévue saisie — gestation à confirmer';
  // Une date d'import ne constitue pas un nouveau fait de reproduction.
  if(endings.some(diagnosis))expected=null;
  if(!validDay(expected)){
   if(!validDay(a.matingDate)||a.matingDate>today||(a.lastCalving&&a.matingDate<=a.lastCalving))return null;
   expected=kit.calendarMonths(a.matingDate,10);reference=a.matingDate;source='Mise à reproduction renseignée — gestation à confirmer';
  }
  if(a.lastCalving&&expected<=a.lastCalving)return null;
  if(endings.length&&(!reference||endings.some(e=>e.date>=reference)))return null;
  return {date:expected,earliest:expected,latest:expected,source,eventId:'source_'+a.id,approximate:true,gestationMonths:10,unconfirmed:true};
 }
 function categoryPlan(animals,events,ids,target,today){
  const group=GROUPS.find(g=>g.id===target);if(!group)throw Error('Choisir un des quatre groupes.');
  const selected=[...new Set(ids)].map(id=>animals.find(a=>a.id===id));if(!selected.length)throw Error('Choisir au moins un animal.');
  for(const a of selected){
   if(!a||a.status!=='present'||(a.sex&&a.sex!==group.sex))throw Error('Le sexe ou la présence ne correspond pas au groupe choisi.');
   if(target==='genisses'&&(a.lastCalving||['dry','lactating'].includes(a.productionStatus)||events.some(e=>e.animalId===a.id&&e.type==='Vêlage'&&e.confirmation==='confirmed'&&!e.cancelled)))throw Error('Un vêlage ou une lactation est connu : cette femelle ne peut pas être classée génisse.');
  }
  return selected.filter(a=>a.herdCategory!==target).map(a=>{
   const data={...a,herdCategory:target,sex:group.sex};if(target==='genisses')data.reproductiveStatus='heifer';else if(target==='bufflonnes'&&data.reproductiveStatus==='heifer')data.reproductiveStatus='';return data;
  });
 }
 function ultrasound(name){return ['a echographier','echographier','echographie'].includes(fold(name));}
 function eligible(a,name){return a.status==='present'&&(!ultrasound(name)||a.sex==='F');}
 function departurePlan(animals,assignments,labels,ids,when,reason,comment,today,stamp,eventIds){
  if(!validDay(when)||when>today)throw Error('Date réelle de départ requise, au plus tard aujourd’hui.');
  comment=String(comment||'').trim();if(!REASONS[reason]||comment.length>2000||(reason==='other'&&!comment))throw Error('Choisir le motif et préciser le commentaire si nécessaire.');
  const plans=[];
  for(const id of [...new Set(ids)]){
   const a=animals.find(a=>a.id===id);if(!a)throw Error('Animal introuvable.');if(a.status==='sorti')continue;
   if(a.status!=='present'||a.birthDate&&when<a.birthDate)throw Error('Vérifier la présence et la date de naissance.');
   const eventId=eventIds[id];if(!/^[A-Za-z0-9_:-]{1,160}$/.test(eventId||''))throw Error('Identifiant de départ manquant.');
   const changes=[{kind:'events',data:{id:eventId,animalId:id,type:'Sortie',date:when,confirmation:'confirmed',exitReason:reason,result:REASONS[reason],notes:comment,description:REASONS[reason]+(comment?' · '+comment:''),createdAt:stamp,source:'mobile'}},{kind:'animals',data:{...a,status:'sorti',exitDate:when,exitReason:reason,exitComment:comment,updatedAt:stamp}}];
   for(const r of assignments.filter(r=>r.animalId===id&&!r.endedAt))changes.push({kind:'animalGroupAssignments',data:{...r,endedAt:stamp}});
   for(const r of labels.filter(r=>r.animalId===id&&!r.completedAt))changes.push({kind:'animalLabelAssignments',data:{...r,completedAt:stamp}});
   if(changes.length>100)throw Error('Trop de suivis pour ce départ : terminer certains suivis avant de recommencer.');plans.push(changes);
  }
  return plans;
 }
 function departureCorrection(animal,event,when,reason,comment,today,stamp){
  if(!animal||!event||event.animalId!==animal.id||event.type!=='Sortie'||event.cancelled||animal.status!=='sorti'||animal.exitDate!==event.date)throw Error('Ce départ n’est plus l’état actuel : vérifier le registre dans Windows avant de le corriger.');
  const [plan]=departurePlan([{...animal,status:'present'}],[],[],[animal.id],when,reason,comment,today,stamp,{[animal.id]:event.id});
  plan[0].data={...event,...plan[0].data,createdAt:event.createdAt,updatedAt:stamp};return plan;
 }
 function install(){
  kit.calvingEstimate=estimate;
  const oldDetail=renderAnimalDetail,oldEvent=openEventForm,oldAnimal=openAnimalForm,oldDisplay=displayAnimal;
  displayAnimal=a=>a.identificationPending&&!a.name?.trim()?'Veau à identifier':oldDisplay(a);
  const showHerd=(category='',status='present',labels=[])=>{ui.herdCategory=category;ui.herdStatus=status;ui.herdSearch='';Object.assign(workFilter,{labels,group:'',reproduction:'',sex:'',minAge:'',maxAge:''});nav('herd');};
  let reproFilter='all';
  const groupOf=a=>GROUPS.find(g=>g.id===category(a,state.events,localToday()));
  const stage=a=>a.productionStatus==='lactating'?'En lactation':a.productionStatus==='dry'?'Tarie':category(a,state.events,localToday())==='genisses'?'Génisse':'État à renseigner';
  const open=id=>{ui.view='herd';ui.animalId=id;render();window.scrollTo({top:0,behavior:'instant'});};
  const stamp=a=>a._localRevision??a.revision??0;
  function snapshots(ids){return new Map(ids.map(id=>[id,stamp(animalFor(id)||{})]));}
  function check(ids,versions){for(const id of ids)if(!animalFor(id)||stamp(animalFor(id))!==versions.get(id))throw Error('Une fiche a changé. Fermer puis rouvrir cette action.');}
  async function savePlans(plans){if(plans.length)await putGroup(plans.flat(),plans);}
  function groupCards(){const present=activeAnimals();return `<div class="field-groups">${GROUPS.map(g=>`<button class="field-group" style="${kit.groupStyle(g)}" data-field-group="${g.id}"><span class="field-group-icon" aria-hidden="true">${g.icon}</span><strong>${present.filter(a=>category(a,state.events,localToday())===g.id).length}</strong><span>${g.label}</span></button>`).join('')}</div>`;}
  function bindGroups(){app.querySelectorAll('[data-field-group]').forEach(b=>b.onclick=()=>{showHerd(b.dataset.fieldGroup);});}
  function pions(a){return `<span class="field-pion" style="--animal-color:${color(a,localToday())}" aria-hidden="true"></span>`;}
  function animalTile(a,extra=''){return `<button type="button" class="field-animal" data-field-animal="${esc(a.id)}">${pions(a)}<span><strong>${esc(displayAnimal(a))}</strong><small>${a.identificationPending?'Boucle à attribuer':esc(a.earTag)} · ${esc(stage(a))}</small>${extra}</span><span aria-hidden="true">›</span></button>`;}
  function bindAnimals(){app.querySelectorAll('[data-field-animal]').forEach(b=>b.onclick=()=>open(b.dataset.fieldAnimal));}
  function forecastRows(){return activeAnimals().filter(a=>a.sex==='F').map(a=>({a,e:estimate(a,state.events,localToday())})).sort((x,y)=>(x.e?.date||'9999').localeCompare(y.e?.date||'9999')||displayAnimal(x.a).localeCompare(displayAnimal(y.a),'fr'));}
  function dateBadge(e){const days=dayDiff(e.date);return `<span class="field-deadline ${days<0?'overdue':''}"><strong>${dateFR(e.date)}</strong><small>${days<0?'Date estimée dépassée de '+(-days)+' j':days===0?'Date estimée aujourd’hui':'Dans '+days+' j'}</small><small>${e.unconfirmed?'Gestation à confirmer':'Estimation · 10 mois'}</small></span>`;}
  renderHome=function(){
   const rows=forecastRows(),known=rows.filter(x=>x.e),unknown=activeAnimals().filter(a=>!category(a,state.events,localToday()));
   app.innerHTML=`<section class="hero field-heading"><div><p class="eyebrow">Au quotidien</p><h1>Mon troupeau</h1></div><button class="btn small" id="quickAnimal">＋ Animal</button></section><div class="field-total"><strong>${activeAnimals().length}</strong> ${activeAnimals().length===1?'animal présent':'animaux présents'} <button class="btn ghost small" id="showExited">Partis ›</button></div>${groupCards()}${unknown.length?`<button class="field-complete" id="classifyNow">${unknown.length} ${unknown.length===1?'fiche à compléter':'fiches à compléter'} ›</button>`:''}<section class="field-section"><div class="section-head"><h2>Vêlages attendus</h2><button class="btn ghost small" id="fieldRepro">Tout voir ›</button></div>${known.length?known.slice(0,4).map(({a,e})=>animalTile(a,dateBadge(e))).join(''):'<p class="empty">Ajoute une saillie observée, une échographie ou une date prévue depuis la fiche d’une femelle.</p>'}${rows.filter(x=>!x.e).length?`<p class="help">${rows.filter(x=>!x.e).length} femelles sans prévision renseignée.</p>`:''}</section><section class="field-section"><div class="section-head"><h2>À suivre</h2><button class="btn ghost small" id="fieldTasks">Les suivis ›</button></div>${activeAnimals().filter(a=>activeLabels(a.id).length).slice(0,3).map(a=>animalTile(a,`<small>${activeLabels(a.id).map(r=>esc(labelName(r.labelId))).join(' · ')}</small>`)).join('')||'<p class="help">Aucun suivi actif.</p>'}</section>`;
   bindGroups();bindAnimals();document.getElementById('quickAnimal').onclick=()=>openAnimalForm();document.getElementById('showExited').onclick=()=>{showHerd('','sorti');};document.getElementById('classifyNow')?.addEventListener('click',()=>{showHerd('unknown');});document.getElementById('fieldRepro').onclick=()=>nav('reproduction');document.getElementById('fieldTasks').onclick=()=>{showHerd('','present',state.labelDefinitions.map(x=>x.id));};
  };
  animalSections=function(selected){return `<nav class="animal-sections" aria-label="Vues des animaux"><button id="animalSectionList" class="${selected==='animals'?'selected':''}">Animaux</button><button id="animalSectionLots" class="${selected==='groups'?'selected':''}">Groupes</button><button id="animalSectionRepro" class="${selected==='reproduction'?'selected':''}">Reproduction</button></nav>`;};
  bindAnimalSections=function(){document.getElementById('animalSectionList').onclick=()=>nav('herd');document.getElementById('animalSectionLots').onclick=()=>nav('lots');document.getElementById('animalSectionRepro').onclick=()=>nav('reproduction');};
  renderAnimalLots=function(){app.innerHTML=animalSections('groups')+'<section class="hero"><h1>Les groupes</h1><p class="help">Le groupe, la lactation et la gestation restent indépendants.</p></section>'+groupCards();bindAnimalSections();bindGroups();};
  filteredHerd=function(){const q=fold(ui.herdSearch);return state.animals.filter(a=>herdWorkMatches(a)&&(!ui.herdCategory||(category(a,state.events,localToday())||'unknown')===ui.herdCategory)&&(ui.herdStatus==='all'||a.status===ui.herdStatus)&&(!q||fold([a.name,a.earTag,a.workNumber,a.notes].join(' ')).includes(q))).sort((a,b)=>displayAnimal(a).localeCompare(displayAnimal(b),'fr',{numeric:true}));};
  renderHerd=function(){
   app.innerHTML=`${animalSections('animals')}<section class="hero field-heading"><h1>${ui.herdStatus==='sorti'?'Animaux partis':'Animaux'}</h1><button class="btn small" id="addAnimal">＋ Animal</button></section><div class="herd-find"><input id="herdSearch" type="search" placeholder="Nom ou numéro…" aria-label="Rechercher un animal" value="${esc(ui.herdSearch)}"><select id="herdStatus" aria-label="Présence">${[['present','Présents'],['sorti','Partis'],['all','Tous']].map(([id,label])=>`<option value="${id}" ${ui.herdStatus===id?'selected':''}>${label}</option>`).join('')}</select></div><div class="management-tabs" aria-label="Groupes"><button data-field-filter="" class="${!ui.herdCategory?'selected':''}">Tous</button>${GROUPS.map(g=>`<button data-field-filter="${g.id}" class="${ui.herdCategory===g.id?'selected':''}" style="${kit.groupStyle(g)}">${g.label}</button>`).join('')}</div><div id="herdList" class="list"></div>`;
   bindAnimalSections();document.getElementById('addAnimal').onclick=()=>openAnimalForm();mountHerdWorkFilters();const manage=document.getElementById('manageWork');manage.closest('section').querySelector('details').append(manage);manage.hidden=false;manage.textContent='Renommer un suivi';manage.onclick=renameFollowup;document.getElementById('workGroup').closest('.field').hidden=true;
   document.getElementById('herdSearch').oninput=e=>{ui.herdSearch=e.target.value;drawHerdList();};document.getElementById('herdStatus').onchange=e=>{ui.herdStatus=e.target.value;drawHerdList();};app.querySelectorAll('[data-field-filter]').forEach(b=>b.onclick=()=>{ui.herdCategory=b.dataset.fieldFilter;render();});drawHerdList();
  };
  drawHerdList=function(){
   const items=filteredHerd(),visibleIds=new Set(items.map(a=>a.id));for(const id of [...herdSelection])if(animalFor(id)?.status!=='present')herdSelection.delete(id);
   document.body.classList.toggle('herd-selecting',herdSelection.size>0);document.getElementById('herdList').innerHTML=items.map(a=>`<article class="field-animal-row"><label class="animal-check"><input type="checkbox" data-select-animal="${esc(a.id)}" aria-label="Sélectionner ${esc(displayAnimal(a))}" ${herdSelection.has(a.id)?'checked':''} ${a.status!=='present'?'disabled':''}></label>${animalTile(a,`<small>${esc(groupOf(a)?.label||'Groupe à renseigner')}${a.status!=='present'?' · Parti':''}</small>`)}</article>`).join('')||'<p class="empty">Aucun animal dans cette sélection.</p>';bindAnimals();app.querySelectorAll('[data-select-animal]').forEach(b=>b.onchange=()=>{b.checked?herdSelection.add(b.dataset.selectAnimal):herdSelection.delete(b.dataset.selectAnimal);drawHerdList();});
   const bar=document.getElementById('herdSelectionBar');bar.className='herd-bulk-bar'+(herdSelection.size?' has-selection':'');bar.innerHTML=`<div class="selection-summary"><strong id="selectionCount">${herdSelection.size?herdSelection.size+' sélectionné(s)'+([...herdSelection].some(id=>!visibleIds.has(id))?' · certains hors filtre':''):animalCount(items.length)}</strong><button class="btn ghost small" id="selectFiltered">Tout cocher</button>${herdSelection.size?'<button class="btn ghost small" id="clearSelected">Effacer</button>':''}</div>${herdSelection.size?'<div class="bulk-primary"><button class="btn" id="bulkClassify">Groupe</button><button class="btn secondary" id="fieldBulkStage">Lactation</button><button class="btn secondary" id="fieldBulkLabel">Suivi</button><button class="btn ghost" id="fieldBulkDeparture">Partis</button></div>':''}`;
   const stageButton=bar.querySelector('#fieldBulkStage');if(stageButton){stageButton.disabled=![...herdSelection].every(id=>category(animalFor(id)||{},state.events,localToday())==='bufflonnes');if(stageButton.disabled)stageButton.title='Sélectionner uniquement des bufflonnes';}
   bar.querySelector('#selectFiltered').onclick=()=>{items.filter(a=>a.status==='present').forEach(a=>herdSelection.add(a.id));drawHerdList();};bar.querySelector('#clearSelected')?.addEventListener('click',()=>{herdSelection.clear();drawHerdList();});bar.querySelector('#bulkClassify')?.addEventListener('click',()=>openCategory([...herdSelection]));bar.querySelector('#fieldBulkStage')?.addEventListener('click',()=>openStage([...herdSelection]));bar.querySelector('#fieldBulkLabel')?.addEventListener('click',()=>openLabels([...herdSelection]));bar.querySelector('#fieldBulkDeparture')?.addEventListener('click',()=>openDeparture([...herdSelection]));
  };
  function openCategory(ids){const versions=snapshots(ids);const m=modal('Groupe des animaux',`<p class="help">Leur lactation, leur gestation et leurs suivis seront conservés.</p><div class="field-choice-grid">${GROUPS.map(g=>`<label class="field-radio" style="${kit.groupStyle(g)}"><input type="radio" name="category" value="${g.id}" required><span>${g.label}</span></label>`).join('')}</div>`,'Enregistrer',async form=>{check(ids,versions);const target=new FormData(form).get('category');const plans=categoryPlan(state.animals,state.events,ids,target,localToday()).map(a=>[{kind:'animals',data:{...a,updatedAt:nowISO()}},{kind:'events',data:{id:makeID('event'),animalId:a.id,type:'Observation',date:localToday(),confirmation:'confirmed',description:'Groupe du cheptel : '+GROUPS.find(g=>g.id===target).label,source:'mobile',createdAt:nowISO()}}]);await savePlans(plans);ui.herdCategory=target;herdSelection.clear();toast('Groupe enregistré.');});return m;}
  function openStage(ids){
   if(ids.some(id=>category(animalFor(id)||{},state.events,localToday())!=='bufflonnes')){toast('Choisir uniquement des bufflonnes. Le groupe se renseigne séparément.');return;}
   const versions=snapshots(ids);modal('Lactation',`<div class="field-choice-grid"><label class="field-radio"><input type="radio" name="stage" value="lactating" required>En lactation</label><label class="field-radio"><input type="radio" name="stage" value="dry" required>Tarie</label></div><p class="help">État actuel. Pour dater un tarissement ou une mise en lactation, ajouter l’événement correspondant.</p>`,'Enregistrer',async form=>{check(ids,versions);const target=new FormData(form).get('stage');const plans=kit.classificationPlan(state.animals,state.events,ids,target,localToday(),{reviewHeifers:false}).map(p=>[{kind:'animals',data:{...p.data,updatedAt:nowISO()}},{kind:'events',data:{id:makeID('event'),animalId:p.data.id,type:'Observation',date:localToday(),confirmation:'confirmed',description:p.description,source:'mobile',createdAt:nowISO()}}]);await savePlans(plans);});
  }
  function openLabels(ids){
   const versions=snapshots(ids),hasFemales=ids.some(id=>animalFor(id)?.sex==='F');
   const names=['À échographier','À surveiller','Soin à prévoir','À peser','À vendre'].filter(n=>hasFemales||!ultrasound(n));
   const options=[...names,...state.labelDefinitions.map(d=>d.name).filter(n=>!names.some(x=>fold(x)===fold(n))&&(hasFemales||!ultrasound(n)))];
   const m=modal('Ajouter un suivi',`<div class="field"><label>Suivi<select name="labelName">${options.map(n=>`<option>${esc(n)}</option>`).join('')}<option value="__new_followup__">＋ Autre suivi…</option></select></label></div><div class="field" id="customFollowup" hidden><label>Nom du suivi<input name="customName" maxlength="80" autocomplete="off"></label></div><label class="field-radio" id="includeDryChoice" hidden><input type="checkbox" name="includeDry">Inclure aussi les taries sélectionnées</label><p class="help" id="fieldLabelTargets"></p><div class="field"><label>Échéance facultative<input type="date" name="dueDate"></label></div>`,'Attribuer',async form=>{
    check(ids,versions);const f=new FormData(form),name=String(f.get('labelName')==='__new_followup__'?f.get('customName'):f.get('labelName')).trim();
    if(!name||name.length>80)throw Error('Indiquer un nom de suivi, limité à 80 caractères.');
    const selected=ids.map(animalFor).filter(a=>eligible(a,name)&&(!ultrasound(name)||a.productionStatus!=='dry'||f.get('includeDry')==='on'));
    if(!selected.length)throw Error('Choisir au moins un animal concerné par ce suivi.');
    let definition=state.labelDefinitions.find(d=>fold(d.name)===fold(name));const initial=!definition;definition=definition||{id:makeID('label'),name};
    const plans=selected.filter(a=>!activeLabels(a.id).some(r=>r.labelId===definition.id)).map(a=>[{kind:'animalLabelAssignments',data:{id:makeID('label_assignment'),animalId:a.id,labelId:definition.id,assignedAt:nowISO(),dueDate:String(f.get('dueDate')||'')}}]);
    if(!plans.length){toast('Ce suivi est déjà actif sur les animaux choisis.');return;}
    if(initial)plans[0].unshift({kind:'labelDefinitions',data:definition});await savePlans(plans);toast('Suivi attribué.');
   });
   const refresh=()=>{const f=new FormData(m.form),custom=f.get('labelName')==='__new_followup__',name=String(custom?f.get('customName'):f.get('labelName'));
    m.form.querySelector('#customFollowup').hidden=!custom;
    const dry=ultrasound(name)&&ids.some(id=>{const a=animalFor(id);return eligible(a,name)&&a.productionStatus==='dry';});
    m.form.querySelector('#includeDryChoice').hidden=!dry;
    const n=ids.map(animalFor).filter(a=>eligible(a,name)&&(!ultrasound(name)||a.productionStatus!=='dry'||f.get('includeDry')==='on')).length;
    m.form.querySelector('#fieldLabelTargets').textContent=n+' animal(aux) choisi(s) sur '+ids.length+(ultrasound(name)?' · femelles uniquement ; taries à inclure si nécessaire.':'');
   };
   m.form.elements.labelName.onchange=refresh;m.form.elements.customName.oninput=refresh;m.form.elements.includeDry.onchange=refresh;refresh();
  }
  function renameFollowup(){
   const definitions=state.labelDefinitions;
   if(!definitions.length){toast('Ajouter d’abord un suivi depuis une fiche ou une sélection.');return;}
   modal('Renommer un suivi',`<div class="field"><label>Suivi<select name="labelId">${definitions.map(d=>`<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select></label></div><div class="field"><label>Nouveau nom<input name="name" required maxlength="80"></label></div>`,'Enregistrer',async form=>{const f=new FormData(form),old=definitions.find(d=>d.id===f.get('labelId')),name=String(f.get('name')||'').trim();if(!old||!name)throw Error('Choisir un suivi et son nouveau nom.');if(state.labelDefinitions.some(d=>d.id!==old.id&&fold(d.name)===fold(name)))throw Error('Ce suivi existe déjà.');await putGroup([{kind:'labelDefinitions',data:{...old,name}}]);});
  }
  function openDeparture(ids,eventId=null){
   const event=eventId?state.events.find(e=>e.id===eventId):null,animal=animalFor(ids[0]);
   const versions=snapshots(ids),eventIds=Object.fromEntries(ids.map(id=>[id,makeID('exit_event')]));
   const chosen=event?.exitReason||animal?.exitReason||'',initialComment=event?.notes||animal?.exitComment||'';
   modal(event?'Corriger le départ':'Marquer '+ids.length+' animal(aux) parti(s)',`<div class="field"><label>Date de départ<input name="date" type="date" required max="${localToday()}" value="${event?esc(event.date):localToday()}"></label></div><div class="field-choice-grid">${Object.entries(REASONS).map(([v,n])=>`<label class="field-radio"><input type="radio" name="reason" value="${v}" ${event&&v===chosen?'checked':''} required>${n}</label>`).join('')}</div><div class="field"><label>Commentaire<textarea name="comment" maxlength="2000">${event?esc(initialComment):''}</textarea></label></div><p class="help">Le départ est ajouté au registre. L’animal quitte les effectifs et les suivis actifs ; sa fiche reste consultable dans Partis.</p>`,event?'Enregistrer la correction':'Confirmer le départ',async form=>{
    check(ids,versions);const f=new FormData(form),args=[String(f.get('date')),String(f.get('reason')),String(f.get('comment')),localToday(),nowISO()];
    const plans=event?[departureCorrection(animal,event,...args)]:departurePlan(state.animals,state.animalGroupAssignments,state.animalLabelAssignments,ids,...args,eventIds);
    await savePlans(plans);herdSelection.clear();toast(event?'Départ corrigé.':'Départ enregistré.');
   });
  }
  function renderReproduction(){
   const rows=forecastRows().filter(({a,e})=>reproFilter==='all'||reproFilter==='unknown'&&!e||reproFilter==='known'&&e||reproFilter==='scan'&&activeLabels(a.id).some(r=>ultrasound(labelName(r.labelId))));
   app.innerHTML=animalSections('reproduction')+`<section class="hero"><p class="eyebrow">Le troupeau femelle</p><h1>Reproduction</h1><p class="help">Vêlages estimés sur 10 mois calendaires. Une prévision ne confirme pas une gestation.</p></section><div class="management-tabs">${[['all','Toutes'],['known','Dates prévues'],['scan','À échographier'],['unknown','Sans prévision']].map(([id,label])=>`<button data-repro-filter="${id}" class="${reproFilter===id?'selected':''}">${label}</button>`).join('')}</div><p class="help">${rows.length} femelles affichées</p>`+rows.map(({a,e})=>`<article class="field-repro-card">${animalTile(a,e?dateBadge(e):'<small class="field-no-date">Prévision à renseigner</small>')}<div class="field-quick-actions"><button class="btn secondary small" data-field-event="Échographie" data-animal="${esc(a.id)}">Échographie</button><button class="btn ghost small" data-field-event="Saillie naturelle" data-animal="${esc(a.id)}">Saillie vue</button><button class="btn ghost small" data-field-event="Vêlage" data-animal="${esc(a.id)}">Vêlage</button></div></article>`).join('');
   bindAnimalSections();bindAnimals();app.querySelectorAll('[data-repro-filter]').forEach(b=>b.onclick=()=>{reproFilter=b.dataset.reproFilter;renderReproduction();});app.querySelectorAll('[data-field-event]').forEach(b=>b.onclick=()=>openEventForm(b.dataset.animal,null,b.dataset.fieldEvent));
  }
  mountAnimalWork=function(a){
   const box=document.createElement('section');box.className='field-section field-followups';box.innerHTML=`<div class="section-head"><h2>Suivis</h2>${a.status==='present'?'<button class="btn ghost small" id="fieldAnimalLabel">＋ Suivi</button>':''}</div><div class="field-followup-chips">${activeLabels(a.id).map(r=>`<button class="field-followup" data-complete-followup="${esc(r.id)}">${esc(labelName(r.labelId))}${r.dueDate?' · '+dateFR(r.dueDate):''}<span aria-hidden="true"> ✓</span></button>`).join('')||'<span class="help">Aucun suivi actif.</span>'}</div>`;document.getElementById('addEvent').closest('.section-head').before(box);box.querySelector('#fieldAnimalLabel')?.addEventListener('click',()=>openLabels([a.id]));box.querySelectorAll('[data-complete-followup]').forEach(b=>b.onclick=()=>{const row=state.animalLabelAssignments.find(r=>r.id===b.dataset.completeFollowup);modal('Terminer ce suivi',`<p>${esc(labelName(row.labelId))} · ${esc(displayAnimal(a))}</p>`,'Terminer',async()=>{await putGroup([{kind:'animalLabelAssignments',data:{...row,completedAt:nowISO(),completionReason:'done'}}]);});});
  };
  renderAnimalDetail=function(id){
   oldDetail(id);const a=animalFor(id);if(!a)return;if(a.identificationPending){const identity=app.querySelector('.animal-head .eyebrow');if(identity)identity.textContent='Boucle à attribuer · '+ageShort(a.birthDate);}const group=groupOf(a),chip=app.querySelector('.animal-head .group-chip');if(chip){chip.textContent=group?.label||'Groupe à renseigner';chip.setAttribute('style',kit.groupStyle(group));}
   const actions=app.querySelector('.animal-direct-actions');actions.innerHTML=`${a.status==='present'?'<button class="btn secondary" id="fieldAnimalGroup">Groupe</button>'+(group?.id==='bufflonnes'?'<button class="btn secondary" id="fieldAnimalStage">Lactation</button>':''):''}<button class="btn" id="animalInformation">＋ Info</button>`;actions.querySelector('#fieldAnimalGroup')?.addEventListener('click',()=>openCategory([id]));actions.querySelector('#fieldAnimalStage')?.addEventListener('click',()=>openStage([id]));actions.querySelector('#animalInformation').onclick=()=>openHerdInformation([id]);
   const family=document.createElement('details');family.className='field-family';family.innerHTML='<summary>Généalogie · parents et descendance</summary>';const identity=app.querySelector('.animal-head')?.parentElement.querySelector('details.advanced-section');if(identity)family.append(identity);
   const head=[...app.querySelectorAll('.section-head')].find(x=>x.querySelector('h2')?.textContent.startsWith('Descendance connue'));if(head){const cards=head.nextElementSibling;family.append(head);if(cards)family.append(cards);}
   for(const el of [...app.querySelectorAll('.proposed-family,.parent-proposal,#goFather,#goMother')])family.append(el);actions.after(family);
   const eventHead=document.getElementById('addEvent').closest('.section-head');const important=document.createElement('div');important.className='field-quick-actions';important.innerHTML=(a.sex==='F'&&a.status==='present'?['Échographie','Saillie naturelle','Vêlage']:[]).map(t=>`<button class="btn secondary small" data-field-quick="${esc(t)}">${t==='Saillie naturelle'?'Saillie vue':t}</button>`).join('')+(a.status==='present'?'<button class="btn ghost small" id="fieldAnimalDeparture">Marquer parti</button>':'');eventHead.before(important);important.querySelectorAll('[data-field-quick]').forEach(b=>b.onclick=()=>openEventForm(id,null,b.dataset.fieldQuick));important.querySelector('#fieldAnimalDeparture')?.addEventListener('click',()=>openDeparture([id]));
  };
  openEventForm=function(id,eventId,type){
   const event=state.events.find(e=>e.id===eventId);if(event?.type==='Sortie'&&!event.cancelled)return openDeparture([id],eventId);
   if(!eventId&&type==='Sortie')return openDeparture([id]);oldEvent(id,eventId,type);
   if(!eventId){const form=document.getElementById('editorForm');form?.elements.type?.addEventListener('change',()=>{if(form.elements.type.value==='Sortie'){form.querySelector('#cancelModal').click();openDeparture([id]);}});}
  };
  openAnimalForm=function(id,motherId){oldAnimal(id,motherId);const form=document.getElementById('editorForm');if(!form)return;const animal=id?animalFor(id):null;if(animal&&form.elements.status){const statusControl=form.elements.status;statusControl.disabled=true;const status=document.createElement('input');status.type='hidden';status.name='status';status.value=animal.status;form.append(status);const note=document.createElement('small');note.textContent='Utiliser « Marquer parti » depuis la fiche pour enregistrer un départ.';statusControl.parentElement.append(note);}
   if(!animal){const field=document.createElement('label');field.className='field-radio';field.innerHTML='<input type="checkbox" id="fieldUnidentified">Veau pas encore bouclé';form.querySelector('.form-grid').prepend(field);const temporary='PROV-'+crypto.randomUUID().replace(/-/g,'');form.elements.earTag.maxLength=64;field.querySelector('input').onchange=e=>{form.elements.earTag.value=e.target.checked?temporary:'';form.elements.earTag.readOnly=e.target.checked;};}
  };
  if(sessionUser)render();
  return {openCategory,openLabels,openDeparture,renderReproduction};
 }
 return {GROUPS,REASONS,age,category,color,estimate,categoryPlan,ultrasound,eligible,departurePlan,departureCorrection,install};
});
