"""Disposable localhost-only browser test server. Synthetic data, never deploy."""
import os
from pathlib import Path
from werkzeug.security import generate_password_hash
from server.app import create_app
from server.domain import apply_operations
from server.sales_catalogue import publish,fingerprint
path=os.environ['TB_BROWSER_DB']
if Path(path).exists():raise RuntimeError('Une destination fictive neuve est obligatoire ; aucune base existante ne sera effacée.')
app=create_app(path,testing=True)
store=app.config['STORE']
with store.transaction(write=True) as db:
    for name in ['alice','suzanna','reader']:
        db.execute('INSERT INTO users(id,name,password,role) VALUES (?,?,?,?)',(name,name,generate_password_hash('local-test-only-password',method='scrypt'),'reader' if name=='reader' else 'editor'))
apply_operations(store,{'id':'alice','role':'editor'},[{'opId':'seed_test','deviceId':'device_seed','kind':'animals','baseRevision':0,'data':{'id':'animal_test','earTag':'FR0000000001','name':'Animal de test','sex':'F','status':'present','birthDate':'2025-01-01'}}])
catalogue={'sourceId':'windows_'+'a'*32,'products':[{'id':'PRODUCT:1','productId':1,'itemCode':None,'name':'TEST ONLY cheese','unit':'pièce','vatRate':5.5,'cashFamily':'MOZARELLA','unitPriceCents':505,'bleezCode':'TEST','categoryId':None,'ready':True}]}
catalogue['products'].append({'id':'CATALOG:viande','productId':None,'itemCode':'viande','name':'TEST ONLY meat','unit':'vente','inputMode':'amount','vatRate':5.5,'cashFamily':'VENTES DE BUFFLONS (VIANDE)','unitPriceCents':None,'bleezCode':'','categoryId':None,'ready':True})
catalogue['products'].sort(key=lambda p:p['id'])
publish(store,{**catalogue,'version':fingerprint(catalogue)})
port=int(os.environ.get('TB_BROWSER_PORT','8000'))
if os.environ.get('TB_BROWSER_AUTOSTOP')=='1':
    import sys,threading
    from werkzeug.serving import make_server
    server=make_server('127.0.0.1',port,app,threaded=True)
    def stop_when_parent_closes():
        sys.stdin.read();server.shutdown()
    threading.Thread(target=stop_when_parent_closes,daemon=True).start()
    try:server.serve_forever()
    finally:server.server_close()
else:
    app.run(host='127.0.0.1',port=port,threaded=True)
