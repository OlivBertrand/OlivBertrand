# Ty Bufala Mobile 0.4 — Cheptel et ventes

Application web installable sur Android et iPhone, avec copie locale et synchronisation authentifiée commune au logiciel Windows. Aucun inventaire ni secret n’est inclus dans le dépôt.

## Utilisation

L’accueil présente quatre groupes : **Bufflonnes, Taureaux, Génisses, Taurillons**, ainsi que les vêlages attendus et les suivis. Une identification ou un sexe inconnu reste à compléter, sans affectation inventée.

Dans Animaux, sélectionnez une ou plusieurs fiches pour changer leur groupe, leur lactation ou leurs étiquettes. Le groupe, la lactation, la gestation et les suivis sont indépendants. Les suivis d’échographie concernent les femelles ; inclure les taries nécessite un choix explicite. Les emplacements et le plan de ferme restent gérés dans Windows : cette version mobile n’introduit aucun deuxième référentiel de parcelles.

Chaque fiche conserve sa ligne du temps et sa généalogie. Échographie, saillie observée et vêlage actualisent les prévisions à partir des informations saisies, sur **10 mois calendaires** de gestation. Une information manquante reste signalée. Un veau sans boucle ni sexe peut être enregistré provisoirement puis complété sur la même fiche. Un départ ferme les appartenances actives ; corriger ce départ conserve le même événement et son historique.

Ventes reste un onglet distinct. Le catalogue et les tarifs proviennent de Windows ; les reçus distinguent transmission et intégration comptable. Une réservation n’est jamais comptée comme une vente par simple synchronisation.

## Synchronisation et protection

Les modifications et leur file d’attente sont enregistrées ensemble dans IndexedDB. Une action collective est écrite intégralement sur le téléphone, puis envoyée en lots API de 100 opérations maximum, sans couper les opérations d’un même animal. La transmission de plusieurs lots peut être progressive : l’indicateur de synchronisation reste la référence. Une réponse perdue est rejouée avec les mêmes identifiants, sans doublon. Une révision concurrente bloque l’écriture concernée et demande une résolution explicite.

L’envoi et la récupération sont automatiques lorsque l’application est ouverte et connectée, avec vérification périodique. Il n’est pas nécessaire de fermer le téléphone pour ouvrir Windows. Un téléphone fermé ou hors réseau transmet ses changements à sa prochaine ouverture connectée. La session mémorisée évite de ressaisir le code à chaque ouverture ; une expiration ou une révocation impose une reconnexion.

Le serveur applique les droits, le contrôle CSRF et les révisions. Les comptes de test sont fictifs. Les sauvegardes complètes incluent le journal et les reçus ; la restauration exige une destination vide. Le stockage Render et le journal OneDrive existants sont conservés ; voir RENDER_ONEDRIVE.md, SYNC_CONTRACT.md et WINDOWS_STAGING.md pour leurs contrats techniques.

## Développement et vérifications

Installer les dépendances Python de server/requirements.txt, pytest, puis utiliser npm ci. Le développement utilise exclusivement une base fictive locale et APP_ORIGIN local. Les secrets restent hors dépôt.

Le service hébergé utilise Gunicorn. Un site statique seul ne peut pas exécuter ce serveur. Le serveur refuse SQLite persistante sur Render ; son stockage existant passe par le journal autoritaire vérifié.

Commandes : python -m pytest -q ; npm run test:unit ; npm run test:sync.
TB_TEST_PYTHON permet de choisir l’interpréteur Python des essais HTTP. Chaque scénario lance son propre serveur sur un port local libre et une base fictive neuve ; les résultats restent dans .test-runtime/, exclu de Git. Les tests vérifient le hors ligne, les réponses perdues, les conflits, les droits, les actions collectives et les parcours graphiques simulés.

Le test POSIX de confidentialité des fichiers exige le mode 0600 : il doit passer sur Linux. Windows ne prouve pas cette permission POSIX avec son seul stat ; cette limite n’est pas masquée par un assouplissement du test.
