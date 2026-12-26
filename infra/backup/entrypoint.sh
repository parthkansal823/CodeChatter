#!/bin/sh
# Run one-off operations or one backup per local calendar day after 03:00.
# Rechecking the clock avoids DST drift; the persisted attempt day survives restart.
# A backup that fails is tried again an hour later, up to three times that day.
set -eu
script_dir=$(CDPATH='' cd -- "$(dirname "$0")" && pwd)
case "${1:-schedule}" in
  now) shift; [ "$#" -eq 0 ] || exit 2; exec "$script_dir/backup.sh";;
  restore) shift; exec "$script_dir/restore.sh" "$@";;
  schedule) [ "$#" -eq 0 ] || shift;;
  *) printf 'usage: backup [schedule|now|restore <file> [--into-live]]\n' >&2; exit 2;;
esac
[ "$#" -eq 0 ] || exit 2
BACKUP_DIR=${BACKUP_DIR:-/backups}
BACKUP_TZ=${BACKUP_TZ:-UTC}
case "$BACKUP_TZ" in ''|/*|*..*|*[!a-zA-Z0-9_+/-]*) printf 'backup FAILED: invalid time zone\n' >&2; exit 1;; esac
[ -f "/usr/share/zoneinfo/$BACKUP_TZ" ] || { printf 'backup FAILED: unknown time zone\n' >&2; exit 1; }
export TZ="$BACKUP_TZ"
mkdir -p "$BACKUP_DIR"
trap 'exit 0' INT TERM
retry_seconds=3600 poll_seconds=30
if [ "${BACKUP_TEST_MODE:-}" = 1 ]; then retry_seconds=2 poll_seconds=1; fi
# "day tries-left when": what is left to try, kept beside the backups so that a restart remembers it.
attempt() {
  if "$script_dir/backup.sh"; then
    rm -f "$BACKUP_DIR/retry"
  elif [ "$1" -gt 0 ]; then
    printf '%s %s %s\n' "$today" "$1" "$(($(date +%s) + retry_seconds))" >"$BACKUP_DIR/.retry.$$"
    mv -f "$BACKUP_DIR/.retry.$$" "$BACKUP_DIR/retry"
    printf 'backup will be tried again in %ss (%s left today)\n' "$retry_seconds" "$1" >&2
  else
    rm -f "$BACKUP_DIR/retry"
    printf 'backup given up for today; the next is tomorrow\n' >&2
  fi
}
printf 'backup schedule: 03:00 in %s\n' "$BACKUP_TZ"
while :; do
  today=$(date +%F)
  hour=$(date +%H)
  last_day=$(cat "$BACKUP_DIR/last-scheduled-day" 2>/dev/null || :)
  if [ "$hour" -ge 3 ] && [ "$today" != "$last_day" ]; then
    printf '%s\n' "$today" >"$BACKUP_DIR/.last-scheduled-day.$$"
    mv -f "$BACKUP_DIR/.last-scheduled-day.$$" "$BACKUP_DIR/last-scheduled-day"
    attempt 3
  elif [ -f "$BACKUP_DIR/retry" ]; then
    retry_day='' left='' due=''
    read -r retry_day left due <"$BACKUP_DIR/retry" || :
    case "$left$due" in ''|*[!0-9]*) left='' ;; esac
    if [ "$retry_day" != "$today" ] || [ -z "$left" ] || [ -z "$due" ]; then
      rm -f "$BACKUP_DIR/retry"
    elif [ "$(date +%s)" -ge "$due" ]; then
      attempt "$((left - 1))"
    fi
  fi
  sleep "$poll_seconds" & wait "$!" || :
done
