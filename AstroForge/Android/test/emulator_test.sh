#!/bin/bash
# Installation de l'APK dans l'émulateur et auto-test du moteur (lien astroforge://selftest)
set -e
APK=$(ls out/*.apk | head -1)
echo "APK : $APK"
adb install -r "$APK"
adb logcat -c
adb shell am start -W -a android.intent.action.VIEW -d "astroforge://selftest" fr.astroforge.app
for i in $(seq 1 100); do
  sleep 3
  adb logcat -d > log.txt || true
  if grep -q "AUTO-TEST" log.txt; then break; fi
done
sleep 2; adb logcat -d > log.txt || true
grep -E "AstroForge|AUTO-TEST|Uncaught|TypeError|ReferenceError" log.txt | sed 's/^.*Console[^:]*: //' | tail -60 || true
adb shell dumpsys package fr.astroforge.app | grep -E "versionName|versionCode" | head -2 || true
grep -q "AUTO-TEST RÉUSSI" log.txt
