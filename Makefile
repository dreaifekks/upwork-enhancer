SHELL := /usr/bin/env bash
.PHONY: check validate test test-smoke check-privacy check-test-health check-attribution package-chrome package-safari

BASE ?= origin/master
TIP ?= HEAD

check: check-privacy check-test-health validate test

validate:
	npm run validate

test:
	npm test

test-smoke:
	UWE_RUN_BROWSER_SMOKE=1 node --test tests/rendered-fixture.test.js

check-privacy:
	@bash "$(CURDIR)/scripts/check-privacy.sh"

check-test-health:
	@bash "$(CURDIR)/scripts/check-test-health.sh"

check-attribution:
	@python3 "$(CURDIR)/scripts/check-attribution.py" "$(BASE)" "$(TIP)"

package-chrome:
	npm run package:extension

package-safari:
	npm run package:safari
