# Attente de réponse — extension Thunderbird

Marque les messages envoyés qui posent une question, rappelle ceux restés
sans réponse, et retire la marque dès que votre correspondant répond.

Prévue pour Thunderbird 128 et suivants. Écrite en Manifest V3, sans version
maximale déclarée : elle continuera de fonctionner sur les versions
suivantes tant que les API utilisées ne changent pas.

## Installation

1. Ouvrez Thunderbird.
2. Menu ☰ → **Modules complémentaires et thèmes**.
3. Cliquez sur la roue dentée en haut à droite → **Installer un module
   depuis un fichier…**
4. Choisissez `attente-reponse-1.3.0.xpi`.
5. Acceptez les autorisations demandées.

## Mettre à jour

Installez la nouvelle version **par-dessus** l'ancienne, avec la même
commande « Installer un module depuis un fichier… ». Thunderbird
reconnaît l'extension à son identifiant et garde ses données : messages
suivis, dates de rappel, reports en cours et réglages.

**Ne désinstallez pas l'ancienne version avant** : la désinstallation
efface ces données. Les étiquettes déjà posées resteraient sur les
messages, mais l'extension ne saurait plus les retirer toute seule.

## Essayer les sources

Pour développer sans réinstaller à chaque fois : Modules complémentaires
→ roue dentée → **Déboguer des modules** → **Charger un module
temporaire** → sélectionnez `manifest.json` dans le dossier source.

## Fonctionnement

**À l'envoi.** Le corps du message est analysé. Seul le texte que vous
avez écrit compte, qu'il soit placé au-dessus, entre ou en dessous des
citations. Les citations et leur ligne d'attribution (« Le 12/03/2026,
X a écrit : ») sont ignorées. La signature de votre compte est écartée,
même sans `--`, si vous ne l'avez pas modifiée dans le message ; ce que
vous écrivez dessous reste analysé. Après une ligne `--`, tout est écarté
jusqu'à la citation suivante. Tout ce qui suit un message transféré ou un
séparateur Outlook ou Gmail est écarté.

Si votre texte contient un point d'interrogation, le message reçoit
l'étiquette **En attente de réponse** dans « Envoyés ». Les points
d'interrogation des liens ne comptent pas : l'extension ignore le texte
d'un lien, ainsi que tout mot contenant « / » ou « @ », ou commençant par
« www. ».

**Au bout du délai.** Par défaut sept jours. Une fenêtre liste les
messages concernés, avec pour chacun : ouvrir, reporter, marquer comme
répondu, ne plus suivre. Si d'autres messages arrivent à échéance
pendant qu'elle est ouverte, ils s'ajoutent à la même fenêtre, qui
revient au premier plan. Vous pouvez remplacer la fenêtre par une
notification système dans les réglages.

**Reporter.** Le bouton « Reporter » décale le rappel de la durée choisie
dans les réglages (trois jours par défaut). La petite flèche ▾ à côté
permet de choisir une autre durée pour ce message : 1, 3, 7, 14 ou 30
jours, ou un nombre de votre choix, de 1 à 365. Le report s'ajoute à la
date de rappel prévue ; si elle est déjà passée, il compte à partir de
maintenant.

**À la réponse.** L'étiquette est retirée automatiquement. Deux
méthodes : les en-têtes `In-Reply-To` et `References`, qui sont la
preuve certaine ; et, en repli, « même objet et même correspondant »,
pour les logiciels de messagerie qui n'envoient pas ces en-têtes.

**Le bouton de barre d'outils** affiche par exemple « 3 suivis, 1 échu »,
ou seulement son icône quand aucun message n'est suivi. Il donne accès à
la liste complète, qui se met à jour toute seule. Le clic droit sur un
message permet aussi de le suivre ou de ne plus le suivre.

## Réglages

Modules complémentaires → Attente de réponse → **Options**.

Le plus utile si vous constatez de fausses détections : cochez
**Demander confirmation après l'envoi**. Une petite fenêtre vous demande
alors, uniquement quand une question a été repérée, si le message attend
vraiment une réponse.

## Exporter et importer

En bas de la page des réglages. Sert à garder vos messages suivis quand
vous changez d'ordinateur, ou quand l'identifiant de l'extension change.

**Exporter…** enregistre un fichier `attente-reponse-AAAA-MM-JJ.json`. Il
contient les messages en attente de réponse, avec leurs dates de rappel et
leurs reports, et les réglages enregistrés. Les messages déjà répondus n'y
sont pas.

**Attention :** l'objet des messages et les adresses des destinataires sont
écrits en clair dans ce fichier. Conservez-le en lieu sûr, et supprimez-le
quand il ne sert plus.

**Importer…** ajoute les messages du fichier à votre liste. Un message qui
s'y trouve déjà, en attente ou répondu, n'est pas modifié. Décochez
« Reprendre aussi les réglages du fichier » pour garder vos réglages
actuels. Un fichier abîmé est refusé, sans rien changer. L'étiquette est
posée ensuite, dès que le message envoyé est retrouvé. Une réponse arrivée
depuis l'export est repérée à la vérification suivante.

## Permissions

| Permission | Utilité |
|---|---|
| `accountsRead` | connaître vos propres adresses, pour ignorer vos messages ; reconnaître le dossier « Envoyés » ; lire votre signature, pour l'écarter |
| `messagesRead` | retrouver les messages envoyés, lire les en-têtes des réponses |
| `messagesUpdate` | poser ou retirer l'étiquette |
| `messagesTags`, `messagesTagsList` | créer l'étiquette, vérifier si elle existe |
| `compose` | lire le message au moment de l'envoi, sans le modifier |
| `storage` | garder les réglages et la liste des suivis, sur votre ordinateur |
| `alarms` | vérifier régulièrement |
| `notifications` | rappel sous forme de notification |
| `menus` | clic droit « Suivre » / « Ne plus suivre » |

L'extension ne fait aucune requête réseau et ne transmet aucune donnée.
Seule l'étiquette posée sur vos messages envoyés peut être synchronisée
par Thunderbird avec votre serveur de messagerie.

## Limites connues

- Les rappels n'apparaissent que si Thunderbird est ouvert. Si le délai
  échoit pendant que le logiciel est fermé, le rappel arrive au
  démarrage suivant.
- Sur les comptes IMAP, la copie dans « Envoyés » n'est parfois
  disponible qu'après quelques secondes. L'extension réessaie chaque
  minute pendant deux heures.
- Une réponse envoyée depuis une autre adresse que celle du
  destinataire, et avec un objet modifié, ne sera pas reconnue.
- Un message envoyé avec « Envoyer plus tard » n'est pas suivi
  automatiquement. Une fois qu'il est parti, vous pouvez le suivre à la
  main : clic droit sur le message dans « Envoyés » → « Suivre la réponse
  à ce message ».
- Ce que vous écrivez sous un séparateur de signature `--` n'est pas
  analysé, jusqu'à la citation suivante.
- Une signature modifiée à la main dans le message, sans `--`, n'est pas
  reconnue : une question qu'elle contient est prise pour la vôtre.
- Une question collée à un mot avec barre (« Lundi/mardi? ») ou écrite dans
  le texte d'un lien n'est pas repérée.
- Une réponse d'absence qui ne se signale pas comme automatique est prise
  pour une vraie réponse.
- Une confirmation laissée sans réponse est oubliée au bout d'un jour, ou
  au prochain démarrage de Thunderbird. Le message n'est alors pas suivi.

## Publier cette extension

L'auteur (dans `manifest.json`) et la licence MIT (dans `LICENSE`) sont
remplis.

L'identifiant actuel, `attente-reponse@local.addon`, est provisoire : il
sert à la période de test. Avant de publier, remplacez-le dans
`manifest.json` par `gcherot.attente-reponse@addons.thunderbird.net`, en
adaptant `gcherot` à votre pseudo sur addons.thunderbird.net. Une fois
l'extension publiée, l'identifiant ne doit plus jamais changer.

Avec ce nouvel identifiant, Thunderbird verra une autre extension, dont la
liste est vide. Pour garder vos suivis et vos réglages :

1. Dans les réglages de l'ancienne extension, cliquez sur **Exporter…**.
2. Installez la nouvelle extension.
3. Dans ses réglages, cliquez sur **Importer…** et choisissez le fichier.
4. Vérifiez la liste, puis supprimez l'ancienne extension.

Ne laissez pas les deux actives : chaque message serait suivi et rappelé
deux fois, et chacune modifierait la même étiquette.

Pour construire le `.xpi`, compressez le **contenu** du dossier (pas le
dossier lui-même), sans `README.md` ni fichiers cachés :

```
cd attente-reponse-source
rm -f ../attente-reponse-1.3.0.xpi
zip -r -X ../attente-reponse-1.3.0.xpi . -x README.md '.*' '*/.*'
```

Pour un dépôt public, le code est déjà lisible tel quel : pas de
minification, pas d'étape de construction, pas de dépendance externe.
C'est ce que demande la relecture d'addons.thunderbird.net si vous
souhaitez l'y publier un jour.

## Tests

```
cd tests && npm ci && npm test
```

Il faut Node 18 ou plus récent. Les tests exécutent les vrais fichiers de
l'extension dans un faux Thunderbird : analyse des messages, suivi,
réponses, rappels et pages. Le dossier `tests/` ne fait pas partie du
`.xpi`.

## Crédits

Le code de cette extension a été écrit avec Claude, l'assistant
d'Anthropic, à partir d'un cahier des charges rédigé par l'auteur du
dépôt. Anthropic n'est ni auteur, ni mainteneur, ni garant de ce
projet, et ne l'a pas approuvé.

## Fichiers

| Fichier | Rôle |
|---|---|
| `manifest.json` | déclaration de l'extension et permissions |
| `analyzer.js` | isolement du texte propre à l'utilisateur, détection de la question |
| `background.js` | suivi, étiquetage, détection des réponses, rappels |
| `transfer.js` | contenu du fichier d'export, vérification d'un fichier importé |
| `common.js` | délais, reports, accords et clés de stockage, partagés entre les pages |
| `popup.html` / `popup.js` | liste des messages suivis |
| `reminder.html` / `reminder.js` | fenêtre de rappel |
| `confirm.html` / `confirm.js` | confirmation après envoi |
| `options.html` / `options.js` | réglages, export et import |
| `ui.js` | liste des messages suivis et choix du report, partagés par `popup` et `reminder` |
| `common.css` | style partagé |
| `icons/` | icônes |
| `LICENSE` | licence MIT |

L'historique des versions est dans `CHANGELOG.md`, à la racine du dépôt.
