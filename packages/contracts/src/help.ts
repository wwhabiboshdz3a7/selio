import { z } from "zod";

/** Question posée à l'assistant d'aide (texte libre, donnée non fiable). */
export const helpAskInput = z.object({
  question: z.string().trim().min(3, "Posez une question d'au moins trois caractères.").max(500, "Question trop longue (500 caractères au plus)."),
});
export type HelpAskInput = z.infer<typeof helpAskInput>;

/** Une question de la FAQ citée comme source d'une réponse. */
export const helpSource = z.object({
  id: z.string().max(80),
  question: z.string().max(300),
  categoryId: z.string().max(40),
  categoryTitle: z.string().max(120),
});
export type HelpSource = z.infer<typeof helpSource>;

/**
 * Réponse de l'assistant d'aide.
 * - source « ai » : rédigée par l'IA à partir des passages de la FAQ retenus (mode connecté) ;
 * - source « faq » : tirée directement de la FAQ par la recherche locale (vitrine, démonstration,
 *   ou repli quand l'IA est indisponible, désactivée ou que sa sortie est écartée).
 */
export const helpAnswer = z.object({
  question: z.string(),
  answer: z.string(),
  /** Au moins un passage de la FAQ correspond à la question. */
  found: z.boolean(),
  source: z.enum(["ai", "faq"]),
  sources: z.array(helpSource).max(5),
  /** Démonstration : aucune IA réelle, la réponse est tirée de la FAQ. */
  simulated: z.boolean(),
  provider: z.string().nullable(),
  model: z.string().nullable(),
  /** Pourquoi l'IA n'a pas rédigé la réponse (null si elle l'a fait). */
  fallbackReason: z.string().nullable(),
});
export type HelpAnswer = z.infer<typeof helpAnswer>;

/** Recherche sur internet (assistant) : question de recherche, réponse sourcée, recherches restantes aujourd'hui. */
export const webSearchInput = z.object({
  question: z.string().trim().min(5, "Posez une question d'au moins cinq caractères.").max(400, "Question trop longue (400 caractères au plus)."),
});
export const webSearchAnswer = z.object({
  answer: z.string(),
  sources: z.array(z.object({ title: z.string(), url: z.string() })).max(8),
  remaining: z.number().int().min(0),
  limit: z.number().int().min(0),
  simulated: z.boolean(),
});
export type WebSearchAnswer = z.infer<typeof webSearchAnswer>;

/**
 * « Parler à un conseiller » (assistant) : message transmis à l'équipe Selio, qui répond par email à l'adresse
 * du compte. `page` : l'écran d'où la demande part (aide au diagnostic), jamais affiché au client.
 */
export const advisorRequestInput = z.object({
  message: z.string().trim().min(5, "Écrivez votre demande en quelques mots (5 caractères au moins).").max(2000, "Message trop long (2 000 caractères au plus)."),
  page: z.string().trim().max(200).optional(),
});
export type AdvisorRequestInput = z.infer<typeof advisorRequestInput>;

/** Résultat côté client : la demande est toujours enregistrée ; `notified` dit si un email est parti vers l'équipe. */
export const advisorRequestResult = z.object({
  id: z.string(),
  createdAt: z.string(),
  notified: z.boolean(),
});
export type AdvisorRequestResult = z.infer<typeof advisorRequestResult>;

/** Une demande, vue par Selio Admin. */
export const advisorRequest = z.object({
  id: z.string(),
  orgId: z.string().nullable(),
  orgName: z.string().nullable(),
  userName: z.string().nullable(),
  userEmail: z.string().nullable(),
  message: z.string(),
  page: z.string().nullable(),
  notified: z.boolean(),
  createdAt: z.string(),
  handledAt: z.string().nullable(),
});
export type AdvisorRequest = z.infer<typeof advisorRequest>;
