#!/usr/bin/env bash
set -euo pipefail

echo "FORGE Linux System Dependency Installer (XeLaTeX, LuaLaTeX, Pandoc)"
if command -v apt-get >/dev/null 2>&1; then
  sudo apt-get update
  sudo apt-get install -y texlive-xetex texlive-luatex texlive-latex-extra texlive-lang-other pandoc
elif command -v pacman >/dev/null 2>&1; then
  sudo pacman -Sy --noconfirm texlive-xetex texlive-luatex texlive-latexextra pandoc
elif command -v dnf >/dev/null 2>&1; then
  sudo dnf install -y texlive-xetex texlive-luatex texlive-scheme-medium pandoc
else
  echo "Unsupported Linux package manager. Please install TeX Live (xelatex/lualatex) and pandoc manually."
  exit 1
fi

echo "Done. Run 'bun run forge doctor' to verify installation."
