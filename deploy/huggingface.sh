#!/usr/bin/env bash
# Deploy the web app to a Hugging Face Docker Space.
# Needs: pip install -U huggingface_hub   and   hf auth login   (a token with write access).
# Usage: deploy/huggingface.sh <hf-username>/hiddenink
set -euo pipefail
cd "$(dirname "$0")/.."

SPACE="${1:?Usage: deploy/huggingface.sh <hf-username>/hiddenink}"
STAGE="$(mktemp -d)"
trap 'rm -rf "$STAGE"' EXIT

# Ship exactly what git tracks, with the Space's own README on top.
git ls-files -z | xargs -0 -I{} rsync -R "{}" "$STAGE/"
cp deploy/space-README.md "$STAGE/README.md"

hf repos create "$SPACE" --repo-type space --space-sdk docker --exist-ok
hf upload "$SPACE" "$STAGE" . --repo-type space --commit-message "Deploy $(git rev-parse --short HEAD)"
echo "Deployed: https://huggingface.co/spaces/$SPACE"
