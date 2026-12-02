#!/usr/bin/env bash
set -euo pipefail

echo "[standalone-postbuild] copying .next/static → standalone…"
cp -r .next/static .next/standalone/.next/

echo "[standalone-postbuild] copying full pdfjs-dist (worker + wasm) → standalone…"
rm -rf .next/standalone/node_modules/pdfjs-dist
cp -R node_modules/pdfjs-dist .next/standalone/node_modules/

echo "[standalone-postbuild] copying OCR packages (tesseract.js + core + mupdf) → standalone…"
for _ocr_pkg in tesseract.js tesseract.js-core mupdf; do
  if [ -d "node_modules/${_ocr_pkg}" ]; then
    rm -rf ".next/standalone/node_modules/${_ocr_pkg}"
    cp -R "node_modules/${_ocr_pkg}" .next/standalone/node_modules/
  else
    echo "[standalone-postbuild] WARN: node_modules/${_ocr_pkg} missing — OCR falls back to vision"
  fi
done

echo "[standalone-postbuild] done."
