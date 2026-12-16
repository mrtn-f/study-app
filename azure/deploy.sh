#!/bin/bash
# Creates (first run) or updates the MyStudy sync backend on Azure, then deploys the function code.
#
#   npm run azure:deploy
#
# Needs: Azure CLI (`brew install azure-cli`), `az login`, subscription "Azure for Students".
# Resource names, URL and the access token are kept in ~/Library/Application Support/MyStudy/sync.json
# (chmod 600, never in the repo). The local server (server/sync.ts) reads the same file to sync.
set -euo pipefail
export PYTHONWARNINGS=ignore
cd "$(dirname "$0")/.."

SUBSCRIPTION="${MYSTUDY_AZ_SUBSCRIPTION:-Azure for Students}"
LOCATION="${MYSTUDY_AZ_LOCATION:-germanywestcentral}"   # the student subscription only allows a few EU regions
CONF="$HOME/Library/Application Support/MyStudy/sync.json"
mkdir -p "$(dirname "$CONF")"

az account set --subscription "$SUBSCRIPTION"

jget() { [ -f "$CONF" ] && node -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=process.argv[2].split(".").reduce((o,k)=>o?.[k],c);process.stdout.write(v??"")' "$CONF" "$1" || true; }

RG=$(jget azure.resourceGroup); APP=$(jget azure.functionApp); SA=$(jget azure.storageAccount); TOKEN=$(jget token)
if [ -z "$APP" ]; then
  SUFFIX=$(openssl rand -hex 3)
  RG="mystudy-rg"; APP="mystudy-sync-$SUFFIX"; SA="mystsync$SUFFIX"
fi
[ -n "$TOKEN" ] || TOKEN=$(openssl rand -hex 32)

if [ "$(az group exists -n "$RG")" != "true" ]; then
  echo "• resource group $RG ($LOCATION)"
  az group create -n "$RG" -l "$LOCATION" -o none
fi

if ! az storage account show -n "$SA" -g "$RG" -o none 2>/dev/null; then
  echo "• storage account $SA"
  az storage account create -n "$SA" -g "$RG" -l "$LOCATION" --sku Standard_LRS --kind StorageV2 \
    --min-tls-version TLS1_2 --allow-blob-public-access false -o none
fi

if ! az functionapp show -n "$APP" -g "$RG" -o none 2>/dev/null; then
  echo "• function app $APP (Flex Consumption, Node 22)"
  az functionapp create -n "$APP" -g "$RG" --storage-account "$SA" --flexconsumption-location "$LOCATION" \
    --runtime node --runtime-version 22 --instance-memory 512 --disable-app-insights -o none
fi

echo "• app settings"
CONN=$(az storage account show-connection-string -n "$SA" -g "$RG" --query connectionString -o tsv)
az functionapp config appsettings set -n "$APP" -g "$RG" -o none \
  --settings "DATA_STORAGE=$CONN" "MYSTUDY_TOKEN=$TOKEN"

# the iPad / iPhone app calls the backend from its web view (origin capacitor://localhost)
if ! az functionapp cors show -n "$APP" -g "$RG" --query allowedOrigins -o tsv 2>/dev/null | grep -qx 'capacitor://localhost'; then
  echo "• CORS for the iPad / iPhone app"
  az functionapp cors add -n "$APP" -g "$RG" --allowed-origins "capacitor://localhost" -o none
fi

URL="https://$(az functionapp show -n "$APP" -g "$RG" --query "properties.defaultHostName || defaultHostName" -o tsv)"

# save config for the sync engine — merge, keep other fields
node -e '
const fs=require("fs");const [f,url,token,rg,app,sa,loc]=process.argv.slice(1);
let c={};try{c=JSON.parse(fs.readFileSync(f,"utf8"))}catch{}
c.url=url;c.token=token;c.azure={resourceGroup:rg,functionApp:app,storageAccount:sa,location:loc};
if(c.enabled===undefined)c.enabled=false; // switch it on in Settings → Sync
fs.writeFileSync(f,JSON.stringify(c,null,2)+"\n",{mode:0o600});fs.chmodSync(f,0o600);' "$CONF" "$URL" "$TOKEN" "$RG" "$APP" "$SA" "$LOCATION"

echo "• build + deploy code"
npm run -s azure:build
OUT="azure/functions/release.zip"
rm -f "$OUT"
(cd azure/functions && zip -qr release.zip host.json package.json dist)
az functionapp deployment source config-zip -n "$APP" -g "$RG" --src "$OUT" -o none
rm -f "$OUT"

echo "• health check"
for i in $(seq 1 20); do
  if curl -fsS "$URL/api/health" >/dev/null 2>&1; then echo "Deployed: $URL"; exit 0; fi
  sleep 3
done
echo "Deployed, but $URL/api/health doesn't answer yet — try again in a minute."
