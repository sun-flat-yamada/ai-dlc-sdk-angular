#!/bin/sh
# CHROME_BIN for Karma (Angular's older unit-test runner): the Chromium Playwright installed in the
# image. The container drops every capability, so Chromium's own sandbox cannot start; the sandbox
# container is the isolation boundary here, as it is for Playwright (which also passes --no-sandbox).
for chrome in "${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}"/chromium-*/chrome-linux*/chrome; do
  [ -x "${chrome}" ] && exec "${chrome}" --no-sandbox "$@"
done
echo "aidlc-chrome: no Playwright Chromium under ${PLAYWRIGHT_BROWSERS_PATH:-/ms-playwright}" >&2
exit 127
