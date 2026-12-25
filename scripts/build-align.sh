#!/bin/bash
# Native macOS only. The app gets a signed standalone binary and the en-US
# model; neither Python nor a runtime download is needed.
set -euo pipefail
cd "$(dirname "$0")/.."
dir="$PWD/src-tauri/target/align"
src="$dir/pocketsphinx-5.1.1"
dest="$dir/lc-align-$(rustc -vV | awk '/^host:/{print $2}')"
mkdir -p "$dir"
if [[ ! -f "$dir/ps.tar.gz" ]]; then
  curl -fLS --retry 2 'https://files.pythonhosted.org/packages/61/e7/13e0e787ff467218de880310d79cba14424f13b87171ac44af0bde1e428c/pocketsphinx-5.1.1.tar.gz' -o "$dir/ps.tar.gz.part"
  mv "$dir/ps.tar.gz.part" "$dir/ps.tar.gz"
fi
(cd "$dir"; echo '675778b309a22dfc9b7d37f7621976bba491d2a5f8c59696bd77fd6d07271355  ps.tar.gz' | shasum -a256 -c -)
main="$PWD/src-tauri/align.c"
if [[ ! -x "$dest" || "$dest" -ot "$main" || "$dest" -ot "$0" || ! -f "$dir/model/LICENSE" ]]; then
  tar xzf "$dir/ps.tar.gz" -C "$dir"
  mkdir -p "$dir/pocketsphinx" "$dir/model"
  # Equivalent to the release configure headers for LP64 little-endian Darwin.
  cat > "$dir/config.h" <<'HEADER'
#define DEFAULT_RADIX 12
#define PS_USE_THREAD_LOCAL_RNG 1
#define HAVE_LONG_LONG 1
#define HAVE_POPEN 1
#define HAVE_SNPRINTF 1
#define HAVE_SYS_STAT_H 1
#define HAVE_SYS_TYPES_H 1
#define HAVE_UNISTD_H 1
#define HAVE_INTTYPES_H 1
#define HAVE_STDINT_H 1
#define SIZEOF_LONG 8
#define SIZEOF_LONG_LONG 8
#define PACKAGE_VERSION "5.1.1"
#define PACKAGE_NAME "PocketSphinx"
#define PACKAGE_STRING "PocketSphinx 5.1.1"
HEADER
  cp "$dir/config.h" "$dir/pocketsphinx/sphinx_config.h"
  (
    cd "$src/src"
    # Use upstream's exact source list (including pregenerated lexer/parser).
    sources=()
    while IFS= read -r file; do sources+=("$file"); done < <(grep -E '^[a-zA-Z0-9_/]+\.c$' CMakeLists.txt)
    cc -O3 -I. -I../include -I"$dir" -DHAVE_CONFIG_H "$main" "${sources[@]}" -o "$dest.tmp"
  )
  cp -R "$src/model/en-us/en-us" "$dir/model/"
  cp "$src/model/en-us/cmudict-en-us.dict" "$src/model/en-us/en-us.lm.bin" "$src/LICENSE" "$dir/model/"
  mv "$dest.tmp" "$dest"
fi
