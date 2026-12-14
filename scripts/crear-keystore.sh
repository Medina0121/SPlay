#!/usr/bin/env bash
# Genera la llave de firmado de S!Play una sola vez. No subir el .keystore.
set -euo pipefail
OUT="${1:-$HOME/splay-release.keystore}"
ALIAS="${2:-splay}"
if [ -e "$OUT" ]; then echo "Ya existe: $OUT"; exit 1; fi
read -rsp 'Contraseña del keystore (guardarla en gestor): ' PASS; echo
read -rsp 'Repetir contraseña: ' PASS2; echo
[ "$PASS" = "$PASS2" ] || { echo 'No coinciden'; exit 1; }
keytool -genkeypair -v -keystore "$OUT" -alias "$ALIAS" -keyalg RSA -keysize 2048 -validity 10000 -storepass "$PASS" -keypass "$PASS" -dname 'CN=SPlay, OU=Personal, O=Medina0121, L=Mexico, ST=Mexico, C=MX'
chmod 600 "$OUT"
echo "Keystore: $OUT"
echo 'Base64 para ANDROID_KEYSTORE_BASE64 (una sola línea):'
base64 -w0 "$OUT"; echo
echo "Alias: $ALIAS"
