# Journal des modifications

## 1.3.0

**En bref.** Vous pouvez enregistrer vos messages suivis dans un fichier,
puis les reprendre sur un autre ordinateur ou dans une nouvelle
installation de l'extension. Les deux boutons sont en bas des réglages.

**Exporter**

- Le fichier contient les messages en attente de réponse, leurs dates de
  rappel, leurs reports et vos réglages.
- L'objet des messages et les adresses des destinataires y sont lisibles
  par toute personne qui ouvre le fichier : conservez-le en lieu sûr.

**Importer**

- Les messages du fichier s'ajoutent à votre liste. Ceux qui y sont déjà
  ne changent pas, même si vous importez deux fois le même fichier.
- Vous choisissez de reprendre ou non les réglages du fichier.
- Un fichier abîmé, ou qui ne vient pas de l'extension, est refusé : rien
  n'est changé, et un message explique pourquoi.
- Une réponse reçue depuis l'export est retrouvée à la vérification
  suivante.

## 1.2.0

**En bref.** L'extension repère mieux vos questions et les réponses
reçues, et ne garde plus de données inutiles après un envoi. Tout ce que
la version 1.1.0 avait apporté est conservé. Vos suivis, vos reports et
vos réglages aussi, si vous installez cette version par-dessus l'ancienne.

**Repérer vos questions**

- Une question écrite sous une citation, ou entre deux, est maintenant
  repérée. Celles de votre correspondant restent ignorées.
- « ?! » et « ?… » comptent comme des questions. Un « ? » suivi d'une
  lettre ou d'un chiffre ne compte pas, sauf si vous changez le réglage.
- Les liens sont ignorés par une règle simple : le texte d'un lien, et tout
  mot contenant « / » ou « @ », ou commençant par « www. », ne comptent pas.
- La signature de votre compte est écartée même sans « -- », si vous ne
  l'avez pas modifiée dans le message. Ce que vous écrivez dessous reste
  alors analysé.

**Repérer les réponses**

- La réponse est cherchée auprès de tous les destinataires, et plus
  seulement du premier.
- La recherche porte sur tous les messages trouvés, et plus seulement sur
  les 25 premiers.
- Les réponses automatiques (absence, accusé de lecture) ne comptent pas
  comme des réponses.

**L'étiquette**

- L'étiquette « En attente de réponse » est maintenant réellement créée.
  Les versions précédentes n'y parvenaient pas.
- Elle est aussi posée sur les messages que vous suiviez déjà.
- L'extension a besoin pour cela d'une nouvelle autorisation : lire la
  liste des étiquettes. Thunderbird peut vous demander de l'accepter lors
  de la mise à jour.

**La liste et le rappel**

- Un double clic sur « Reporter » ne reporte plus deux fois. De même, un
  double clic sur « Réponse reçue » ou « Ne plus suivre » n'agit plus sur
  le message suivant.

**Après l'envoi**

- Si vous confirmez le suivi tardivement, une réponse déjà arrivée est
  retrouvée.
- L'étiquette et le bouton « Ouvrir » visent le message du dossier
  « Envoyés », même s'il en existe une autre copie.
- Si un envoi échoue ou est remis à plus tard, l'extension efface ce
  qu'elle avait noté.

**À savoir**

- Un message envoyé avec « Envoyer plus tard » n'est pas suivi
  automatiquement. Vous pouvez le suivre par un clic droit une fois
  qu'il est parti.

## 1.1.0

- La fenêtre de rappel ne s'ouvre plus en plusieurs exemplaires : elle se
  met à jour et revient au premier plan.
- Le bouton de la barre d'outils affiche « 3 suivis, 1 échu », accordé
  selon le nombre. La phrase complète apparaît au survol.
- La flèche ▾ à côté de « Reporter » permet de choisir la durée du report
  pour chaque message.
- Le report décale maintenant la date de rappel prévue. Auparavant, il
  comptait depuis le jour même : il pouvait rester sans effet, ou avancer
  un rappel déjà reporté.
- Les durées suivent le calendrier : juste après un report de trois jours,
  la liste affiche bien « rappel dans 3 jours ».
- Les vérifications respectent l'intervalle réglé. Elles avaient lieu en
  réalité toutes les minutes.
- Avec « Demander confirmation après l'envoi », deux messages envoyés coup
  sur coup ont chacun leur propre demande.

## 1.0.0

Première version.
