# Préparer la publication

Aide-mémoire pour déposer l'extension sur
[addons.thunderbird.net](https://addons.thunderbird.net/) (ATN).
Rédigé le 26 décembre 2026, pour la version 1.3.0.

## Reste à faire avant le dépôt

- [ ] Corriger ce que les essais auront révélé (questions manquées,
      suivis à tort).
- [ ] Corriger l'étiquette, qui n'est jamais posée si le dossier
      « Envoyés » se synchronise plus de 2 heures après un import.
      Rectifier en même temps la phrase du README à ce sujet.
- [ ] Revérifier les règles d'ATN, qui ont pu changer, notamment sur le
      code écrit par une IA.
- [ ] Vérifier que l'extension marche avec la version de Thunderbird du
      moment.
- [ ] Remplacer l'identifiant provisoire `attente-reponse@local.addon` par
      `gcherot.attente-reponse@addons.thunderbird.net`, en adaptant
      `gcherot` au pseudo ATN. **Il ne pourra plus changer après la
      publication.**
- [ ] Garder ses propres suivis : exporter la liste, installer la nouvelle
      version, importer, puis supprimer l'ancienne. Vérifier que le
      fichier exporté existe avant de supprimer quoi que ce soit.
- [ ] Relire les textes ci-dessous et `PRIVACY.md` : ils doivent
      correspondre à la version déposée.

## Le jour du dépôt

1. Se connecter à ATN, puis chercher le lien de soumission dans le menu
   « Tools ».
2. Envoyer le fichier `.xpi`.
3. Choisir la licence MIT.
4. Coller la description, la politique de confidentialité (`PRIVACY.md`)
   et les notes au relecteur.
5. Mettre l'adresse du dépôt GitHub dans le champ « page d'accueil » : les
   liens externes sont refusés dans la description.
6. Surveiller ses mails : l'extension lit les messages, elle est donc
   vérifiée par une personne. Sans réponse à ses questions sous 10 jours,
   elle peut être refusée.

## Description (pour les utilisateurs)

> Attente de réponse repère les messages envoyés qui contiennent une
> question, leur ajoute une étiquette et vous les rappelle s'ils restent
> sans réponse (7 jours par défaut). L'étiquette est retirée dès que votre
> correspondant répond. Vous pouvez reporter un rappel, et exporter ou
> importer votre liste.
>
> Interface en français uniquement. Les rappels n'apparaissent que lorsque
> Thunderbird est ouvert.
>
> Confidentialité : tout est traité sur votre ordinateur. Aucune donnée
> n'est envoyée au développeur ni à un tiers.
>
> Transparence : cette extension a été « vibe codée ». Son code a été écrit
> par une IA (Claude, d'Anthropic) à partir de mon cahier des charges.
> Anthropic n'est ni auteur, ni garant du projet. L'extension elle-même
> n'utilise aucune IA.

## Notes au relecteur (pour la personne qui vérifie le code)

> This add-on was "vibe coded": the code was written by an AI assistant
> (Claude, by Anthropic) from my specification. The source is unminified,
> with no build step, third-party library, Experiment or network request.
> The add-on itself uses no AI. Each permission is explained at the top of
> background.js.
>
> To test: send a new message containing "Tu viens demain ?". The copy in
> Sent gets the tag "En attente de réponse". Reply from another account:
> the tag is removed. Export and import are in the add-on settings. The UI
> is in French only.
