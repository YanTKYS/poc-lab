#!/bin/bash
# qpdf 12.4.4 を、公式の配布ソースから WebAssembly にする。開発用の端末や CI で使う（職員の端末では不要）。
#
#   ./qpdf-wasm/tools/build.sh [出力先]     要 docker・curl・sha256sum。約2分。
#
# ソース・コンテナ・依存（zlib 1.3.2、libjpeg 9f は Emscripten の定義でハッシュ照合される）を固定し、
# パッチは当てない。最後に、vendor/ と同じものができたかを SHA-256 で確かめる。
# 社内プロキシで独自の証明書が要るときは、CA_BUNDLE に証明書ファイルを指定する。
set -euo pipefail

VERSION=12.4.4
SOURCE_SHA256=a01a144904e591f075ffb9e9e559efb52996279badd88ac46d662d3bbc5e36ef
IMAGE=docker.io/emscripten/emsdk@sha256:f174124ff798a3ead1abef247d9a849c270b642d552fea500a42565ff210f765 # 6.0.8
JS_SHA256=59d28dd577657878bc2217ee76892eb02f8e806a75113ee72581baaab76475bb
WASM_SHA256=6b78d4673531989b673fbc711ab8cf4cb6cbe7ef88d1d3670d9def48660e271d

OUT=$(realpath -m "${1:-./qpdf-wasm-build}")
mkdir -p "$OUT"
curl -fsSL -o "$OUT/src.tar.gz" "https://github.com/qpdf/qpdf/releases/download/v$VERSION/qpdf-$VERSION.tar.gz"
echo "$SOURCE_SHA256  $OUT/src.tar.gz" | sha256sum -c

ARGS=(--rm --network host -v "$OUT:/out" -e "HTTPS_PROXY=${HTTPS_PROXY:-}" -e "https_proxy=${HTTPS_PROXY:-}")
if [ -n "${CA_BUNDLE:-}" ]; then ARGS+=(-v "$(realpath "$CA_BUNDLE"):/ca.crt:ro" -e SSL_CERT_FILE=/ca.crt -e REQUESTS_CA_BUNDLE=/ca.crt); fi

# 作業フォルダの場所も結果に影響し得るため、コンテナの中の /b に固定する
docker run "${ARGS[@]}" "$IMAGE" bash -euc "
mkdir -p /b && tar xzf /out/src.tar.gz -C /b && cd /b
embuilder build zlib libjpeg
F='-Oz -flto -fwasm-exceptions'
S=/emsdk/upstream/emscripten/cache/sysroot
emcmake cmake -S qpdf-$VERSION -B build -DCMAKE_BUILD_TYPE=Release -DCMAKE_C_FLAGS_RELEASE=-DNDEBUG -DCMAKE_CXX_FLAGS_RELEASE=-DNDEBUG \
  -DCMAKE_C_FLAGS=\"\$F\" -DCMAKE_CXX_FLAGS=\"\$F\" \
  -DCMAKE_EXE_LINKER_FLAGS=\"\$F -lworkerfs.js -sDYNAMIC_EXECUTION=0 -sMODULARIZE=1 -sEXPORT_NAME=createQpdfCore -sENVIRONMENT=web,worker,node -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=33554432 -sMAXIMUM_MEMORY=2147483648 -sSTACK_SIZE=2097152 -sINVOKE_RUN=0 -sEXIT_RUNTIME=0 -sFORCE_FILESYSTEM=1 -sINCOMING_MODULE_JS_API=wasmBinary,locateFile,print,printErr,thisProgram,instantiateWasm -sEXPORTED_RUNTIME_METHODS=FS,callMain,WORKERFS\" \
  -DBUILD_SHARED_LIBS=OFF -DBUILD_STATIC_LIBS=ON -DBUILD_DOC=OFF -DINSTALL_CMAKE_PACKAGE=OFF -DINSTALL_EXAMPLES=OFF -DINSTALL_MANUAL=OFF -DINSTALL_PKGCONFIG=OFF \
  -DREQUIRE_CRYPTO_NATIVE=ON -DUSE_IMPLICIT_CRYPTO=OFF -DPKG_CONFIG_EXECUTABLE=/usr/bin/false \
  -DLIBJPEG_H_PATH=\$S/include -DLIBJPEG_LIB_PATH=\$S/lib/wasm32-emscripten/libjpeg.a -DZLIB_H_PATH=\$S/include -DZLIB_LIB_PATH=\$S/lib/wasm32-emscripten/libz.a
cmake --build build --target qpdf -j\$(nproc)
cp build/qpdf/qpdf.js build/qpdf/qpdf.wasm /out/
"
ls -l "$OUT/qpdf.js" "$OUT/qpdf.wasm"
printf '%s  %s\n%s  %s\n' "$JS_SHA256" "$OUT/qpdf.js" "$WASM_SHA256" "$OUT/qpdf.wasm" | sha256sum -c
