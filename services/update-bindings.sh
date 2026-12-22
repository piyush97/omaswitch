#!/usr/bin/env bash
# Inputs are data, not shell code. Replace only the file the user reviewed.
# Expects: update-bindings.sh <path> <orig_bytes>, with stdin = original + updated.
set -eu
path=$1
orig_bytes=$2
fail() { printf '%s\n' "$*" >&2; exit 1; }
[[ $orig_bytes =~ ^[0-9]+$ ]] || fail 'Invalid byte length for bindings update.'
path=$(realpath -e -- "$path") || fail 'Bindings file not found.'
[[ -f $path ]] || fail 'Bindings file is not a regular file.'
runtime_dir=${XDG_RUNTIME_DIR:-${TMPDIR:-/tmp}}
mkdir -p -- "$runtime_dir"
lock_key=$(printf '%s' "$path" | sha256sum | cut -d' ' -f1)
exec {lock}>"$runtime_dir/omaswitch-bindings-$lock_key.lock"
flock -n "$lock" || fail 'Another OmaSwitch binding change is running.'
stdin_file=$(mktemp -- "$runtime_dir/omaswitch-stdin-XXXXXX")
orig_file=$(mktemp -- "$runtime_dir/omaswitch-orig-XXXXXX")
upd_file=$(mktemp -- "$runtime_dir/omaswitch-upd-XXXXXX")
stage=""
trap 'rm -f -- "$stage" "$stdin_file" "$orig_file" "$upd_file"' EXIT
cat > "$stdin_file"
head -c "$orig_bytes" "$stdin_file" > "$orig_file"
tail -c "+$((orig_bytes + 1))" "$stdin_file" > "$upd_file"
cmp -s -- "$path" "$orig_file" || fail 'Bindings changed on disk. Review them and try again.'
before=$(hyprctl configerrors) || fail 'Could not read current Hyprland configuration errors.'
backup=$(mktemp -- "$path.omaswitch-$(date +%Y%m%d-%H%M%S)-XXXXXX.bak")
cp -p -- "$path" "$backup" || fail 'Could not back up bindings. No changes made.'
cmp -s -- "$backup" "$orig_file" || fail 'Bindings changed during setup. No changes made.'
stage=$(mktemp -- "$path.omaswitch-XXXXXX")
cp -p -- "$backup" "$stage"
cat -- "$upd_file" > "$stage"
cmp -s -- "$path" "$backup" || fail 'Bindings changed during setup. No changes made.'
mv -fT -- "$stage" "$path"
if hyprctl reload >/dev/null && after=$(hyprctl configerrors); then
  errors=$(awk 'function trim(s) { gsub(/^[[:space:]]+|[[:space:]]+$/, "", s); return s }
    FILENAME == ARGV[1] { seen[trim($0)] = 1; next }
    { line = trim($0); if (line != "" && !(line in seen)) print line }' \
    <(printf '%s\n' "$before") <(printf '%s\n' "$after")) || errors='Could not compare Hyprland configuration errors.'
  if [[ -z $errors ]]; then exit 0; fi
else
  errors='Could not reload or validate the Hyprland configuration.'
fi
cmp -s -- "$path" "$upd_file" || fail "Bindings changed after setup. Not overwriting them. Backup: $backup"
if ! cp -p -- "$backup" "$stage" || ! mv -fT -- "$stage" "$path"; then
  fail "Could not restore bindings. Restore this backup manually: $backup"
fi
hyprctl reload >/dev/null || fail "Bindings restored, but Hyprland could not reload. Backup: $backup"
fail "Hyprland rejected the new bindings, so OmaSwitch put your file back:
$errors"
