set -eu
umask 077
export LC_ALL=C

op=$1 runtime=$2 target=$3 file=$4 service=$5 format=$6 bin=$7 workdir=$8 user=$9
group=${10} image=${11} containerfile=${12} arg=${13:-}
directory=$(dirname -- "$file")
name=$(basename -- "$file")
fail() { printf '%s\n' "$*" >&2; exit 1; }

[ -f "$file" ] && [ ! -L "$file" ] || fail 'Файл конфигурации отсутствует или является символьной ссылкой.'
[ "$(realpath -e -- "$file")" = "$file" ] || fail 'Файл конфигурации должен иметь канонический путь без ссылок.'
backupdir="$directory/.xvei-panel-backups-$name"

protected_directory() {
  path=$1
  while [ "$path" != / ]; do
    set -- $(stat -c '%u %a' -- "$path")
    [ "$1" = 0 ] && [ "$((0$2 & 022))" = 0 ] || return 1
    path=$(dirname -- "$path")
  done
}

read_config() {
  if [ -n "$arg" ]; then
    [ -d "$backupdir" ] && [ ! -L "$backupdir" ] && protected_directory "$backupdir" ||
      fail 'Каталог резервных копий недоступен.'
    source="$backupdir/$arg"
  else
    source=$file
  fi
  [ -f "$source" ] && [ ! -L "$source" ] || fail 'Файл не найден.'
  head -c 1048577 -- "$source"
}

if [ "$op" = read ]; then read_config; exit; fi
if [ "$op" = list ]; then
  [ -e "$backupdir" ] || exit 0
  [ -d "$backupdir" ] && [ ! -L "$backupdir" ] && protected_directory "$backupdir" ||
    fail 'Каталог резервных копий недоступен.'
  find "$backupdir" -maxdepth 1 -type f ! -name '.*' -printf '%f\n' | sort -r
  exit
fi
[ "$op" = backup ] || [ "$op" = apply ] || [ "$op" = validate ] || fail 'Неизвестная операция.'
[ "$(id -u)" = 0 ] || fail 'Для изменения конфигурации нужны права root или sudo.'
protected_directory "$directory" || fail 'Каталог конфигурации доступен для записи другим пользователям.'
[ ! -L "$backupdir" ] || fail 'Недопустимый каталог резервных копий.'
if [ ! -d "$backupdir" ]; then mkdir -m 700 -- "$backupdir" || [ -d "$backupdir" ]; fi
protected_directory "$backupdir" || fail 'Небезопасный каталог резервных копий.'
[ ! -L "$backupdir/.lock" ] || fail 'Недопустимый файл блокировки.'
exec 9>"$backupdir/.lock"
flock -n 9 || fail 'Этот конфиг уже изменяется. Повторите после завершения операции.'

hash() { sha256sum -- "$1" | cut -d ' ' -f 1; }
if [ "$op" = backup ]; then arg=$(hash "$file"); fi
[ -n "$arg" ] && [ "$(hash "$file")" = "$arg" ] || fail 'Конфигурация изменилась на сервере. Загрузите её заново.'

stage=''
vpn_stage=''
rollback_pending=0
backup=''
keep_backup=0
was_active=0
attempted_restart=0

unit_active() {
  if [ "$runtime" = systemd ]; then systemctl is-active --quiet "$target"
  else [ "$(docker inspect --format '{{.State.Running}}' "$target")" = true ]; fi
}

restart() {
  if [ "$runtime" = systemd ]; then systemctl restart -- "$target"
  else docker restart "$target" >/dev/null; fi
}

cleanup() {
  exit_code=$?
  trap - EXIT HUP INT TERM
  if [ "$rollback_pending" = 1 ]; then
    rollback=$(mktemp "$directory/.panel-rollback.XXXXXXXX")
    if cp --attributes-only --preserve=all -- "$file" "$rollback" &&
       cat -- "$backup" > "$rollback" && mv -fT -- "$rollback" "$file"; then
      if [ "$attempted_restart" = 0 ] || { restart && sleep 2 && unit_active; }; then
        printf '%s\n' 'Предыдущий конфиг восстановлен.' >&2
      else
        printf '%s\n' 'Предыдущий конфиг восстановлен, но служба не запускается. Откройте журнал.' >&2
      fi
    else
      printf 'Не удалось восстановить конфигурацию. Резервная копия: %s\n' "$backup" >&2
    fi
    rm -f -- "$rollback"
  fi
  if [ -n "$backup" ] && [ "$keep_backup" = 0 ]; then rm -f -- "$backup"; fi
  [ -z "$stage" ] || rm -f -- "$stage"
  if [ -n "$vpn_stage" ]; then rm -f -- "$vpn_stage/$name"; rmdir -- "$vpn_stage"; fi
  exit "$exit_code"
}

trap cleanup EXIT
trap 'exit 1' HUP INT TERM
save_backup() {
  backup=$(mktemp "$backupdir/$(date -u +%Y%m%dT%H%M%SZ)-XXXXXXXX")
  cat -- "$file" > "$backup"
  [ "$(hash "$backup")" = "$arg" ] && [ "$(hash "$file")" = "$arg" ] ||
    fail 'Конфигурация изменилась на сервере. Загрузите её заново.'
  keep_backup=1
}
if [ "$op" = backup ]; then
  save_backup
  basename -- "$backup"
  exit 0
fi
stage=$(mktemp "$directory/.panel-stage.XXXXXXXX.$name")
head -c 1048577 > "$stage"
[ "$(stat -c %s -- "$stage")" -le 1048576 ] || fail 'Конфигурация превышает 1 МБ.'
cp --attributes-only --preserve=all -- "$file" "$stage"

as_service() {
  (
    cd -- "$workdir"
    supplementary_groups=$(systemctl show -p SupplementaryGroups --value -- "$target")
    if [ -n "$supplementary_groups" ]; then
      primary_group=${group:-$(id -g "$user")}
      account_groups=$(getent initgroups "$user")
      groups=$(
        set -f
        set -- $account_groups
        shift
        set -- "$primary_group" "$@" $supplementary_groups
        IFS=,
        printf '%s' "$*"
      )
      setpriv --reuid "$user" --regid "$primary_group" --groups "$groups" -- "$@"
    elif [ "$user" = root ] && [ -z "$group" ]; then "$@"
    elif [ -n "$group" ]; then runuser -u "$user" -g "$group" -- "$@"
    else runuser -u "$user" -- "$@"; fi
  )
}

if [ "$runtime" = docker ]; then
  [ "$service" = xdns ] || fail 'Контейнер не поддерживается.'
  if [ -n "$user" ] && [ "$user" != root ]; then set -- --user "$user"; else set --; fi
  docker run --rm --network none --read-only "$@" --entrypoint "$bin" \
    --mount "type=bind,src=$stage,dst=$containerfile,readonly" "$image" \
    run -test -config "$containerfile"
else
  case "$service" in
    xray|xdns) as_service "$bin" run -test -config "$stage" ;;
    naive)
      if [ "$format" = caddyfile ]; then
        if [ "$target" = xvei-naive.service ] && [ "$bin" = /usr/local/bin/xvei-naive-caddy ] &&
           [ "$file" = /etc/xvei-naive/Caddyfile ] &&
           [ "$(systemctl show -p DynamicUser --value -- "$target")" = yes ]; then
          systemd-run --quiet --wait --pipe --collect --service-type=exec \
            --property=DynamicUser=yes --property=SupplementaryGroups=xraycert \
            --property="WorkingDirectory=$workdir" --property=RuntimeMaxSec=20s \
            -- "$bin" validate --config "$stage" --adapter caddyfile
        else
          as_service "$bin" validate --config "$stage" --adapter caddyfile
        fi
      else
        as_service "$bin" validate --config "$stage"
      fi ;;
    hysteria|turnable)
      printf '%s\n' 'Синтаксис проверен в панели. Проверка запуска выполняется при применении к работающей службе.' ;;
    wireguard|amneziawg)
      vpn_stage=$(mktemp -d "$directory/.panel-vpn.XXXXXXXX")
      cp -- "$stage" "$vpn_stage/$name"
      "$bin" strip "$vpn_stage/$name" >/dev/null ;;
    *) fail 'Служба не поддерживается.' ;;
  esac
fi

if [ "$op" = validate ]; then
  printf '%s\n' 'Конфигурация прошла доступные проверки.'
  exit
fi

if unit_active; then was_active=1; fi
if [ "$was_active" = 1 ] && { [ "$service" = wireguard ] || [ "$service" = amneziawg ]; } &&
   grep -Eiq '^[[:space:]]*SaveConfig[[:space:]]*=[[:space:]]*true([[:space:]]*(#.*)?)?$' "$file" "$stage"; then
  fail 'SaveConfig = true перезаписывает файл при остановке VPN. Остановите службу, перечитайте конфигурацию и повторите применение.'
fi
save_backup
rollback_pending=1
mv -fT -- "$stage" "$file"
stage=''
if [ "$was_active" = 1 ]; then
  attempted_restart=1
  restart || fail 'Ошибка перезапуска.'
  for attempt in 1 2 3; do
    sleep 1
    unit_active || fail 'Служба не запустилась с новым конфигом.'
  done
  if [ "$runtime" = docker ]; then
    mounted=$(docker cp "$target:$containerfile" - | tar -xO | sha256sum | cut -d ' ' -f 1)
    [ "$mounted" = "$(hash "$file")" ] || fail 'Контейнер не получил новый файл.'
    [ "$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{end}}' "$target")" != unhealthy ] ||
      fail 'Контейнер не прошёл проверку.'
  fi
fi
rollback_pending=0
if [ "$was_active" = 0 ]; then printf '%s\n' 'Служба оставлена остановленной.'; fi
printf 'Применено. Резервная копия %s\n' "$(basename -- "$backup")"
