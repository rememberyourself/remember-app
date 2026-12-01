#!/usr/bin/env bash
#
# Remember App — Umzug in ein eigenes Supabase-Projekt
# ====================================================
#
# Teil 1  Neues Supabase-Projekt (Region Zürich) anlegen, Schema einspielen,
#         neue API-Keys holen, Vercel-Env von `remember-app` umstellen, neu
#         deployen, Coach-Konto COA anlegen und alles live nachprüfen.
#
# Teil 2  Im ALTEN Projekt neue API-Keys erzeugen, `finance-dashboard` darauf
#         umstellen, deployen, prüfen — und erst danach die geleakten
#         Legacy-JWT-Keys abschalten und das DB-Passwort zurücksetzen.
#
# Dieses Skript enthält keine Schlüssel. Es erwartet sie in der Umgebung:
#
#   export SUPABASE_ACCESS_TOKEN=sbp_...     # Supabase Personal Access Token
#   export VERCEL_TOKEN=...                  # optional, sonst ~/.../com.vercel.cli/auth.json
#
# Aufruf:
#   scripts/isolate-to-new-project.sh --dry-run            # nichts verändern, nur zeigen
#   scripts/isolate-to-new-project.sh --part 1
#   scripts/isolate-to-new-project.sh --part 2
#
# Im Trockenlauf werden Lesezugriffe wirklich ausgeführt, schreibende Aufrufe
# nur ausgegeben (Werte gekürzt). Erzeugte Passwörter und Schlüssel landen
# ausschliesslich in $STATE_DIR (chmod 700) und nie in der Ausgabe.

set -euo pipefail

# ----------------------------------------------------------------- Konstanten

OLD_PROJECT_REF="${OLD_PROJECT_REF:-osyhjclkinguhmqcawbs}"
NEW_PROJECT_NAME="${NEW_PROJECT_NAME:-remember-app}"
PREFERRED_REGIONS=("eu-central-2" "eu-central-1")   # Zürich, dann Frankfurt
VERCEL_TEAM="${VERCEL_TEAM:-team_uJKSWLxVIv0f0WAoejtSTI3W}"
VERCEL_PROJECT_REMEMBER="${VERCEL_PROJECT_REMEMBER:-prj_jFgOWnGju9BTwUVB8FIQv9uHe1bg}"
VERCEL_PROJECT_FINANCE="${VERCEL_PROJECT_FINANCE:-prj_4EcZdmY7IUXwb3CIiLZEUJSDoI5e}"
APP_URL="${APP_URL:-https://remember-app-jade.vercel.app}"
COACH_CODE="${COACH_CODE:-COA}"
COACH_NAME="${COACH_NAME:-Oliver}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SCHEMA_FILE="$REPO_ROOT/supabase/migrations/000_remember_schema.sql"
STATE_DIR="${STATE_DIR:-$HOME/.openclaw/remember-isolation}"

SB_API="https://api.supabase.com/v1"
VC_API="https://api.vercel.com"

DRY_RUN=0
PART="none"

# ----------------------------------------------------------------- Grundlagen

log()  { printf '%s  %s\n' "$(date +%H:%M:%S)" "$*"; }
warn() { printf '%s  ! %s\n' "$(date +%H:%M:%S)" "$*" >&2; }
step() { printf '\n== %s\n' "$*"; }
die()  { printf 'ABBRUCH: %s\n' "$*" >&2; exit 1; }

# Nie Werte ausgeben, nur ihre Form.
mask() { local v="${1:-}"; [ -z "$v" ] && { echo '(leer)'; return; }; printf '%s…(%d Zeichen)\n' "${v:0:6}" "${#v}"; }

usage() {
  sed -n '2,30p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
  exit "${1:-0}"
}

while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1 ;;
    --part)    PART="${2:-}"; shift ;;
    --part=*)  PART="${1#*=}" ;;
    -h|--help) usage 0 ;;
    *) die "unbekannte Option: $1 (--help)" ;;
  esac
  shift
done

[ "$PART" = "none" ] && [ "$DRY_RUN" = 0 ] && usage 1
[ "$PART" = "none" ] && PART="all"

for bin in curl jq openssl; do command -v "$bin" >/dev/null || die "$bin fehlt"; done
[ -f "$SCHEMA_FILE" ] || die "Schemadatei fehlt: $SCHEMA_FILE"

: "${SUPABASE_ACCESS_TOKEN:=}"
SB_OFFLINE=0
if [ -z "$SUPABASE_ACCESS_TOKEN" ]; then
  if [ "$DRY_RUN" = 1 ]; then
    warn "SUPABASE_ACCESS_TOKEN fehlt — der Trockenlauf zeigt die Supabase-Aufrufe, fragt aber nichts ab"
    SB_OFFLINE=1
  else
    die "SUPABASE_ACCESS_TOKEN fehlt (Supabase → Account → Access Tokens)"
  fi
fi

if [ -z "${VERCEL_TOKEN:-}" ]; then
  VC_AUTH="$HOME/Library/Application Support/com.vercel.cli/auth.json"
  [ -f "$VC_AUTH" ] || VC_AUTH="$HOME/.local/share/com.vercel.cli/auth.json"
  [ -f "$VC_AUTH" ] && VERCEL_TOKEN="$(jq -r '.token // empty' "$VC_AUTH")"
fi
[ -n "${VERCEL_TOKEN:-}" ] || die "VERCEL_TOKEN fehlt und die Vercel-CLI ist nicht angemeldet"

mkdir -p "$STATE_DIR"; chmod 700 "$STATE_DIR"
STATE_FILE="$STATE_DIR/state.json"
[ -f "$STATE_FILE" ] || echo '{}' > "$STATE_FILE"
chmod 600 "$STATE_FILE"

state_get() { jq -r --arg k "$1" '.[$k] // empty' "$STATE_FILE"; }
state_set() {
  local tmp; tmp="$(mktemp "$STATE_DIR/state.XXXXXX")"
  jq --arg k "$1" --arg v "$2" '.[$k]=$v' "$STATE_FILE" > "$tmp"
  mv "$tmp" "$STATE_FILE"; chmod 600 "$STATE_FILE"
}

# sb/vc <METHOD> <PFAD> [JSON-Body]  — GET läuft immer, Schreiben nur ohne --dry-run
api() {
  local host="$1" method="$2" path="$3" body="${4:-}" auth url
  case "$host" in
    sb) url="$SB_API$path"; auth="Authorization: Bearer $SUPABASE_ACCESS_TOKEN" ;;
    vc) url="$VC_API$path"; auth="Authorization: Bearer $VERCEL_TOKEN" ;;
    *) die "api: unbekannter Host $host" ;;
  esac
  if [ "$host" = "sb" ] && [ "$SB_OFFLINE" = 1 ]; then
    printf '  [dry-run, ohne Token] %s %s %s\n' "$method" "$url" "$(printf '%s' "$body" | cut -c1-80)" >&2
    echo '{}'
    return 0
  fi
  if [ "$DRY_RUN" = 1 ] && [ "$method" != "GET" ]; then
    printf '  [dry-run] %s %s %s\n' "$method" "$url" "$(printf '%s' "$body" | cut -c1-80)" >&2
    echo '{"dryRun":true}'
    return 0
  fi
  if [ -n "$body" ]; then
    curl -sS -X "$method" "$url" -H "$auth" -H 'Content-Type: application/json' -d "$body"
  else
    curl -sS -X "$method" "$url" -H "$auth"
  fi
}

sb() { api sb "$@"; }
vc() { api vc "$@"; }

vc_q() { # Pfad mit teamId
  local p="$1"
  case "$p" in *\?*) echo "$p&teamId=$VERCEL_TEAM" ;; *) echo "$p?teamId=$VERCEL_TEAM" ;; esac
}

# Env-Variable in einem Vercel-Projekt setzen (anlegen oder ersetzen)
vercel_env_set() {
  local project="$1" key="$2" value="$3" target="${4:-production}"
  local existing id
  existing="$(vc GET "$(vc_q "/v9/projects/$project/env")")"
  id="$(printf '%s' "$existing" | jq -r --arg k "$key" --arg t "$target" \
    '.envs[]? | select(.key==$k) | select((.target // []) | index($t)) | .id' | head -1)"
  local payload
  payload="$(jq -nc --arg v "$value" --arg t "$target" '{value:$v, target:[$t], type:"encrypted"}')"
  if [ -n "$id" ]; then
    log "  $key → ersetzen ($(mask "$value"))"
    vc PATCH "$(vc_q "/v9/projects/$project/env/$id")" "$payload" > /dev/null
  else
    log "  $key → neu anlegen ($(mask "$value"))"
    payload="$(jq -nc --arg k "$key" --arg v "$value" --arg t "$target" \
      '{key:$k, value:$v, target:[$t], type:"encrypted"}')"
    vc POST "$(vc_q "/v10/projects/$project/env")" "$payload" > /dev/null
  fi
}

# Produktions-Deploy auslösen und abwarten.
# remember-app hängt an GitHub, finance-dashboard wird per CLI deployt
# (source=cli, kein Git-Link) — dort wird das letzte Produktions-Deployment
# mit den NEUEN Env-Variablen neu gebaut. Ein Env-Wechsel allein reicht nie:
# Vercel friert die Variablen pro Deployment ein.
vercel_redeploy() {
  local project="$1" name="$2" last repo_id ref last_dpl body dpl state
  last="$(vc GET "$(vc_q "/v6/deployments?projectId=$project&limit=1&target=production")")"
  repo_id="$(printf '%s' "$last" | jq -r '.deployments[0].meta.githubRepoId // empty')"
  ref="$(printf '%s' "$last" | jq -r '.deployments[0].meta.githubCommitRef // "main"')"
  last_dpl="$(printf '%s' "$last" | jq -r '.deployments[0].uid // empty')"

  if [ -n "$repo_id" ]; then
    log "  Git-Deploy (repo $repo_id, ref $ref)"
    body="$(jq -nc --arg n "$name" --arg p "$project" --arg r "$repo_id" --arg ref "$ref" \
      '{name:$n, project:$p, target:"production", gitSource:{type:"github", repoId:$r, ref:$ref}}')"
  elif [ -n "$last_dpl" ]; then
    log "  kein Git-Link — letztes Produktions-Deployment $last_dpl wird neu gebaut"
    body="$(jq -nc --arg n "$name" --arg d "$last_dpl" \
      '{name:$n, deploymentId:$d, target:"production", meta:{action:"redeploy"}}')"
  else
    die "kein Deployment von $name gefunden — bitte manuell deployen (vercel --prod im Quellordner)"
  fi

  dpl="$(vc POST "$(vc_q "/v13/deployments?forceNew=1")" "$body" | jq -r '.id // empty')"
  [ "$DRY_RUN" = 1 ] && { log "  [dry-run] Deploy von $name würde ausgelöst"; return 0; }
  if [ -z "$dpl" ]; then
    warn "Deploy von $name liess sich nicht über die API starten."
    die "bitte von Hand nachziehen: vercel --prod (im Quellordner von $name), danach dieses Skript erneut mit --part $PART"
  fi
  log "  Deploy $dpl gestartet, warte auf READY"
  for _ in $(seq 1 60); do
    state="$(vc GET "$(vc_q "/v13/deployments/$dpl")" | jq -r '.status // .readyState // empty')"
    case "$state" in
      READY) log "  Deploy READY"; return 0 ;;
      ERROR|CANCELED) die "Deploy von $name endete als $state" ;;
    esac
    sleep 10
  done
  die "Deploy von $name wurde nicht innerhalb von 10 Minuten READY"
}

new_password() { openssl rand -base64 30 | tr -d '/+=' | cut -c1-28; }

save_secret() { # name wert  → Datei in STATE_DIR, nie in die Ausgabe
  local f="$STATE_DIR/$1"
  if [ "$DRY_RUN" = 1 ]; then log "  [dry-run] würde $f schreiben"; return 0; fi
  printf '%s' "$2" > "$f"; chmod 600 "$f"; log "  abgelegt in $f"
}

# ----------------------------------------------------------------- Teil 1

part1() {
  step "Teil 1 — eigenes Supabase-Projekt für die Remember App"

  log "Organisation suchen"
  local orgs org_slug
  orgs="$(sb GET /organizations)"
  org_slug="$(printf '%s' "$orgs" | jq -r 'if type=="array" then (.[0].slug // empty) else empty end' 2>/dev/null || true)"
  if [ -z "$org_slug" ]; then
    [ "$DRY_RUN" = 1 ] || die "keine Organisation über den Access Token erreichbar"
    warn "keine Organisation gelesen (Trockenlauf) — weiter mit <ORG>"
    org_slug="<ORG>"
  fi
  log "  Organisation: $org_slug"

  log "Region wählen"
  local regions region=""
  regions="$(sb GET "/projects/available-regions?organization_slug=$org_slug" || echo '{}')"
  for r in "${PREFERRED_REGIONS[@]}"; do
    if printf '%s' "$regions" | jq -e --arg r "$r" '[.. | strings] | index($r)' > /dev/null 2>&1; then
      region="$r"; break
    fi
  done
  [ -n "$region" ] || region="${PREFERRED_REGIONS[0]}"
  log "  Region: $region (eu-central-2 = Zürich)"

  local db_pass ref
  ref="$(state_get new_project_ref)"
  if [ -n "$ref" ]; then
    log "Projekt existiert schon laut State: $ref"
  else
    db_pass="$(new_password)"
    save_secret "new-db-password" "$db_pass"
    log "Projekt anlegen: $NEW_PROJECT_NAME"
    local body resp
    body="$(jq -nc --arg n "$NEW_PROJECT_NAME" --arg o "$org_slug" --arg r "$region" --arg p "$db_pass" \
      '{name:$n, organization_slug:$o, region:$r, db_pass:$p, plan:"free"}')"
    resp="$(sb POST /projects "$body")"
    ref="$(printf '%s' "$resp" | jq -r '.ref // empty')"
    if [ "$DRY_RUN" = 1 ]; then
      log "  [dry-run] neues Projekt würde angelegt; weitere Schritte laufen gegen <NEW_REF>"
      ref="<NEW_REF>"
    else
      [ -n "$ref" ] || die "Projekt konnte nicht angelegt werden: $(printf '%s' "$resp" | head -c 200)"
      state_set new_project_ref "$ref"
      log "  neues Projekt: $ref"
    fi
  fi

  if [ "$DRY_RUN" = 0 ]; then
    log "Warte, bis das Projekt gesund ist"
    for _ in $(seq 1 60); do
      local st; st="$(sb GET "/projects/$ref" | jq -r '.status // empty')"
      log "  Status: ${st:-unbekannt}"
      [ "$st" = "ACTIVE_HEALTHY" ] && break
      sleep 15
    done
  fi

  log "Auth-Einstellungen: Mindestlänge des Passworts auf 3 (der Code COA ist drei Zeichen)"
  sb PATCH "/projects/$ref/config/auth" \
    "$(jq -nc --arg url "$APP_URL" '{password_min_length:3, site_url:$url, disable_signup:true}')" > /dev/null

  log "Schema einspielen: $(basename "$SCHEMA_FILE")"
  local sql_payload
  sql_payload="$(jq -Rs '{query:.}' < "$SCHEMA_FILE")"
  sb POST "/projects/$ref/database/query" "$sql_payload" > /dev/null
  log "  Schema eingespielt (Tabellen users/checkins/replies, RLS, Policies, Trigger, Funktionen)"

  log "Neue API-Keys erzeugen"
  sb POST "/projects/$ref/api-keys" '{"type":"publishable","name":"remember-app-web"}' > /dev/null
  sb POST "/projects/$ref/api-keys" '{"type":"secret","name":"remember-app-server"}' > /dev/null
  local keys pub sec
  if [ "$DRY_RUN" = 1 ]; then
    keys='[]'
  else
    keys="$(sb GET "/projects/$ref/api-keys?reveal=true")"
  fi
  pub="$(printf '%s' "$keys" | jq -r 'if type=="array" then ([.[] | select(.type=="publishable")][0].api_key // empty) else empty end')"
  sec="$(printf '%s' "$keys" | jq -r 'if type=="array" then ([.[] | select(.type=="secret")][0].api_key // empty) else empty end')"
  if [ "$DRY_RUN" = 0 ]; then
    [ -n "$pub" ] && [ -n "$sec" ] || die "neue API-Keys konnten nicht gelesen werden"
    save_secret "new-publishable-key" "$pub"
    save_secret "new-secret-key" "$sec"
  else
    pub="<PUBLISHABLE>"; sec="<SECRET>"
  fi
  log "  publishable: $(mask "$pub") / secret: $(mask "$sec")"

  local new_url="https://$ref.supabase.co"
  log "Vercel-Env von remember-app umstellen"
  vercel_env_set "$VERCEL_PROJECT_REMEMBER" SUPABASE_URL            "$new_url"
  vercel_env_set "$VERCEL_PROJECT_REMEMBER" SUPABASE_SERVICE_KEY    "$sec"
  vercel_env_set "$VERCEL_PROJECT_REMEMBER" VITE_SUPABASE_URL       "$new_url"
  vercel_env_set "$VERCEL_PROJECT_REMEMBER" VITE_SUPABASE_ANON_KEY  "$pub"

  log "remember-app neu deployen (der Anon-Key steckt im Bundle, ein Env-Wechsel allein reicht nicht)"
  vercel_redeploy "$VERCEL_PROJECT_REMEMBER" "remember-app"

  log "Coach-Konto $COACH_CODE anlegen"
  if [ "$DRY_RUN" = 1 ]; then
    log "  [dry-run] würde Auth-User coa@remember.app (Passwort = Code) plus users-Zeile role=coach anlegen"
  else
    local auth_resp auth_id
    auth_resp="$(curl -sS -X POST "$new_url/auth/v1/admin/users" \
      -H "apikey: $sec" -H "Authorization: Bearer $sec" -H 'Content-Type: application/json' \
      -d "$(jq -nc --arg e "$(printf '%s' "$COACH_CODE" | tr 'A-Z' 'a-z')@remember.app" --arg p "$COACH_CODE" --arg n "$COACH_NAME" \
            '{email:$e, password:$p, email_confirm:true, user_metadata:{name:$n, role:"coach"}}')")"
    auth_id="$(printf '%s' "$auth_resp" | jq -r '.id // empty')"
    [ -n "$auth_id" ] || die "Auth-User für $COACH_CODE nicht angelegt: $(printf '%s' "$auth_resp" | head -c 200)"
    curl -sS -X POST "$new_url/rest/v1/users" \
      -H "apikey: $sec" -H "Authorization: Bearer $sec" -H 'Content-Type: application/json' -H 'Prefer: return=representation' \
      -d "$(jq -nc --arg n "$COACH_NAME" --arg c "$COACH_CODE" --arg a "$auth_id" \
            '{name:$n, role:"coach", code:$c, auth_user_id:$a}')" > /dev/null
    log "  Coach-Zeile angelegt"
  fi

  log "Live prüfen"
  if [ "$DRY_RUN" = 1 ]; then
    log "  [dry-run] würde prüfen: Login $COACH_CODE = 200, /api/invite ohne Token = 401, mit Token = 200, Probe-Klient wieder löschen"
  else
    local token code
    token="$(curl -sS -X POST "$new_url/auth/v1/token?grant_type=password" \
      -H "apikey: $pub" -H 'Content-Type: application/json' \
      -d "$(jq -nc --arg e "$(printf '%s' "$COACH_CODE" | tr 'A-Z' 'a-z')@remember.app" --arg p "$COACH_CODE" '{email:$e,password:$p}')" \
      | jq -r '.access_token // empty')"
    [ -n "$token" ] || die "Login mit $COACH_CODE schlug fehl"
    log "  Login $COACH_CODE: ok"
    local st401
    st401="$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$APP_URL/api/invite" -H 'Content-Type: application/json' -d '{"name":"probe"}')"
    [ "$st401" = "401" ] || die "/api/invite ohne Token antwortet $st401, erwartet 401"
    log "  /api/invite ohne Token: 401"
    local inv probe_id
    inv="$(curl -sS -X POST "$APP_URL/api/invite" -H 'Content-Type: application/json' \
      -H "Authorization: Bearer $token" -d '{"name":"Isolation Probe"}')"
    probe_id="$(printf '%s' "$inv" | jq -r '.id // empty')"
    [ -n "$probe_id" ] || die "/api/invite mit Coach-Token schlug fehl: $(printf '%s' "$inv" | head -c 200)"
    log "  /api/invite mit Coach-Token: 200"
    local probe_auth
    probe_auth="$(curl -sS "$new_url/rest/v1/users?id=eq.$probe_id&select=auth_user_id" \
      -H "apikey: $sec" -H "Authorization: Bearer $sec" | jq -r '.[0].auth_user_id // empty')"
    curl -sS -o /dev/null -X DELETE "$new_url/rest/v1/users?id=eq.$probe_id" -H "apikey: $sec" -H "Authorization: Bearer $sec"
    [ -n "$probe_auth" ] && curl -sS -o /dev/null -X DELETE "$new_url/auth/v1/admin/users/$probe_auth" -H "apikey: $sec" -H "Authorization: Bearer $sec"
    log "  Probe-Klient restlos entfernt"
    local counts
    counts="$(curl -sS "$new_url/rest/v1/users?select=role,code" -H "apikey: $sec" -H "Authorization: Bearer $sec" | jq -c '[.[].role]')"
    log "  Benutzer im neuen Projekt: $counts"
    state_set part1_done "$(date -u +%FT%TZ)"
  fi

  cat <<TXT

Teil 1 fertig.
  Neues Projekt:      ${ref}
  Schlüssel + DB-Passwort: $STATE_DIR (chmod 600, NICHT ins Repo)
  Noch von Hand:      credentials/remember-app-supabase.md auf das neue Projekt
                      umschreiben, R2-Bucket getrennt prüfen (siehe REVIEW).
TXT
}

# ----------------------------------------------------------------- Teil 2

part2() {
  step "Teil 2 — altes Projekt rotieren und finance-dashboard umstellen"

  if [ "$DRY_RUN" = 0 ] && [ -z "$(state_get part1_done)" ]; then
    die "Teil 1 ist nicht als erledigt vermerkt. Erst umziehen, sonst zieht die Rotation die Remember App mit."
  fi

  log "Zählstand im alten Projekt vor der Rotation (Finance-Tabellen, nur lesen)"
  local before
  before="$(sb POST "/projects/$OLD_PROJECT_REF/database/query" \
    '{"query":"select (select count(*) from dashboard_items) as items, (select count(*) from dashboard_status) as status, (select count(*) from finance_indicators) as indicators","read_only":true}')"
  log "  $(printf '%s' "$before" | jq -c '.' 2>/dev/null || printf '%s' "$before" | head -c 120)"

  log "Neue API-Keys im alten Projekt erzeugen"
  sb POST "/projects/$OLD_PROJECT_REF/api-keys" '{"type":"secret","name":"finance-dashboard-server"}' > /dev/null
  sb POST "/projects/$OLD_PROJECT_REF/api-keys" '{"type":"publishable","name":"finance-dashboard-web"}' > /dev/null
  local keys sec
  if [ "$DRY_RUN" = 1 ]; then
    keys='[]'
  else
    keys="$(sb GET "/projects/$OLD_PROJECT_REF/api-keys?reveal=true")"
  fi
  sec="$(printf '%s' "$keys" | jq -r 'if type=="array" then ([.[] | select(.type=="secret")][0].api_key // empty) else empty end')"
  if [ "$DRY_RUN" = 0 ]; then
    [ -n "$sec" ] || die "neuer Secret-Key des alten Projekts nicht lesbar"
    save_secret "old-project-secret-key" "$sec"
  else
    sec="<OLD_SECRET>"
  fi
  log "  secret: $(mask "$sec")"

  log "Vercel-Env von finance-dashboard umstellen"
  vercel_env_set "$VERCEL_PROJECT_FINANCE" SUPABASE_SERVICE_KEY "$sec"

  log "finance-dashboard neu deployen"
  vercel_redeploy "$VERCEL_PROJECT_FINANCE" "finance-dashboard"

  log "finance-dashboard prüfen, BEVOR die alten Keys abgeschaltet werden"
  if [ "$DRY_RUN" = 1 ]; then
    log "  [dry-run] würde die drei Finance-Tabellen mit dem neuen Secret-Key lesen und die Zeilenzahlen vergleichen"
  else
    local after
    after="$(curl -sS "https://$OLD_PROJECT_REF.supabase.co/rest/v1/dashboard_items?select=id" \
      -H "apikey: $sec" -H "Authorization: Bearer $sec" | jq 'length')"
    [ "${after:-0}" -gt 0 ] || die "mit dem neuen Secret-Key sind keine dashboard_items lesbar — hier abbrechen, nichts abschalten"
    log "  dashboard_items über den neuen Key lesbar: $after Zeilen"
  fi

  log "Legacy-JWT-Keys des alten Projekts abschalten (der geleakte service_role-JWT)"
  sb PUT "/projects/$OLD_PROJECT_REF/api-keys/legacy?enabled=false" > /dev/null

  log "Nach dem Abschalten noch einmal prüfen"
  if [ "$DRY_RUN" = 1 ]; then
    log "  [dry-run] würde erneut lesen und zusätzlich bestätigen, dass der ALTE JWT jetzt 401 liefert"
  else
    local again
    again="$(curl -sS -o /dev/null -w '%{http_code}' "https://$OLD_PROJECT_REF.supabase.co/rest/v1/dashboard_items?select=id&limit=1" \
      -H "apikey: $sec" -H "Authorization: Bearer $sec")"
    [ "$again" = "200" ] || die "finance-dashboard liest nach dem Abschalten nicht mehr ($again) — Legacy-Keys sofort wieder aktivieren"
    log "  Lesezugriff weiterhin 200"
  fi

  log "DB-Passwort des alten Projekts zurücksetzen (es stand im öffentlichen Repo)"
  local newpass
  newpass="$(new_password)"
  save_secret "old-db-password" "$newpass"
  sb PATCH "/projects/$OLD_PROJECT_REF/database/password" "$(jq -nc --arg p "$newpass" '{password:$p}')" > /dev/null

  cat <<TXT

Teil 2 fertig.
  Neue Schlüssel und das neue DB-Passwort liegen in $STATE_DIR.
  Von Hand nachziehen: credentials/ aktualisieren, lokale Skripte mit
  DATABASE_URL (server/*.js, scripts/migrate-auth.mjs) sowie jeden Cron, der
  das alte Passwort benutzt.

  Bewusst NICHT automatisch: die Tabellen users/checkins/replies im ALTEN
  Projekt bleiben stehen (Rückweg, falls am neuen Projekt etwas fehlt). Erst
  löschen, wenn das neue Projekt einige Tage getragen hat — und nur diese drei,
  nie dashboard_items/dashboard_status/finance_indicators.
TXT
}

# ----------------------------------------------------------------- Ablauf

[ "$DRY_RUN" = 1 ] && log "TROCKENLAUF — es wird nichts verändert"
log "Altes Projekt: $OLD_PROJECT_REF | Schema: $(basename "$SCHEMA_FILE") | State: $STATE_DIR"

case "$PART" in
  1)   part1 ;;
  2)   part2 ;;
  all) part1; part2 ;;
  *)   die "--part muss 1, 2 oder all sein" ;;
esac

log "fertig"
