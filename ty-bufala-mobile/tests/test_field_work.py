import pytest
from test_api import app,login,animal,op,push

@pytest.mark.parametrize('group,sex', [('bufflonnes','F'),('genisses','F'),('taureaux','M'),('taurillons','M')])
def test_four_groups_persist_and_keep_independent_fields(app,group,sex):
    client,headers=login(app)
    fields=dict(herdCategory=group,sex=sex,birthDate='2020-01-01',notes='TEST ONLY unchanged')
    if group=='bufflonnes':fields.update(productionStatus='dry',lastCalving='2025-01-01',matingDate='2026-03-01')
    if group=='genisses':fields['reproductiveStatus']='heifer'
    r=push(client,headers,[op(animal(**fields))]);assert r.status_code==200
    saved=r.json['receipts'][0]['data']
    for key,value in fields.items():assert saved[key]==value

@pytest.mark.parametrize('group,sex,extra', [
    ('autre','F',{}),('taureaux','F',{}),('genisses','M',{}),('bufflonnes','',{}),
    ('genisses','F',{'lastCalving':'2026-01-01'}),('genisses','F',{'productionStatus':'dry'}),
    ({'bad':True},'F',{}),([], 'F',{})])
def test_unknown_or_contradictory_group_is_rejected_without_writing(app,group,sex,extra):
    client,headers=login(app)
    r=push(client,headers,[op(animal(herdCategory=group,sex=sex,birthDate='2020-01-01',**extra))])
    assert r.status_code==422;assert client.get('/api/changes').json['changes']==[]

@pytest.mark.parametrize('event_type', ['Échographie','Diagnostic de gestation','Vêlage','Tarissement','Mise en lactation'])
def test_male_has_no_female_reproduction_event(app,event_type):
    client,headers=login(app)
    assert push(client,headers,[op(animal(sex='M'))]).status_code==200
    event={'id':'event_test','animalId':'animal_a','type':event_type,'confirmation':'confirmed','date':'2026-01-01','result':'positive'}
    assert push(client,headers,[op(event,id='event_op',kind='events')]).status_code==422
    assert len(client.get('/api/changes').json['changes'])==1

@pytest.mark.parametrize('weeks,margin', [(True,0),('10',0),(53,0),(10,11),(None,2),(10,-1)])
def test_invalid_gestation_never_becomes_a_fact(app,weeks,margin):
    client,headers=login(app);assert push(client,headers,[op(animal())]).status_code==200
    event={'id':'event_test','animalId':'animal_a','type':'Échographie','confirmation':'confirmed','date':'2026-01-01','result':'positive','gestationWeeks':weeks,'gestationMarginWeeks':margin}
    assert push(client,headers,[op(event,id='event_op',kind='events')]).status_code==422

def test_provisional_unsexed_calf_and_source_forecast_metadata_survive(app):
    client,headers=login(app)
    calf=animal(tag='PROV-TEST-ONLY',sex='',identificationPending=True)
    r=push(client,headers,[op(calf)]);assert r.status_code==200
    saved=r.json['receipts'][0]['data'];assert saved['identificationPending'];assert saved['sex']==''
    saved.update(earTag='FR0000000099',sex='F',identificationPending=False,herdCategory='genisses')
    r=push(client,headers,[op(saved,rev=1,id='identified')]);assert r.status_code==200
    assert r.json['receipts'][0]['data']['id']=='animal_a'

def test_field_asset_is_served_and_repository_files_stay_private(app):
    client=app.test_client()
    assert client.get('/field-work.js').status_code==200
    for path in ('/server/domain.py','/tests/test_field_work.py','/.env','/state.db'):
        assert client.get(path).status_code==404
