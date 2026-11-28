import json
import sys
import urllib.request
from pathlib import Path

sys.path.append(str(Path(__file__).resolve().parent.parent))

from pydantic import ValidationError
from harness.parametrix_mcp_bridge import AeroTurbineCADStep, ParametrixRealHarness, RotorParameters


def run_smoke_test():
    print("=== SMOKE TEST: UGEE1000BR Blisk LPBF Schema + Trava Anti-Preset + Bloqueio Fir-Tree ===")

    # 1. Valida schema fechado Blisk LPBF sem fir-tree e com restrições overhang >= 45°
    schema = AeroTurbineCADStep.model_json_schema()
    schema_text = json.dumps(schema)
    assert "cad.apply_magic_pen_firtree" not in schema_text, "Violação: fir-tree ainda consta no schema!"
    assert "slot_width_mm" not in schema_text, "Violação: slot_width_mm ainda consta no schema!"
    assert "cad.boolean_fuse_blisk" in schema_text, "Tool cad.boolean_fuse_blisk ausente do schema!"

    valid_step = AeroTurbineCADStep(
        step_id=4,
        mcp_tool="cad.boolean_fuse_blisk",
        params=RotorParameters(),
    )
    assert valid_step.params.architecture == "Peça Única (Blisk)"
    assert valid_step.params.manufacturing_process == "LPBF"
    assert valid_step.params.overhang_min_deg >= 45.0
    print(f"[OK] Schema Blisk LPBF validado determinísticamente: {valid_step.model_dump_json()}")

    # 2. Rejeição local de overhang < 45° ou bordo de fuga < 0.4mm
    try:
        RotorParameters(overhang_min_deg=35.0)
        raise AssertionError("Falha: RotorParameters aceitou overhang < 45°!")
    except ValidationError:
        print("[OK] Pydantic rejeitou overhang_min_deg < 45°.")

    # 3. Teste opcional com Qwen Outlines se modelo/pesos locais estiverem disponíveis
    harness = ParametrixRealHarness("http://localhost:3000")
    if harness.generator is not None:
        test_prompt = (
            "<|im_start|>system\nKERNEL PARAMETRIX CAD STUDIO (AS9100 · Blisk LPBF). "
            "Responda APENAS JSON AeroTurbineCADStep. PROIBIDO presets.<|im_end|>\n"
            "<|im_start|>user\nStep 1: Crie cubo NURBS raio 65mm, comprimento 55mm para rotor Blisk UGEE1000BR.<|im_end|>\n"
            "<|im_start|>assistant\n"
        )
        out: AeroTurbineCADStep = harness.generator(test_prompt)
        assert out.mcp_tool != "cad.apply_magic_pen_firtree"
        assert "preset" not in out.model_dump_json().lower()

    # 4. Valida travas no servidor MCP HTTP (allowPresets=True e fir-tree bloqueado)
    for req_id, payload, expected_code, label in [
        (
            1000,
            {
                "name": "cad.create_nurbs_hub",
                "arguments": {"allowPresets": True, "normStandard": "AS9100", "phaseLock": "CAD_ONLY"},
            },
            -32001,
            "Trava anti-preset (Regra 6)",
        ),
        (
            1001,
            {
                "name": "cad.apply_magic_pen_firtree",
                "arguments": {"allowPresets": False, "normStandard": "AS9100", "phaseLock": "CAD_ONLY"},
            },
            -32601,
            "Bloqueio de cad.apply_magic_pen_firtree (Blisk LPBF)",
        ),
    ]:
        req = urllib.request.Request(
            "http://localhost:3000/api/mcp",
            data=json.dumps({"jsonrpc": "2.0", "id": req_id, "method": "tools/call", "params": payload}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req) as resp:
            err_data = json.loads(resp.read().decode("utf-8"))
            assert err_data.get("error", {}).get("code") == expected_code, f"Falha: {label} ({err_data})"
        print(f"[OK] {label} confirmada no servidor MCP.")

    print("=== BLISK LPBF SCHEMA & HARNESS HOMOLOGADOS PARA PRODUÇÃO ===")


if __name__ == "__main__":
    run_smoke_test()
