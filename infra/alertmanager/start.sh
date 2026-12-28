#!/bin/sh
# Writes Alertmanager's settings from the environment and starts it: who's told of an alert, through the mail server the
# app uses. What's secret (the mail password, the webhooks' addresses) goes in files only this container's user can read,
# never in the settings themselves, which its page shows. Used by compose.monitoring.yaml and compose.metrics.yaml.
#   ALERT_EMAIL          who gets the mail; several with commas between
#   ALERT_WEBHOOK_URL    also sent here: Slack and Discord are known by their address, anything else gets Alertmanager's JSON
#   ALERT_HEARTBEAT_URL  called every few minutes while all this works (Healthchecks and the like tell you when it stops)
#   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM  as the API's
set -eu
umask 077
dir=/tmp/alertmanager
config=$dir/alertmanager.yml
mkdir -p "$dir"

# A value from the environment, as YAML reads it.
quote() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/''/g")"; }

: "${ALERT_EMAIL:?set ALERT_EMAIL}" "${SMTP_HOST:?set SMTP_HOST}" "${MAIL_FROM:?set MAIL_FROM}"
port=${SMTP_PORT:-465}

{
  echo 'global:'
  echo "  smtp_smarthost: $(quote "$SMTP_HOST:$port")"
  echo "  smtp_from: $(quote "$MAIL_FROM")"
  if [ -n "${SMTP_USER:-}" ]; then
    printf '%s' "${SMTP_PASS:-}" >"$dir/smtp-password"
    echo "  smtp_auth_username: $(quote "$SMTP_USER")"
    echo "  smtp_auth_password_file: $dir/smtp-password"
  else
    # Only a mail server on this network goes without a password, and those have no certificate.
    echo '  smtp_require_tls: false'
  fi

  cat <<'YAML'

templates: [/etc/alertmanager/codechatter.tmpl]

route:
  receiver: people
  group_by: [alertname]
  group_wait: 30s
  group_interval: 5m
  repeat_interval: 24h
  routes:
    - matchers: ['alertname="CodeChatterWatchdog"']
      receiver: heartbeat
      group_wait: 0s
      group_interval: 1m
      repeat_interval: 4m
    - matchers: ['severity="critical"']
      receiver: people
      group_wait: 10s
      repeat_interval: 3h

# One trouble, one message: what follows from another alert isn't told as well.
inhibit_rules:
  - source_matchers: ['alertname="CodeChatterDiskFull"']
    target_matchers: ['alertname="CodeChatterDiskFilling"']
  - source_matchers: ['alertname="CodeChatterDatabaseDown"']
    target_matchers: ['alertname=~"CodeChatterApiHighErrorRate|CodeChatterApiSlow|CodeChatterCollabSlowStore"']

receivers:
  - name: people
    email_configs:
YAML
  echo "      - to: $(quote "$ALERT_EMAIL")"
  cat <<'YAML'
        send_resolved: true
        headers: { Subject: '{{ template "codechatter.subject" . }}' }
        text: '{{ template "codechatter.text" . }}'
        html: '{{ template "codechatter.html" . }}'
YAML

  if [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
    printf '%s' "$ALERT_WEBHOOK_URL" >"$dir/webhook"
    case "$ALERT_WEBHOOK_URL" in
      https://hooks.slack.com/*) cat <<YAML
    slack_configs:
      - api_url_file: $dir/webhook
        send_resolved: true
        title: '{{ template "codechatter.subject" . }}'
        text: '{{ template "codechatter.text" . }}'
YAML
        ;;
      https://discord.com/api/webhooks/* | https://discordapp.com/api/webhooks/*) cat <<YAML
    discord_configs:
      - webhook_url_file: $dir/webhook
        send_resolved: true
        title: '{{ template "codechatter.subject" . }}'
        message: '{{ template "codechatter.text" . }}'
YAML
        ;;
      *) cat <<YAML
    webhook_configs:
      - url_file: $dir/webhook
        send_resolved: true
YAML
        ;;
    esac
  fi

  echo '  - name: heartbeat'
  if [ -n "${ALERT_HEARTBEAT_URL:-}" ]; then
    printf '%s' "$ALERT_HEARTBEAT_URL" >"$dir/heartbeat"
    cat <<YAML
    webhook_configs:
      - url_file: $dir/heartbeat
        send_resolved: false
YAML
  fi
} >"$config"

# `check` only says whether the settings are right (scripts/test-monitoring.mjs).
if [ "${1:-}" = check ]; then exec amtool check-config "$config"; fi
# No cluster: there's one of these.
exec alertmanager --config.file="$config" --storage.path=/alertmanager --cluster.listen-address= "$@"
