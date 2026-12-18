# Anonymise une page Vinted enregistrée : structure gardée (balises, data-testid, rôles), contenu personnel remplacé.
import sys, re, html
from html.parser import HTMLParser
from collections import Counter
DROP = {"script","style","svg","noscript","template","iframe","link","meta","head","title","picture","source","video"}
VOID = {"img","input","br","hr","meta","link","source","area","base","col","embed","param","track","wbr"}
KEEP_ATTR = {"data-testid","role","aria-label","href","id","name","type","for","placeholder","alt","src","rel","aria-hidden","aria-expanded","aria-checked","aria-selected","aria-disabled","disabled","checked","value","inputmode","itemprop","maxlength","tabindex","data-selio-fixture"}
PRICE = re.compile(r"^\s*\d{1,5}(?:[ \u202f\u00a0]?\d{3})*(?:,\d{2})?\s?€\s*(incl\.?)?\s*$")
class Collect(HTMLParser):
    def __init__(s): super().__init__(convert_charrefs=True); s.t=Counter(); s.skip=0
    def handle_starttag(s,tag,a):
        if tag in DROP and tag not in VOID: s.skip+=1
    def handle_endtag(s,tag):
        if tag in DROP and tag not in VOID and s.skip: s.skip-=1
    def handle_data(s,d):
        if not s.skip and d.strip(): s.t[d.strip()]+=1
def texts(path):
    c=Collect(); c.feed(open(path,encoding="utf8").read()); return set(c.t)
class Anon(HTMLParser):
    def __init__(s, ui, fake):
        super().__init__(convert_charrefs=True); s.out=[]; s.skip=0; s.ui=ui; s.fake=fake; s.ids={}; s.n=0; s.stack=[]
    def fid(s,m):
        v=m.group(0)
        if v not in s.ids: s.ids[v]=str(1000000+len(s.ids)*7919)
        return s.ids[v]
    def txt(s,d,ctx=""):
        t=d.strip()
        if not t: return d
        for k,v in s.fake.items():
            if k in ctx: return v
        if PRICE.match(t) or t in s.ui: return d
        s.n+=1
        return f"Texte {s.n}"
    def uuid(s,v):
        def rep(m):
            k=m.group(0)
            if k not in s.ids: s.ids[k]="aaaaaaaa-bbbb-7ccc-8ddd-eeeeeeee%04x"%(len(s.ids)+1)
            return s.ids[k]
        return re.sub(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", rep, v)
    def url(s,v):
        v=s.uuid(v)
        v=re.sub(r"(/member/)(\d+)(-[^/?#\"]*)?", lambda m: m.group(1)+s.fid(re.match(r"\d+",m.group(2)))+("-pseudo-exemple" if m.group(3) else ""), v)
        v=re.sub(r"(/items/)(\d+)(-[^/?#\"]*)?", lambda m: m.group(1)+s.fid(re.match(r"\d+",m.group(2)))+("-article-exemple" if m.group(3) else ""), v)
        v=re.sub(r"\d{5,}", s.fid, v)
        v=re.sub(r"\?.*$","",v)
        return v
    def ctx(s): return " ".join(x for x in s.stack if x)
    def handle_starttag(s,tag,attrs):
        if s.skip or tag in DROP:
            if tag not in VOID: s.skip+=1
            return
        out=[]
        tid=""
        for k,v in attrs:
            if k not in KEEP_ATTR or v is None:
                if k in ("disabled","checked") : out.append(k)
                continue
            if k in ("data-testid","id"): v=s.uuid(v)
            if k=="data-testid": v=re.sub(r"\d{5,}", s.fid, v); tid=v
            elif k in ("href",): v=s.url(v)
            elif k=="src": v="https://images.example.invalid/photo.jpg" if not v.startswith("http") or "vinted" in v or "images" in v else v
            elif k in ("alt","aria-label","placeholder","value"): v=s.txt(v, s.ctx()+" "+tid) if v.strip() else v
            elif k=="id": v=re.sub(r"\d{5,}", s.fid, v)
            out.append(f'{k}="{html.escape(v, quote=True)}"')
        s.out.append(f"<{tag}{(' '+' '.join(out)) if out else ''}>")
        if tag not in VOID: s.stack.append(tid)
    def handle_startendtag(s,tag,attrs):
        s.handle_starttag(tag,attrs)
        if tag not in VOID and not s.skip: s.handle_endtag(tag)
    def handle_endtag(s,tag):
        if tag in VOID: return
        if s.skip:
            if tag in DROP or True: s.skip-=1
            return
        if s.stack: s.stack.pop()
        s.out.append(f"</{tag}>")
    def handle_data(s,d):
        if s.skip: return
        s.out.append(html.escape(s.txt(d, s.ctx()), quote=False))
src, dst, *uiref = sys.argv[1:]
# Textes d'interface : présents à l'identique dans plusieurs pages de référence (en-tête, menus, libellés).
sets=[texts(p) for p in uiref]
ui=set.intersection(*sets) if len(sets)>1 else set()
# Libellés génériques de Vinted (vérifiés à la main : aucun contenu personnel).
ui|={"Ajoute des photos","Ajouter","Catégorie","Description","Détails de l'article","Photos","Prix","Présentation de ton article","Sauvegarder le brouillon","Titre","Vends ton article","Marque","Couleur","Envoi","État","Taille","Ajouté","Articles similaires","Indiquer comme vendu","Marquer comme réservé","Masquer","Modifier l'annonce","Supprimer","Neuf sans étiquette","Booster","incl.","Messages","Faire une offre","Frais Vinted inclus","Tous","En attente","Annonces","Actifs","Vendus","Vendu","Évaluations","Abonnés","Abonnement","Modifier mon profil","Booste tes articles","Informations vérifiées :","À propos :","Email","Google","Connecté(e)"}
FAKE={"profile-username":"pseudo-exemple","--title":"Robe d'été en lin","item-title":"Robe d'été en lin","description":"Description fictive de l'article.","inbox-list-item":"Message fictif"}
# Valeurs de l'annonce : on garde les libellés génériques (taille, état) qui sont dans les listes fixes de Vinted.
a=Anon(ui, FAKE); a.feed(open(src,encoding="utf8").read())
body="".join(a.out)
body=re.sub(r"\n\s*\n+","\n",body)
open(dst,"w",encoding="utf8").write("<!doctype html>\n<!-- Page Vinted anonymisée : structure réelle, contenu fictif. -->\n"+body)
print(dst, len(body))
