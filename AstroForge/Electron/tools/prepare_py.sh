#!/bin/bash
# Copie le code Python d'AstroForge (../Sources) dans py/ pour qu'il soit
# embarqué dans app.asar : paquet astroforge, ressources (interfaces .ui,
# aide), interfaces Qt pré-générées, script de vérification.
#   tools/prepare_py.sh [uic]     uic : programme pyside6-uic à utiliser
set -euo pipefail
cd "$(dirname "$0")/.."
SRC=../Sources
UIC=${1:-}
rm -rf py/astroforge py/models py/check_install.py py/BUILD_ID
mkdir -p py
# paquet Python sans caches ni bytecode
tar -C "$SRC" --exclude='__pycache__' --exclude='*.pyc' -cf - astroforge | tar -C py -xf -
mkdir -p py/astroforge/_res
cp -r "$SRC/ui" py/astroforge/_res/ui
cp -r "$SRC/help" py/astroforge/_res/help
mkdir -p py/models/ai
cp "$SRC/packaging/windows/check_install.py" py/check_install.py
# interfaces Qt pré-générées (même marqueur que astroforge/gui/loader.py)
if [ -n "$UIC" ]; then
  mkdir -p py/astroforge/_res/ui_generated
  "${PYTHON:-python3}" - "$SRC/ui" py/astroforge/_res/ui_generated "$UIC" <<'PY'
import hashlib, os, re, subprocess, sys
src, gen, uic = sys.argv[1:]
for f in sorted(os.listdir(src)):
    if not f.endswith(".ui"):
        continue
    xml = open(os.path.join(src, f), encoding="utf-8").read()
    m = re.search(r"<class>(\w+)</class>", xml)
    py = os.path.join(gen, f"ui_{m.group(1) if m else f[:-3]}.py")
    subprocess.run([uic, "-g", "python", os.path.join(src, f), "-o", py], check=True)
    with open(py, "a", encoding="utf-8") as o:
        o.write("\n# ui-source-sha256: " + hashlib.sha256(xml.encode("utf-8")).hexdigest() + "\n")
print(f"interfaces pré-générées : {len(os.listdir(gen))}")
PY
fi
# empreinte du contenu : une extraction par contenu différent
( cd py && find . -type f ! -name BUILD_ID -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -c1-12 ) > py/BUILD_ID
echo "py/ prêt : $(find py -type f | wc -l) fichiers, BUILD_ID $(cat py/BUILD_ID)"
