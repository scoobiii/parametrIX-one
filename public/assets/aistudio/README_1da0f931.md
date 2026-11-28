# Pipeline Determinístico CAD — Rotor UGEE1000BR (Parametrix + Qwen2.5-Coder-0.5B + SCOOBIII/VUC)

Pacote completo de produção para construção paramétrica CAD do **Rotor da Turbina UGEE1000BR da Aero Concepts (1 MW Etanol)** com validação matemática determinística **SCOOBIII / VUC (AS9100)**.

## Estrutura do Pacote
- `harness/parametrix_mcp_bridge.py`: Orquestrador Python que conecta o `Qwen2.5-Coder-0.5B-Instruct` (via decodificação restrita `Outlines`) ao endpoint `POST /api/mcp`, intercepta cada etapa com `<|vuc_check|>`, registra todas as rotas em `audit_logs/mcp_tool_routes.jsonl` e grava o vídeo do **Editor 3D IX** + **Modal SCOOBIII/VUC** via Playwright.
- `server/mcpAeroCadHandler.ts`: Handler TypeScript JSON-RPC 2.0 para o Parametrix CAD Studio. Bloqueia presets externos (`allowPresets: false`), trava em `CAD_ONLY` e invoca `scoobiiiVuc.ts`, `layerTolerances.ts` e `curvatureOptimizer.ts`.
- `tests/smoke_test_qwen_vuc.py`: Teste de homologação pré-produção do modelo `Qwen2.5-Coder-0.5B-Instruct` e das travas de segurança do servidor MCP.
- `prompts/client_deliverable_ugee1000br.txt`: Especificação de entrada do entregável do cliente.
- `setup_and_run.sh`: Script automatizado de instalação, smoke test e execução de produção.

## Como Executar
1. Registre `handleMcpAeroRequest` de `server/mcpAeroCadHandler.ts` na rota `POST /api/mcp` do seu servidor Parametrix CAD Studio e inicie-o na porta `3000`.
2. Execute:
```bash
chmod +x setup_and_run.sh
./setup_and_run.sh
```
