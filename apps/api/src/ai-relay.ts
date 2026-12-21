import { randomBytes } from "node:crypto";
import IORedis from "ioredis";
import type { FastifyInstance } from "fastify";

/**
 * Tickets du relais des photos (AI_VISION_PROVIDER=relay, fonction Netlify /fn/vision) : la machine en range un
 * dans Redis à chaque requête avec photos, la fonction Netlify le fait vérifier ici avant d'utiliser les clés
 * Gemini gardées sur Netlify. Usage unique, 2 minutes. Le même préfixe sert à l'API et au worker.
 */
export const AI_RELAY_PREFIX = "selio:ai-relay:";
export const AI_RELAY_TTL_SECONDS = 120;

export function aiRelayTickets(redisUrl: string | undefined): { issue: () => Promise<string>; consume: (ticket: string) => Promise<boolean> } | null {
  if (!redisUrl) return null;
  let redis: IORedis | null = null;
  const client = () => (redis ??= new IORedis(redisUrl, { maxRetriesPerRequest: 2, lazyConnect: false }));
  return {
    async issue() {
      const ticket = randomBytes(32).toString("base64url");
      await client().set(`${AI_RELAY_PREFIX}${ticket}`, "1", "EX", AI_RELAY_TTL_SECONDS);
      return ticket;
    },
    async consume(ticket) {
      if (!/^[A-Za-z0-9_-]{20,100}$/.test(ticket)) return false;
      return (await client().del(`${AI_RELAY_PREFIX}${ticket}`)) === 1;
    },
  };
}

/** Vérification d'un ticket par la fonction Netlify : 200 si valide (et consommé), 403 sinon. Sans session. */
export function aiRelayRoutes(app: FastifyInstance, consume: ((ticket: string) => Promise<boolean>) | null): void {
  app.post("/api/ai-relay/verify", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req, reply) => {
    const ticket = String(((req.body ?? {}) as { ticket?: unknown }).ticket ?? "");
    const ok = consume ? await consume(ticket).catch(() => false) : false;
    reply.header("cache-control", "no-store");
    if (!ok) return reply.status(403).send({ ok: false });
    return { ok: true };
  });
}
