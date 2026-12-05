"""Материалы и метки своего дела (задание 22): загрузка с SHA-256, дата съёмки, метки на плане, ссылки, запреты."""
from __future__ import annotations

import hashlib
import io
import json
import struct
import sys
from datetime import datetime, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from backend import materials as mat
from backend.app import create_app
from contracts import Case
from llm_fakes import make_settings

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "tools"))
import synth_scan as synth  # noqa: E402


# --- файлы для проверки ---------------------------------------------------------------------------------


def jpeg(dt: str | None = "2026:12:04 21:37:05", offset: str | None = "+03:00", endian: str = "<") -> bytes:
    """JPEG с APP1 Exif: IFD0 → Exif IFD → DateTimeOriginal (и OffsetTimeOriginal)."""
    e = endian
    exif_off = 8 + 2 + 12 + 4
    tags = [(0x9003, dt), (0x9011, offset)] if dt else []
    tags = [(t, v) for t, v in tags if v]
    data_off = exif_off + 2 + 12 * len(tags) + 4
    ifd0 = struct.pack(e + "H", 1) + struct.pack(e + "HHII", 0x8769, 4, 1, exif_off) + struct.pack(e + "I", 0)
    entries, data = b"", b""
    for tag, value in tags:
        raw = value.encode() + b"\x00"
        entries += struct.pack(e + "HHII", tag, 2, len(raw), data_off + len(data))
        data += raw
    exif = struct.pack(e + "H", len(tags)) + entries + struct.pack(e + "I", 0)
    tiff = (b"II" if e == "<" else b"MM") + struct.pack(e + "HI", 42, 8) + ifd0 + exif + data
    app1 = b"Exif\x00\x00" + tiff
    app0 = b"JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00"
    return (b"\xff\xd8" + b"\xff\xe0" + struct.pack(">H", len(app0) + 2) + app0
            + b"\xff\xe1" + struct.pack(">H", len(app1) + 2) + app1 + b"\xff\xda\x00\x02" + b"\x11" * 64 + b"\xff\xd9")


def box(kind: bytes, payload: bytes) -> bytes:
    return struct.pack(">I", 8 + len(payload)) + kind + payload


def mp4(when: datetime | None = datetime(2026, 12, 4, 18, 37, 5, tzinfo=timezone.utc)) -> bytes:
    """ftyp, mdat, затем moov/mvhd — как у видео с телефона, где moov в конце файла."""
    secs = int((when - mat.EPOCH_1904).total_seconds()) if when else 0
    mvhd = box(b"mvhd", b"\x00\x00\x00\x00" + struct.pack(">II", secs, secs) + b"\x00" * 88)
    return box(b"ftyp", b"qt  \x00\x00\x00\x00qt  ") + box(b"mdat", b"\x00" * 500) + box(b"moov", mvhd)


PNG = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PDF = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n1 0 obj << >> endobj\n%%EOF\n"


# --- окружение --------------------------------------------------------------------------------------------


@pytest.fixture
def api(tmp_path):
    settings = make_settings(tmp_path, "off")
    return TestClient(create_app(settings)), settings


def new_case(client: TestClient, room=None) -> str:
    blob = synth.build(room or synth.lab_room(), frames=False)
    r = client.post("/api/cases/import-scan", params={"title": "Квартира"}, content=blob,
                    headers={"content-type": "application/octet-stream"})
    assert r.status_code == 201, r.text
    return r.json()["case"]["id"]


def upload(client: TestClient, cid: str, blob: bytes, name: str, **params):
    return client.post(f"/api/cases/{cid}/sources", params={"name": name, **params}, content=blob,
                       headers={"content-type": "application/octet-stream"})


def case_of(client: TestClient, cid: str) -> dict:
    r = client.get(f"/api/cases/{cid}")
    assert r.status_code == 200, r.text
    return r.json()["case"]


def uploads(settings, cid: str) -> list[str]:
    folder = settings.var_dir / "cases" / cid / "media" / "uploads"
    return sorted(p.name for p in folder.iterdir()) if folder.is_dir() else []


# --- загрузка ---------------------------------------------------------------------------------------------


def test_photo_upload_keeps_hash_name_and_capture_time(api) -> None:
    client, settings = api
    cid = new_case(client)
    blob = jpeg()
    r = upload(client, cid, blob, "C:\\Users\\Следователь\\IMG_2041.JPG")
    assert r.status_code == 201, r.text
    src = r.json()
    sha = hashlib.sha256(blob).hexdigest()
    assert src["id"] == "src_01" and src["type"] == "photo" and src["label"] == "IMG 2041"
    assert src["sha256"] == sha and src["bytes"] == len(blob) and src["fileName"] == "IMG_2041.JPG"
    assert src["capturedAt"] == "2026-12-04T21:37:05+03:00"
    assert src["asset"] == f"media/uploads/{sha[:16]}.jpg" and src["addedAt"].endswith("Z")
    # материал в деле, файл лежит в своём деле, отдаётся как есть и без угадывания типа
    assert case_of(client, cid)["sources"] == [src]
    assert uploads(settings, cid) == [f"{sha[:16]}.jpg"]
    media = client.get(f"/api/cases/{cid}/media/{src['asset']}")
    assert media.status_code == 200 and media.content == blob
    assert media.headers["content-type"] == "image/jpeg" and media.headers["x-content-type-options"] == "nosniff"
    events = client.get(f"/api/cases/{cid}/runs").json()["events"]
    assert any(e["action"] == "source_added" and e["sha256"] == sha for e in events)


def test_label_and_type_can_be_given_on_upload(api) -> None:
    client, _ = api
    cid = new_case(client)
    r = upload(client, cid, PDF, "protokol.pdf", label="Протокол осмотра", type="document")
    assert r.status_code == 201, r.text
    assert r.json()["label"] == "Протокол осмотра" and r.json()["type"] == "document"
    assert r.json()["capturedAt"] is None
    r = upload(client, cid, PNG, "plan.png", type="measurement")
    assert r.json()["type"] == "measurement" and r.json()["id"] == "src_02"


def test_video_capture_time_from_mvhd(api) -> None:
    client, _ = api
    cid = new_case(client)
    r = upload(client, cid, mp4(), "IMG_0007.MOV")
    assert r.status_code == 201, r.text
    assert r.json()["type"] == "video" and r.json()["capturedAt"] == "2026-12-04T18:37:05Z"


def test_same_file_twice_is_409_and_leaves_one_copy(api) -> None:
    client, settings = api
    cid = new_case(client)
    assert upload(client, cid, PDF, "a.pdf").status_code == 201
    r = upload(client, cid, PDF, "копия.pdf")
    assert r.status_code == 409 and "уже есть в деле" in r.json()["detail"] and "src_01" in r.json()["detail"]
    assert len(case_of(client, cid)["sources"]) == 1 and len(uploads(settings, cid)) == 1


@pytest.mark.parametrize("blob,name,words", [
    (b"MZ\x90\x00", "setup.exe", "не принимается"),
    (b"<svg/>", "plan.svg", "не принимается"),
    (PNG, "photo.jpg", "не похож на фото .jpg"),
    (b"just text", "scan.pdf", "не похож на документ .pdf"),
    (b"\x00\x01binary", "notes.txt", "не похож"),
    (b"", "empty.jpg", "пустой"),
])
def test_wrong_files_are_rejected_without_leftovers(api, blob, name, words) -> None:
    client, settings = api
    cid = new_case(client)
    r = upload(client, cid, blob, name)
    assert r.status_code == 422 and words in r.json()["detail"], r.text
    assert case_of(client, cid)["sources"] == [] and uploads(settings, cid) == []


def test_too_big_file_is_413(api, monkeypatch) -> None:
    client, settings = api
    cid = new_case(client)
    monkeypatch.setattr("backend.api.materials.MAX_UPLOAD_BYTES", 1000)
    r = upload(client, cid, PDF + b"%" * 2000, "big.pdf")
    assert r.status_code == 413
    assert case_of(client, cid)["sources"] == [] and uploads(settings, cid) == []


def test_demo_case_is_read_only(api) -> None:
    client, settings = api
    before = (settings.cases_dir / "lab-305" / "case.json").read_bytes()
    sid = case_of(client, "lab-305")["sources"][0]["id"]
    assert upload(client, "lab-305", PDF, "a.pdf").status_code == 403
    assert client.patch(f"/api/cases/lab-305/sources/{sid}", json={"label": "x"}).status_code == 403
    assert client.delete(f"/api/cases/lab-305/sources/{sid}").status_code == 403
    r = client.post("/api/cases/lab-305/marks", json={"label": "нож", "pointMm": [100, 0, 100]})
    assert r.status_code == 403 and "Показательное дело не меняется" in r.json()["detail"]
    assert client.patch("/api/cases/lab-305/marks/obj_mug", json={"label": "x"}).status_code == 403
    assert client.delete("/api/cases/lab-305/marks/obj_mug").status_code == 403
    assert (settings.cases_dir / "lab-305" / "case.json").read_bytes() == before
    assert not (settings.cases_dir / "lab-305" / "media" / "uploads").exists()


def test_unknown_case_and_items_are_404(api) -> None:
    client, _ = api
    assert upload(client, "no-such-case", PDF, "a.pdf").status_code == 404
    cid = new_case(client)
    assert client.patch(f"/api/cases/{cid}/sources/src_09", json={"label": "x"}).status_code == 404
    assert client.delete(f"/api/cases/{cid}/sources/src_09").status_code == 404
    assert client.patch(f"/api/cases/{cid}/marks/mark_09", json={"label": "x"}).status_code == 404
    assert client.delete(f"/api/cases/{cid}/marks/mark_09").status_code == 404


def test_patch_source(api) -> None:
    client, _ = api
    cid = new_case(client)
    upload(client, cid, jpeg(), "IMG_1.jpg")
    r = client.patch(f"/api/cases/{cid}/sources/src_01",
                     json={"label": "  Пятно   у двери ", "caveat": "снято со вспышкой", "reliabilityWeight": 0.8})
    assert r.status_code == 200, r.text
    src = r.json()
    assert src["label"] == "Пятно у двери" and src["caveat"] == "снято со вспышкой" and src["reliabilityWeight"] == 0.8
    assert src["sha256"] and src["type"] == "photo"  # остальное не тронуто
    r = client.patch(f"/api/cases/{cid}/sources/src_01", json={"caveat": "", "type": "document"})
    assert r.json()["caveat"] is None and r.json()["type"] == "document"
    assert client.patch(f"/api/cases/{cid}/sources/src_01", json={"label": "   "}).status_code == 422
    assert client.patch(f"/api/cases/{cid}/sources/src_01", json={"sha256": "0" * 64}).status_code == 422
    assert client.patch(f"/api/cases/{cid}/sources/src_01", json={"reliabilityWeight": 0}).status_code == 422
    assert case_of(client, cid)["sources"][0]["label"] == "Пятно у двери"


# --- метки --------------------------------------------------------------------------------------------------


def test_mark_lifecycle(api) -> None:
    client, _ = api
    cid = new_case(client)
    upload(client, cid, jpeg(), "IMG_1.jpg")
    upload(client, cid, PDF, "akt.pdf")
    r = client.post(f"/api/cases/{cid}/marks", json={
        "label": " Нож ", "pointMm": [1210.4, 0, 2033.6], "sourceIds": ["src_01", "src_02", "src_01"], "note": "под столом"})
    assert r.status_code == 201, r.text
    mark = r.json()
    assert mark["id"] == "mark_01" and mark["kind"] == "item" and mark["label"] == "Нож"
    assert mark["pointMm"] == [1210, 0, 2034] and mark["sourceIds"] == ["src_01", "src_02"] and mark["note"] == "под столом"
    assert case_of(client, cid)["objects"] == [mark]
    assert client.post(f"/api/cases/{cid}/marks", json={"label": "Гильза", "pointMm": [500, 0, 500]}).json()["id"] == "mark_02"

    r = client.patch(f"/api/cases/{cid}/marks/mark_01", json={"pointMm": [3000, 750, 1000], "sourceIds": ["src_02"], "note": ""})
    assert r.status_code == 200, r.text
    assert r.json()["pointMm"] == [3000, 750, 1000] and r.json()["sourceIds"] == ["src_02"] and r.json()["note"] is None
    assert r.json()["label"] == "Нож"
    assert client.delete(f"/api/cases/{cid}/marks/mark_01").status_code == 204
    assert [o["id"] for o in case_of(client, cid)["objects"]] == ["mark_02"]
    actions = [e["action"] for e in client.get(f"/api/cases/{cid}/runs").json()["events"]]
    assert actions.count("mark_added") == 2 and "mark_changed" in actions and "mark_deleted" in actions


@pytest.mark.parametrize("point,words", [
    ([-50, 0, 1000], "вне комнаты"),
    ([1000, 0, 3900], "вне комнаты"),
    ([1000, -100, 1000], "высота"),
    ([1000, 9000, 1000], "высота"),
])
def test_mark_outside_room_is_422(api, point, words) -> None:
    client, _ = api
    cid = new_case(client)  # 5200 × 3800 мм
    r = client.post(f"/api/cases/{cid}/marks", json={"label": "x", "pointMm": point})
    assert r.status_code == 422 and words in r.json()["detail"], r.text
    assert case_of(client, cid)["objects"] == []


def test_mark_on_wall_is_inside(api) -> None:
    client, _ = api
    cid = new_case(client)
    r = client.post(f"/api/cases/{cid}/marks", json={"label": "след на стене", "pointMm": [5200, 1500, 1900]})
    assert r.status_code == 201, r.text


def test_mark_respects_l_shaped_floor(api) -> None:
    """Г-образная комната: из четырёх углов охватывающего прямоугольника ровно один вне пола."""
    client, _ = api
    cid = new_case(client, synth.l_room())
    c = case_of(client, cid)
    assert c["floorMm"], "у Г-образной комнаты должен быть контур пола"
    W, D = c["roomMm"]["width"], c["roomMm"]["depth"]
    codes = [client.post(f"/api/cases/{cid}/marks", json={"label": "x", "pointMm": [x, 0, z]}).status_code
             for x in (300, W - 300) for z in (300, D - 300)]
    assert sorted(codes) == [201, 201, 201, 422]


def test_mark_with_unknown_source_is_422(api) -> None:
    client, _ = api
    cid = new_case(client)
    r = client.post(f"/api/cases/{cid}/marks", json={"label": "x", "pointMm": [100, 0, 100], "sourceIds": ["src_07"]})
    assert r.status_code == 422 and "src_07" in r.json()["detail"]


def test_mark_api_does_not_touch_people(api) -> None:
    client, settings = api
    cid = new_case(client)
    path = settings.var_dir / "cases" / cid / "case.json"
    raw = json.loads(path.read_text(encoding="utf-8"))
    raw["objects"] = [{"id": "p_anna", "label": "Анна", "kind": "person"}]
    path.write_text(json.dumps(raw, ensure_ascii=False), encoding="utf-8")
    assert client.patch(f"/api/cases/{cid}/marks/p_anna", json={"label": "x"}).status_code == 404
    assert client.delete(f"/api/cases/{cid}/marks/p_anna").status_code == 404


# --- ссылки и удаление ------------------------------------------------------------------------------------


def test_delete_source_unlinks_marks_and_removes_file(api) -> None:
    client, settings = api
    cid = new_case(client)
    upload(client, cid, jpeg(), "IMG_1.jpg")
    upload(client, cid, PDF, "akt.pdf")
    client.post(f"/api/cases/{cid}/marks", json={"label": "Нож", "pointMm": [500, 0, 500], "sourceIds": ["src_01", "src_02"]})
    assert len(uploads(settings, cid)) == 2
    assert client.delete(f"/api/cases/{cid}/sources/src_01").status_code == 204
    c = case_of(client, cid)
    assert [s["id"] for s in c["sources"]] == ["src_02"] and c["objects"][0]["sourceIds"] == ["src_02"]
    assert uploads(settings, cid) == [f"{hashlib.sha256(PDF).hexdigest()[:16]}.pdf"]
    # тот же файл можно загрузить снова, номер не переиспользуется, пока занят
    assert upload(client, cid, jpeg(), "IMG_1.jpg").json()["id"] == "src_01"


def test_thread_blocks_deleting_its_ends(api) -> None:
    client, _ = api
    cid = new_case(client)
    upload(client, cid, PDF, "akt.pdf")
    client.post(f"/api/cases/{cid}/marks", json={"label": "Нож", "pointMm": [500, 0, 500]})
    r = client.post(f"/api/cases/{cid}/threads", json={"from": "mark_01", "to": "src_01", "kind": "supports"})
    assert r.status_code == 201, r.text
    tid = r.json()["id"]
    r = client.delete(f"/api/cases/{cid}/marks/mark_01")
    assert r.status_code == 409 and f"нить {tid}" in r.json()["detail"]
    r = client.delete(f"/api/cases/{cid}/sources/src_01")
    assert r.status_code == 409 and f"нить {tid}" in r.json()["detail"]
    assert client.delete(f"/api/cases/{cid}/threads/{tid}").status_code == 204
    assert client.delete(f"/api/cases/{cid}/marks/mark_01").status_code == 204
    assert client.delete(f"/api/cases/{cid}/sources/src_01").status_code == 204


def test_references_lists_who_points_at_item() -> None:
    raw = json.loads((Path(__file__).resolve().parent.parent / "cases" / "lab-305" / "case.json").read_text(encoding="utf-8"))
    case = Case.model_validate(raw)
    sid = case.observations[0].sourceId
    refs = mat.references(case, sid)
    assert f"наблюдение {case.observations[0].id}" in refs
    assert mat.references(case, "nothing-points-here") == []


# --- контракт и разбор файлов ---------------------------------------------------------------------------


def test_case_rejects_mark_with_missing_source() -> None:
    raw = json.loads((Path(__file__).resolve().parent.parent / "cases" / "lab-305" / "case.json").read_text(encoding="utf-8"))
    raw["objects"].append({"id": "mark_01", "label": "Нож", "pointMm": [100, 0, 100], "sourceIds": ["src_missing"]})
    with pytest.raises(ValueError, match=r"objects/mark_01.sourceIds\[0\]"):
        Case.model_validate(raw)


def test_exif_variants() -> None:
    assert mat.exif_datetime(jpeg(endian=">")) == "2026-12-04T21:37:05+03:00"
    assert mat.exif_datetime(jpeg(offset=None)) == "2026-12-04T21:37:05"
    assert mat.exif_datetime(jpeg(dt=None)) is None
    assert mat.exif_datetime(jpeg(dt="0000:00:00 00:00:00")) is None
    assert mat.exif_datetime(b"\xff\xd8\xff\xda" + b"\x00" * 10) is None
    assert mat.exif_datetime(b"not a jpeg") is None
    assert mat.captured_at(mat.PHOTO, "jpg", io.BytesIO(b"\xff\xd8\xff\xe1\x00")) is None  # обрезанный файл


def test_mvhd_variants() -> None:
    assert mat.mvhd_datetime(io.BytesIO(mp4(None))) is None  # creation_time = 0
    assert mat.mvhd_datetime(io.BytesIO(box(b"ftyp", b"isom"))) is None  # нет moov


def test_names() -> None:
    assert mat.clean_name("/tmp/../Фото 1.JPG") == "Фото 1.JPG" and mat.extension("Фото 1.JPG") == "jpg"
    assert mat.clean_name("a\x00b\x1f.pdf") == "ab.pdf"
    assert len(mat.clean_name("я" * 300 + ".pdf")) == 200 and mat.clean_name("я" * 300 + ".pdf").endswith(".pdf")
    assert mat.label_from_name("IMG_2041.JPG") == "IMG 2041" and mat.label_from_name("акт осмотра.pdf") == "акт осмотра"


# --- автонити: метка ← материалы -------------------------------------------------------------------------


def test_mark_sources_become_confirmed_auto_threads(api) -> None:
    from backend.auto_threads import thread_id
    client, _ = api
    cid = new_case(client)
    upload(client, cid, jpeg(), "IMG_1.jpg")
    upload(client, cid, PDF, "akt.pdf")
    client.post(f"/api/cases/{cid}/marks", json={"label": "Нож", "pointMm": [500, 0, 500], "sourceIds": ["src_01", "src_02"]})
    threads = {t["id"]: t for t in client.get(f"/api/cases/{cid}").json()["state"]["threads"]}
    tid = thread_id("derived_from", "mark_01", "src_01")
    assert threads[tid]["from"] == "mark_01" and threads[tid]["to"] == "src_01"
    assert threads[tid]["status"] == "confirmed" and threads[tid]["origin"] == "algorithm"
    assert thread_id("derived_from", "mark_01", "src_02") in threads

    # человек отклонил автонить; потом метку отвязали — решение по исчезнувшей нити не остаётся висеть
    r = client.patch(f"/api/cases/{cid}/threads/{tid}", json={"status": "rejected"})
    assert r.status_code == 200, r.text
    client.patch(f"/api/cases/{cid}/marks/mark_01", json={"sourceIds": ["src_02"]})
    view = client.get(f"/api/cases/{cid}").json()
    assert tid not in {t["id"] for t in view["state"]["threads"]}
    # автонить не мешает удалить материал и метку: она пересчитывается сама
    assert client.delete(f"/api/cases/{cid}/sources/src_02").status_code == 204
    assert client.delete(f"/api/cases/{cid}/marks/mark_01").status_code == 204
    assert client.get(f"/api/cases/{cid}").json()["state"]["threads"] == []
