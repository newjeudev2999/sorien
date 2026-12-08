#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"; node gen.mjs
clang --target=wasm32 -O3 -nostdlib -ffreestanding -Wall -Wno-unused -Wl,--no-entry -Wl,--export=prove -Wl,--export=in_ptr -Wl,--export=out_ptr -Wl,-z,stack-size=1048576 -o sorien.wasm stark.c
mkdir -p ../app/public/zk && cp sorien.wasm ../app/public/zk/sorien.wasm
