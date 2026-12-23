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
4. Choisissez `attente-reponse-1.0.0.xpi`.
5. Acceptez les autorisations demandées.

Si Thunderbird refuse le fichier en le disant « corrompu », c'est le
contrôle de signature. Menu ☰ → Paramètres → Général → tout en bas,
**Éditeur de configuration** → cherchez `xpinstall.signatures.required`
et passez-le à `false`, puis recommencez.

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

## Publier cette extension

Trois choses à changer avant de publier, toutes dans `manifest.json` :

1. **L'identifiant.** `browser_specific_settings.gecko.id` vaut
   `attente-reponse@local.addon`. Remplacez-le par un identifiant que
   vous contrôlez, par exemple `attente-reponse@votredomaine.fr`. Il
   doit être unique et ne plus jamais changer ensuite.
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
zip -r -X ../attente-reponse-1.0.0.xpi . -x '.*'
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
| `popup.html` / `popup.js` | liste des messages suivis |
| `reminder.html` / `reminder.js` | fenêtre de rappel |
| `confirm.html` / `confirm.js` | confirmation après envoi |
| `options.html` / `options.js` | réglages |
| `ui.js` / `common.css` | affichage partagé |
| `LICENSE` | licence MIT, à compléter avant publication |
