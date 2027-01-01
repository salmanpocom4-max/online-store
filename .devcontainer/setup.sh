#!/usr/bin/env bash
set -uo pipefail

REPORT="/tmp/yaran-tool-install-report.txt"
: > "$REPORT"

run_step() {
  local label="$1"
  shift
  echo
  echo "===== $label ====="
  if "$@"; then
    echo "OK: $label" | tee -a "$REPORT"
  else
    local code=$?
    echo "FAILED ($code): $label" | tee -a "$REPORT"
  fi
}

echo "Node: $(node --version 2>/dev/null || echo unavailable)"
echo "npm: $(npm --version 2>/dev/null || echo unavailable)"

run_step "Install store API dependencies and local quality/test tools" npm --prefix server install

run_step "Install OpenAI Codex CLI" npm install --global @openai/codex
run_step "Install Playwright CLI" npm install --global @playwright/cli@latest
run_step "Install Taste Skill for Codex" npx --yes skills add https://github.com/Leonxlnx/taste-skill --skill design-taste-frontend --agent codex --copy --gitignore --yes
run_step "Install Web Design Guidelines for Codex" npx --yes skills add vercel-labs/agent-skills --skill web-design-guidelines --agent codex --copy --gitignore --yes
run_step "Install Playwright browser binaries" npx --yes playwright install chromium
run_step "Install Playwright browser skill for Codex" playwright-cli install --skills=agents
run_step "Install Semgrep Community Edition" pipx install semgrep
run_step "Install Lighthouse CLI globally" npm install --global lighthouse

echo
echo "===== Tool versions ====="
for tool in codex playwright-cli lighthouse semgrep; do
  if command -v "$tool" >/dev/null 2>&1; then
    "$tool" --version 2>&1 | head -n 2 || true
  else
    echo "$tool: command not found"
  fi
done
echo
echo "===== Installation report ====="
cat "$REPORT"
echo
echo "If Taste Skill browser checks fail, confirm Node 22+ and CHROME_PATH=/usr/bin/chromium."
echo "Preview the storefront prototype with: npx --yes http-server prototype -p 4173 -c-1"
