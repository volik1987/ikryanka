#!/bin/sh
# Иконки из SVG штатным qlmanage (macOS) + sips. Запуск из корня проекта: sh tools/build.sh
set -e
cd "$(dirname "$0")/.."
T=$(mktemp -d)
qlmanage -t -s 512 -o "$T" tools/icon.svg tools/icon-maskable.svg >/dev/null 2>&1
mv "$T/icon.svg.png" icon-512.png
mv "$T/icon-maskable.svg.png" icon-maskable.png
sips -z 192 192 icon-512.png --out icon-192.png >/dev/null
sips -z 180 180 icon-512.png --out apple-touch-icon.png >/dev/null
rm -rf "$T"
ls -la icon-*.png apple-touch-icon.png
