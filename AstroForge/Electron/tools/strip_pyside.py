# -*- coding: utf-8 -*-
"""Retire de PySide6 les modules Addons, WebEngine et Pdf (≈ 450 Mo) dont
AstroForge ne se sert pas, en gardant tout fichier qui appartient aussi à
PySide6_Essentials (DLL communes, __init__.py…) : « pip uninstall » supprime
ces fichiers partagés et casse QtWidgets.

    python strip_pyside.py <site-packages>
"""
import csv
import glob
import os
import shutil
import sys


def records(sp, pattern):
    out = []
    for dist in glob.glob(os.path.join(sp, pattern + ".dist-info")):
        rec = os.path.join(dist, "RECORD")
        if os.path.exists(rec):
            out.append((dist, [r[0] for r in csv.reader(open(rec, encoding="utf-8")) if r]))
    return out


def main(sp):
    keep = set()
    for _dist, files in records(sp, "[Pp]y[Ss]ide6_[Ee]ssentials-*") + records(sp, "[Ss]hiboken6-*"):
        keep.update(os.path.normcase(os.path.normpath(f)) for f in files)
    if not keep:
        raise SystemExit("PySide6_Essentials introuvable")
    freed, n = 0, 0
    for pat in ("[Pp]y[Ss]ide6_[Aa]ddons-*", "[Pp]y[Ss]ide6_[Ww]eb[Ee]ngine-*", "[Pp]y[Ss]ide6_[Pp]df-*", "[Pp]y[Ss]ide6-[0-9]*"):
        for dist, files in records(sp, pat):
            for f in files:
                key = os.path.normcase(os.path.normpath(f))
                p = os.path.join(sp, f)
                if key in keep or ".dist-info" in f or not os.path.isfile(p):
                    continue
                freed += os.path.getsize(p)
                os.remove(p)
                n += 1
            shutil.rmtree(dist, ignore_errors=True)
    for root, _dirs, _files in os.walk(os.path.join(sp, "PySide6"), topdown=False):
        if not os.listdir(root):
            os.rmdir(root)
    print(f"PySide6 allégé : {n} fichiers, {freed / 1e6:.0f} Mo retirés")


if __name__ == "__main__":
    main(sys.argv[1])
