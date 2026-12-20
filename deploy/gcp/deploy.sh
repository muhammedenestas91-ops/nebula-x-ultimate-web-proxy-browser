#!/usr/bin/env bash
# Deploy NEBULA X to Google Cloud Run (builds the Dockerfile with Cloud Build).
# Usage:  PROJECT_ID=my-project REGION=europe-west1 ./deploy/gcp/deploy.sh
# Idempotent: safe to run again for updates.
set -euo pipefail

PROJECT_ID="${PROJECT_ID:?set PROJECT_ID}"
REGION="${REGION:-europe-west1}"
SERVICE="${SERVICE:-nebula-x}"
REPO="${REPO:-nebula-x}"

cd "$(dirname "$0")/../.."
gcloud config set project "$PROJECT_ID" >/dev/null

echo "▶ Enabling APIs"
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com

echo "▶ Artifact Registry repository"
gcloud artifacts repositories describe "$REPO" --location "$REGION" >/dev/null 2>&1 \
  || gcloud artifacts repositories create "$REPO" --repository-format docker --location "$REGION"

# Secrets: generated once, never printed, never stored in the repo.
ensure_secret() {
  local name="$1" value="$2"
  if ! gcloud secrets describe "$name" >/dev/null 2>&1; then
    printf '%s' "$value" | gcloud secrets create "$name" --replication-policy automatic --data-file=-
    echo "  created secret $name"
  fi
}
echo "▶ Secrets"
ensure_secret nebula-secret "$(openssl rand -hex 32)"
if ! gcloud secrets describe nebula-access-password >/dev/null 2>&1; then
  # A public URL must not be an open proxy: an access password is mandatory here.
  PW="${NEBULA_ACCESS_PASSWORD:-$(openssl rand -base64 18 | tr -d '/+=')}"
  ensure_secret nebula-access-password "$PW"
  [ -z "${NEBULA_ACCESS_PASSWORD:-}" ] && echo "  generated access password — read it with: gcloud secrets versions access latest --secret nebula-access-password"
fi
PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format 'value(projectNumber)')"
RUNTIME_SA="${PROJECT_NUMBER}-compute@developer.gserviceaccount.com"
for s in nebula-secret nebula-access-password; do
  gcloud secrets add-iam-policy-binding "$s" --member "serviceAccount:$RUNTIME_SA" --role roles/secretmanager.secretAccessor >/dev/null
done

IMAGE="$REGION-docker.pkg.dev/$PROJECT_ID/$REPO/$SERVICE:$(date +%Y%m%d-%H%M%S)"
echo "▶ Building $IMAGE with Cloud Build"
gcloud builds submit --tag "$IMAGE" --timeout 1800s .

echo "▶ Deploying to Cloud Run"
# One instance: incognito jars, remote browser pages and the SQLite session store live in that instance.
gcloud run deploy "$SERVICE" \
  --image "$IMAGE" --region "$REGION" --platform managed \
  --allow-unauthenticated \
  --execution-environment gen2 --cpu 2 --memory 4Gi --no-cpu-throttling \
  --min-instances 1 --max-instances 1 --concurrency 250 \
  --timeout 3600 --session-affinity \
  --port 8080 \
  --set-env-vars "TRUST_PROXY=true,NEBULA_DATA_DIR=/data,LOG_LEVEL=info,NEBULA_REMOTE_MAX_CONTEXTS=4" \
  --set-secrets "NEBULA_SECRET=nebula-secret:latest,NEBULA_ACCESS_PASSWORD=nebula-access-password:latest"

URL="$(gcloud run services describe "$SERVICE" --region "$REGION" --format 'value(status.url)')"
echo "▶ Health check"
curl -fsS "$URL/api/health" && echo
echo "✅ NEBULA X is live at: $URL"
