#!/bin/bash
# Puts your Anthropic API key on the MyStudy sync backend, so Claude answers on the iPad and iPhone without the Mac.
#
#   npm run azure:claude-key                 asks for the key (nothing is shown while you paste it)
#   npm run azure:claude-key -- --limit 5    what Claude may cost there per day, in US dollars (3 when never set)
#   npm run azure:claude-key -- --remove     takes the key off again
#
# Needs: a finished `npm run azure:deploy`, Azure CLI, `az login`. The key goes straight to Azure (an app setting of the function
# app, encrypted there). It is never written to the repo, the app, the synced data or sync.json, and not into the shell's history.
set -euo pipefail
export PYTHONWARNINGS=ignore

CONF="${MYSTUDY_SYNC_FILE:-$HOME/Library/Application Support/MyStudy/sync.json}"
jget() { node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.stdout.write(c.azure?.[process.argv[2]]??"")' "$CONF" "$1" 2>/dev/null || true; }
RG=$(jget resourceGroup); APP=$(jget functionApp)
[ -n "$APP" ] || { echo "No sync backend found. Run: npm run azure:deploy"; exit 1; }
az account set --subscription "${MYSTUDY_AZ_SUBSCRIPTION:-Azure for Students}"

LIMIT=""
case "${1:-}" in
  --remove)
    az functionapp config appsettings delete -n "$APP" -g "$RG" --setting-names CLAUDE_API_KEY -o none
    echo "The key is off the server. Delete it at Anthropic too if you don't need it any more."
    exit 0 ;;
  --limit)
    LIMIT="${2:-}"
    [[ "$LIMIT" =~ ^[0-9]+(\.[0-9]+)?$ ]] && [[ ! "$LIMIT" =~ ^0+(\.0+)?$ ]] || { echo "Give the limit as a number of dollars, like: --limit 5"; exit 1; }
    az functionapp config appsettings set -n "$APP" -g "$RG" -o none --settings "CLAUDE_DAILY_LIMIT=$LIMIT"
    echo "Claude on your server may now cost up to \$$LIMIT a day."
    exit 0 ;;
  "") ;;
  *) echo "Unknown option: $1"; exit 1 ;;
esac

printf 'Paste your Anthropic API key and press Return (it is not shown): '
IFS= read -rs KEY || true
echo
KEY=$(printf '%s' "$KEY" | tr -d '[:space:]')
[[ "$KEY" =~ ^sk-ant-[A-Za-z0-9_-]+$ ]] || { echo "That is not an Anthropic API key. It starts with sk-ant-. Nothing was changed."; exit 1; }

# a free request that needs a working key; the key goes in through stdin, so it is in no list of running programs
CODE=$(printf 'header = "x-api-key: %s"\n' "$KEY" | curl -sS -o /dev/null -w '%{http_code}' -K - -H 'anthropic-version: 2023-06-01' 'https://api.anthropic.com/v1/models?limit=1' || true)
[ "$CODE" != "401" ] || { echo "Anthropic doesn't accept this key. Nothing was changed."; exit 1; }
[ "$CODE" = "200" ] || echo "Anthropic couldn't be asked about the key (answer: ${CODE:-none}). It is saved anyway."

umask 077
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
printf '{"CLAUDE_API_KEY":"%s"}' "$KEY" > "$TMP/settings.json"
az functionapp config appsettings set -n "$APP" -g "$RG" -o none --settings "@$TMP/settings.json"
echo "The key is on your server. The iPad and iPhone use it within a minute or two."
