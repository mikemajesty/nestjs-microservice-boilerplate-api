.PHONY: help artillery-help artillery-setup artillery-local artillery-dev artillery-preprod artillery-prod artillery-smoke artillery-quick artillery-local-smoke artillery-dev-smoke artillery-preprod-smoke artillery-prod-smoke artillery-local-quick artillery-dev-quick artillery-preprod-quick artillery-prod-quick

# Default target
help:
	@echo "🎯 Artillery Load Testing Commands"
	@echo "=================================="
	@echo ""
	@echo "Environment Testing:"
	@echo "  make artillery-local     - Run local environment test"
	@echo "  make artillery-dev       - Run development environment test"
	@echo "  make artillery-preprod   - Run pre-production environment test"
	@echo "  make artillery-prod      - DISABLED until production safety requirements are complete"
	@echo "  Default authenticated read workload requires ARTILLERY_TEST_EMAIL and ARTILLERY_TEST_PASSWORD."
	@echo "  It creates expiring Redis sessions but no cat records."
	@echo "  Use --with-writes with ARTILLERY_ALLOW_WRITES=YES for the 90/10 read/write mix."
	@echo "  Write-created cats persist and are tagged with a run ID."
	@echo ""
	@echo "Read-only smoke testing:"
	@echo "  make artillery-smoke  - Local authenticated GET smoke test (no cat writes)"
	@echo "  make artillery-dev-smoke - Dev authenticated GET smoke test (no cat writes) (approved origin required)"
	@echo "  make artillery-preprod-smoke - Preprod authenticated GET smoke test (no cat writes) (approved origin required)"
	@echo "  make artillery-prod-smoke - DISABLED"
	@echo ""
	@echo "Target policy: local is loopback-only; dev/preprod require per-environment HTTPS targets and exact origin allowlists."
	@echo "Production targets are blocked until a safe data lifecycle and approved-target policy are implemented."
	@echo ""
	@echo "Environment + Option Combinations:"
	@echo "  make artillery-local-smoke       - Local authenticated GET smoke test (no cat writes)"
	@echo "  make artillery-dev-smoke         - Dev authenticated GET smoke test (no cat writes) (target origin required)"
	@echo "  make artillery-preprod-smoke     - Preprod authenticated GET smoke test (no cat writes) (target origin required)"
	@echo "  make artillery-prod-smoke        - DISABLED"
	@echo "  make artillery-local-quick       - Local authenticated GET quick test (no cat writes)"
	@echo "  make artillery-dev-quick         - Dev authenticated GET quick test (no cat writes) (target origin required)"
	@echo "  make artillery-preprod-quick     - Preprod authenticated GET quick test (no cat writes) (target origin required)"
	@echo "  make artillery-prod-quick        - DISABLED"
	@echo "  For writes, run ./.artillery/run-artillery.sh <environment> --with-writes with ARTILLERY_ALLOW_WRITES=YES."
	@echo ""
	@echo "Utility:"
	@echo "  make artillery-help      - Show Artillery script help"
	@echo "  make artillery-setup     - Verify Artillery setup"
	@echo ""
	@echo "📚 Documentation: .artillery/README.md"

# Show Artillery script help
artillery-help:
	@./.artillery/run-artillery.sh --help

# Verify Artillery setup
artillery-setup:
	@echo "🔍 Verifying Artillery setup..."
	@command -v npx >/dev/null 2>&1 || { echo "❌ npx not found. Install Node.js"; exit 1; }
	@npx artillery --version >/dev/null 2>&1 || { echo "❌ Artillery not available. Run: npm ci"; exit 1; }
	@[ -f .env ] || { echo "❌ .env file not found"; exit 1; }
	@echo "ℹ️ Local target defaults to http://localhost:5000; remote profiles require their target and origin allowlist."
	@grep -Eq '^ARTILLERY_TEST_EMAIL=.+$$' .env || { echo "❌ ARTILLERY_TEST_EMAIL not found in .env"; exit 1; }
	@grep -Eq '^ARTILLERY_TEST_PASSWORD=.+$$' .env || { echo "❌ ARTILLERY_TEST_PASSWORD not found in .env"; exit 1; }
	@echo "✅ Artillery setup verified"
	@echo "ℹ️ Read-only is the default; writes require ARTILLERY_ALLOW_WRITES=YES for that invocation."

# Environment-specific targets
artillery-local:
	@./.artillery/run-artillery.sh local

artillery-dev:
	@./.artillery/run-artillery.sh dev

artillery-preprod:
	@./.artillery/run-artillery.sh preprod

artillery-prod:
	@./.artillery/run-artillery.sh prod

# Quick options (default to local)
artillery-smoke:
	@./.artillery/run-artillery.sh local --smoke

artillery-quick:
	@./.artillery/run-artillery.sh local --quick

# Environment + Option combinations
artillery-local-smoke:
	@./.artillery/run-artillery.sh local --smoke

artillery-dev-smoke:
	@./.artillery/run-artillery.sh dev --smoke

artillery-preprod-smoke:
	@./.artillery/run-artillery.sh preprod --smoke

artillery-prod-smoke:
	@./.artillery/run-artillery.sh prod --smoke

artillery-local-quick:
	@./.artillery/run-artillery.sh local --quick

artillery-dev-quick:
	@./.artillery/run-artillery.sh dev --quick

artillery-preprod-quick:
	@./.artillery/run-artillery.sh preprod --quick

artillery-prod-quick:
	@./.artillery/run-artillery.sh prod --quick