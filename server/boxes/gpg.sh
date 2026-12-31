#!/usr/bin/env bash
# Put here by Cortex. Git runs this instead of gpg: Cortex makes the signature, so the key is not in the box.
if [[ " $* " != *" -bsau "* ]]; then exec gpg "$@"; fi # anything but signing, such as checking a signature

read -r url token < ~/.cortex/address
curl --silent --show-error --fail-with-body --header "Authorization: Bearer $token" \
  --data-binary @- "$url/sign" || exit 1
printf '\n[GNUPG:] SIG_CREATED \n' >&2 # git looks for this
