# Prépare le Python embarqué d'AstroForge pour Windows (runtime/python), sur une machine Windows
# (CI GitHub windows-latest) :
#   - Python autonome python-build-standalone (même version sur tous les postes) ;
#   - dépendances d'AstroForge (numpy, scipy, OpenCV, astropy, PySide6, photutils, onnxruntime, rawpy…)
#     installées depuis PyPI ; le paquet astroforge lui-même n'y est PAS : il est dans app.asar ;
#   - PySide6 réduit aux modules « Essentials », tests et fichiers inutiles retirés, chemins courts
#     contrôlés (limite de 260 caractères de Windows), bytecode pré-compilé ;
#   - pas de programme .exe ajouté hors de Python et des bibliothèques (dossier Scripts supprimé).
# Paramètres : -PyVersion 3.12.15 -PbsTag 20261021 -Extras astro,ia,raw
param(
  [string]$PyVersion = "3.12.15",
  [string]$PbsTag = "20261021",
  [string]$Extras = "astro,ia,raw"
)
$ErrorActionPreference = "Stop"
# sorties de Python en UTF-8 (la console Windows de la CI est en cp1252)
$env:PYTHONUTF8 = "1"
$env:PYTHONIOENCODING = "utf-8"
$here = Split-Path -Parent $MyInvocation.MyCommand.Path
$root = Resolve-Path "$here\.."
$sources = Resolve-Path "$root\..\Sources"
$rt = Join-Path $root "runtime"
$py = Join-Path $rt "python"
$runtimeId = (Get-Content "$root\package.json" -Raw | ConvertFrom-Json).astroforge.runtime
Write-Host "== Python embarqué $runtimeId (CPython $PyVersion, python-build-standalone $PbsTag)"

if (Test-Path $rt) { Remove-Item -Recurse -Force $rt }
New-Item -ItemType Directory -Force -Path $rt | Out-Null
$name = "cpython-$PyVersion+$PbsTag-x86_64-pc-windows-msvc-install_only_stripped.tar.gz"
$url = "https://github.com/astral-sh/python-build-standalone/releases/download/$PbsTag/" + $name.Replace("+", "%2B")
$tgz = Join-Path $env:RUNNER_TEMP $name
if (-not $env:RUNNER_TEMP) { $tgz = Join-Path $rt $name }
Invoke-WebRequest -Uri $url -OutFile $tgz
tar -xzf $tgz -C $rt
if (-not (Test-Path "$py\python.exe")) { throw "python.exe absent après extraction" }
& "$py\python.exe" -c "import sys; print(sys.version)"

# pip (présent dans les versions install_only ; sinon ensurepip)
& "$py\python.exe" -m pip --version
if ($LASTEXITCODE -ne 0) { & "$py\python.exe" -m ensurepip --upgrade }
& "$py\python.exe" -m pip install --no-warn-script-location --disable-pip-version-check --prefer-binary "$sources[$Extras]"
if ($LASTEXITCODE -ne 0) { throw "Installation des dépendances impossible" }
# le code d'AstroForge vient de app.asar (extrait au démarrage) : on le retire du runtime
& "$py\python.exe" -m pip uninstall -y astroforge
# PySide6 : modules Addons / WebEngine / Pdf inutiles (≈ 450 Mo) ; Essentials suffit
& "$py\python.exe" "$here\strip_pyside.py" "$py\Lib\site-packages"
if ($LASTEXITCODE -ne 0) { throw "Allègement de PySide6 impossible" }
& "$py\python.exe" -c "import PySide6.QtWidgets, PySide6.QtUiTools, numpy, scipy, cv2, astropy, photutils, onnxruntime; print('imports OK')"
if ($LASTEXITCODE -ne 0) { throw "Imports impossibles après installation" }
$uic = Join-Path $py "Lib\site-packages\PySide6\uic.exe"
if (-not (Test-Path $uic)) { throw "uic.exe absent de PySide6" }

# pip (et ses lanceurs .exe) n'est plus utile une fois les bibliothèques installées
& "$py\python.exe" -m pip uninstall -y pip
# outils de développement Qt (Designer, Linguist, outils QML…) : seul uic.exe reste (interfaces)
Get-ChildItem "$py\Lib\site-packages\PySide6" -Filter *.exe | Where-Object { $_.Name -ne "uic.exe" } | Remove-Item -Force
# fichiers inutiles à l'exécution
foreach ($d in @("include", "libs", "tcl", "Lib\tkinter", "Lib\idlelib", "Lib\turtledemo", "Lib\test", "Lib\venv\scripts", "Lib\ensurepip\_bundled", "Scripts")) {
  $p = Join-Path $py $d
  if (Test-Path $p) { Remove-Item -Recurse -Force $p }
}
Get-ChildItem "$py\DLLs" -Include "_tkinter.pyd", "tcl*.dll", "tk*.dll", "_test*.pyd" -Recurse | Remove-Item -Force
# allègement + contrôle des chemins (relatifs au dossier AstroForge : resources\python\Lib\site-packages\…)
& "$py\python.exe" "$sources\packaging\windows\prune_site.py" "$py\Lib\site-packages" --max-len 150 --prefix 35
if ($LASTEXITCODE -ne 0) { throw "Chemins trop longs dans le runtime" }
# bytecode pré-compilé (démarrage plus rapide ; aucune vérification de date)
& "$py\python.exe" -m compileall -q -j 0 --invalidation-mode unchecked-hash "$py\Lib" | Out-Null
Set-Content -Path "$py\RUNTIME_ID" -Value $runtimeId -Encoding ascii -NoNewline
Write-Host "Programmes .exe du runtime :"
Get-ChildItem $py -Recurse -Filter *.exe | ForEach-Object { "  " + $_.FullName.Substring($py.Length + 1) }
$taille = (Get-ChildItem $py -Recurse -File | Measure-Object -Sum Length).Sum / 1MB
Write-Host ("Runtime prêt : {0:N0} Mo, {1} fichiers" -f $taille, (Get-ChildItem $py -Recurse -File).Count)
"UIC=$uic" | Out-File -Append -Encoding utf8 $env:GITHUB_ENV
