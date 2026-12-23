import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { botPageCheck, botPageOf, pageSkeleton, type AutoEnv } from "../src/content/auto";

/** « Vérifier cette page » (popup) : ce que le bot trouve sur la page ouverte par le vendeur, sans rien toucher. */
const conversationFixture = readFileSync(new URL("../../../packages/connectors/src/vinted/fixtures/conversation-page.v1.html", import.meta.url), "utf8");

function env(url: string, html: string): AutoEnv {
  const win = new Window({ url });
  // Jamais de réseau en test : le vrai site n'est pas contacté.
  (win as unknown as { fetch: unknown }).fetch = async () => { throw new Error("hors ligne"); };
  win.document.write(html);
  return { doc: win.document as unknown as Document, url: () => win.location.href, wait: async () => {}, now: () => 0 };
}

describe("vérification de page par le vendeur", () => {
  it("reconnaît le type de page", () => {
    expect(botPageOf("https://www.vinted.fr/inbox")).toBe("inbox");
    expect(botPageOf("https://www.vinted.fr/inbox/12345")).toBe("conversation");
    expect(botPageOf("https://www.vinted.fr/items/123456-veste-bleue/edit")).toBe("edit");
    expect(botPageOf("https://www.vinted.fr/items/123456/edit")).toBe("edit");
    expect(botPageOf("https://www.vinted.fr/items/123456")).toBe("other");
    expect(botPageOf("pas une adresse")).toBe("other");
  });

  it("page de modification : champ du prix et bouton Enregistrer trouvés, sans rien modifier", () => {
    const html = `<html><body><form><input data-testid="price-input--input" name="price" value="25,00" /><button type="submit" data-testid="upload-form-save-button">Enregistrer</button></form></body></html>`;
    const e = env("https://www.vinted.fr/items/123456/edit", html);
    const r = botPageCheck(e);
    expect(r.page).toBe("edit");
    expect(r.checks.find((c) => c.label === "Champ du prix trouvé")?.ok).toBe(true);
    expect(r.checks.find((c) => c.label === "Bouton « Enregistrer » trouvé")?.ok).toBe(true);
    expect((e.doc.querySelector("input") as HTMLInputElement).value).toBe("25,00");
  });

  it("élément absent : signalé « NON » ; conversation de démonstration lue", () => {
    const r = botPageCheck(env("https://www.vinted.fr/items/123456/edit", "<html><body><p>Rien</p></body></html>"));
    expect(r.checks.filter((c) => !c.ok).map((c) => c.label)).toEqual(expect.arrayContaining(["Champ du prix trouvé", "Bouton « Enregistrer » trouvé"]));
    const conv = botPageCheck(env("https://www.vinted.fr/inbox/12345", conversationFixture));
    expect(conv.page).toBe("conversation");
    expect(conv.checks.some((c) => c.label.startsWith("Conversation lue"))).toBe(true);
  });

  it("squelette anonyme : ni texte des messages, ni valeur saisie ; longs nombres masqués", () => {
    const html = `<html><body><p data-testid="message-99887766-body">Mon adresse est 12 rue X</p><form><input name="price" value="42,00" /><textarea data-testid="composer">brouillon secret</textarea><button aria-label="Envoyer">Envoyer</button></form></body></html>`;
    const sk = pageSkeleton(env("https://www.vinted.fr/inbox/1", html).doc).join("\n");
    expect(sk).toContain('data-testid="message-#-body"');
    expect(sk).toContain('texte="Envoyer"');
    expect(sk).not.toMatch(/adresse|42,00|brouillon secret|99887766/);
  });
});
