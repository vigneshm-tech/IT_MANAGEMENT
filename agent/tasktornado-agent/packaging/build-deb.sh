#!/usr/bin/env bash
# Builds the .deb with what a Debian box already has: dpkg-deb.
#
# Run from agent/tasktornado-agent after `npm run dist` (which bundles the JS and
# builds the single executable). The RPM uses nfpm on the same binary; this script
# exists so a `.deb` can be produced without downloading a packaging tool.
set -euo pipefail

VERSION="${VERSION:-$(node -p "require('./package.json').version")}"
ARCH="${ARCH:-amd64}"
ROOT="dist/deb-staging"
OUT="dist/tasktornado-agent_${VERSION}_${ARCH}.deb"

test -x dist/tasktornado-agent || {
  echo "dist/tasktornado-agent is missing — run 'npm run dist' first." >&2
  exit 1
}

rm -rf "$ROOT"
install -D -m 0755 dist/tasktornado-agent "$ROOT/usr/bin/tasktornado-agent"
install -D -m 0644 packaging/linux/tasktornado-agent.service \
  "$ROOT/usr/lib/systemd/system/tasktornado-agent.service"
install -D -m 0644 packaging/linux/agent.json.example "$ROOT/etc/tasktornado/agent.json.example"
mkdir -p "$ROOT/var/lib/tasktornado"

mkdir -p "$ROOT/DEBIAN"
cat > "$ROOT/DEBIAN/control" <<CONTROL
Package: tasktornado-agent
Version: ${VERSION}
Section: admin
Priority: optional
Architecture: ${ARCH}
Maintainer: TaskTornado <support@tasktornado.app>
Depends: systemd
Installed-Size: $(du -sk "$ROOT/usr" | cut -f1)
Homepage: https://tasktornado.vercel.app
Description: TaskTornado server agent
 Collects the POS database snapshot (SQL Server and MySQL) and posts it to the
 TaskTornado portal, and reports the server's own inventory. Configure it in
 the portal under Servers -> Agents; the portal URL and API key are set once
 on the box with "tasktornado-agent ui" (http://127.0.0.1:8791).
CONTROL

cat > "$ROOT/DEBIAN/conffiles" <<'CONF'
CONF

cat > "$ROOT/DEBIAN/postinst" <<'POSTINST'
#!/bin/sh
set -e
systemctl daemon-reload >/dev/null 2>&1 || true
systemctl enable tasktornado-agent >/dev/null 2>&1 || true
if [ -f /etc/tasktornado/agent.json ]; then
  systemctl restart tasktornado-agent >/dev/null 2>&1 || true
else
  echo "tasktornado-agent: no /etc/tasktornado/agent.json yet."
  echo "tasktornado-agent: run 'tasktornado-agent ui', open http://127.0.0.1:8791, and enter the portal URL and API key."
fi
exit 0
POSTINST

cat > "$ROOT/DEBIAN/prerm" <<'PRERM'
#!/bin/sh
set -e
systemctl stop tasktornado-agent >/dev/null 2>&1 || true
systemctl disable tasktornado-agent >/dev/null 2>&1 || true
exit 0
PRERM

cat > "$ROOT/DEBIAN/postrm" <<'POSTRM'
#!/bin/sh
set -e
systemctl daemon-reload >/dev/null 2>&1 || true
# The configuration and the queue survive a purge: reinstalling must not mean
# re-entering the API key, and the portal is the real home of everything else.
exit 0
POSTRM

chmod 0755 "$ROOT/DEBIAN/postinst" "$ROOT/DEBIAN/prerm" "$ROOT/DEBIAN/postrm"

dpkg-deb --root-owner-group --build "$ROOT" "$OUT" >/dev/null
echo "$OUT"
dpkg-deb --info "$OUT" | sed -n '1,12p'
