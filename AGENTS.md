# AGENTS.md — Parametrix CAD Studio (UGEE1000BR / AS9100)

## 1. Visão Geral do Repositório
Plataforma paramétrica full-stack para modelagem NURBS, visualização no **Editor 3D IX** e verificação matemática determinística **SCOOBIII / VUC**, controlada via **MCP HTTP JSON-RPC 2.0** (`POST /api/mcp`).

## 2. Regras Invioláveis para Agentes de Código
- **Zero Presets ou Modelos Externos:** É estritamente proibido carregar presets prontos da UI ou importar geometrias externas (`.step`, `.stl`, `.ipt`) para cumprir o entregável do rotor **UGEE1000BR**. Defina sempre `allowPresets: false`.
- **Escopo de Fase (`CAD_ONLY`):** Implemente e execute apenas operações de modelagem sólida/NURBS e validação geométrica. Não acione módulos de CAM CNC, Robótica KUKA ou Pegada de Carbono (LCA).
- **Norma Técnica Obrigatória:** `Aeroespacial AS9100` com classe de tolerância geométrica `ISO 2768-f` (Fina) e material `Titânio`.
- **Prova Geométrica Obrigatória (VUC):** Toda alteração no estado 3D deve invocar `src/kernel/scoobiiiVuc.ts` e `src/kernel/layerTolerances.ts`. Se `jacobianPositive !== true` ou `safetyFactor < 1.5`, a operação deve retornar erro `VUC_REJECT`.
- **Auditoria Visual e de Rotas:** Nenhuma entrega é homologada sem o log completo em `audit_logs/mcp_tool_routes.jsonl` e a gravação em vídeo do **Editor 3D IX** + **ScoobiiiVucModal**.

## 3. Mapa de Arquivos Críticos
- `src/server/mcpAeroCadHandler.ts` — Endpoint JSON-RPC 2.0 (`POST /api/mcp`) e travas de governança.
- `src/kernel/scoobiiiVuc.ts` — Motor de prova matemática determinística (Cox-de Boor, Jacobiano, Von Mises, SF).
- `src/kernel/curvatureOptimizer.ts` — Cálculo de curvatura Gaussiana $K$, Média $H$ e Energia de Willmore.
- `src/kernel/layerTolerances.ts` — Validação GD&T ISO 2768 e erro cordal NURBS ($e_{\text{chord}}$).
- `harness/parametrix_mcp_bridge.py` — Orquestrador Python que conecta `Qwen2.5-Coder-0.5B-Instruct` via `Outlines` ao MCP e grava o vídeo via Playwright.

## 4. Comandos de Build e Validação
- **Iniciar Servidor Parametrix:** `npm run dev` (porta padrão `3000`)
- **Smoke Test do Qwen 0.5B + VUC:** `python tests/smoke_test_qwen_vuc.py`
- **Executar Pipeline Certificado (Produção):** `python harness/parametrix_mcp_bridge.py`
