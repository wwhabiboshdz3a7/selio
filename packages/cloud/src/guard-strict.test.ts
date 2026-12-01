import { describe, expect, it } from "vitest";
import { detectBlock } from "./guard";

/**
 * Mode strict (pages lues dans le navigateur du vendeur) : une page Vinted normale ne met jamais
 * l'automatisation en pause, même si une conversation, une notification ou un script contient un mot
 * comme « bloquée », « captcha » ou « avertissement » ; une vraie page de vérification ou de blocage, si.
 */
const page = (body: string, head = "<title>Messages | Vinted</title>") => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
const URL_INBOX = "https://www.vinted.fr/inbox/123";

describe("détection des signaux de Vinted : mode strict", () => {
  it("messages et notifications (aria-live, role=status/alert, h2/h3) : aucun signal", () => {
    const html = page(`
      <link rel="preconnect" href="https://geo.captcha-delivery.com">
      <h2>Avertissement de livraison</h2>
      <div aria-live="polite"><p>Bonjour, j'ai été bloquée à la poste, vous avez été bloqué aussi ?</p></div>
      <div role="status">Accès refusé au point relais, je repasse demain</div>
      <div role="alert">Trop de demandes pour cet article !</div>
      <div class="msg">Je ne suis pas un robot haha, c'est encore dispo ?</div>
      <textarea name="message"></textarea>`);
    expect(detectBlock(html, URL_INBOX, { strict: true })).toBeNull();
    // Sans le mode strict (pages du Cloud), ces zones sont lues : c'est le comportement d'origine.
    expect(detectBlock(html, URL_INBOX)).not.toBeNull();
  });

  it("une vraie vérification ou un vrai blocage reste reconnu", () => {
    expect(detectBlock(page(`<iframe src="https://geo.captcha-delivery.com/captcha/?initialCid=x"></iframe>`), URL_INBOX, { strict: true })?.code).toBe("captcha");
    expect(detectBlock(page("<h1>Accès refusé</h1>", "<title>Vinted</title>"), URL_INBOX, { strict: true })?.code).toBe("blocked");
    expect(detectBlock(page(`<div role="dialog" aria-modal="true"><p>Votre compte a été suspendu</p></div>`), URL_INBOX, { strict: true })?.code).toBe("blocked");
    expect(detectBlock(page("", "<title>Just a moment...</title>"), URL_INBOX, { strict: true })?.code).toBe("captcha");
    expect(detectBlock(page(""), "https://geo.captcha-delivery.com/captcha/", { strict: true })?.code).toBe("captcha");
  });
});
