import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseCurrentMember } from "./v1-tools";

const docOf = (html: string) => {
  const w = new Window({ url: "https://www.vinted.fr/" });
  w.document.write(html);
  return w.document as unknown as Parameters<typeof parseCurrentMember>[0];
};

describe("membre connecté : données de rendu en ligne et en-tête (pages réelles de Vinted, forme Next.js)", () => {
  it("lit current_user dans un flux self.__next_f échappé", () => {
    const d = docOf(`<html><body><script>self.__next_f.push([1,"{\\"current_user\\":{\\"id\\":987654,\\"login\\":\\"ma_boutique\\",\\"email\\":\\"x\\"}}"])</script></body></html>`);
    expect(parseCurrentMember(d)).toMatchObject({ state: "logged_in", memberId: "987654", handle: "ma_boutique" });
  });
  it("ignore un « user » sans indice de session (vendeur d'une annonce)", () => {
    const d = docOf(`<html><body><script>self.__next_f.push([1,"{\\"user\\":{\\"id\\":111,\\"login\\":\\"vendeur\\"}}"])</script></body></html>`);
    expect(parseCurrentMember(d).state).toBe("unknown");
  });
  it("un seul profil membre dans l'en-tête : c'est le compte connecté", () => {
    const d = docOf(`<html><body><header><a href="/member/555-moi_meme"><img alt=""></a><a href="/member/signup">x</a></header><main><a href="/member/222-autre">vendeur</a></main></body></html>`);
    expect(parseCurrentMember(d)).toMatchObject({ state: "logged_in", memberId: "555", handle: "moi_meme" });
  });
});
