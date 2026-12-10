set -eu
export LC_ALL=C
unit=$1 bin=$2 workdir=$3 action=$4 name=${5:-} limit=${6:-}
pid=$(systemctl show -p MainPID --value -- "$unit")
root=''
asset=''
case "$pid" in
  ''|0|*[!0-9]*) ;;
  *)
    if [ -r "/proc/$pid/environ" ]; then
      root="/proc/$pid/root"
      entry=$(grep -za -m 1 '^xray\.location\.asset=' "/proc/$pid/environ" | tr -d '\000')
      if [ -z "$entry" ]; then
        entry=$(grep -za -m 1 '^XRAY_LOCATION_ASSET=' "/proc/$pid/environ" | tr -d '\000')
      fi
      asset=${entry#*=}
      bin=$(readlink -- "/proc/$pid/exe") || exit 1
      workdir=$(readlink -- "/proc/$pid/cwd") || exit 1
    fi ;;
esac
if [ -z "$root" ]; then
  # Unit Environment values come from systemd, never from evaluating shell text.
  unit_env=$(systemctl show -p Environment --value -- "$unit")
  for key in 'xray\.location\.asset' XRAY_LOCATION_ASSET; do
    asset=$(printf '%s\n' "$unit_env" | sed -nE "s/(^|.*[[:space:]])\"$key=([^\"]*)\"([[:space:]].*|$)/\2/p")
    [ -n "$asset" ] || asset=$(printf '%s\n' "$unit_env" | sed -nE "s/(^|.*[[:space:]])$key=([^[:space:]]+)([[:space:]].*|$)/\2/p")
    [ -z "$asset" ] || break
  done
  bin=$(realpath -e -- "$bin") || exit 1
fi
case "$asset" in
  '') if [ -n "${entry:-}" ]; then asset=$workdir; else asset=$(dirname -- "$bin"); fi ;;
  /*) ;;
  *) asset="$workdir/$asset" ;;
esac
set -- "$asset" /usr/local/share/xray /usr/share/xray /opt/share/xray

if [ "$action" = list ]; then
  for dir do
    if [ -d "$root$dir" ]; then
      find -H "$root$dir" -maxdepth 1 \( -type f -o -type l \) -iname '*.dat' -printf '%f\n'
    fi
  done | sort -u | head -n 512
  exit
fi

for dir do
  path="$root$dir/$name"
  [ -e "$path" ] || continue
  [ -f "$path" ] && [ "$(stat -Lc %s -- "$path")" -le "$limit" ] || exit 2
  case "$action" in
    hash) sha256sum -- "$path" | cut -d ' ' -f 1 ;;
    read) head -c "$((limit + 1))" -- "$path" ;;
    *) exit 2 ;;
  esac
  exit
done
exit 2
