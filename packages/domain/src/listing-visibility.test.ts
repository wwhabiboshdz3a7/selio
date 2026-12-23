import { describe, expect, it } from "vitest";
import { listingVisibility, otherBrands, relevantHashtags } from "./listing-visibility";

const base = { title: "Pull torsadé Ralph Lauren bleu marine taille M", description: "Pull torsadé en maille de coton, coloris bleu marine, coupe droite, col rond. Très bon état, aucun trou ni bouloche visible, étiquette présente. Mesures à plat : longueur 70 cm. Envoi soigné sous 48 h.", brand: "Ralph Lauren", size: "M", colors: ["Bleu marine"], material: "Coton", hashtags: ["#ralphlauren"], photoCount: 5 };

describe("visibilité d'une annonce, d'après l'aide de Vinted", () => {
  it("annonce complète : rien à corriger", () => {
    const v = listingVisibility(base);
    expect(v.checks.filter((c) => !c.ok)).toEqual([]);
    expect(v.done).toBe(v.total);
  });
  it("titre vague, champs vides, une seule photo : conseils précis, rien de bloquant", () => {
    const v = listingVisibility({ ...base, title: "Très joli pull", description: "À vendre.", size: null, material: null, photoCount: 1 });
    expect(v.checks.filter((c) => !c.ok).map((c) => c.id)).toEqual(["title_brand", "title_color", "title_words", "title_length", "fields", "details", "measures", "photos"]);
    expect(v.blocking).toEqual([]);
  });
  it("autre marque ou trop de hashtags : signalé comme motif de masquage", () => {
    const v = listingVisibility({ ...base, description: `${base.description} Style Carhartt.`, hashtags: ["#a", "#b", "#c", "#d"] });
    expect(v.blocking.map((c) => c.id)).toEqual(["other_brands", "hashtags"]);
    expect(otherBrands("Un esprit vintage, only size", "Zara")).toEqual([]);
  });
  it("hashtags : liés à l'article, sans doublon, trois au plus", () => {
    expect(relevantHashtags(["#RalphLauren", "ralphlauren", "#nike", "#pull", "#bleumarine", "#coton", "#mode"], base)).toEqual(["#RalphLauren", "#pull", "#bleumarine"]);
  });
});
