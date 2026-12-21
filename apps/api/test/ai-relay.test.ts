import Fastify from "fastify";
import { describe, expect, it } from "vitest";
import { aiRelayRoutes, aiRelayTickets } from "../src/ai-relay";

const REDIS = process.env.TEST_REDIS_URL ?? process.env.REDIS_URL ?? "redis://127.0.0.1:6379";

describe("relais des photos : tickets à usage unique vérifiés par la fonction Netlify", () => {
  it("un ticket créé est accepté une seule fois ; un ticket inconnu ou mal formé est refusé", async () => {
    const tickets = aiRelayTickets(REDIS)!;
    const app = Fastify();
    aiRelayRoutes(app, tickets.consume);
    const t = await tickets.issue();
    const verify = (ticket: unknown) => app.inject({ method: "POST", url: "/api/ai-relay/verify", payload: { ticket } });
    expect((await verify(t)).statusCode).toBe(200);
    expect((await verify(t)).statusCode).toBe(403);
    expect((await verify("x".repeat(43))).statusCode).toBe(403);
    expect((await verify("court")).statusCode).toBe(403);
    await app.close();
  });

  it("sans Redis : aucun ticket, la vérification refuse tout", async () => {
    expect(aiRelayTickets(undefined)).toBeNull();
    const app = Fastify();
    aiRelayRoutes(app, null);
    expect((await app.inject({ method: "POST", url: "/api/ai-relay/verify", payload: { ticket: "x".repeat(43) } })).statusCode).toBe(403);
    await app.close();
  });
});
