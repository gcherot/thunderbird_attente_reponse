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
4. Choisissez `attente-reponse-1.1.0.xpi`.
5. Acceptez les autorisations demandées.

Si une version précédente est déjà installée, installez la nouvelle
par-dessus, **sans désinstaller l'ancienne** : vos suivis et vos réglages
sont conservés. Désinstaller l'extension les effacerait.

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
répondu, ne plus suivre. Vous pouvez remplacer la fenêtre par une
notification système dans les réglages.

**À la réponse.** L'étiquette est retirée automatiquement. Deux
méthodes : les en-têtes `In-Reply-To` et `References`, qui sont la
preuve certaine ; et, en repli, « même objet et même correspondant »,
pour les logiciels de messagerie qui n'envoient pas ces en-têtes.

**Le bouton de barre d'outils** affiche le nombre de messages suivis et
donne accès à la liste complète. Le clic droit sur un message permet
aussi de suivre ou de ne plus suivre manuellement.

## Réglages

Modules complémentaires → Attente de réponse → **Options**.

Le plus utile si vous constatez de fausses détections : cochez
**Demander confirmation après l'envoi**. Une petite fenêtre vous demande
alors, uniquement quand une question a été repérée, si le message attend
vraiment une réponse.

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

Avec ce nouvel identifiant, Thunderbird verra une autre extension : les
suivis et les réglages de la version de test ne seront pas repris.
Désinstallez alors la version de test, pour ne pas avoir les deux.

Pour construire le `.xpi`, compressez le **contenu** du dossier (pas le
dossier lui-même), sans `README.md` ni fichiers cachés :

```
cd attente-reponse-source
rm -f ../attente-reponse-1.1.0.xpi
zip -r -X ../attente-reponse-1.1.0.xpi . -x README.md '.*' '*/.*'
```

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
| `common.js` | calcul des délais et clés de stockage, partagés entre les pages |
| `popup.html` / `popup.js` | liste des messages suivis |
| `reminder.html` / `reminder.js` | fenêtre de rappel |
| `confirm.html` / `confirm.js` | confirmation après envoi |
| `options.html` / `options.js` | réglages |
| `ui.js` | affichage des listes, partagé par `popup` et `reminder` |
| `common.css` | style partagé |
| `icons/` | icônes |
| `LICENSE` | licence MIT |
