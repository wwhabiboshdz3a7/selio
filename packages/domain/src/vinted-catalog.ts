/** Sans accent ni majuscule, espaces réduits. */
const foldText = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\s+/g, " ").toLowerCase();

/**
 * Marques courantes sur Vinted (France), pour les suggestions pendant la saisie d'une recherche : « Z » propose
 * les marques en Z, « ZA » celles en ZA, et ainsi de suite. Liste indicative, sans identifiant Vinted : une marque
 * absente reste saisissable telle quelle.
 */
export const VINTED_BRANDS: readonly string[] = [
  "Abercrombie & Fitch", "Acne Studios", "Adidas", "Aeronautica Militare", "Aigle", "Airness", "Alexander McQueen", "Alpha Industries", "American Eagle", "American Vintage", "AMI Paris", "APC", "Arc'teryx", "Armani", "Armani Exchange", "Asics", "Aubade", "Avirex",
  "Balenciaga", "Balmain", "Barbour", "Bash", "Ba&sh", "Benetton", "Bershka", "Billabong", "Birkenstock", "Bonpoint", "Bonobo", "Boohoo", "Boss", "Bottega Veneta", "Brandy Melville", "Bréal", "Burberry", "Burton",
  "Calvin Klein", "Camaïeu", "Camper", "Canada Goose", "Carhartt", "Carhartt WIP", "Caroll", "Cartier", "Catimini", "Celine", "Celio", "Champion", "Chanel", "Chloé", "Christian Louboutin", "Cimarron", "Claudie Pierlot", "Clarks", "Columbia", "Comptoir des Cotonniers", "Converse", "COS", "Courrèges", "C.P. Company", "Cyrillus",
  "Decathlon", "Desigual", "Diesel", "Dior", "DKNY", "Dolce & Gabbana", "DPAM", "Dr. Martens", "Dsquared2",
  "Eastpak", "Ellesse", "Emporio Armani", "Esprit", "Etam", "Evisu",
  "Fendi", "Fila", "Fjällräven", "Fred Perry", "Free People", "Fusalp",
  "G-Star Raw", "Gant", "Gap", "Gémo", "Givenchy", "Gucci", "Guess",
  "H&M", "Hackett", "Helly Hansen", "Hermès", "Hilfiger Denim", "Hollister", "Hugo Boss", "Hummel",
  "Ikks", "Isabel Marant", "Ixo",
  "Jacadi", "Jack & Jones", "Jacquemus", "JB Martin", "Jennyfer", "Jordan", "Jott", "Jules", "Juicy Couture",
  "Kaporal", "Karl Lagerfeld", "Kenzo", "Kiabi", "Kickers", "K-Way",
  "Lacoste", "Le Coq Sportif", "Le Slip Français", "Lee", "Lee Cooper", "Lego", "Levi's", "Liu Jo", "Loewe", "Longchamp", "Louis Vuitton", "Lululemon",
  "Maje", "Mango", "Marc Jacobs", "Massimo Dutti", "Max Mara", "Michael Kors", "Miu Miu", "Moncler", "Monki", "Monoprix", "Moschino", "Mulberry", "Muji",
  "Napapijri", "New Balance", "New Look", "New Era", "Nike", "Noisy May", "Nudie Jeans",
  "Oakley", "Off-White", "Okaïdi", "Only", "Orchestra", "Oysho",
  "Palace", "Palm Angels", "Patagonia", "Paul & Joe", "Paul Smith", "Pepe Jeans", "Petit Bateau", "Philipp Plein", "Pimkie", "Polo Ralph Lauren", "Prada", "Primark", "Promod", "Puma", "Pull & Bear",
  "Quiksilver",
  "Ralph Lauren", "Ray-Ban", "Reebok", "Repetto", "Replay", "Rip Curl", "Roxy",
  "Saint Laurent", "Salomon", "Sandro", "Schott", "Sergent Major", "Shein", "Skechers", "Sézane", "Sonia Rykiel", "Stone Island", "Stradivarius", "Stüssy", "Superdry", "Supreme", "Swatch",
  "Tape à l'œil", "Ted Baker", "Teddy Smith", "The Kooples", "The North Face", "Timberland", "Tommy Hilfiger", "Tommy Jeans", "Topshop", "Tory Burch", "Tous", "Trussardi",
  "UGG", "Umbro", "Under Armour", "Uniqlo", "Urban Outfitters",
  "Valentino", "Vans", "Veja", "Vero Moda", "Versace", "Vertbaudet", "Vivienne Westwood",
  "Weekday", "Wrangler",
  "Yves Saint Laurent",
  "Zadig & Voltaire", "Zara",
];

/**
 * Suggestions de marques : d'abord celles qui COMMENCENT par la saisie (ordre alphabétique), puis, dès 3 lettres,
 * celles qui la contiennent ailleurs. Comparaison sans accent ni majuscule. Saisie vide : rien.
 */
export function suggestBrands(input: string, limit = 8, exclude: readonly string[] = []): string[] {
  const q = foldText(input).trim();
  if (!q) return [];
  const taken = new Set(exclude.map((b) => foldText(b)));
  const pool = VINTED_BRANDS.filter((b) => !taken.has(foldText(b)));
  const starts = pool.filter((b) => foldText(b).startsWith(q));
  // « Contient » seulement à partir de 3 lettres : « Z » ne propose que les marques en Z, comme sur Vinted.
  const contains = q.length >= 3 ? pool.filter((b) => !foldText(b).startsWith(q) && foldText(b).includes(q)) : [];
  return [...starts, ...contains].slice(0, Math.max(0, limit));
}

/**
 * Sous-catégories par grande catégorie, comme dans le menu de Vinted. La sous-catégorie choisie est ajoutée aux
 * mots cherchés sur Vinted (« jogging »), une par recherche (Vinted exige tous les mots d'une recherche).
 */
export const CATEGORY_TREE: Record<string, readonly { label: string; word: string }[]> = {
  women: [
    { label: "Robes", word: "robe" }, { label: "Tops et t-shirts", word: "top" }, { label: "Pulls et gilets", word: "pull" }, { label: "Sweats", word: "sweat" },
    { label: "Jeans", word: "jean" }, { label: "Pantalons", word: "pantalon" }, { label: "Jupes", word: "jupe" }, { label: "Shorts", word: "short" },
    { label: "Vestes", word: "veste" }, { label: "Manteaux", word: "manteau" }, { label: "Chemises et blouses", word: "chemise" }, { label: "Joggings", word: "jogging" },
    { label: "Combinaisons", word: "combinaison" }, { label: "Lingerie", word: "lingerie" }, { label: "Maillots de bain", word: "maillot" }, { label: "Tenues de sport", word: "legging" },
  ],
  men: [
    { label: "T-shirts", word: "t-shirt" }, { label: "Polos", word: "polo" }, { label: "Chemises", word: "chemise" }, { label: "Pulls et gilets", word: "pull" },
    { label: "Sweats et hoodies", word: "sweat" }, { label: "Joggings", word: "jogging" }, { label: "Survêtements", word: "survêtement" }, { label: "Jeans", word: "jean" },
    { label: "Pantalons", word: "pantalon" }, { label: "Shorts", word: "short" }, { label: "Vestes", word: "veste" }, { label: "Manteaux et doudounes", word: "doudoune" },
    { label: "Costumes", word: "costume" }, { label: "Sous-vêtements", word: "boxer" }, { label: "Maillots de foot", word: "maillot" }, { label: "Maillots de bain", word: "short de bain" },
  ],
  kids: [
    { label: "Bébé (0-24 mois)", word: "bébé" }, { label: "Bodies et pyjamas", word: "pyjama" }, { label: "T-shirts", word: "t-shirt" }, { label: "Pulls et sweats", word: "pull" },
    { label: "Pantalons et jeans", word: "pantalon" }, { label: "Robes", word: "robe" }, { label: "Manteaux", word: "manteau" }, { label: "Ensembles", word: "ensemble" },
  ],
  shoes: [
    { label: "Baskets", word: "baskets" }, { label: "Bottes", word: "bottes" }, { label: "Bottines", word: "bottines" }, { label: "Sandales", word: "sandales" },
    { label: "Escarpins", word: "escarpins" }, { label: "Mocassins", word: "mocassins" }, { label: "Chaussures de sport", word: "running" }, { label: "Claquettes", word: "claquettes" },
  ],
  bags: [
    { label: "Sacs à main", word: "sac à main" }, { label: "Sacs bandoulière", word: "bandoulière" }, { label: "Sacs à dos", word: "sac à dos" }, { label: "Pochettes", word: "pochette" },
    { label: "Cabas", word: "cabas" }, { label: "Banane", word: "banane" }, { label: "Portefeuilles", word: "portefeuille" }, { label: "Valises", word: "valise" },
  ],
  accessories: [
    { label: "Montres", word: "montre" }, { label: "Bijoux", word: "bijou" }, { label: "Lunettes de soleil", word: "lunettes" }, { label: "Casquettes", word: "casquette" },
    { label: "Bonnets", word: "bonnet" }, { label: "Écharpes", word: "écharpe" }, { label: "Ceintures", word: "ceinture" }, { label: "Gants", word: "gants" },
  ],
  home: [
    { label: "Décoration", word: "déco" }, { label: "Linge de maison", word: "linge" }, { label: "Cuisine", word: "cuisine" }, { label: "Luminaires", word: "lampe" },
  ],
  electronics: [
    { label: "Consoles", word: "console" }, { label: "Jeux vidéo", word: "jeu" }, { label: "Téléphones", word: "iphone" }, { label: "Casques et écouteurs", word: "écouteurs" },
    { label: "Appareils photo", word: "appareil photo" }, { label: "Ordinateurs et tablettes", word: "ipad" },
  ],
  other: [],
};
