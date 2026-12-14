#!/bin/sh
set -eu

fixture=$(mktemp -d /opt/xvei-panel-test.XXXXXXXX)
trap 'rm -rf -- "$fixture"' EXIT

cat > "$fixture/systemctl" <<'MOCK'
#!/bin/sh
set -eu
case "$1" in
  show)
    [ "$2 $3 $4 $5 $6" = '-p SupplementaryGroups --value -- xray.service' ]
    printf '%s\n' "${TEST_SUPPLEMENTARY_GROUPS:-}" ;;
  is-active) [ ! -f "$TEST_CONFIG.failed" ] ;;
  restart)
    if grep -q bad-activation "$TEST_CONFIG"; then
      touch "$TEST_CONFIG.failed"
      exit 1
    fi
    rm -f -- "$TEST_CONFIG.failed" ;;
  *) exit 2 ;;
esac
MOCK
cat > "$fixture/xray" <<'MOCK'
#!/bin/sh
set -eu
[ "$1" = run ] && [ "$2" = -test ] && [ "$3" = -config ]
[ "$(id -un)" = "${TEST_SERVICE_USER:-root}" ]
[ -r "$4" ]
! grep -q invalid "$4"
MOCK
chmod 700 "$fixture/systemctl" "$fixture/xray"
export PATH="$fixture:$PATH"
export TEST_CONFIG="$fixture/config.json"
printf '%s\n' '{"tag":"initial"}' > "$TEST_CONFIG"
chmod 640 "$TEST_CONFIG"

src=$(dirname "$(dirname "$(realpath "$0")")")
digest() { sha256sum -- "$TEST_CONFIG" | cut -d ' ' -f 1; }
manage() {
  sh "$src/app/apply.sh" "$1" systemd xray.service "$TEST_CONFIG" xray json5 \
    "$fixture/xray" / "${TEST_SERVICE_USER:-root}" '' '' '' "$2"
}

original=$(digest)
manual=$(manage backup '')
[ -n "$manual" ] && [ "$(manage list '')" = "$manual" ]
[ "$(manage read "$manual")" = "$(cat "$TEST_CONFIG")" ]
[ "$(digest)" = "$original" ]
printf '%s\n' '{"tag":"test"}' | manage validate "$original"
[ "$(digest)" = "$original" ]
printf '%s\n' '{"tag":"test"}' | manage apply "$original"
changed=$(digest)
[ "$changed" != "$original" ]
[ "$(stat -c '%a' "$TEST_CONFIG")" = 640 ]
if printf '%s\n' '{"tag":"conflict"}' | manage apply "$original"; then exit 1; fi
if printf '%s\n' '{"tag":"invalid"}' | manage apply "$changed"; then exit 1; fi
if printf '%s\n' '{"tag":"bad-activation"}' | manage apply "$changed"; then exit 1; fi
[ "$(digest)" = "$changed" ]
[ "$(stat -c '%a' "$TEST_CONFIG")" = 640 ]
id=$(manage list '' | tail -n 1)
[ "$(manage read "$id")" = '{"tag":"initial"}' ]
touch "$TEST_CONFIG.failed"
printf '%s\n' '{"tag":"repair-while-stopped"}' | manage apply "$changed"
[ "$(cat "$TEST_CONFIG")" = '{"tag":"repair-while-stopped"}' ]
[ -f "$TEST_CONFIG.failed" ]
rm -- "$TEST_CONFIG.failed"

chmod 711 "$fixture"
chmod 755 "$fixture/xray"
chgrp daemon "$TEST_CONFIG"
! runuser -u nobody -- test -r "$TEST_CONFIG" || exit 1
export TEST_SERVICE_USER=nobody TEST_SUPPLEMENTARY_GROUPS=daemon
changed=$(digest)
printf '%s\n' '{"tag":"protected"}' | manage validate "$changed"
printf '%s\n' '{"tag":"protected"}' | manage apply "$changed"
[ "$(cat "$TEST_CONFIG")" = '{"tag":"protected"}' ]
[ "$(stat -c '%U:%G %a' "$TEST_CONFIG")" = 'root:daemon 640' ]

export TEST_CONFIG="$fixture/wg0.conf"
cat > "$fixture/wg-quick" <<'MOCK'
#!/bin/sh
set -eu
[ "$1" = strip ] && [ "$(basename "$2")" = wg0.conf ] && grep -q '^\[Interface\]$' "$2"
MOCK
chmod 700 "$fixture/wg-quick"
printf '[Interface]\nSaveConfig = true\n' > "$TEST_CONFIG"
vpn_digest=$(digest)
vpn_transaction() {
  sh "$src/app/apply.sh" "$1" systemd wg-quick@wg0.service "$TEST_CONFIG" wireguard ini \
    "$fixture/wg-quick" / root '' '' '' "$vpn_digest"
}
printf '[Interface]\nListenPort = 12345\n' | vpn_transaction validate
if printf '[Interface]\nListenPort = 12345\n' | vpn_transaction apply; then exit 1; fi
[ "$(digest)" = "$vpn_digest" ]
printf '%s\n' 'Configuration transaction and rollback passed.'
