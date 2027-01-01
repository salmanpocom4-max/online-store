#!/usr/bin/env bash
set -euo pipefail

echo "Installing store API dependencies..."
npm --prefix server install --no-package-lock

echo "Installing OpenAI Codex CLI..."
npm install --global @openai/codex

echo "Installing Taste Skill for Codex..."
npx --yes skills add https://github.com/Leonxlnx/taste-skill \
  --skill design-taste-frontend \
  --agent codex \
  --copy \
  --gitignore \
  --yes

echo
echo "Environment setup completed."
echo "Next: run 'codex login --device-auth' and finish sign-in in your browser."
echo "To preview the prototype: npx --yes http-server prototype -p 4173 -c-1"
