# shellcheck shell=bash
# Shared by the checkout and the self-contained download. Keep the helper on
# the user's selected Node. Only Electron setup can use another installation.
holon_web_runtime() {
  local os="$1" node=node npm=npm dir version
  local original="$PATH" PATH
  if [[ "$os" == WSL ]]; then node=node.exe; npm=npm.cmd; fi
  for dir in "" /opt/homebrew/bin /usr/local/bin; do
    if [[ -n "$dir" && "$os" != Darwin ]]; then break; fi
    PATH="${dir:+$dir:}$original"
    command -v "$npm" >/dev/null || continue
    version=$("$node" --version 2>/dev/null) || continue
    if [[ "$version" =~ ^v([0-9]+)\.([0-9]+)\. ]] &&
       (( BASH_REMATCH[1] > 22 || (BASH_REMATCH[1] == 22 && BASH_REMATCH[2] >= 12) )); then
      printf '%s\n' "$PATH"
      return 0
    fi
  done
  return 1
}
