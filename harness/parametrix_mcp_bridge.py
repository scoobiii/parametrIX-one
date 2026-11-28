import json
import time
import urllib.request
from pathlib import Path
from typing import Literal
from pydantic import BaseModel, Field, model_validator

try:
    import outlines
    import torch
    from playwright.sync_api import sync_playwright
except ImportError:  # pragma: no cover - optional runtime deps in non-GPU containers
    outlines = None
    torch = None
    sync_playwright = None


class RotorParameters(BaseModel):
    architecture: Literal["Peça Única (Blisk)"] = "Peça Única (Blisk)"
    manufacturing_process: Literal["LPBF"] = "LPBF"
    dim_hub_radius_mm: float = Field(default=65.0, ge=40.0, le=150.0)
    dim_tip_radius_mm: float = Field(default=160.0, ge=100.0, le=300.0)
    axial_length_mm: float = Field(default=55.0, ge=30.0, le=200.0)
    blade_count: int = Field(default=32, ge=16, le=64)
    twist_angle_deg: float = Field(default=34.5, ge=10.0, le=45.0)
    fillet_radius_mm: float = Field(default=3.5, ge=1.0, le=12.0)
    trailing_edge_min_mm: float = Field(default=0.8, ge=0.4, le=5.0)
    overhang_min_deg: float = Field(default=48.0, ge=45.0, le=90.0)

    @model_validator(mode="after")
    def check_aerospace_and_lpbf_constraints(self):
        if self.dim_tip_radius_mm <= self.dim_hub_radius_mm + 20.0:
            raise ValueError(
                "VIOLACAO_FISICA: Raio da ponta deve superar o cubo em pelo menos 20mm."
            )
        blade_build_angle = 90.0 - abs(self.twist_angle_deg)
        if blade_build_angle < 45.0 or self.overhang_min_deg < 45.0:
            raise ValueError(
                "VIOLACAO_LPBF: Ângulo de overhang auto-suportável deve ser >= 45° em relação à mesa de impressão."
            )
        if self.trailing_edge_min_mm < 0.4:
            raise ValueError(
                "VIOLACAO_LPBF: Espessura mínima do bordo de fuga deve ser >= 0.4mm."
            )
        return self


class AeroTurbineCADStep(BaseModel):
    step_id: int = Field(..., ge=1, le=5)
    mcp_tool: Literal[
        "cad.create_nurbs_hub",
        "cad.generate_twisted_blade",
        "cad.array_circular_blades",
        "cad.boolean_fuse_blisk",
        "vuc.run_scoobiii_certification",
    ]
    segment_norm: Literal["Aeroespacial AS9100"] = "Aeroespacial AS9100"
    tolerance_class: Literal["ISO 2768-f"] = "ISO 2768-f"
    material: Literal["Titânio"] = "Titânio"
    params: RotorParameters
    stop_token: Literal["<|vuc_check|>"] = "<|vuc_check|>"


class ParametrixRealHarness:
    def __init__(self, base_url: str = "http://localhost:3000"):
        self.base_url = base_url
        self.mcp_endpoint = f"{base_url}/api/mcp"
        self.audit_dir = Path("audit_logs")
        self.audit_dir.mkdir(parents=True, exist_ok=True)
        self.route_log = self.audit_dir / "mcp_tool_routes.jsonl"
        self.generator = None

        if outlines is not None and torch is not None:
            device = "cuda" if torch.cuda.is_available() else "cpu"
            llm = outlines.models.transformers("Qwen/Qwen2.5-Coder-0.5B-Instruct", device=device)
            self.generator = outlines.generate.json(llm, AeroTurbineCADStep)

    def _call_mcp_rpc(self, tool_name: str, arguments: dict, req_id: int) -> dict:
        rpc_payload = {
            "jsonrpc": "2.0",
            "id": req_id,
            "method": "tools/call",
            "params": {
                "name": tool_name,
                "arguments": {
                    **arguments,
                    "allowPresets": False,
                    "normStandard": "AS9100",
                    "toleranceClass": "ISO 2768-f",
                    "phaseLock": "CAD_ONLY",
                },
            },
        }
        req = urllib.request.Request(
            self.mcp_endpoint,
            data=json.dumps(rpc_payload).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=15) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def verify_mcp_onboarding(self):
        with urllib.request.urlopen(f"{self.base_url}/api/agent/onboarding") as resp:
            info = json.loads(resp.read().decode("utf-8"))
            assert "mcp" in json.dumps(info).lower(), "Servidor MCP do Parametrix offline."

    def execute_certified_build(self, client_prompt: str):
        if self.generator is None or sync_playwright is None:
            raise RuntimeError("Outlines/Torch/Playwright necessários para execução completa.")
        self.verify_mcp_onboarding()

        sequence = [
            "cad.create_nurbs_hub",
            "cad.generate_twisted_blade",
            "cad.array_circular_blades",
            "cad.boolean_fuse_blisk",
            "vuc.run_scoobiii_certification",
        ]

        history = (
            "<|im_start|>system\n"
            "KERNEL PARAMETRIX CAD STUDIO (AS9100 · Peça Única Blisk LPBF). "
            "Responda APENAS JSON AeroTurbineCADStep. "
            "PROIBIDO usar presets, bibliotecas prontas ou fir-tree. Overhang >= 45°. Apenas CAD.<|im_end|>\n"
            f"<|im_start|>user\n{client_prompt}<|im_end|>\n"
        )

        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True)
            context = browser.new_context(
                viewport={"width": 1440, "height": 900},
                record_video_dir=str(self.audit_dir / "video_capture"),
            )
            page = context.new_page()
            page.goto(f"{self.base_url}/?mode=3d-ix&norm=AS9100&arch=blisk-lpbf")

            for step_id, expected_tool in enumerate(sequence, start=1):
                approved = False
                for attempt in range(1, 4):
                    t0 = time.perf_counter()
                    call: AeroTurbineCADStep = self.generator(f"{history}<|im_start|>assistant\n")
                    raw_json = call.model_dump_json()

                    if call.mcp_tool != expected_tool:
                        history += (
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            f"<|im_start|>user\n<|vuc_reject: Esperado {expected_tool}|><|im_end|>\n"
                        )
                        continue

                    rpc_resp = self._call_mcp_rpc(
                        call.mcp_tool, call.params.model_dump(), req_id=step_id * 10 + attempt
                    )
                    exec_ms = (time.perf_counter() - t0) * 1000

                    result = rpc_resp.get("result", {})
                    vuc_valid = (
                        result.get("jacobianPositive", False)
                        and result.get("partitionOfUnity", False)
                        and result.get("lpbfSelfSupporting", False)
                    )

                    log_record = {
                        "timestamp": time.time(),
                        "step": step_id,
                        "attempt": attempt,
                        "mcp_tool": call.mcp_tool,
                        "architecture": "Peça Única (Blisk)",
                        "process": "LPBF",
                        "params": call.params.model_dump(),
                        "vuc_jacobian_ok": result.get("jacobianPositive"),
                        "vuc_sf_ok": result.get("safetyFactorPass"),
                        "vuc_lpbf_overhang_deg": result.get("overhangAngleDeg"),
                        "latency_ms": round(exec_ms, 2),
                    }
                    with open(self.route_log, "a", encoding="utf-8") as f:
                        f.write(json.dumps(log_record, ensure_ascii=False) + "\n")

                    if "error" not in rpc_resp and vuc_valid:
                        history += (
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            "<|im_start|>user\n<|vuc_pass: Blisk_LPBF_Overhang>=45_Jacobiano>0_OK|><|im_end|>\n"
                        )
                        page.wait_for_timeout(800)
                        approved = True
                        break
                    else:
                        err_msg = rpc_resp.get("error", {}).get(
                            "message", "Falha Jacobiano/GD&T/Overhang LPBF"
                        )
                        history += (
                            f"<|im_start|>assistant\n{raw_json}<|im_end|>\n"
                            f"<|im_start|>user\n<|vuc_reject: {err_msg}|><|im_end|>\n"
                        )

                if not approved:
                    raise RuntimeError(f"HOMOLOGAÇÃO BLOQUEADA NO STEP {step_id}: {expected_tool}")

            page.evaluate("window.dispatchEvent(new CustomEvent('open-scoobiii-vuc-modal'))")
            page.wait_for_timeout(1500)
            context.close()
            browser.close()

        print(
            "[APROVADO] Rotor UGEE1000BR Peça Única (Blisk) LPBF validado pelo SCOOBIII/VUC (AS9100) e gravado no Editor 3D IX."
        )


if __name__ == "__main__":
    prompt_text = Path("prompts/client_deliverable_ugee1000br.txt").read_text(encoding="utf-8")
    harness = ParametrixRealHarness("http://localhost:3000")
    harness.execute_certified_build(prompt_text)
