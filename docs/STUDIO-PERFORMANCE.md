# Performance de Studio (décembre 2026)

Retour terrain : « Studio ne répond pas ou est beaucoup trop lent, sur ordinateur et sur téléphone ; le mode rapide aussi ». Ce document dit ce qui ralentissait, ce qui a été changé, comment évaluer un modèle plus puissant et comment le mettre en service à distance.

## 1. Ce qui ralentissait

| Cause | Effet |
|---|---|
| Appels au modèle de vision **les uns après les autres** : tri lot 1, tri lot 2, étiquette, mètre ruban, article par article | La file de l'IA sert 2 demandes à la fois (`AI_MAX_CONCURRENCY=2`, `OLLAMA_NUM_PARALLEL=2`) mais Studio n'en envoyait qu'une |
| Après un tri corrigé par le vendeur, **le tri était refait** par le modèle alors que le vendeur venait de donner le rôle de chaque photo | Un appel de vision inutile par article relu |
| Rédaction : **4 photos de 1 024 px renvoyées** à chaque article | Requête lourde (envoi depuis le téléphone) et prompt d'images long pour le modèle |
| Mode rapide : articles traités **un par un** | Temps total = somme des articles |
| Attente affichée dans la colonne de droite | Sur téléphone, cette colonne passe **sous** le formulaire : l'utilisateur ne voyait rien bouger et croyait que Studio ne répondait pas |

## 2. Ce qui a changé

Serveur (`packages/core/src/services/studio.ts`, `prepareListing`) :

- Les lots du tri partent ensemble ; l'étiquette et le mètre ruban sont lus en même temps ; tous les articles sont lus en même temps (l'ordre des résultats est gardé). Les règles de provenance ne changent pas.
- Si le vendeur a indiqué le rôle de **chaque** photo, aucun appel de tri (test : « performance : rôles indiqués par le vendeur… »).

Navigateur (`apps/web/src/lib/studio/speed.ts`, `pages/Studio.tsx`) :

- Rédaction : **2 photos au plus, réduites à 640 px** (couleur, coupe et état suffisent ; l'étiquette et le mètre ne sont pas renvoyés). La préparation garde ses 1 024 px (lecture des étiquettes).
- Mode rapide : **2 articles à la fois**.
- Attente claire (`StudioProgress`) : carte encre en haut de l'écran, ramenée à l'écran au démarrage, étapes cochées, temps écoulé et durée habituelle, message différent quand l'attente dépasse la durée habituelle (file partagée entre vendeurs).

Ce qui n'est **pas** mesuré ici : le gain réel en secondes dépend de la machine de production. À mesurer avec la section 3 avant/après.

## 3. Mesurer

Sur la machine (ou depuis un poste qui voit Ollama) :

```bash
BENCH_MODE=photo BENCH_PHOTO=scripts/studio-eval/exemple/<photo>.jpg BENCH_PHOTOS=4 pnpm ai:bench   # secondes par photo
pnpm studio:eval                                                                                    # précision (marques, tailles, mesures)
ollama ps                                                                                           # PROCESSOR doit être « 100% GPU »
```

## 4. Évaluer un modèle de vision plus puissant

Le modèle 1 actuel est `qwen3-vl:8b` (≈ 6 Go). La carte a 16 Go, partagés avec le modèle de texte et l'embedding : un modèle qui ne tient pas entièrement sur la carte déborde sur le processeur et devient **beaucoup plus lent**, l'inverse du but.

| Candidat (nom Ollama à vérifier) | Pour | Contre | À vérifier |
|---|---|---|---|
| `qwen3-vl:8b` (actuel) | Tient sur la carte avec les deux autres modèles | Étiquettes difficiles parfois manquées | Référence des mesures |
| Qwen3-VL 30B-A3B (MoE, ≈ 3 B actifs) | Plus précis, rapide par jeton grâce aux experts | ≈ 18–20 Go en 4 bits : **ne tient pas** avec les autres modèles sur 16 Go | Seulement sur une carte de 24 Go ou plus, ou modèle de texte déplacé |
| Gemma 3 12B (vision) | Bonne lecture de texte, ≈ 8–9 Go en 4 bits | Plus lent que le 8B ; tient tout juste avec le modèle de texte | `ollama ps` à 100 % GPU, `pnpm studio:eval` |
| Qwen2.5-VL 7B | Très bon en OCR d'étiquettes, léger | Génération précédente | `pnpm studio:eval` comparé au 8B |

Règle de décision : on garde le candidat **seulement** si `pnpm studio:eval` est au moins aussi bon que l'actuel **et** si `pnpm ai:bench` (mode photo) n'est pas plus lent, `ollama ps` à 100 % GPU. Sinon on garde `qwen3-vl:8b` : les gains ci-dessus (section 2) ne dépendent pas du modèle.

## 5. Mettre un modèle en service à distance

Sans ouvrir le PC : le fichier versionné `deploy/ai-models.env` est lu par l'API et le worker **après** `deploy/.env`.

1. Dans une branche, décommenter ou changer la ligne, par exemple `OLLAMA_VISION_MODEL=gemma3:12b`.
2. Pull Request, validation, merge sur `main`.
3. Dans les 5 minutes, `deploy/auto-update.sh` télécharge le modèle dans Ollama (`POST /api/pull`, adresse `SELIO_OLLAMA_HOST_URL`, `http://127.0.0.1:11434` par défaut) **avant** de redémarrer ; si le téléchargement échoue, rien ne change.
4. Retour en arrière : remettre la ligne en commentaire et merger.

## 6. Machine sans carte graphique : photos par Gemini (gratuit)

Mesure du 20 décembre 2026 sur le PC de production : **97 s pour une photo de 640 px**, modèle déjà chargé (calcul sur le
processeur). Trop lent pour Studio. Solution gratuite : `AI_VISION_PROVIDER=openai` envoie **seulement les requêtes avec
photos** à Gemini (offre gratuite de Google AI Studio, `gemini-flash-latest`) ; le texte, les embeddings et l'OCR restent sur
Ollama (`VisionSplitProvider`, `packages/ai/src/factory.ts`).

Mise en service, sur la machine : `bash deploy/set-gemini-key.sh` (clé demandée sans affichage, testée auprès de Google,
écrite dans `deploy/.env`, API et worker relancés). Retour en arrière : `bash deploy/set-gemini-key.sh --off`.

Continuité (`VisionSplitProvider`) : quota atteint (429), panne (5xx) ou délai dépassé sur `gemini-flash-latest` → le modèle
est mis de côté une minute et `gemini-flash-lite-latest` prend le relais (quota gratuit distinct, même clé,
`OPENAI_VISION_FALLBACK_MODEL`) ; les deux indisponibles → modèle local (lent, mais Studio ne s'arrête pas).
Ordres de grandeur des quotas gratuits (mi-2025, à vérifier dans AI Studio › quotas, Google les change) : Flash ≈ 10
requêtes/min et 250/jour, Flash-Lite ≈ 15/min et 1 000/jour. Une annonce Studio fait 3 à 5 requêtes avec photos.
Plusieurs comptes gratuits pour additionner les quotas : non (interdit par les conditions de l'API Gemini, risque de
blocage de tous les comptes). Pour plus de volume : un compte de paiement Google (avec accord) ou une carte graphique.

À savoir : dans l'offre gratuite, Google peut utiliser les photos envoyées pour améliorer ses services (mentionné dans la
politique de confidentialité) ; quotas gratuits limités par minute et par jour (au-delà : erreur, jamais de facturation
sans compte de paiement).

## 7. Clés Gemini sur Netlify (sans accès au PC) — mode en service

`deploy/ai-models.env` contient `AI_VISION_PROVIDER=relay` : les requêtes avec photos partent à la fonction Netlify
`/fn/vision` (`netlify/functions/vision.mts`), qui appelle Gemini avec les clés réglées sur Netlify :
`GEMINI_API_KEY`, puis `GEMINI_API_KEY_2`, `GEMINI_API_KEY_3`… (ou `GEMINI_API_KEYS` séparées par des virgules),
portée « Functions », sans préfixe `VITE_`. Clés essayées dans l'ordre (refusée, quota, panne → suivante).

Sécurité : chaque requête de la machine porte un ticket à usage unique (Redis, 2 min) que la fonction fait vérifier
par l'API (`POST /api/ai-relay/verify`) ; seuls les modèles `gemini-…` passent ; la fonction ne renvoie jamais une clé
(GET : nombre de clés seulement). Sans clé sur Netlify : 503, la machine passe au modèle local.
