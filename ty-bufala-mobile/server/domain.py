"""Version checks and veterinary/business data validation; no inferred medical facts."""
import json
import hashlib
import re
import math
from datetime import date
from .store import canonical, utcnow

KINDS = ('animals', 'events', 'sales', 'labelDefinitions', 'animalLabelAssignments', 'herdGroups', 'animalGroupAssignments')
HERD_CATEGORIES = {'bufflonnes':'F','genisses':'F','taureaux':'M','taurillons':'M'}


class Rejected(Exception):
    def __init__(self, message, status=422, **details):
        self.message, self.status, self.details = message, status, details


def tag(value):
    return re.sub(r'\s+', '', str(value or '')).upper()


def valid_date(value, field):
    if value in ('', None):
        return
    try:
        if not isinstance(value, str) or date.fromisoformat(value).isoformat() != value:
            raise ValueError()
    except ValueError:
        raise Rejected(f'Date invalide : {field}.') from None


def validate(db, kind, data, old):
    if not isinstance(data, dict) or len(canonical(data)) > 200_000:
        raise Rejected('Enregistrement invalide ou trop volumineux.')
    if not isinstance(data.get('id'), str) or not re.fullmatch(r'[A-Za-z0-9_:-]{1,160}', data['id']):
        raise Rejected('Identifiant stable manquant ou invalide.')
    for key, value in data.items():
        if key in ('date', 'birthDate', 'lastCalving', 'matingDate', 'expectedCalving', 'weaningDate', 'introducedAt', 'exitDate', 'nextDate', 'treatmentEnd', 'milkUntil', 'meatUntil'):
            valid_date(value, key)
    if kind == 'animals':
        data['earTag'] = tag(data.get('earTag'))
        if not data['earTag'] or len(data['earTag']) > 64:
            raise Rejected('Identification obligatoire.')
        found = db.execute('SELECT animal_id FROM identities WHERE tag=?', (data['earTag'],)).fetchone()
        if found and found['animal_id'] != data['id']:
            raise Rejected('Cette identification appartient déjà à un animal.', 409, code='duplicate_tag')
        if data.get('sex', '') not in ('F', 'M', '') or data.get('status') not in ('present', 'sorti', 'archive'):
            raise Rejected('Sexe ou statut invalide.')
        group=data.get('herdCategory')
        if group not in ('',None) and (not isinstance(group,str) or group not in HERD_CATEGORIES or HERD_CATEGORIES[group]!=data.get('sex')):
            raise Rejected('Le groupe doit correspondre au sexe : bufflonnes, génisses, taureaux ou taurillons.')
        if 'identificationPending' in data and type(data['identificationPending']) is not bool:
            raise Rejected('Identification provisoire invalide.')
        production=data.get('productionStatus') or ''
        reproduction=data.get('reproductiveStatus') or ''
        male_role=data.get('maleRole') or ''
        if production not in ('', 'lactating', 'dry') or reproduction not in ('', 'heifer', 'calved') or male_role not in ('', 'breeding_bull', 'other'):
            raise Rejected('Catégorie du cheptel inconnue.')
        if data.get('sex') != 'F' and (production or reproduction):
            raise Rejected('La lactation ou le statut de génisse exigent un animal femelle.')
        if data.get('sex') != 'M' and male_role:
            raise Rejected('Le statut de taureau exige un animal mâle.')
        if reproduction == 'heifer' and (production or data.get('lastCalving')):
            raise Rejected('Une génisse ne peut pas être en lactation, tarie ou avoir déjà vêlé.')
        if group=='genisses' and (production or data.get('lastCalving') or reproduction=='calved'):
            raise Rejected('Une femelle ayant vêlé ou en lactation appartient aux bufflonnes.')
        valid_date(data.get('productionStatusDate'), 'productionStatusDate')
        valid_date(data.get('expectedCalvingRecordedAt'), 'expectedCalvingRecordedAt')
        if production and data.get('birthDate'):
            born=date.fromisoformat(data['birthDate'])
            today=date.today()
            months=(today.year-born.year)*12+today.month-born.month-(today.day<born.day)
            if 0 <= months < 12:
                raise Rejected('Un animal de moins de 12 mois ne peut pas être en lactation ou tari.')
        if data.get('birthDate') and data['birthDate'] > date.today().isoformat():
            raise Rejected('Une naissance future ne peut pas être enregistrée comme réelle.')
        if data.get('expectedCalving') and data.get('sex')!='F':
            raise Rejected('Une prévision de vêlage concerne une femelle.')
        if data.get('exitDate') and data.get('birthDate') and data['exitDate'] < data['birthDate']:
            raise Rejected('La sortie précède la naissance.')
        if data.get('status') == 'sorti' and not data.get('exitDate'):
            raise Rejected('Préciser la date de sortie.')
        if data.get('lastCalving') and data.get('birthDate') and data['lastCalving'] < data['birthDate']:
            raise Rejected('Vêlage antérieur à la naissance de la mère.')
        def parent_record(identifier=None, identification=None):
            if identifier:
                row = db.execute('SELECT data FROM records WHERE kind=? AND id=?', ('animals', identifier)).fetchone()
            else:
                row = db.execute('SELECT r.data FROM records r JOIN identities i ON i.animal_id=r.id WHERE r.kind=? AND i.tag=?', ('animals', tag(identification))).fetchone()
            return json.loads(row['data']) if row else None
        for prefix, expected_sex in [('mother', 'F'), ('father', 'M')]:
            identifier, identification = data.get(prefix+'Id'), tag(data.get(prefix+'Tag'))
            if identification and identification == data['earTag']:
                raise Rejected('Filiation cyclique interdite.')
            by_tag = parent_record(identification=identification) if identification else None
            parent = parent_record(identifier=identifier) if identifier else by_tag
            if identifier and not parent:
                raise Rejected('Identifiant stable du parent introuvable.')
            if identifier and identification and (not by_tag or by_tag['id'] != identifier):
                raise Rejected('Identifiant et numéro du parent contradictoires.')
            if parent:
                if parent['id'] == data['id']:
                    raise Rejected('Filiation cyclique interdite.')
                if parent.get('sex') and parent['sex'] != expected_sex:
                    raise Rejected('Sexe du parent incompatible avec la filiation.')
                if parent.get('birthDate') and data.get('birthDate') and parent['birthDate'] >= data['birthDate']:
                    raise Rejected('Le parent doit être né avant son descendant.')
                data[prefix+'Id'] = parent['id']
                data[prefix+'Tag'] = parent['earTag']
        pending = [(data.get(prefix+'Id'), data.get(prefix+'Tag')) for prefix in ('mother','father')]
        seen = set()
        while pending:
            identifier, identification = pending.pop()
            if not identifier and not identification:
                continue
            parent = parent_record(identifier, identification)
            if not parent:
                continue  # external identities remain unconfirmed, never invented
            if parent['id'] == data['id']:
                raise Rejected('Filiation cyclique interdite.')
            if parent['id'] in seen:
                continue
            seen.add(parent['id'])
            pending.extend((parent.get(prefix+'Id'), parent.get(prefix+'Tag')) for prefix in ('mother','father'))
    elif kind == 'events':
        animal=db.execute('SELECT data FROM records WHERE kind=? AND id=?', ('animals', data.get('animalId'))).fetchone()
        if not animal:
            raise Rejected('Animal de cet événement introuvable.')
        if not data.get('cancelled') and data.get('type') in ('Échographie','Diagnostic de gestation','Vêlage','Tarissement','Mise en lactation') and json.loads(animal['data']).get('sex')!='F':
            raise Rejected('Cet événement concerne uniquement une femelle identifiée comme telle.')
        if not data.get('type'):
            raise Rejected('Type d’événement obligatoire.')
        if not data.get('date') and not data.get('dateUnknown'):
            raise Rejected('Date obligatoire, ou date historique inconnue explicite.')
        if 'cancelled' in data and type(data['cancelled']) is not bool:
            raise Rejected('Annulation logique invalide.')
        if data.get('confirmation') not in (None, 'confirmed', 'uncertain', 'planned'):
            raise Rejected('Niveau de confirmation invalide.')
        if data.get('type') in ('Échographie', 'Diagnostic de gestation') and data.get('confirmation') == 'confirmed' and data.get('result') not in ('positive', 'negative', 'uncertain'):
            raise Rejected('Résultat du diagnostic obligatoire : pleine, vide ou indéterminé.')
        weeks,margin=data.get('gestationWeeks'),data.get('gestationMarginWeeks')
        if weeks not in ('',None) and (type(weeks) not in (int,float) or not math.isfinite(weeks) or not 0<weeks<=52):
            raise Rejected('Vérifier l’âge de gestation en semaines.')
        if margin not in ('',None) and (type(margin) not in (int,float) or not math.isfinite(margin) or weeks in ('',None) or not 0<=margin<=weeks):
            raise Rejected('La marge doit rester comprise entre zéro et l’âge de gestation.')
        if data.get('bullId'):
            bull = db.execute("SELECT data FROM records WHERE kind='animals' AND id=?", (data['bullId'],)).fetchone()
            if not bull or json.loads(bull['data']).get('sex') != 'M':
                raise Rejected('Le taureau doit référencer un mâle enregistré.')
        for key in ('milkWithdrawalDays', 'meatWithdrawalDays', 'durationDays'):
            if data.get(key) not in ('', None) and (type(data[key]) is not int or data[key] < 0):
                raise Rejected(f'{key} doit être un entier positif ou nul.')
    elif kind in ('labelDefinitions', 'herdGroups'):
        name = str(data.get('name') or '').strip()
        if not name or len(name) > 80:
            raise Rejected('Libellé requis, limité à 80 caractères.')
        data['name'] = name
        for row in db.execute('SELECT id,data FROM records WHERE kind=?', (kind,)).fetchall():
            if row['id'] != data['id'] and json.loads(row['data']).get('name', '').casefold() == name.casefold():
                raise Rejected('Ce libellé existe déjà.', 409, code='duplicate_definition')
    elif kind in ('animalLabelAssignments', 'animalGroupAssignments'):
        role = 'labelId' if kind == 'animalLabelAssignments' else 'groupId'
        definition = 'labelDefinitions' if role == 'labelId' else 'herdGroups'
        closed = 'completedAt' if role == 'labelId' else 'endedAt'
        if old and any(data.get(key) != old.get(key) for key in ('animalId',role)):
            raise Rejected('Une affectation conserve ses références ; en créer une nouvelle pour la réattribuer.')
        for target_kind, identifier in (('animals', data.get('animalId')), (definition, data.get(role))):
            if not identifier or not db.execute('SELECT id FROM records WHERE kind=? AND id=?', (target_kind,identifier)).fetchone():
                raise Rejected('Animal ou définition introuvable.')
        valid_date(data.get('dueDate'), 'dueDate')
        for key in ('assignedAt', 'startedAt', 'completedAt', 'endedAt'):
            if data.get(key):
                from datetime import datetime
                try:
                    datetime.fromisoformat(data[key].replace('Z', '+00:00'))
                except (TypeError, ValueError, AttributeError):
                    raise Rejected('Date d’affectation invalide.') from None
        if not data.get(closed):
            for row in db.execute('SELECT id,data FROM records WHERE kind=?', (kind,)).fetchall():
                other = json.loads(row['data'])
                if row['id'] != data['id'] and other.get('animalId') == data['animalId'] and not other.get(closed) and (role == 'groupId' or other.get(role) == data[role]):
                    raise Rejected('Affectation active déjà présente. Synchroniser et comparer.', 409, code='assignment_conflict')
    else:
        if not isinstance(data.get('lines'), list) or not 1 <= len(data['lines']) <= 100:
            raise Rejected('Une vente doit comporter 1 à 100 lignes.')
        if not data.get('date'):
            raise Rejected('Date de vente obligatoire.')
        total = 0
        for line in data['lines']:
            from .sales_catalogue import bind_line
            bind_line(db, line)
            qty, price = line.get('quantityMilli'), line.get('unitPriceCents')
            if type(qty) is not int or type(price) is not int or not 0 < qty <= 10**9 or not 0 <= price <= 10**9:
                raise Rejected('Quantité ou prix invalide.')
            if not isinstance(line.get('product'), str) or not line['product'].strip():
                raise Rejected('Produit obligatoire.')
            amount = (qty * price + 500) // 1000
            if line.get('totalCents') != amount:
                raise Rejected('Total de ligne incohérent.')
            rate = line.get('vatRate')
            if rate not in (None, 0, 2.1, 5.5, 10, 20):
                raise Rejected('Taux de TVA non pris en charge.')
            line['netCents'] = None if rate is None else (amount * 10000 + (10000 + round(rate * 100)) // 2) // (10000 + round(rate * 100))
            line['vatCents'] = None if rate is None else amount - line['netCents']
            total += amount
        if total > 10**12:
            raise Rejected('Montant total trop élevé.')
        data['totalCents'] = total
        # Receipt is separate metadata, never trusted from phone-editable fields.
        data['syncState'] = 'pending'
        data.pop('windowsReceipt', None)
    if old:
        data['createdAt'] = old.get('createdAt')
        # Source rows/cells are immutable evidence, not editable phone fields.
        for key in ('sourceCells', 'sourceRow', 'sourceDigest', 'source', 'sourceReference', 'referenceParents'):
            if key in old:
                data[key] = old[key]


def apply_operations(store, actor, operations, initial_import=None):
    import json
    if actor['role'] not in ('admin', 'editor'):
        raise Rejected('Compte en lecture seule.', 403)
    if not isinstance(operations, list) or not 1 <= len(operations) <= (10000 if initial_import else 100):
        raise Rejected('Lot d’opérations invalide.')
    results = []
    with store.transaction(write=True) as db:
        store.lock(db)
        if initial_import:
            if db.execute('SELECT digest FROM imports WHERE digest=?', (initial_import[0],)).fetchone():
                return []
            if db.execute('SELECT id FROM records LIMIT 1').fetchone():
                raise Rejected('Import initial uniquement sur base vide. Rapprochement requis pour un nouvel inventaire.', 409)
        for op in operations:
            if not isinstance(op, dict) or not isinstance(op.get('opId'), str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,160}', op['opId']):
                raise Rejected('Identifiant d’opération manquant.')
            try:
                fingerprint = hashlib.sha256(canonical(op).encode()).hexdigest()
            except (TypeError, ValueError):
                raise Rejected('Contenu JSON non pris en charge.') from None
            replay = db.execute('SELECT * FROM operations WHERE id=?', (op['opId'],)).fetchone()
            if replay:
                if replay['user_id'] != actor['id'] or replay['fingerprint'] != fingerprint:
                    raise Rejected('Identifiant d’opération réutilisé avec un contenu différent.', 409, code='operation_reused')
                results.append(json.loads(replay['result']))
                continue
            device = op.get('deviceId')
            if not isinstance(device, str) or not re.fullmatch(r'[A-Za-z0-9_-]{3,160}', device):
                raise Rejected('Identifiant d’appareil nécessaire.')
            db.execute('INSERT INTO devices(id,user_id,last_seen) VALUES (?,?,?) ON CONFLICT(id,user_id) DO UPDATE SET last_seen=excluded.last_seen', (device, actor['id'], utcnow()))
            kind = op.get('kind')
            if kind not in KINDS or type(op.get('baseRevision')) is not int or op['baseRevision'] < 0:
                raise Rejected('Type ou version invalide.')
            if not isinstance(op.get('data'), dict):
                raise Rejected('Contenu de fiche invalide.')
            data = dict(op['data'])
            current = db.execute('SELECT * FROM records WHERE kind=? AND id=?', (kind, data.get('id'))).fetchone()
            revision = current['revision'] if current else 0
            if op['baseRevision'] != revision:
                raise Rejected('Modification concurrente : choisir la version à conserver.', 409,
                               code='revision_conflict', opId=op['opId'], current=public_record(current) if current else None)
            old = json.loads(current['data']) if current else None
            try:
                validate(db, kind, data, old)
            except Rejected as error:
                error.details.update(opId=op['opId'], kind=kind, recordId=data.get('id'))
                raise
            changed_at = utcnow()
            revision += 1
            for key in ('revision', 'author', 'deviceId', 'changedAt', '_sync', '_localRevision'):
                data.pop(key, None)
            data['updatedAt'] = changed_at
            if not old:
                data['createdAt'] = data.get('createdAt') or changed_at
            payload = canonical(data)
            db.execute('INSERT INTO records(kind,id,revision,data,author,device_id,changed_at) VALUES (?,?,?,?,?,?,?) ON CONFLICT(kind,id) DO UPDATE SET revision=excluded.revision,data=excluded.data,author=excluded.author,device_id=excluded.device_id,changed_at=excluded.changed_at',
                       (kind, data['id'], revision, payload, actor['id'], device, changed_at))
            if kind == 'animals':
                # Keep historical tag aliases reserved, so correcting an ID never duplicates an animal.
                db.execute('INSERT INTO identities(tag,animal_id) VALUES (?,?) ON CONFLICT(tag) DO UPDATE SET animal_id=excluded.animal_id', (data['earTag'], data['id']))
            row = db.execute('INSERT INTO changes(kind,record_id,revision,data,author,device_id,changed_at) VALUES (?,?,?,?,?,?,?) RETURNING seq', (kind, data['id'], revision, payload, actor['id'], device, changed_at)).fetchone()
            result = {'opId': op['opId'], 'kind': kind, 'id': data['id'], 'revision': revision, 'seq': row['seq'], 'data': {**data, 'revision': revision, 'author': actor['id'], 'deviceId': device, 'changedAt': changed_at}}
            db.execute('INSERT INTO operations(id,user_id,fingerprint,result) VALUES (?,?,?,?)', (op['opId'], actor['id'], fingerprint, canonical(result)))
            results.append(result)
        if initial_import:
            db.execute('INSERT INTO imports(digest,source,archive,report,imported_at) VALUES (?,?,?,?,?)', (*initial_import, utcnow()))
    return results


def public_record(row):
    import json
    return {**json.loads(row['data']), 'revision': row['revision'], 'author': row['author'], 'deviceId': row['device_id'], 'changedAt': row['changed_at']}
