#!/usr/bin/env bash
# Takes about 5 minutes.
set -euo pipefail
cd "$(dirname "$0")"; t=$(mktemp -d)
clang --target=wasm32 -O3 -DAUDIT -nostdlib -ffreestanding -Wall -Wno-unused -Wl,--no-entry -Wl,--export=in_ptr -Wl,--export=probe -Wl,--export=honest -Wl,-z,stack-size=1048576 -o "$t/audit.wasm" stark.c
node audit.mjs "$t/audit.wasm"
