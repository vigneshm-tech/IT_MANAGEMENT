#!/bin/sh
set -e
systemctl daemon-reload >/dev/null 2>&1 || true
# /etc/tasktornado and /var/lib/tasktornado are kept: reinstalling must not mean
# re-entering the API key.
exit 0
