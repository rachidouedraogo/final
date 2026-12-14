# Digital Intelligency Academy — version premium 2.2

Plateforme de formation en ligne adaptée au prototype premium FORMA+ fourni comme référence. Cette version relie l'interface à un serveur Express et à MongoDB. Elle remplace le stockage opérationnel dans `data/db.json` par des collections MongoDB et impose une authentification avant l'accès au catalogue et aux espaces de formation.

## 1. Fonctionnalités

### Espace apprenant
- Création obligatoire d'un compte avec nom complet, nom d'utilisateur unique, e-mail et mot de passe.
- Acceptation obligatoire du contrat d'utilisation et de formation avant la création du compte. La version et la date d'acceptation sont enregistrées dans MongoDB.
- Connexion obligatoire avec **nom d'utilisateur + mot de passe**.
- Tableau de bord, catalogue avec recherche et filtres, détail des formations.
- Inscription immédiate aux formations gratuites.
- Commande pour les formations payantes et suivi de la validation par l'administrateur.
- Espace « Mes formations », modules, progression enregistrée côté serveur et évaluations.
- Certificat généré après validation de tous les modules et, lorsqu'un quiz existe, réussite à l'évaluation (seuil par défaut : 70 %).
- Profil, statistiques personnelles et candidature pour devenir formateur.

### Espace administrateur
- Connexion avec un compte portant le rôle `admin`.
- Tableau de bord : apprenants, formations, commandes en attente, certificats et chiffre d'affaires confirmé.
- Création, modification, publication et suppression de formations.
- Ajout d'une image de couverture, d'une vidéo MP4 et d'un support PDF stockés dans MongoDB GridFS.
- Définition des modules et d'un quiz final facultatif au format JSON.
- Consultation des apprenants, commandes et certificats.
- Confirmation d'une commande : l'inscription à la formation est automatiquement activée.
- Gestion des candidatures de formateurs, des codes promotionnels et des moyens de paiement.
- Création de forfaits d'abonnement mensuel et annuel, chacun donnant accès aux formations choisies par l'administrateur.
- Validation manuelle des paiements d'abonnement, suivi des échéances, renouvellement et révocation des accès.
- Gestion des certifications par formation : activation/désactivation, quiz obligatoire ou non, seuil de réussite, attribution manuelle et révocation.
- Affiliation : code personnel et lien de parrainage, suivi des filleuls et génération d'un bonus après la première souscription payée validée.
- Codes promotionnels applicables aux achats de formation, aux abonnements ou aux deux, avec date d'expiration et limite d'utilisations.
- Bannières flottantes et défilantes sur l'accueil, importées depuis la galerie de l'administrateur et reliées à une formation ou à un lien externe HTTPS.
- Lien direct et partageable pour chaque formation ; après connexion ou création de compte, le destinataire est redirigé vers la formation ciblée.

## 2. Prérequis

- Node.js 18.17 ou supérieur.
- Un compte MongoDB Atlas ou une instance MongoDB accessible depuis le serveur.
- Un compte Render (ou un serveur Node.js) pour la mise en production.

## 3. Configuration MongoDB Atlas

1. Créez un cluster MongoDB Atlas.
2. Créez un utilisateur de base de données avec un mot de passe robuste.
3. Autorisez l'adresse IP de votre serveur dans **Network Access**. Pour Render, configurez les adresses/IP autorisées selon votre politique de sécurité ; évitez de laisser `0.0.0.0/0` ouvert durablement sans mesure de protection complémentaire.
4. Copiez l'URI de connexion MongoDB Atlas.
5. La base de données par défaut s'appelle `burkina_digital_learning`. Vous pouvez la changer avec `MONGODB_DB`.

Collections principales créées automatiquement :

| Collection | Utilité |
|---|---|
| `utilisateurs` | Comptes, rôles, mots de passe dérivés et acceptation du contrat |
| `formations` | Catalogue, modules et questions de quiz |
| `inscriptions` | Accès accordés aux apprenants |
| `progressions` | Modules terminés et résultats d'évaluation |
| `commandes` | Paiements et validation des achats |
| `certificats` | Certificats délivrés et codes de vérification |
| `codesPromo` | Réductions et codes promotionnels, avec portée, échéance et quota |
| `plansAbonnement` | Forfaits mensuels/annuels et formations incluses |
| `abonnements` | Demandes, paiements, périodes et état des abonnements |
| `bonusAffiliation` | Bonus des parrains et suivi des versements |
| `parametres` | Informations de la plateforme et moyens de paiement |
| `demandesFormateurs` | Candidatures pour devenir formateur |
| `bannieres` | Affiches de l'accueil, ordre, état de publication et destination |
| `medias.files` / `medias.chunks` | Images et vidéos conservées dans GridFS |

Au premier démarrage, le serveur importe les six formations et les paramètres déjà présents dans les fichiers `data/seed-formations.json`, `data/seed-parametres.json` ou dans l'ancienne collection `contenu` lorsque celle-ci existe. Les anciennes commandes et les anciens comptes utilisateurs sont conservés et migrés progressivement. Les anciens mots de passe utilisant le format scrypt sont reconnus lors de la première connexion puis convertis au nouveau format.

## 4. Installation et lancement local (Windows 11)

Dans PowerShell, ouvrez le dossier du projet puis exécutez :

```powershell
npm install
Copy-Item .env.example .env
```

Ouvrez `.env` et renseignez obligatoirement :

- `MONGODB_URI` : URI MongoDB Atlas.
- `MONGODB_DB` : nom de la base, par exemple `burkina_digital_learning`.
- `SESSION_SECRET` : clé aléatoire longue et unique (64 caractères recommandés).
- `ADMIN_USERNAME` : nom d'utilisateur de l'administrateur.
- `ADMIN_EMAIL` : adresse e-mail de l'administrateur.
- `ADMIN_PASSWORD` : mot de passe initial de l'administrateur (12 caractères minimum).

Puis lancez :

```powershell
npm start
```

Ouvrez :

- Plateforme apprenant : `http://localhost:3000`
- Administration : `http://localhost:3000/admin`
- Contrat : `http://localhost:3000/conditions`
- Exemple de lien direct de formation : `http://localhost:3000/formation/IDENTIFIANT`

Le compte administrateur est créé automatiquement au démarrage s'il n'existe pas encore. Les valeurs `ADMIN_USERNAME`, `ADMIN_EMAIL` et `ADMIN_PASSWORD` doivent être configurées avant le premier lancement. Le mot de passe administrateur est synchronisé avec la valeur configurée dans l'environnement à chaque démarrage.

## 5. Déploiement sur Render

Créez un **Web Service** lié au dépôt GitHub contenant ce projet :

| Réglage Render | Valeur |
|---|---|
| Runtime | Node |
| Build Command | `npm install` |
| Start Command | `npm start` |
| Root Directory | dossier contenant `package.json` (vide si le dépôt contient directement les fichiers du projet) |

Ajoutez les variables suivantes dans **Environment** :

- `NODE_ENV` = `production`
- `MONGODB_URI` = URI MongoDB Atlas
- `MONGODB_DB` = `burkina_digital_learning`
- `SESSION_SECRET` = une clé longue, aléatoire et secrète
- `ADMIN_USERNAME` = identifiant administrateur choisi
- `ADMIN_EMAIL` = e-mail de l'administrateur
- `ADMIN_PASSWORD` = mot de passe administrateur robuste

Ne téléversez jamais le fichier `.env` dans GitHub. Seul `.env.example` doit être versionné. Render définit automatiquement `PORT`.

## 6. Ajouter une formation et son évaluation

Dans `/admin`, ouvrez **Formations**, puis **Nouvelle formation**. Renseignez le titre, la catégorie, le niveau, le prix, la description et le programme (un module par ligne). Vous pouvez ajouter une image de couverture, téléverser une vidéo MP4 ou un support PDF (50 Mo maximum chacun), ou indiquer des URL de vidéo et de document compatibles.

Le champ « Évaluation finale » accepte une liste JSON. Exemple :

```json
[
  {
    "question": "Quel est l'objectif principal de ce module ?",
    "options": ["Réponse A", "Réponse B", "Réponse C"],
    "correctIndex": 1
  },
  {
    "question": "Quelle pratique est recommandée ?",
    "options": ["Pratique A", "Pratique B"],
    "correctIndex": 0
  }
]
```

L'index de la bonne réponse commence à `0`. Les bonnes réponses ne sont jamais envoyées au navigateur. La note est calculée sur le serveur et le seuil de réussite est fixé à 70 %. Si aucune évaluation n'est renseignée, le certificat est délivré après validation de tous les modules.

## 7. Paiement et activation de l'accès

Le client crée une commande depuis la fiche d'une formation payante. Il effectue ensuite le règlement par le moyen configuré. Dans l'administration, vérifiez le paiement avant de passer la commande à **Confirmée** ou **Livrée**. À ce moment, le serveur crée l'inscription de l'apprenant et lui ouvre l'accès.

La plateforme ne prétend pas débiter automatiquement un compte Mobile Money en l'absence d'une intégration contractée avec un prestataire de paiement. Le flux existant est une commande avec validation manuelle par l'administrateur.

## 8. Abonnements, affiliation et promotions

Dans l'espace administrateur, ouvrez **Forfaits d'abonnement** pour créer plusieurs formules. Pour chaque formule, définissez un prix mensuel, un prix annuel et cochez précisément les formations incluses. Les apprenants voient leurs forfaits disponibles dans **Mon abonnement**, peuvent choisir le cycle, le moyen de paiement et saisir un code promotionnel. Leur compte affiche les abonnements en cours et l'historique des demandes.

Le fonctionnement de paiement livré est une validation manuelle : l'apprenant reçoit les coordonnées du moyen de paiement configuré, effectue le règlement, puis l'administrateur vérifie le paiement et confirme la demande dans **Abonnements**. L'accès aux formations comprises est accordé pour un mois ou un an à compter de l'activation. À l'échéance, l'accès lié au forfait cesse ; l'apprenant peut faire une nouvelle demande de renouvellement. En cas de renouvellement payé avant l'échéance, la nouvelle période est programmée à la suite de la période en cours et ne donne pas d'accès anticipé. **Il ne s'agit pas d'un prélèvement automatique** : une passerelle de paiement contractuelle (Mobile Money ou carte) devra être intégrée pour automatiser les débits.

Chaque apprenant dispose d'un code et d'un lien d'affiliation à partager depuis **Affiliation et bonus**. Le lien renseigne le code lors de la création du compte du filleul. Après la première souscription payée et validée de ce filleul, un bonus unique est inscrit au compte du parrain. L'administrateur fixe son montant dans **Paramètres**, consulte les bonus et les marque comme versés dans **Affiliation et bonus**.

Les codes créés dans **Codes promotionnels** peuvent s'appliquer aux achats de formations, aux abonnements ou aux deux. L'administrateur peut définir une réduction en pourcentage ou en FCFA, un nombre maximal d'utilisations et une date d'expiration. Pour préparer le lancement, configurez au moins un moyen de paiement actif dans **Paramètres**, créez un forfait dans **Forfaits d'abonnement**, sélectionnez les formations à inclure et, pour chaque formation vendue exclusivement par abonnement, cochez **Réserver cette formation aux abonnés** dans son formulaire de gestion.

## 9. Certificats

Les certificats sont générés par le serveur et possèdent un code unique. Ils peuvent être imprimés ou enregistrés en PDF depuis le navigateur. Un lien public de vérification permet de consulter leur validité à partir du code. Dans l'administration, chaque formation peut autoriser ou non la certification, exiger ou non un quiz final et définir le seuil de réussite. Les certificats peuvent aussi être attribués manuellement à un apprenant ou révoqués par un administrateur. Ils attestent la réussite du parcours Digital Intelligency Academy correspondant ; ils ne doivent pas être présentés comme un diplôme d'État ou une accréditation internationale sans reconnaissance externe documentée.

## 10. Sécurité et points à vérifier avant ouverture au public

- Utilisez HTTPS en production (Render le fournit sur le domaine Render).
- Utilisez un mot de passe administrateur et une clé `SESSION_SECRET` uniques et robustes.
- Limitez les accès réseau et les droits de l'utilisateur MongoDB au strict nécessaire.
- Sauvegardez régulièrement la base MongoDB Atlas.
- Vérifiez les moyens de paiement et coordonnées avant de les publier.
- Faites relire le contrat par un professionnel du droit au Burkina Faso avant une exploitation commerciale à grande échelle.
- Configurez une adresse e-mail officielle et un processus de support ; la vérification e-mail et la réinitialisation automatique du mot de passe ne sont pas encore incluses dans cette version.

## 11. Vérifications locales

```powershell
npm run check
```

Cette commande vérifie la syntaxe JavaScript du serveur, de l’interface apprenant, de l’administration et de la vérification des certificats. Elle ne remplace pas un test de connexion à votre instance MongoDB Atlas ni un test complet du parcours de paiement en production.


## 12. Installation sur téléphone (PWA)

La plateforme inclut les fichiers nécessaires à une installation de type **Progressive Web App (PWA)** : manifeste, icônes, service worker et commandes d'installation intégrées à l'écran de connexion, à la barre supérieure de l'espace apprenant et aux menus d'administration. Le bouton « Installer l'application » déclenche la demande native lorsque le navigateur la propose, ou affiche les instructions adaptées à l'appareil. Il ne s'agit pas d'un fichier APK natif.

1. Déployez le projet sur un hébergement accessible en **HTTPS** (par exemple Render) et vérifiez que la plateforme fonctionne dans le navigateur.
2. Depuis la page de connexion ou l'espace connecté, touchez le bouton « Installer l'application ». Sur Android, il ouvre la demande d'installation de Chrome lorsqu'elle est disponible. Sinon, suivez les instructions affichées.
3. Sur iPhone, touchez le bouton « Installer l'application » : la plateforme indique comment utiliser Safari, Partager, puis « Sur l'écran d'accueil ».
4. Lancez ensuite l'icône DIA Academy depuis l'écran d'accueil.

Le service worker met en cache uniquement les fichiers publics de l'interface. Les réponses API, les sessions, les données de compte, les supports privés et les médias protégés ne sont pas mis en cache. Une connexion Internet reste nécessaire pour se connecter, consulter les formations et synchroniser les données MongoDB.

Après une mise à jour du site, le navigateur peut conserver l'ancienne version pendant un court instant ; fermez puis relancez l'application ou actualisez-la. Pour publier dans Google Play ou l'App Store, une étape supplémentaire d'empaquetage et de conformité aux règles de chaque boutique sera nécessaire.


## Bannières d'accueil et liens directs des formations

Depuis `/admin`, ouvrez **Bannières de l'accueil** pour importer une affiche depuis la galerie du téléphone ou depuis l'ordinateur (JPG, PNG, WEBP ou GIF, 5 Mo maximum). Les images envoyées sont stockées dans MongoDB GridFS. Chaque affiche peut ouvrir une formation de la plateforme, ouvrir un lien externe HTTPS ou ne pas être cliquable. Le carrousel de l'accueil défile automatiquement et possède des commandes manuelles.

Chaque formation dispose également d'un lien partageable de la forme `https://votre-domaine/formation/IDENTIFIANT`. Le destinataire est redirigé vers l'application. S'il n'est pas connecté, la plateforme lui demande de se connecter ou de créer un compte, puis ouvre automatiquement la formation ciblée. Le contenu pédagogique et les supports restent protégés par les règles habituelles d'inscription et d'abonnement.
