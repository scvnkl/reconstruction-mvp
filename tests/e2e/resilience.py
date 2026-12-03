"""Отказоустойчивость (задание 10, п. 4): сервер и интерфейс на «испорченной» копии дела, без сети и без Ollama.

    python tests/e2e/resilience.py

Копия lab-305 во временном каталоге, в ней:
  * скан: mode = mesh, файл .glb из случайных байтов, три контрольные точки;
  * пустой asset: у журнала СКУД asset = "", у фото брызг — файл нулевой длины;
  * наблюдение с t = null.
Сервер: LLM_MODE=live, модель на закрытом порту (Ollama нет), облачный детектив на адресе, которого нет (сети нет).
Печатает OK/FAIL по каждому пункту; итог — в docs/demo-readiness.md.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
import tempfile
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from run import ROOT, free_port, wait_up  # noqa: E402

failed = 0


def ok(cond: bool, msg: str) -> None:
    global failed
    print(f"{'OK  ' if cond else 'FAIL'} [api] {msg}")
    failed += not cond


def get(url: str) -> tuple[int, bytes]:
    try:
        with urllib.request.urlopen(url, timeout=30) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def post(url: str, body: dict | None = None) -> tuple[int, dict]:
    req = urllib.request.Request(url, data=json.dumps(body or {}).encode(), method="POST", headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.status, json.loads(r.read())


def broken_case(dst: Path) -> None:
    case_dir = dst / "lab-305"
    shutil.copytree(ROOT / "cases" / "lab-305", case_dir, ignore=shutil.ignore_patterns("truth"))
    (case_dir / "media" / "scene").mkdir(parents=True, exist_ok=True)
    (case_dir / "media" / "scene" / "broken.glb").write_bytes(os.urandom(4096))
    (case_dir / "media" / "empty.jpg").write_bytes(b"")
    case = json.loads((case_dir / "case.json").read_text(encoding="utf-8"))
    case["scene"] = {"mode": "mesh", "meshAsset": "media/scene/broken.glb", "splatAsset": None, "controlPoints": [
        {"id": "cp1", "roomMm": [0, 0, 0], "scan": [0, 0, 0]},
        {"id": "cp2", "roomMm": [1000, 0, 0], "scan": [1, 0, 0]},
        {"id": "cp3", "roomMm": [0, 0, 1000], "scan": [0, 0, 1]},
        {"id": "cp4", "roomMm": [0, 1000, 0], "scan": [0, 1, 0]},
    ]}
    for s in case["sources"]:
        if s["id"] == "src_access_log":
            s["asset"] = ""
        if s["id"] == "src_photo_wall":
            s["asset"] = "media/empty.jpg"
    case["observations"].append({"id": "obs_lebedev_null", "objectId": "lebedev", "placeId": "lab_desk", "t": None,
                                 "sourceId": "src_mail_log", "reviewed": True, "note": "время не установлено"})
    (case_dir / "case.json").write_text(json.dumps(case, ensure_ascii=False, indent=2), encoding="utf-8")


def main() -> int:
    with tempfile.TemporaryDirectory(prefix="nit-resil-") as tmp:
        cases = Path(tmp) / "cases"
        broken_case(cases)
        r = subprocess.run([sys.executable, str(ROOT / "tools" / "check_case.py"), str(cases / "lab-305" / "case.json")], capture_output=True, text=True)
        ok(r.returncode == 0, "проверка дела принимает t = null, пустой asset и mesh-сцену" + ("" if r.returncode == 0 else ": " + r.stdout[-300:]))
        port, dead = free_port(), free_port()
        env = {**os.environ, "NIT_CASES_DIR": str(cases), "NIT_VAR_DIR": str(Path(tmp) / "var"), "LLM_MODE": "live",
               "LLM_PROVIDER": "ollama", "LLM_BASE_URL": f"http://127.0.0.1:{dead}",
               "LLM_DETECTIVE_PROVIDER": "openai_compat", "LLM_DETECTIVE_BASE_URL": "https://llm.invalid/v1",
               "LLM_DETECTIVE_MODEL": "cloud-test", "LLM_DETECTIVE_API_KEY": "placeholder-not-a-key", "LLM_TIMEOUT_S": "5"}
        server = subprocess.Popen([sys.executable, "-m", "backend", "--port", str(port)], cwd=ROOT, env=env)
        base = f"http://127.0.0.1:{port}"
        try:
            wait_up(f"{base}/api/health")
            api = f"{base}/api/cases/lab-305"
            status, body = get(f"{base}/api/health")
            health = json.loads(body)["llm"]
            ok(status == 200 and not health["available"] and health["roles"]["detective"]["available"] is False,
               "health: локальная модель и облачный детектив недоступны, сервер отвечает")
            ok(get(api)[0] == 200, "дело с t = null открывается")
            code, data = get(f"{api}/media/media/empty.jpg")
            ok(code == 200 and data == b"", "пустой файл отдаётся как есть (0 байт), без 500")
            ok(get(f"{api}/media/media/scene/broken.glb")[0] == 200, "битый скан отдаётся, разбирает его интерфейс")
            for label, path, body in [("кровь", "/experts/bpa", {"patternId": "pat_wall_impact"}),
                                      ("химия", "/experts/chem", {"sampleId": "smp_mug"}),
                                      ("показания", "/statements/stmt_belov/parse", None),
                                      ("детектив (облако)", "/detective/propose", None)]:
                code, out = post(api + path, body)
                ok(code == 200 and out["llmStatus"] == "unavailable", f"{label}: модель недоступна → 200 и ручной режим")
            code, rep = get(f"{api}/report")
            ok(code == 200 and "ручной режим".encode() in rep, "отчёт собирается и пишет «ручной режим»")
            e2e = subprocess.run(["node", str(Path(__file__).with_name("resilience.cjs"))], cwd=ROOT,
                                 env={**os.environ, "NIT_E2E_BASE": base})
        finally:
            server.terminate()
            server.wait(10)
    print("\nИтог: " + ("зелёный" if not failed and e2e.returncode == 0 else "красный"))
    return 0 if not failed and e2e.returncode == 0 else 1


if __name__ == "__main__":
    raise SystemExit(main())
