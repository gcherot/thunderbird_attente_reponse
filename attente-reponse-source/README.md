# Attente de réponse — extension Thunderbird

Marque les messages envoyés qui posent une question, rappelle ceux restés
sans réponse, et retire la marque dès que votre correspondant répond.

Testée pour Thunderbird 140 ESR. Écrite en Manifest V3, sans version
maximale déclarée : elle continuera de fonctionner sur les versions
suivantes tant que les API utilisées ne changent pas.

## Installation

1. Ouvrez Thunderbird.
2. Menu ☰ → **Modules complémentaires et thèmes**.
3. Cliquez sur la roue dentée en haut à droite → **Installer un module
   depuis un fichier…**
4. Choisissez `attente-reponse-1.1.0.xpi`.
5. Acceptez les autorisations demandées.

Si Thunderbird refuse le fichier en le disant « corrompu », c'est le
contrôle de signature. Menu ☰ → Paramètres → Général → tout en bas,
**Éditeur de configuration** → cherchez `xpinstall.signatures.required`
et passez-le à `false`, puis recommencez.

## Mettre à jour

Installez la nouvelle version **par-dessus** l'ancienne, avec la même
commande « Installer un module depuis un fichier… ». Thunderbird
reconnaît l'extension à son identifiant et la remplace en conservant ses
données : messages suivis, dates de rappel, reports en cours et réglages.

Ne désinstallez pas l'ancienne version avant : la désinstallation efface
ces données. Les étiquettes posées sur les messages restent, mais
l'extension ne saurait plus les retirer toute seule.

Pour développer sans réinstaller à chaque fois : Modules complémentaires
→ roue dentée → **Déboguer des modules** → **Charger un module
temporaire** → sélectionnez `manifest.json` dans le dossier source.

## Fonctionnement

**À l'envoi.** Le corps du message est analysé. Seul le texte que vous
avez écrit compte : tout ce qui suit une citation, une ligne
d'attribution (« Le 12/03/2026, X a écrit : »), un séparateur de
signature `--`, un message transféré ou un séparateur Outlook ou Gmail
est écarté. Si ce texte contient un point d'interrogation, le message
reçoit l'étiquette **En attente de réponse** dans « Envoyés ».

**Au bout du délai.** Par défaut sept jours. Une fenêtre liste les
messages concernés, avec pour chacun : ouvrir, reporter, marquer comme
répondu, ne plus suivre. Si d'autres messages arrivent à échéance
pendant qu'elle est ouverte, ils s'ajoutent à la même fenêtre, qui
revient au premier plan. Vous pouvez remplacer la fenêtre par une
notification système dans les réglages.

**Reporter.** Le bouton « Reporter » décale le rappel de la durée réglée
dans les options (trois jours par défaut). La petite flèche ▾ à côté
permet de choisir une autre durée pour ce message : 1, 3, 7, 14 ou 30
jours, ou un nombre de son choix, de 1 à 365. Le report s'ajoute à la
date de rappel prévue ; si elle est déjà passée, il compte à partir
d'aujourd'hui.

**À la réponse.** L'étiquette est retirée automatiquement. Deux
méthodes : les en-têtes `In-Reply-To` et `References`, qui sont la
preuve certaine ; et, en repli, « même objet et même correspondant »,
pour les logiciels de messagerie qui n'envoient pas ces en-têtes.

**Le bouton de barre d'outils** affiche par exemple « 3 suivis, 1 échu »,
ou seulement son icône quand aucun message n'est suivi. Il donne accès à
la liste complète. Le clic droit sur un message permet
aussi de suivre ou de ne plus suivre manuellement.

## Réglages

Modules complémentaires → Attente de réponse → **Options**.

Le plus utile si vous constatez de fausses détections : cochez
**Demander confirmation après l'envoi**. Une petite fenêtre vous demande
alors, uniquement quand une question a été repérée, si le message attend
vraiment une réponse.

## Limites connues

- Les rappels n'apparaissent que si Thunderbird est ouvert. Si le délai
  échoit pendant que le logiciel est fermé, le rappel arrive au
  démarrage suivant.
- Sur les comptes IMAP, la copie dans « Envoyés » n'est parfois
  disponible qu'après quelques secondes. L'extension réessaie chaque
  minute pendant deux heures.
- Une réponse envoyée depuis une autre adresse que celle du
  destinataire, et avec un objet modifié, ne sera pas reconnue.

## Publier cette extension

Trois choses à changer avant de publier, toutes dans `manifest.json` :

1. **L'identifiant.** `browser_specific_settings.gecko.id` vaut
   `attente-reponse@local.addon`. Remplacez-le par un identifiant que
   vous contrôlez, par exemple `attente-reponse@votredomaine.fr`. Il
   doit être unique et ne plus jamais changer ensuite. Attention : pour
   Thunderbird, un nouvel identifiant est une nouvelle extension. Si vous
   l'utilisez déjà vous-même, la liste des messages suivis repartira de
   zéro ; mieux vaut donc changer l'identifiant à un moment où peu de
   messages sont en attente.
2. **L'auteur.** Ajoutez une clé `"author": "Votre nom"`.
3. **La licence.** Le fichier `LICENSE` fourni est la licence MIT et
   contient un `[VOTRE NOM]` à compléter, ainsi que l'année. Beaucoup
   d'extensions Thunderbird utilisent plutôt la MPL 2.0 : si vous la
   préférez, remplacez le fichier par le texte officiel disponible sur
   `mozilla.org/MPL/2.0/`.

Pour construire le `.xpi`, compressez le **contenu** du dossier (pas le
dossier lui-même) et renommez l'archive en `.xpi` :

```
cd attente-reponse-source
zip -r -X ../attente-reponse-1.1.0.xpi . -x '.*' 'tests/*'
```

Le dossier `tests/` n'a pas sa place dans le `.xpi` : il sert à vérifier
le code avant de publier.

## Tests

```
node tests/run.js
```

Node 18 ou plus récent, sans aucune dépendance. Le banc d'essai imite
l'API de Thunderbird, y compris la mise en veille du script de fond, et
vérifie l'analyse des messages, les rappels, les reports, le libellé du
bouton et la reprise des données d'une version précédente.

Pour un dépôt public, le code est déjà lisible tel quel : pas de
minification, pas d'étape de construction, pas de dépendance externe.
C'est ce que demande la relecture d'addons.thunderbird.net si vous
souhaitez l'y publier un jour.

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
| `popup.html` / `popup.js` | liste des messages suivis |
| `reminder.html` / `reminder.js` | fenêtre de rappel |
| `confirm.html` / `confirm.js` | confirmation après envoi |
| `options.html` / `options.js` | réglages |
| `ui.js` / `common.css` | affichage partagé |
| `tests/` | banc d'essai et tests, hors du `.xpi` |
| `LICENSE` | licence MIT, à compléter avant publication |

## Historique des versions

**1.1.0**
- La fenêtre de rappel n'est plus ouverte en plusieurs exemplaires :
  elle se met à jour et revient au premier plan.
- Le bouton de la barre d'outils affiche « X suivis, Y échus », accordé
  selon le nombre ; la phrase complète reste en infobulle.
- Choix de la durée du report pour chaque message, avec la flèche ▾.
- Le report décale désormais le rappel prévu. Auparavant il comptait
  depuis aujourd'hui, et pouvait rester sans effet ou avancer un rappel
  déjà reporté.
- Les comptes à rebours suivent le calendrier : juste après un report de
  trois jours, la liste affiche bien « rappel dans 3 jours ».
- Les vérifications périodiques respectent l'intervalle réglé ; elles
  tournaient en réalité toutes les minutes.
- Avec « Demander confirmation après l'envoi », deux envois rapprochés
  ne se mélangent plus.

**1.0.0**
- Première version.
