#!/bin/sh
set -e
systemctl stop tasktornado-agent >/dev/null 2>&1 || true
systemctl disable tasktornado-agent >/dev/null 2>&1 || true
exit 0
