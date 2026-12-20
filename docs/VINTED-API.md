# API web de Vinted utilisée par l'extension

Relevé du 20 décembre 2026. Ce sont les adresses que le site Vinted appelle lui-même. Toutes sont relatives à
`https://www.vinted.fr`, ou au domaine Vinted ouvert (`.be`, `.com`…).

Règles pour Selio :
- Appels faits **depuis l'onglet Vinted ouvert**, avec la session de la personne (`credentials: "include"`).
- Aucun cookie lu, copié ni envoyé à Selio. Aucun mot de passe.
- Lecture d'abord. Une écriture (prix, publication, message) uniquement sur une action demandée par la personne
  ou par l'automatisation qu'elle a activée.
- Une pause entre deux pages (1 à 2 s). On s'arrête au premier refus : 401, 403, 429, ou une page de vérification.
- Vinted change ces adresses sans prévenir. Chaque lecteur garde un repli sur la page (DOM) et signale une réponse
  qui ne lui ressemble pas (diagnostic).

## Compte

| Usage | Méthode | Adresse |
|---|---|---|
| Membre connecté (id, pseudo) | GET | `/api/v2/users/current` |

## Dressing

| Usage | Méthode | Adresse |
|---|---|---|
| Annonces du dressing, par pages | GET | `/api/v2/wardrobe/{memberId}/items?page={n}&per_page=96&order=relevance` |
| Fiche d'une annonce | GET | `/api/v2/items/{id}` |
| Masquer / afficher | PUT | `/api/v2/items/{id}/is_hidden` |

Réponse du dressing :
- `items[]` : `id`, `title`, `price` (nombre, texte ou `{ amount }`), `url`, `photos[].url` et `photos[].full_size_url`,
  `is_closed`, `is_draft`, `is_hidden` ;
- `pagination` : `total_pages`, `total_entries`.

## Publication

| Usage | Méthode | Adresse |
|---|---|---|
| Créer / modifier une annonce | POST / PUT | `/api/v2/item_upload/items`, `/api/v2/item_upload/items/{id}` |
| Brouillons | POST / PUT | `/api/v2/item_upload/drafts`, `/api/v2/item_upload/drafts/{id}` |
| Attributs suggérés (catégorie, marque…) | POST | `/api/v2/item_upload/suggestions/attributes` |

## Ventes, expéditions, bordereaux

| Usage | Méthode | Adresse |
|---|---|---|
| Ventes | GET | `/api/v2/my_orders?type=sold&status={in_progress\|completed\|canceled}&per_page=20&page={n}` |
| Une transaction (contient `transaction.shipment.id`) | GET | `/api/v2/transactions/{transactionId}` |
| Lien du bordereau (PDF) | GET | `/api/v2/shipments/{shipmentId}/label_url`, réponse `{ label_url }` en https |
| Commander l'étiquette (choix du dépôt) | PUT | `/api/v2/transactions/{transactionId}/shipment/order` |

## Messagerie et favoris

| Usage | Méthode | Adresse |
|---|---|---|
| Liste des conversations | GET | `/api/v2/inbox` |
| Une conversation | GET | `/api/v2/conversations/{id}` |
| Notifications (dont « a ajouté à ses favoris ») | GET | `/inbox-notifications/v1/notifications?page={n}&per_page=100&mark_as_read=false` |
| Favoris d'un membre (page « Articles favoris ») | GET | `/api/v2/users/{memberId}/items/favourites` |

Formats :
- liste : `conversations[]` avec `id`, `unread` ou `is_unread_by_current_user`, `opposite_user.login` ou
  `opposite_users[].data.login`, `updated_at` ; pagination `next_cursor` / `has_next` ;
- conversation : `conversation.messages[]` avec `entity_type` (`message`, `offer_request_message`, `offer_message`…),
  `entity.body`, `entity.user_id`, `entity.price`, `created_at_ts` ; `opposite_user`, `transaction.item_id` ;
- notification de favori : `entry_type` 20, `link` (contient `user_id=`), `subject_id` (l'annonce), `body` (commence
  par le pseudo), `updated_at`.

## Utilisé aujourd'hui par Selio

- Dressing complet et sauvegarde automatique : `apps/extension/src/content/wardrobe-sync.ts`.
- Bordereaux : `apps/extension/src/content/labels.ts`.
- Messagerie et conversations (automatisation complète) : `vintedJson` dans `apps/extension/src/content/auto.ts`,
  lecteurs `parseInboxApiPayload` / `parseConversationApiPayload` ; repli sur la page affichée.
- Favoris : `parseFavoriteNotificationsApi` (`packages/connectors`), panneau Selio sur l'accueil, les notifications
  et la messagerie ; repli sur les notifications affichées.
