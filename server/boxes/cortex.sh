#!/usr/bin/env bash
# Opens one of your sessions in its agent's own interface.
# Usage: cortex [session id]     Without an id it shows a list to choose from.
#        cortex browser --help   A browser for agents.
set -euo pipefail

if [ "${1:-}" = browser ]; then
  shift
  exec ~/.cortex/browser "$@"
fi

read -r url token < ~/.cortex/address
ask() {
  local answer code=0
  answer=$(curl --silent --fail-with-body --header "Authorization: Bearer $token" "$@") || code=$?
  if [ "$code" = 22 ]; then
    echo "$answer" >&2
  elif [ "$code" != 0 ]; then
    echo "Cortex is not connected to this box. Is it running?" >&2
  else
    echo "$answer"
  fi
  return "$code"
}

id=${1:-}
if [ -z "$id" ]; then
  list=$(ask "$url/sessions")
  if [ -z "$list" ]; then
    echo "This box has no sessions yet. Start one in Cortex."
    exit
  fi
  mapfile -t rows <<< "$list" # each is an id, a tab and a title
  COLUMNS=1
  PS3="Number: "
  select title in "${rows[@]#*$'\t'}"; do
    if [ -n "$title" ]; then break; fi
  done
  if [ -z "${title:-}" ]; then exit 1; fi
  id=${rows[REPLY - 1]%%$'\t'*}
fi

busy=$(ask "$url/sessions/$id")
if [ -n "$busy" ]; then
  read -rp "$busy Stop it and go on here? [y/N] " answer
  if [[ "$answer" != [yY]* ]]; then exit; fi
fi
command=$(ask --request POST "$url/sessions/$id${busy:+?stop}")
exec bash -c "$command"
