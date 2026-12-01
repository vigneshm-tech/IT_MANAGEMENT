#!/bin/sh
set -e
systemctl daemon-reload >/dev/null 2>&1 || true
systemctl enable tasktornado-agent >/dev/null 2>&1 || true
if [ -f /etc/tasktornado/agent.json ]; then
  systemctl restart tasktornado-agent >/dev/null 2>&1 || true
else
  echo "tasktornado-agent: run 'tasktornado-agent ui', open http://127.0.0.1:8791,"
  echo "tasktornado-agent: and enter the portal URL and API key."
fi
exit 0
