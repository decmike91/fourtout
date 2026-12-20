#!/usr/bin/env python3
"""Construit l'aide Windows (.chm) à partir des pages de ce dossier.

  pages/*.html   fragments de page : 1re ligne <!-- titre: … | mots: a, b, c -->
  sommaire.json  arborescence [{ "titre", "page", "enfants": [...] }]
  style.css      feuille de style commune ; images/ captures d'écran
  projet.json    { "nom", "fichier", "titre", "accueil", "version" }

  python3 build_chm.py           → html/ (site lisible dans un navigateur) puis <fichier>.chm avec chmcmd (Free Pascal)
Sous Windows, hhc.exe (HTML Help Workshop) compile aussi html/aide.hhp.
"""
import html, json, os, re, shutil, subprocess, sys

ICI = os.path.dirname(os.path.abspath(__file__))
P = json.load(open(os.path.join(ICI, 'projet.json'), encoding='utf-8'))
SOMMAIRE = json.load(open(os.path.join(ICI, 'sommaire.json'), encoding='utf-8'))
SORTIE = os.path.join(ICI, 'html')

ENTETE = '''<!DOCTYPE html>
<html lang="fr"><head>
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<title>{titre} — {nom}</title>
<link rel="stylesheet" href="style.css">
</head><body>
<div class="bandeau"><span class="appli">{nom} {version}</span><span class="fil">{fil}</span></div>
<div class="page">
<h1>{titre}</h1>
'''
PIED = '''
<div class="nav">{prec}{suiv}</div>
</div>
<div class="pied">{nom} {version} — aide intégrée. Projet indépendant ; voir aussi le dépôt GitHub decmike91.</div>
</body></html>
'''


def lire_page(nom):
    t = open(os.path.join(ICI, 'pages', nom), encoding='utf-8').read()
    m = re.match(r'\s*<!--\s*titre:\s*(.*?)\s*(?:\|\s*mots:\s*(.*?))?\s*-->', t, re.S)
    if not m:
        sys.exit(f'{nom} : 1re ligne <!-- titre: … --> manquante')
    mots = [x.strip() for x in (m.group(2) or '').split(',') if x.strip()]
    return m.group(1), mots, t[m.end():]


def aplatir(noeuds, parents=()):
    for n in noeuds:
        yield n, parents
        yield from aplatir(n.get('enfants', []), parents + (n,))


def ancre(texte):
    s = re.sub(r'<[^>]+>', '', texte).lower()
    s = s.translate(str.maketrans('àâäéèêëîïôöùûüç’\' ', 'aaaeeeeiioouuuc---'))
    return re.sub(r'[^a-z0-9-]+', '', s)[:60] or 'section'


def ent(t):
    """Texte pour le sommaire et l'index : ASCII + entités (le .hhc est lu en Windows-1252)."""
    return ''.join(c if ord(c) < 128 else f'&#{ord(c)};' for c in html.escape(t, quote=True))


def main():
    if os.path.isdir(SORTIE):
        shutil.rmtree(SORTIE)
    os.makedirs(SORTIE)
    shutil.copy(os.path.join(ICI, 'style.css'), SORTIE)
    if os.path.isdir(os.path.join(ICI, 'images')):
        shutil.copytree(os.path.join(ICI, 'images'), os.path.join(SORTIE, 'images'))
    ordre = [(n, par) for n, par in aplatir(SOMMAIRE) if n.get('page')]
    pages = [n['page'] for n, _ in ordre]
    manquantes = sorted(set(os.listdir(os.path.join(ICI, 'pages'))) - set(pages))
    if manquantes:
        sys.exit('pages absentes du sommaire : ' + ', '.join(manquantes))
    titres = {}
    index = []   # (mot, page#ancre)
    for n, _ in ordre:
        titres[n['page']] = lire_page(n['page'])[0]
    for i, (n, par) in enumerate(ordre):
        titre, mots, corps = lire_page(n['page'])
        # ancres sur les intertitres, liens internes vérifiés
        def h(m):
            niv, attrs, txt = m.group(1), m.group(2) or '', m.group(3)
            if 'id=' not in attrs:
                attrs += f' id="{ancre(txt)}"'
            index.append((re.sub(r'<[^>]+>', '', txt), f"{n['page']}#{re.search(r'id=\"([^\"]+)\"', attrs).group(1)}"))
            return f'<h{niv}{attrs}>{txt}</h{niv}>'
        corps = re.sub(r'<h([23])([^>]*)>(.*?)</h\1>', h, corps, flags=re.S)
        for lien in re.findall(r'href="([^"#:]+\.html)', corps):
            if lien not in pages:
                sys.exit(f'{n["page"]} : lien vers {lien} introuvable')
        for img in re.findall(r'src="([^"]+)"', corps):
            if not os.path.exists(os.path.join(ICI, img)):
                sys.exit(f'{n["page"]} : image {img} introuvable')
        index.append((titre, n['page']))
        index += [(m, n['page']) for m in mots]
        fil = ' › '.join([p['titre'] for p in par] + [titre])
        prec = f'<a class="prec" href="{pages[i-1]}">‹ {html.escape(titres[pages[i-1]])}</a>' if i else ''
        suiv = f'<a class="suiv" href="{pages[i+1]}">{html.escape(titres[pages[i+1]])} ›</a>' if i + 1 < len(pages) else ''
        with open(os.path.join(SORTIE, n['page']), 'w', encoding='utf-8') as f:
            f.write(ENTETE.format(titre=html.escape(titre), nom=P['nom'], version=P['version'], fil=html.escape(fil)))
            f.write(corps)
            f.write(PIED.format(prec=prec, suiv=suiv, nom=P['nom'], version=P['version']))

    # sommaire (.hhc)
    def ul(noeuds):
        out = ['<UL>']
        for nd in noeuds:
            out.append('<LI><OBJECT type="text/sitemap">')
            out.append(f'<param name="Name" value="{ent(nd["titre"])}">')
            if nd.get('page'):
                out.append(f'<param name="Local" value="{nd["page"]}">')
            out.append('</OBJECT>')
            if nd.get('enfants'):
                out += ul(nd['enfants'])
        out.append('</UL>')
        return out
    open(os.path.join(SORTIE, 'aide.hhc'), 'w', encoding='cp1252').write(
        '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<HTML><HEAD></HEAD><BODY>\n'
        '<OBJECT type="text/site properties"><param name="ImageType" value="Folder"></OBJECT>\n'
        + '\n'.join(ul(SOMMAIRE)) + '\n</BODY></HTML>\n')
    # index (.hhk), trié sans tenir compte des accents
    vus, lignes = set(), []
    cle = lambda t: t[0].lower().translate(str.maketrans('àâäéèêëîïôöùûüç', 'aaaeeeeiioouuuc'))
    for mot, cible in sorted(index, key=cle):
        if (mot.lower(), cible) in vus or not mot.strip():
            continue
        vus.add((mot.lower(), cible))
        lignes.append(f'<LI><OBJECT type="text/sitemap"><param name="Name" value="{ent(mot)}">'
                      f'<param name="Local" value="{cible}"></OBJECT>')
    open(os.path.join(SORTIE, 'aide.hhk'), 'w', encoding='cp1252').write(
        '<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<HTML><HEAD></HEAD><BODY>\n<UL>\n' + '\n'.join(lignes) + '\n</UL>\n</BODY></HTML>\n')
    # projet (.hhp)
    fichiers = sorted(pages) + ['style.css'] + sorted('images/' + x for x in os.listdir(os.path.join(SORTIE, 'images')))
    open(os.path.join(SORTIE, 'aide.hhp'), 'w', encoding='cp1252').write(f'''[OPTIONS]
Compatibility=1.1 or later
Compiled file={P['fichier']}
Contents file=aide.hhc
Index file=aide.hhk
Default topic={P['accueil']}
Default Window=principale
Display compile progress=No
Full-text search=Yes
Binary TOC=No
Binary Index=Yes
Language=0x40c French (France)
Title={P['titre']}

[WINDOWS]
principale="{P['titre']}","aide.hhc","aide.hhk","{P['accueil']}","{P['accueil']}",,,,,0x63520,240,0x10184e,[60,40,1260,860],,,,,,,0

[FILES]
''' + '\n'.join(fichiers) + '\n')
    # compilation
    chm = shutil.which('chmcmd')
    if not chm:
        print('html/ prêt ; chmcmd absent : compiler html/aide.hhp avec hhc.exe (HTML Help Workshop).')
        return
    r = subprocess.run([chm, 'aide.hhp'], cwd=SORTIE, capture_output=True, text=True)
    out = os.path.join(SORTIE, P['fichier'])
    if not os.path.exists(out):
        sys.exit('échec de chmcmd :\n' + r.stdout + r.stderr)
    shutil.move(out, os.path.join(ICI, P['fichier']))
    print(f"{P['fichier']} : {len(pages)} pages, {len(lignes)} entrées d'index, {os.path.getsize(os.path.join(ICI, P['fichier'])) // 1024} Ko")


main()
