#!/usr/bin/env bash
# ONBOARD ANTI-CAGADA — Parametrix CAD Studio
# Diagnóstico somente leitura: não instala, remove, mata processos ou troca Node.
# Inclui perfil MOBILE_LITE para Android/Termux/Proot com baixa infraestrutura.

PASSED=0
FAILED=0
TOTAL=0
AUDIENCE="${1:-all}"

case "$AUDIENCE" in
  all|user|devops|agent) ;;
  *)
    echo "Uso: $0 [all|user|devops|agent]" >&2
    exit 2
    ;;
esac

section() {
  echo
  echo "===== $1 ====="
}

teste() {
  TOTAL=$((TOTAL + 1))
  local label="$1"
  local command="$2"
  if eval "$command" >/dev/null 2>&1; then
    echo "PASS TESTE $TOTAL: $label"
    PASSED=$((PASSED + 1))
  else
    echo "FAIL TESTE $TOTAL: $label"
    FAILED=$((FAILED + 1))
  fi
}

info() {
  echo "INFO: $*"
}

export PATH="/usr/bin:/bin:/usr/sbin:/sbin:$PATH"
hash -r 2>/dev/null || true

section "ONBOARD PARAMETRIX — AMBIENTE ANTES DE EXECUTAR"
echo "Data: $(date)"
echo "Diretório: $(pwd)"
echo "Perfil: $AUDIENCE"
echo "Este script é somente leitura. Ele não corrige Node nem instala dependências."

section "RUNTIME MULTIPLATAFORMA"
teste "Esta em parametrIX" "[ -f ./package.json ] && [ -f ./server.ts ]"
teste "Sistema operacional suportado" "node -e 'process.exit([\"linux\",\"darwin\",\"win32\"].includes(process.platform) ? 0 : 1)' 2>/dev/null"
teste "Node existe" "command -v node"
teste "Node em arquitetura ARM64 ou x64" "node -e 'process.exit([\"arm64\",\"x64\"].includes(process.arch) ? 0 : 1)' 2>/dev/null"
teste "Node >= 24.12" "node -e 'const [a,b]=process.versions.node.split(\".\").map(Number); process.exit(a > 24 || (a === 24 && b >= 12) ? 0 : 1)' 2>/dev/null"
teste "Node não é o executável Termux" "[ \"$(node -p 'process.execPath' 2>/dev/null)\" != /data/data/com.termux/files/usr/bin/node ]"
teste "npm existe" "command -v npm"
teste "tsx local existe" "[ -x ./node_modules/.bin/tsx ]"

section "DEPENDÊNCIAS NATIVAS E BUILD"
teste "package.json tem build/dev" "grep -q '\"build\"' package.json && grep -q '\"dev\"' package.json"
teste "Vite executável" "[ -x ./node_modules/.bin/vite ]"
teste "Binding Rolldown nativo para a plataforma" "find node_modules -type f -path \"*binding-$(node -p 'process.platform')-$(node -p 'process.arch')-*\" -name '*.node' -print -quit 2>/dev/null | grep -q ."
teste "server.ts não vazio" "[ -s server.ts ]"
teste "vite.config.ts existe" "[ -f vite.config.ts ]"
teste ".npmrc usa legacy-peer-deps" "grep -q '^legacy-peer-deps=true' .npmrc 2>/dev/null"

section "QWEN NATIVO LOCAL — LLAMA.CPP + GGUF"
QWEN_BIN="./models/llama-bin/llama-completion"
[ -x "$QWEN_BIN" ] || QWEN_BIN="./models/llama-bin/llama-cli"
QWEN_MODEL="./models/qwen/qwen2.5-0.5b-instruct-q4_k_m.gguf"
teste "Binário llama.cpp Qwen existe" "[ -x \"$QWEN_BIN\" ]"
teste "Pesos Qwen2.5 0.5B Instruct GGUF existem" "[ -s \"$QWEN_MODEL\" ] && [ \$(wc -c < \"$QWEN_MODEL\") -gt 100000000 ]"
if [ -x "$QWEN_BIN" ] && [ -s "$QWEN_MODEL" ]; then
  info "Qwen nativo detectado: $QWEN_BIN + $QWEN_MODEL"
  info "Status HTTP: GET /api/local-llm/status"
  info "Inferência HTTP: POST /api/local-llm/infer"
else
  info "Qwen nativo ausente; instale com: npm run llm:install-qwen"
fi

section "RECURSOS DO DISPOSITIVO"
teste "Disco com mais de 1 GB livre" "[ \$(df -Pm . | awk 'NR==2 {print \$4}') -gt 1024 ]"
teste "RAM disponível acima de 500 MB" "[ \$(free -m | awk '/^Mem:/ {print \$7}') -gt 500 ]"

section "ACELERAÇÃO AUTOMÁTICA QWEN"
if [ -f scripts/runtime-profile.mjs ] && command -v node >/dev/null 2>&1; then
  RUNTIME_PROFILE="$(node scripts/runtime-profile.mjs 2>/dev/null || true)"
  QWEN_TIER="$(printf '%s' "$RUNTIME_PROFILE" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).execution.qwenModelTier)}catch{console.log("0.5b")}})')"
  ACCELERATOR="$(printf '%s' "$RUNTIME_PROFILE" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).execution.acceleratorKind)}catch{console.log("cpu")}})')"
  BACKEND="$(printf '%s' "$RUNTIME_PROFILE" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).execution.parallelBackend)}catch{console.log("cpu-threads")}})')"
  info "Acelerador selecionado: $ACCELERATOR; backend paralelo: $BACKEND; Qwen recomendado: $QWEN_TIER"
  info "Ordem de preferência: GPU → NPU/TPU → HVM2 declarado → CPU multithread; fallback seguro em 0.5B."
else
  info "Perfil de hardware indisponível; usar CPU multithread e Qwen 0.5B como fallback."
fi

section "ROTAS POR PERFIL"
case "$AUDIENCE" in
  user)
    echo "Usuário: npm run dev → http://localhost:3000"
    echo "Usuário: selecione o Harness em Motor & Chaves."
    ;;
  devops)
    echo "DevOps: npm run llm:install-qwen → npm run llm:status"
    echo "DevOps: npm run lint && npm test && npm run build"
    echo "DevOps: docker compose up --build"
    ;;
  agent)
    echo "Agente: GET /llms.txt → GET /api/agent/onboarding → POST /api/mcp"
    echo "Agente: POST /api/harness/run com engineId=local-llm"
    echo "Agente: confirme installed=true e ready=true antes de declarar Qwen nativo."
    ;;
  all)
    echo "Usuário: npm run dev → http://localhost:3000"
    echo "DevOps: npm run llm:install-qwen → npm run llm:status → npm run build"
    echo "Agente: GET /llms.txt → GET /api/agent/onboarding → POST /api/mcp"
    ;;
esac

section "RESULTADO DO ONBOARD"
echo "PASS: $PASSED / $TOTAL"
echo "FAIL: $FAILED / $TOTAL"

section "PERFIL MOBILE_LITE — ANDROID/TERMUX/PROOT"
cat <<'LITE'
Comando validado para baixa infraestrutura:

  termux-wake-lock
  export PATH=/usr/bin:/bin:/usr/sbin:/sbin
  NODE_OPTIONS="--max-old-space-size=384" \
    ./node_modules/.bin/tsx server.ts 2>&1 | tee /tmp/parametrix-server-lite.log

Regras do perfil Lite:
  - não usar --watch;
  - não executar npm install durante o boot;
  - não iniciar uma segunda instância na porta 3000;
  - manter o Termux em primeiro plano durante o teste;
  - validar com: curl -I http://127.0.0.1:3000/;
  - esperar HTTP 200 antes de abrir o Chrome.
LITE

section "LLM LOCAL OFFLINE — CAPACIDADE REAL"
if [ -f src/kernel/llmBootstrap.ts ] && grep -q "local-llm" src/kernel/llmBootstrap.ts; then
  info "Bootstrap/seletor local presente: recomenda tier e modelo por CPU/RAM/GPU."
else
  info "Bootstrap local não encontrado."
fi
if grep -q "localhost.*11434\|/api/generate\|local-llm/infer" server.ts src/components/AgentVoiceCommandBar.tsx 2>/dev/null; then
  info "Ponte local presente: Ollama/endpoint localhost e/ou llama.cpp nativo são suportados."
else
  info "Ponte local Ollama/llama.cpp não encontrada."
fi
if [ -x "./models/llama-bin/llama-completion" ] || [ -x "./models/llama-bin/llama-cli" ]; then
  echo "PASS LLM LOCAL: binário llama.cpp Qwen disponível no projeto"
  echo "INFO LLM LOCAL: confirme inferência com npm run llm:status e POST /api/local-llm/infer"
fi
if command -v curl >/dev/null 2>&1 && curl -fsS --max-time 1 http://127.0.0.1:11434/api/tags >/dev/null 2>&1; then
  echo "PASS LLM LOCAL: runtime Ollama respondeu em localhost:11434"
elif [ ! -x "./models/llama-bin/llama-completion" ] && [ ! -x "./models/llama-bin/llama-cli" ]; then
  echo "INFO LLM LOCAL: nenhum runtime Ollama respondeu em localhost:11434"
  echo "INFO LLM LOCAL: instale o Qwen nativo com npm run llm:install-qwen"
fi

if [ "$FAILED" -gt 0 ]; then
  echo "ONBOARD REPROVADO: corrija os itens FAIL antes de instalar ou iniciar."
  exit 1
fi

echo "ONBOARD APROVADO: ambiente compatível com o perfil MOBILE_LITE."
exit 0
