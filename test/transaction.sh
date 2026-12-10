#!/bin/sh
set -eu

fixture=$(mktemp -d /opt/xvei-panel-test.XXXXXXXX)
trap 'rm -rf -- "$fixture"' EXIT

cat > "$fixture/systemctl" <<'MOCK'
#!/bin/sh
set -eu
case "$1" in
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
    "$fixture/xray" / root '' '' '' "$2"
}

original=$(digest)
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
printf '%s\n' 'Configuration transaction and rollback passed.'
