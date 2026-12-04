# Prépare le Python embarqué d'AstroForge pour Windows (runtime/python), sur une machine Windows
# (CI GitHub windows-latest) :
#   - Python OFFICIEL de python.org (paquet NuGet « python », même contenu que l'installateur) :
#     python.exe, pythonw.exe, python3xx.dll et les modules de la bibliothèque standard sont signés
#     (Authenticode) par la Python Software Foundation. Norton (Insight) et SmartScreen connaissent
#     ces fichiers, contrairement au Python recompilé non signé (python-build-standalone) d'AstroForge
#     2.1.0, cause probable du classement « Unproven ». La signature est vérifiée : la compilation
#     échoue si elle manque ;
#   - dépendances d'AstroForge (numpy, scipy, OpenCV, astropy, PySide6, photutils, onnxruntime, rawpy…)
#     installées depuis PyPI ; le paquet astroforge lui-même n'y est PAS : il est dans app.asar ;
#   - PySide6 réduit aux modules « Essentials », tests et fichiers inutiles retirés, chemins courts
#     contrôlés (limite de 260 caractères de Windows), bytecode pré-compilé ;
#   - aucun programme .exe en dehors de python.exe et pythonw.exe (pip, outils Qt, Scripts retirés).
# Paramètres : -PySeries 3.12 (dernière version 3.12.x publiée sur NuGet) -Extras astro,ia,raw
param(
  [string]$PySeries = "3.12",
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
if (Test-Path $rt) { Remove-Item -Recurse -Force $rt }
New-Item -ItemType Directory -Force -Path $rt | Out-Null

# Python officiel (NuGet) : dernière version stable de la série demandée
$versions = (Invoke-RestMethod "https://api.nuget.org/v3-flatcontainer/python/index.json").versions |
  Where-Object { $_ -match "^$([regex]::Escape($PySeries))\.\d+$" } | Sort-Object { [version]$_ }
$PyVersion = $versions[-1]
if (-not $PyVersion) { throw "Aucune version $PySeries.x sur NuGet" }
Write-Host "== Python embarqué $runtimeId (CPython officiel $PyVersion, python.org / NuGet)"
$tmp = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $rt }
$nupkg = Join-Path $tmp "python.$PyVersion.nupkg"
Invoke-WebRequest -Uri "https://api.nuget.org/v3-flatcontainer/python/$PyVersion/python.$PyVersion.nupkg" -OutFile $nupkg
$unz = Join-Path $tmp "python-nuget"
if (Test-Path $unz) { Remove-Item -Recurse -Force $unz }
Expand-Archive -Path $nupkg -DestinationPath $unz
Move-Item (Join-Path $unz "tools") $py
if (-not (Test-Path "$py\pythonw.exe")) { throw "pythonw.exe absent du paquet officiel" }
& "$py\python.exe" -c "import sys; print(sys.version)"
# signatures Authenticode de la Python Software Foundation
foreach ($f in @("python.exe", "pythonw.exe")) {
  $sig = Get-AuthenticodeSignature (Join-Path $py $f)
  Write-Host ("  {0} : {1} — {2}" -f $f, $sig.Status, $sig.SignerCertificate.Subject)
  if ($sig.Status -ne "Valid" -or $sig.SignerCertificate.Subject -notmatch "Python Software Foundation") { throw "$f n'est pas signé par la Python Software Foundation" }
}
"PY_VERSION=$PyVersion" | Out-File -Append -Encoding utf8 $env:GITHUB_ENV

# pip (temporaire : retiré une fois les bibliothèques installées)
& "$py\python.exe" -m pip --version
if ($LASTEXITCODE -ne 0) { & "$py\python.exe" -m ensurepip --upgrade }
if ($LASTEXITCODE -ne 0) { throw "pip indisponible" }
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
Write-Host "Programmes .exe du runtime (uic.exe sera retiré après la génération des interfaces) :"
Get-ChildItem $py -Recurse -Filter *.exe | ForEach-Object { "  " + $_.FullName.Substring($py.Length + 1) }
# bilan des signatures des binaires (.exe, .dll, .pyd) : information pour l'antivirus
$bins = Get-ChildItem $py -Recurse -Include *.exe, *.dll, *.pyd -File
$signes = @($bins | Where-Object { (Get-AuthenticodeSignature $_.FullName).Status -eq "Valid" })
Write-Host ("Binaires signés : {0} sur {1}" -f $signes.Count, $bins.Count)
$taille = (Get-ChildItem $py -Recurse -File | Measure-Object -Sum Length).Sum / 1MB
Write-Host ("Runtime prêt : {0:N0} Mo, {1} fichiers" -f $taille, (Get-ChildItem $py -Recurse -File).Count)
"UIC=$uic" | Out-File -Append -Encoding utf8 $env:GITHUB_ENV
