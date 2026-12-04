# Fiche interne d'analyse RGPD : analyse anonymisée des vendeurs concurrents (Selio Track)

> **Statut : brouillon à valider par Ibrahim** (responsable du traitement). Tant que la case « Validée » en bas
> de page n'est pas cochée et datée, la fonction reste fermée (`TRACK_SELLER_ANALYSIS_ENABLED=false`, D79).
> Base : avis transmis par Ibrahim le 4 décembre 2026 (extrait non signé, `docs/DECISIONS.md` D79).

## 1. Le traitement en une phrase

Selio Track lit des pages **publiques** de Vinted, repère les annonces de vendeurs qui ont beaucoup de ventes, et
n'en garde que des **statistiques par niche** (marque × type d'article) pour les clients de Selio : « des vendeurs
de 200 à 1 000 ventes vendent beaucoup de jeans Levi's autour de 25 € ». Aucun vendeur n'est nommé, suivi ni
retrouvable.

## 2. Finalité

Aider les revendeurs clients de Selio à choisir **quoi acheter et revendre** (niches qui marchent), sans viser
une personne. Ce n'est ni de la prospection, ni du profilage d'un individu, ni de la revente de données.

## 3. Base légale : intérêt légitime (art. 6.1.f du RGPD)

| Test | Réponse |
|---|---|
| **Intérêt poursuivi** | Intérêt commercial légitime : une aide à la décision pour des vendeurs de seconde main. |
| **Nécessité** | Les statistiques par marque et catégorie seules (Track actuel) ne disent pas ce que font les vendeurs qui réussissent ; la tranche de ventes est le seul ajout, et aucune donnée d'identité n'est nécessaire pour l'obtenir au-delà de l'instant de la lecture. |
| **Mise en balance** | Données déjà publiques sur Vinted, lues en mémoire puis jetées ; aucun effet sur le vendeur (pas de contact, pas de décision le concernant, pas de publicité). Un vendeur ne peut pas s'attendre à être suivi nommément : c'est exactement ce que le traitement exclut. |

## 4. Données, durée, minimisation

| Donnée | Lue ? | Gardée ? |
|---|---|---|
| Pseudo, identifiant, URL du profil, photo, avis, messages | Lue en mémoire au moment de la page (pseudo et identifiant seulement) | **Jamais** : ni base, ni journal, ni fichier |
| Nombre de ventes (ou d'évaluations) | Oui | Non : converti aussitôt en tranche large (50–200, 200–1 000, 1 000 et plus) |
| Marque, type d'article, prix des annonces | Oui | Seulement agrégés par niche (≥ 10 vendeurs, chiffres arrondis à la dizaine, prix médian arrondi à l'euro) |
| Clé de comptage | Créée pour un passage | **Jamais** : sert à compter des vendeurs distincts pendant le passage, puis disparaît |

**Pourquoi 10 vendeurs au moins** (l'avis demande 5, idéalement 10) : en dessous, une niche étroite pourrait
désigner un vendeur précis. Les niches restent larges (marque × type, sans taille, couleur ni état).

## 5. Collecte et plateforme

- Rythme modéré et ciblé, partagé avec Track : 2 pages par minute au départ, paliers après une semaine sans signal.
- Arrêt au premier CAPTCHA, blocage ou « trop de requêtes » ; **aucun contournement** de protection.
- Pas de copie massive du catalogue (droit du producteur de base de données) : seules les pages nécessaires.
- **Risque assumé et rappelé par l'avis** : les CGU de Vinted interdisent généralement la collecte automatisée
  (blocage d'adresse, restriction de compte, demande de cessation). En cas de demande de Vinted : arrêt immédiat.

## 6. Droits des personnes

- **Information** : mention dans la politique de confidentialité de Selio (section « Statistiques de marché »).
- **Opposition** : aucune donnée n'étant gardée, il n'y a rien à effacer. Une personne qui s'oppose à être
  comptée peut écrire à Selio ; sa demande est traitée par une liste d'exclusion. **À décider par Ibrahim** :
  tenir cette liste (un pseudo gardé dans ce seul but) ou répondre qu'aucune donnée n'est conservée.

## 7. Sécurité et contrôle

- Le code refuse d'afficher une niche sous 10 vendeurs (`aggregateSellerNiches`, @selio/domain, testé).
- Un test vérifie que la sortie ne contient aucune clé ni identifiant.
- La fonction ne s'ouvre que par `deploy/features.env` (fichier versionné, Pull Request datée).

## 8. CGV

Ajouter aux CGV (encore provisoires) : Track fournit des statistiques indicatives tirées de pages publiques ; le
service peut être interrompu ou limité si Vinted change ses pages ou ses règles.

## Validation

- [ ] **Validée** par Ibrahim, le ____ : la fonction peut être ouverte dans `deploy/features.env`.
