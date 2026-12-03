# -*- coding: utf-8 -*-
"""Point d'entrée Python d'AstroForge sous le lanceur Electron.

AstroForge.exe extrait ce dossier (code Python d'AstroForge) puis lance :
    pythonw.exe -I -X utf8 lancer.py [fichiers…]      interface graphique
    python.exe  -I -X utf8 lancer.py --cli …           ligne de commande (astroforge-cli.cmd)
    python.exe  -I -X utf8 lancer.py --check           vérification de l'installation
Le mode isolé (-I) ignore le dossier courant et les variables PYTHON* : seul ce
dossier et les bibliothèques du Python embarqué sont utilisés.
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)


def main() -> int:
    args = sys.argv[1:]
    if args[:1] == ["--check"]:
        import runpy
        script = os.path.join(HERE, "check_install.py")
        sys.argv = [script]
        try:
            runpy.run_path(script, run_name="__main__")
        except SystemExit as e:
            return int(e.code or 0)
        return 0
    if args[:1] == ["--cli"]:
        sys.argv = ["astroforge"] + args[1:]
        from astroforge.cli import main as cli_main
        return cli_main(args[1:])
    from astroforge.gui.app import main as gui_main
    return gui_main(["astroforge"] + args)


if __name__ == "__main__":
    sys.exit(main())
