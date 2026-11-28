import json
import sys
from pathlib import Path
sys.path.append(str(Path(__file__).resolve().parent.parent))

from harness.parametrix_mcp_bridge import ParametrixRealHarness, AeroTurbineCADStep

def run_smoke_test():
    print("=== SMOKE TEST: Qwen2.5-Coder-0.5B-Instruct + Schema Fechado + Trava Anti-Preset ===")
    harness = ParametrixRealHarness("http://localhost:3000")
    
    # 1. Valida geração determinística do Qwen 0.5B para o Step 1
    test_prompt = (
        "<|im_start|>system\nKERNEL PARAMETRIX CAD STUDIO (AS9100). Responda APENAS JSON AeroTurbineCADStep. "
        "PROIBIDO presets.<|im_end|>\n"
        "<|im_start|>user\nStep 1: Crie cubo NURBS raio 65mm, comprimento 55mm para rotor UGEE1000BR.<|im_end|>\n"
        "<|im_start|>assistant\n"
    )
    out: AeroTurbineCADStep = harness.generator(test_prompt)
    dumped = out.model_dump_json()
    
    assert out.step_id == 1, f"Esperado step_id=1, recebido {out.step_id}"
    assert out.mcp_tool == "cad.create_nurbs_hub", f"Tool incorreta: {out.mcp_tool}"
    assert out.stop_token == "<|vuc_check|>", "Token de pausa VUC ausente"
    assert "preset" not in dumped.lower(), "Violação: tentativa de referência a preset"
    print(f"[OK] Saída JSON fechada do Qwen 0.5B validada: {dumped}")

    # 2. Valida que o servidor MCP bloqueia allowPresets=True (Regra 6)
    blocked_resp = harness._call_mcp_rpc("cad.create_nurbs_hub", {"dim_hub_radius_mm": 65.0}, req_id=999)
    # Injeta allowPresets=True manualmente para testar a trava do servidor
    import urllib.request
    req = urllib.request.Request(
        "http://localhost:3000/api/mcp",
        data=json.dumps({
            "jsonrpc": "2.0",
            "id": 1000,
            "method": "tools/call",
            "params": {
                "name": "cad.create_nurbs_hub",
                "arguments": {"allowPresets": True, "normStandard": "AS9100", "phaseLock": "CAD_ONLY"}
            }
        }).encode("utf-8"),
        headers={"Content-Type": "application/json"},
        method="POST"
    )
    with urllib.request.urlopen(req) as resp:
        err_data = json.loads(resp.read().decode("utf-8"))
        assert err_data.get("error", {}).get("code") == -32001, "Falha: Servidor MCP não bloqueou preset externo!"
    print("[OK] Trava anti-preset (Regra 6) confirmada no servidor MCP.")
    print("=== QWEN 0.5B E HARNESS HOMOLOGADOS PARA PRODUÇÃO ===")

if __name__ == "__main__":
    run_smoke_test()
