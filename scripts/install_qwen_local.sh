#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="${PARAMETRIX_ROOT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
ROOT_DIR="$(cd "$ROOT_DIR" && pwd)"
LLAMA_TAG="${LLAMA_TAG:-b12608}"
BIN_DIR="$ROOT_DIR/models/llama-bin"
MODEL_DIR="$ROOT_DIR/models/qwen"
MODEL_VARIANT="${MODEL_VARIANT:-instruct}"
MODEL_TIER="${PARAMETRIX_QWEN_TIER:-auto}"
if [ "$MODEL_TIER" = "auto" ]; then
  MEMORY_GB="$(awk '/MemTotal:/ {printf "%.0f", $2 / 1024 / 1024}' /proc/meminfo 2>/dev/null || echo 0)"
  ACCELERATOR_PRESENT=0
  if command -v nvidia-smi >/dev/null 2>&1 || command -v rocminfo >/dev/null 2>&1 || command -v npu-smi >/dev/null 2>&1; then ACCELERATOR_PRESENT=1; fi
  if [ "$MEMORY_GB" -ge 32 ] || { [ "$MEMORY_GB" -ge 16 ] && [ "$ACCELERATOR_PRESENT" -eq 1 ]; }; then MODEL_TIER="7b"
  elif [ "$MEMORY_GB" -ge 8 ]; then MODEL_TIER="3b"
  elif [ "$MEMORY_GB" -ge 6 ]; then MODEL_TIER="1.5b"
  else MODEL_TIER="0.5b"
  fi
fi
if [ "$MODEL_VARIANT" = "coder" ] && [ "$MODEL_TIER" = "0.5b" ]; then
  MODEL_FILE="$MODEL_DIR/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"
  MODEL_URL="https://huggingface.co/Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF/resolve/main/qwen2.5-coder-0.5b-instruct-q4_k_m.gguf"
  MODEL_ID="qwen2.5-coder-0.5b-instruct-q4"
  MODEL_REPO="Qwen/Qwen2.5-Coder-0.5B-Instruct-GGUF"
else
  case "$MODEL_TIER" in
    7b) MODEL_ID="qwen2.5-7b-instruct-q4"; MODEL_REPO="Qwen/Qwen2.5-7B-Instruct-GGUF"; MODEL_NAME="qwen2.5-7b-instruct-q4_k_m.gguf" ;;
    3b) MODEL_ID="qwen2.5-3b-instruct-q4"; MODEL_REPO="Qwen/Qwen2.5-3B-Instruct-GGUF"; MODEL_NAME="qwen2.5-3b-instruct-q4_k_m.gguf" ;;
    1.5b) MODEL_ID="qwen2.5-1.5b-instruct-q4"; MODEL_REPO="Qwen/Qwen2.5-1.5B-Instruct-GGUF"; MODEL_NAME="qwen2.5-1.5b-instruct-q4_k_m.gguf" ;;
    0.5b) MODEL_ID="qwen2.5-0.5b-instruct-q4"; MODEL_REPO="Qwen/Qwen2.5-0.5B-Instruct-GGUF"; MODEL_NAME="qwen2.5-0.5b-instruct-q4_k_m.gguf" ;;
    *) echo "ERRO: PARAMETRIX_QWEN_TIER inválido: $MODEL_TIER (use auto, 0.5b, 1.5b, 3b ou 7b)." >&2; exit 2 ;;
  esac
  MODEL_FILE="$MODEL_DIR/$MODEL_NAME"
  MODEL_URL="https://huggingface.co/$MODEL_REPO/resolve/main/$MODEL_NAME"
fi

mkdir -p "$BIN_DIR" "$MODEL_DIR"

ARCH="$(uname -m)"
case "$ARCH" in
  x86_64|amd64)
    ASSET_NAME="llama-${LLAMA_TAG}-bin-ubuntu-x64.tar.gz"
    ;;
  aarch64|arm64)
    ASSET_NAME="llama-${LLAMA_TAG}-bin-ubuntu-arm64.tar.gz"
    ;;
  *)
    echo "ERRO: Arquitetura nao suportada automaticamente ($ARCH)." >&2
    exit 1
    ;;
esac

BIN_URL="https://github.com/ggml-org/llama.cpp/releases/download/${LLAMA_TAG}/${ASSET_NAME}"
TARBALL_PATH="$ROOT_DIR/models/${ASSET_NAME}"

if [ ! -x "$BIN_DIR/llama-cli" ] && [ ! -x "$BIN_DIR/llama-completion" ]; then
  echo "[Qwen-$MODEL_TIER] Baixando binario llama.cpp (${LLAMA_TAG} / ${ARCH})..."
  curl -fL --retry 3 --retry-delay 2 -C - -o "$TARBALL_PATH" "$BIN_URL"
  TMP_EXTRACT="$ROOT_DIR/models/.extract_llama_tmp"
  rm -rf "$TMP_EXTRACT"
  mkdir -p "$TMP_EXTRACT"
  tar -xzf "$TARBALL_PATH" -C "$TMP_EXTRACT"
  find "$TMP_EXTRACT" \( -type f -o -type l \) \( -name "llama-*" -o -name "*.so*" \) -exec cp -af {} "$BIN_DIR/" \;
  for f in "$BIN_DIR"/*.so.1.0.0; do
    [ -e "$f" ] || continue
    ln -sf "$(basename "$f")" "${f%.0.0}"
    ln -sf "$(basename "${f%.0.0}")" "${f%.1.0.0}"
  done
  chmod +x "$BIN_DIR"/llama-* 2>/dev/null || true
  rm -rf "$TMP_EXTRACT" "$TARBALL_PATH"
fi

if [ ! -s "$MODEL_FILE" ] || [ "$(wc -c < "$MODEL_FILE")" -lt 300000000 ]; then
  echo "[Qwen-$MODEL_TIER] Baixando pesos GGUF $MODEL_ID (Q4_K_M; seleção automática por RAM/acelerador)..."
  curl -fL --retry 3 --retry-delay 2 -C - -o "$MODEL_FILE" "$MODEL_URL"
fi

CLI_BIN="$BIN_DIR/llama-completion"
if [ ! -x "$CLI_BIN" ]; then
  CLI_BIN="$BIN_DIR/llama-cli"
fi

MODEL_BYTES="$(wc -c < "$MODEL_FILE")"
MODEL_SHA256="$(sha256sum "$MODEL_FILE" | awk '{print $1}')"
CLI_SHA256="$(sha256sum "$CLI_BIN" | awk '{print $1}')"

cat > "$MODEL_DIR/manifest.json" <<EOF
{
  "modelId": "${MODEL_ID}",
  "hfRepo": "${MODEL_REPO}",
  "ggufFile": "models/qwen/$(basename "$MODEL_FILE")",
  "ggufBytes": ${MODEL_BYTES},
  "ggufSha256": "${MODEL_SHA256}",
  "binaryPath": "models/llama-bin/$(basename "$CLI_BIN")",
  "binarySha256": "${CLI_SHA256}",
  "llamaTag": "${LLAMA_TAG}",
  "arch": "${ARCH}",
  "installedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
}
EOF

if command -v node >/dev/null 2>&1 && [ -f "$ROOT_DIR/scripts/runtime-profile.mjs" ]; then
  PARAMETRIX_ROOT_DIR="$ROOT_DIR" node "$ROOT_DIR/scripts/runtime-profile.mjs" > "$MODEL_DIR/runtime-profile.json" || true
fi

echo "[Qwen-$MODEL_TIER] Binario: $CLI_BIN"
echo "[Qwen-$MODEL_TIER] Modelo: $MODEL_FILE (${MODEL_BYTES} bytes, sha256=${MODEL_SHA256})"
LD_LIBRARY_PATH="$BIN_DIR:${LD_LIBRARY_PATH:-}" "$CLI_BIN" --version 2>&1 | head -n 5 || true
