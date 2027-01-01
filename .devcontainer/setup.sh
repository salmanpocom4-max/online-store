#!/usr/bin/env bash
set -euo pipefail

echo "Installing store API dependencies..."
npm --prefix server install --no-package-lock

echo "Installing project quality and accessibility tools..."
npm --prefix server install --no-save --no-package-lock vitest eslint prettier axe-core

echo "Installing OpenAI Codex CLI..."
npm install --global @openai/codex

echo "Installing Playwright CLI..."
npm install --global @playwright/cli@latest

echo "Installing Google Lighthouse CLI..."
npm install --global lighthouse

echo "Installing Semgrep Community Edition..."
pipx install semgrep

echo "Installing Taste Skill for Codex..."
npx --yes skills add https://github.com/Leonxlnx/taste-skill \
  --skill design-taste-frontend \
  --agent codex \
  --copy \
  --gitignore \
  --yes

echo "Installing Web Design Guidelines for Codex..."
npx --yes skills add vercel-labs/agent-skills \
  --skill web-design-guidelines \
  --agent codex \
  --copy \
  --gitignore \
  --yes

echo "Initializing Playwright CLI workspace and browser..."
playwright-cli install

echo "Installing Playwright browser skill for Codex..."
playwright-cli install --skills=agents

echo
echo "Development environment setup completed."
echo "Check tools: codex --version, playwright-cli --help, lighthouse --version, semgrep --version"
echo "Next: run 'codex login --device-auth' and finish sign-in in your browser."
echo "To preview the prototype: npx --yes http-server prototype -p 4173 -c-1"
