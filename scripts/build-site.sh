#!/usr/bin/env bash
# Assembles the Tonefer website into _site/, which is exactly what GitHub Pages serves.
# Used by .github/workflows/pages.yml, and locally:  ./scripts/build-site.sh && python3 -m http.server -d _site 8000
set -euo pipefail
cd "$(dirname "$0")/.."

rm -rf _site
cp -r site _site

# Real app screenshots live in docs/screenshots (the README uses them too), so they aren't duplicated in site/.
mkdir -p _site/screens
cp docs/screenshots/*.png _site/screens/

# Stamp the current app version into the page (every element with data-version).
version="$(tr -d '[:space:]' < VERSION)"
sed -i "s/data-version>[^<]*</data-version>${version}</g" _site/index.html

touch _site/.nojekyll
echo "Built _site/ for Tonefer ${version}"
