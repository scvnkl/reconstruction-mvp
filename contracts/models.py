"""Контракт данных «Нити» (schemaVersion 2, читает и v1).

Единственный источник формы данных для сервера, интерфейса (через JSON Schema →
TypeScript) и агентов. Менять только через интегратора (роль В), см. AGENTS.md.

Соглашения:
- координаты в миллиметрах, начало — нижний угол комнаты, Y вверх;
- время `t` — целые секунды от `startClock`, `None` — «неизвестно»;
- поля в JSON — camelCase, как в файлах дел; ключи, начинающиеся с «_», — комментарии, игнорируются.
"""
from __future__ import annotations

import math
from typing import Annotated, Any, Literal, Union

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    field_validator,
    model_validator,
)

# ---------------------------------------------------------------------------
# Базовые типы
# ---------------------------------------------------------------------------

Id = Annotated[str, Field(min_length=1, max_length=64, pattern=r"^[A-Za-z0-9_\-]+$")]
Vec3 = Annotated[list[float], Field(min_length=3, max_length=3)]
Rect = Annotated[list[float], Field(min_length=4, max_length=4, description="[x0, z0, x1, z1], мм")]
Seconds = Annotated[int, Field(ge=0, description="секунды от startClock")]
ClockStr = Annotated[str, Field(pattern=r"^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$", description="ЧЧ:ММ или ЧЧ:ММ:СС")]

EPS = 1e-6


class Model(BaseModel):
    """База для всех моделей: строгая к лишним полям, но пропускает комментарии «_…»."""

    model_config = ConfigDict(
        extra="forbid",
        populate_by_name=True,
        # В ответах сервера поля со значением по умолчанию всегда присутствуют → в TypeScript они обязательные
        json_schema_serialization_defaults_required=True,
    )

    @model_validator(mode="before")
    @classmethod
    def _drop_comments(cls, data: Any) -> Any:
        if isinstance(data, dict):
            return {k: v for k, v in data.items() if not (isinstance(k, str) and k.startswith("_"))}
        return data


# ---------------------------------------------------------------------------
# Разделы дела
# ---------------------------------------------------------------------------


class RoomSize(Model):
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    depth: float = Field(gt=0)


class ControlPoint(Model):
    id: Id
    roomMm: Vec3
    scan: Vec3 = Field(description="та же точка в координатах скана")


class Scene(Model):
    mode: Literal["primitives", "mesh", "splat"] = "primitives"
    # Покрытие пола в режиме примитивов (только вид). Без поля — ровный тёмный пол.
    floor: Literal["parquet", "tile", "concrete", "linoleum"] | None = None
    splatAsset: str | None = None
    meshAsset: str | None = None
    controlPoints: list[ControlPoint] = Field(default_factory=list)

    @model_validator(mode="after")
    def _assets(self) -> "Scene":
        if self.mode == "splat" and not self.splatAsset:
            raise ValueError("scene: для mode = splat нужен splatAsset")
        if self.mode == "mesh" and not self.meshAsset:
            raise ValueError("scene: для mode = mesh нужен meshAsset")
        if self.mode != "primitives" and len(self.controlPoints) < 3:
            raise ValueError("scene: для совмещения скана нужно не меньше трёх контрольных точек")
        return self


# Как рисовать мебель и предметы в сцене из примитивов. Только внешний вид: проверки и агенты это поле не читают.
# Без model — серый ящик по габаритам.
FurnitureModel = Literal[
    "desk", "chair", "shelf", "ladder", "sink", "bench", "device", "fume_hood",
    "window", "door", "step", "landing", "rail", "cabinet",
    # мебель из скана помещения (задание 21): категории RoomPlan без своей модели выше
    "table", "bed", "sofa", "appliance", "tv", "toilet", "bathtub",
]
ItemModel = Literal["mug", "stand", "box", "briefcase", "glasses", "ladder", "bag", "phone"]
# Поза человека в наблюдении, если источник её фиксирует («лежит у стремянки»). Только для сцены.
Pose = Literal["standing", "sitting", "lying"]


class ScanInfo(Model):
    """Откуда предмет: категория сканера (RoomPlan) и его уверенность. Только для проверки человеком."""

    category: str = Field(min_length=1, max_length=40)
    confidence: Literal["low", "medium", "high"]


class FurniturePose(Model):
    """Положение предмета обстановки: габариты до поворота (мм) и поворот вокруг вертикали (градусы)."""

    minMm: Vec3
    maxMm: Vec3
    yawDeg: float = Field(default=0, ge=-180, le=180)


class Furniture(Model):
    id: Id
    label: str
    minMm: Vec3
    maxMm: Vec3
    model: FurnitureModel | None = None
    # Поворот вокруг вертикали через центр габаритов, градусы, как rotation.y в three.js: +90° поворачивает ось x к −z.
    # minMm/maxMm — габариты до поворота. Проверки сервера считают по ним, как по ящику без поворота.
    yawDeg: float = Field(default=0, ge=-180, le=180)
    color: str | None = Field(default=None, pattern=r"^#[0-9a-fA-F]{6}$", description="основной цвет, #rrggbb; без поля — цвет модели")
    scan: ScanInfo | None = None
    scanPose: FurniturePose | None = Field(default=None, description="как предмет стоял в скане до правки человеком; без поля — не двигали")

    @model_validator(mode="after")
    def _box(self) -> "Furniture":
        if any(a >= b for a, b in zip(self.minMm, self.maxMm)):
            raise ValueError(f"furniture/{self.id}: minMm должен быть меньше maxMm по каждой оси")
        return self


class CaseObject(Model):
    id: Id
    label: str
    kind: Literal["person", "item"] = "item"
    pointMm: Vec3 | None = None
    model: ItemModel | None = None
    sourceIds: list[Id] = Field(default_factory=list, description="материалы, на которых видна улика (метка своего дела)")
    note: str | None = Field(default=None, max_length=500, description="заметка к метке: где лежит, в каком состоянии")


class Place(Model):
    id: Id
    label: str
    parentId: Id | None = None
    rectMm: Rect | None = None
    pointMm: Vec3 | None = None

    @field_validator("rectMm")
    @classmethod
    def _rect(cls, v: list[float] | None) -> list[float] | None:
        if v is not None and (v[0] >= v[2] or v[1] >= v[3]):
            raise ValueError("rectMm: ожидается [x0, z0, x1, z1] с x0 < x1 и z0 < z1")
        return v


class Checkpoint(Model):
    id: Id
    label: str
    placeId: Id


class Config(Model):
    """Конфигурация предмета, у которой меряют габарит (height, min_size)."""

    id: Id
    label: str
    objectId: Id | None = None


class Opening(Model):
    """Проём, у которого меряют зазор (clear_height, clear_size)."""

    id: Id
    label: str
    anchorMm: Vec3 | None = None
    widthMm: float | None = Field(default=None, gt=0)
    conditions: str | None = Field(default=None, description="условия, при которых сделан замер")


MeasureKind = Literal["height", "min_size", "clear_height", "clear_size"]
CONFIG_MEASURES = {"height", "min_size"}
OPENING_MEASURES = {"clear_height", "clear_size"}


class Measure(Model):
    id: Id
    targetId: Id
    kind: MeasureKind
    valueMm: float = Field(gt=0)
    errorMm: float = Field(default=0, ge=0)
    sourceId: Id
    reviewed: bool = False


SourceType = Literal[
    "photo", "video", "log", "document", "measurement", "reference", "lab", "statement", "scan", "other"
]


class Source(Model):
    id: Id
    label: str
    type: SourceType = "other"
    asset: str | None = Field(default=None, description="путь к оригиналу относительно папки дела")
    capturedAt: str | None = None
    reliabilityWeight: float = Field(default=1.0, gt=0, le=1)
    caveat: str | None = None
    # загруженный файл своего дела (задание 22): по хэшу видно, что оригинал не менялся
    sha256: str | None = Field(default=None, pattern=r"^[0-9a-f]{64}$")
    bytes: int | None = Field(default=None, ge=0)
    fileName: str | None = Field(default=None, max_length=200, description="имя файла, как его загрузили")
    addedAt: str | None = Field(default=None, description="когда загружен в сервис, ISO 8601 UTC")


class Observation(Model):
    id: Id
    objectId: Id
    placeId: Id
    t: Seconds | None
    sourceId: Id
    reviewed: bool = False
    checkpointId: Id | None = None
    direction: Literal["in", "out"] | None = None
    note: str | None = None
    pose: Pose | None = None

    @model_validator(mode="after")
    def _checkpoint(self) -> "Observation":
        if self.checkpointId and self.direction is None:
            raise ValueError(f"observations/{self.id}: для прохода через checkpoint нужен direction in|out")
        if self.direction and not self.checkpointId:
            raise ValueError(f"observations/{self.id}: direction задан без checkpointId")
        return self


class Surface(Model):
    id: Id
    label: str
    originMm: Vec3
    normal: Vec3 = Field(description="единичная нормаль, смотрит в комнату")
    up: Vec3
    right: Vec3 = Field(description="right = up × normal")

    @model_validator(mode="after")
    def _basis(self) -> "Surface":
        n, u, r = self.normal, self.up, self.right
        if any(abs(_norm(v) - 1) > EPS for v in (n, u, r)):
            raise ValueError(f"surfaces/{self.id}: normal, up, right должны быть единичными")
        if max(abs(_dot(n, u)), abs(_dot(n, r)), abs(_dot(u, r))) > EPS:
            raise ValueError(f"surfaces/{self.id}: базис не ортогонален")
        if any(abs(a - b) > EPS for a, b in zip(_cross(u, n), r)):
            raise ValueError(f"surfaces/{self.id}: базис левый, должно быть right = up × normal")
        return self


class Pattern(Model):
    id: Id
    label: str
    kind: Literal["impact", "drip_trail"]
    surfaceId: Id
    sourceId: Id


class Stain(Model):
    id: Id
    patternId: Id
    surfaceId: Id
    positionMm: Vec3
    widthMm: float = Field(gt=0)
    lengthMm: float = Field(gt=0, description="длина эллипса без хвоста")
    directionDeg: float = Field(ge=0, lt=360, description="от up к right, в сторону хвоста")
    measureErrorMm: float = Field(default=0, ge=0)
    directionErrorDeg: float = Field(default=0, ge=0)
    sourceId: Id
    reviewed: bool = False

    @model_validator(mode="after")
    def _axes(self) -> "Stain":
        if self.widthMm > self.lengthMm:
            raise ValueError(f"stains/{self.id}: ширина больше длины — перепутаны оси эллипса")
        return self


class Sample(Model):
    id: Id
    label: str
    objectId: Id | None = None
    placeId: Id | None = None


class GcmsResult(Model):
    id: Id
    sampleId: Id
    method: Literal["gcms"]
    spectrumAsset: str
    sourceId: Id
    reviewed: bool = False


PresumptiveTest = Literal["kastle_meyer", "luminol", "leucomalachite_green", "tetramethylbenzidine"]


class PresumptiveLabResult(Model):
    id: Id
    sampleId: Id
    method: Literal["presumptive"]
    test: PresumptiveTest
    result: Literal["positive", "negative", "inconclusive"]
    sourceId: Id
    reviewed: bool = False


LabResult = Annotated[Union[GcmsResult, PresumptiveLabResult], Field(discriminator="method")]


class Statement(Model):
    id: Id
    speakerId: Id
    sourceId: Id
    text: str = Field(min_length=1)

    @field_validator("text")
    @classmethod
    def _not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("пустой текст показания")
        return v


ThreadKind = Literal["relates", "same_entity", "same_place", "time_link", "derived_from", "supports", "contradicts"]


class Thread(Model):
    id: Id
    from_: Id = Field(alias="from")
    to: Id
    kind: ThreadKind = "relates"
    origin: Literal["human", "algorithm", "ai"]
    status: Literal["proposed", "confirmed", "rejected"] = "proposed"
    note: str | None = None
    confirmedBy: str | None = None
    confirmedAt: str | None = None

    @model_validator(mode="after")
    def _ai_confirm(self) -> "Thread":
        if self.origin == "ai" and self.status == "confirmed" and not self.confirmedBy:
            raise ValueError(f"threads/{self.id}: нить от ИИ может стать подтверждённой только с confirmedBy")
        # Отождествление делает только человек: ИИ его не предлагает, алгоритм только предлагает
        if self.kind == "same_entity" and self.origin == "ai":
            raise ValueError(f"threads/{self.id}: same_entity устанавливает только человек")
        if self.kind == "same_entity" and self.origin == "algorithm" and self.status == "confirmed" and not self.confirmedBy:
            raise ValueError(f"threads/{self.id}: отождествление от алгоритма подтверждает только человек (confirmedBy)")
        return self


class Board(Model):
    threads: list[Thread] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Дело
# ---------------------------------------------------------------------------

# Разделы с ID, которые участвуют в общем пространстве имён дела
ID_SECTIONS = (
    "objects", "places", "checkpoints", "configs", "openings", "measures", "sources", "observations",
    "surfaces", "patterns", "stains", "samples", "labResults", "statements", "furniture",
)


class Case(Model):
    schemaVersion: Literal[1, 2]
    id: Id
    title: str
    summary: str = ""
    disclaimer: str = ""
    startClock: ClockStr
    durationS: int | None = Field(default=None, gt=0, description="длина сцены в секундах; None — не задана")
    roomMm: RoomSize
    floorMm: list[Annotated[list[float], Field(min_length=2, max_length=2)]] | None = Field(
        default=None, description="контур пола [[x, z], …] в мм, если комната не прямоугольная (скан); внутри roomMm")
    scene: Scene = Field(default_factory=Scene)
    furniture: list[Furniture] = Field(default_factory=list)
    objects: list[CaseObject] = Field(default_factory=list)
    places: list[Place] = Field(default_factory=list)
    checkpoints: list[Checkpoint] = Field(default_factory=list)
    configs: list[Config] = Field(default_factory=list)
    openings: list[Opening] = Field(default_factory=list)
    measures: list[Measure] = Field(default_factory=list)
    sources: list[Source] = Field(default_factory=list)
    observations: list[Observation] = Field(default_factory=list)
    surfaces: list[Surface] = Field(default_factory=list)
    patterns: list[Pattern] = Field(default_factory=list)
    stains: list[Stain] = Field(default_factory=list)
    samples: list[Sample] = Field(default_factory=list)
    labResults: list[LabResult] = Field(default_factory=list)
    statements: list[Statement] = Field(default_factory=list)
    board: Board = Field(default_factory=Board)
    versions: list[dict[str, Any]] = Field(default_factory=list, description="устаревшее поле v1, не используется")

    # --- поиск -------------------------------------------------------------

    def index(self) -> dict[str, tuple[str, Any]]:
        """ID → (раздел, элемент) для всех разделов дела."""
        out: dict[str, tuple[str, Any]] = {}
        for section in ID_SECTIONS:
            for item in getattr(self, section):
                out.setdefault(item.id, (section, item))
        return out

    def get(self, section: str, item_id: str | None) -> Any | None:
        if item_id is None:
            return None
        return next((x for x in getattr(self, section) if x.id == item_id), None)

    def place_ancestors(self, place_id: str) -> list[str]:
        """[place_id, родитель, прародитель, …]."""
        by_id = {p.id: p for p in self.places}
        chain, cur = [], by_id.get(place_id)
        while cur is not None and cur.id not in chain:
            chain.append(cur.id)
            cur = by_id.get(cur.parentId) if cur.parentId else None
        return chain

    # --- валидация ---------------------------------------------------------

    @model_validator(mode="after")
    def _integrity(self) -> "Case":
        errors = case_errors(self)
        if errors:
            raise ValueError("ошибки в деле:\n- " + "\n- ".join(errors))
        return self


def case_errors(case: Case) -> list[str]:
    """Перекрёстные проверки дела. Пустой список — всё в порядке."""
    errors: list[str] = []
    err = errors.append

    # Уникальность ID во всех разделах, включая нити
    seen: dict[str, str] = {}
    for section in ID_SECTIONS:
        for item in getattr(case, section):
            if item.id in seen:
                err(f"id {item.id!r} повторяется ({seen[item.id]} и {section})")
            else:
                seen[item.id] = section
    for th in case.board.threads:
        if th.id in seen:
            err(f"id {th.id!r} повторяется ({seen[th.id]} и board.threads)")
        else:
            seen[th.id] = "board.threads"

    ids = {s: {x.id for x in getattr(case, s)} for s in ID_SECTIONS}

    def ref(where: str, value: str | None, *sections: str, nullable: bool = False) -> None:
        if value is None:
            if not nullable:
                err(f"{where}: пустая ссылка")
            return
        if not any(value in ids[s] for s in sections):
            err(f"{where}: {value!r} не найден в {', '.join(sections)}")

    def time_ok(where: str, t: int | None) -> None:
        if t is not None and case.durationS is not None and t > case.durationS:
            err(f"{where}: время {t} с за пределами сцены ({case.durationS} с)")

    # Контур пола: не меньше трёх точек внутри комнаты
    if case.floorMm is not None:
        if len(case.floorMm) < 3:
            err("floorMm: в контуре пола нужно не меньше трёх точек")
        W, D = case.roomMm.width, case.roomMm.depth
        for i, (x, z) in enumerate(case.floorMm):
            if not (-EPS <= x <= W + EPS and -EPS <= z <= D + EPS):
                err(f"floorMm[{i}]: точка ({x:g}, {z:g}) вне комнаты {W:g}×{D:g} мм")

    # Места: ссылки, циклы, соседние зоны
    by_place = {p.id: p for p in case.places}
    for p in case.places:
        ref(f"places/{p.id}.parentId", p.parentId, "places", nullable=True)
        visited, cur = set(), p
        while cur is not None and cur.parentId:
            if cur.id in visited:
                err(f"places/{p.id}: цикл в иерархии мест")
                break
            visited.add(cur.id)
            cur = by_place.get(cur.parentId)
    groups: dict[str | None, list[Place]] = {}
    for p in case.places:
        if p.rectMm:
            groups.setdefault(p.parentId, []).append(p)
    for group in groups.values():
        for i, a in enumerate(group):
            for b in group[i + 1:]:
                ra, rb = a.rectMm, b.rectMm
                if ra[0] < rb[2] and rb[0] < ra[2] and ra[1] < rb[3] and rb[1] < ra[3]:
                    err(f"соседние зоны {a.id} и {b.id} пересекаются: зоны одного уровня должны быть взаимоисключающими")

    for c in case.checkpoints:
        ref(f"checkpoints/{c.id}.placeId", c.placeId, "places")
    for c in case.configs:
        ref(f"configs/{c.id}.objectId", c.objectId, "objects", nullable=True)
    for m in case.measures:
        target = "configs" if m.kind in CONFIG_MEASURES else "openings"
        ref(f"measures/{m.id}.targetId ({m.kind})", m.targetId, target)
        ref(f"measures/{m.id}.sourceId", m.sourceId, "sources")
    for o in case.observations:
        ref(f"observations/{o.id}.objectId", o.objectId, "objects")
        ref(f"observations/{o.id}.placeId", o.placeId, "places")
        ref(f"observations/{o.id}.sourceId", o.sourceId, "sources")
        ref(f"observations/{o.id}.checkpointId", o.checkpointId, "checkpoints", nullable=True)
        time_ok(f"observations/{o.id}.t", o.t)

    # Брызги
    by_surface = {s.id: s for s in case.surfaces}
    by_pattern = {p.id: p for p in case.patterns}
    for p in case.patterns:
        ref(f"patterns/{p.id}.surfaceId", p.surfaceId, "surfaces")
        ref(f"patterns/{p.id}.sourceId", p.sourceId, "sources")
    for s in case.stains:
        ref(f"stains/{s.id}.patternId", s.patternId, "patterns")
        ref(f"stains/{s.id}.surfaceId", s.surfaceId, "surfaces")
        ref(f"stains/{s.id}.sourceId", s.sourceId, "sources")
        surf = by_surface.get(s.surfaceId)
        if surf is not None:
            off = [a - b for a, b in zip(s.positionMm, surf.originMm)]
            if abs(_dot(off, surf.normal)) > 1e-3:
                err(f"stains/{s.id}: точка не лежит на поверхности {surf.id}")
        pat = by_pattern.get(s.patternId)
        if pat is not None and pat.surfaceId != s.surfaceId:
            err(f"stains/{s.id}: поверхность пятна не совпадает с поверхностью узора {pat.id}")

    # Химия
    for s in case.samples:
        ref(f"samples/{s.id}.objectId", s.objectId, "objects", nullable=True)
        ref(f"samples/{s.id}.placeId", s.placeId, "places", nullable=True)
    for r in case.labResults:
        ref(f"labResults/{r.id}.sampleId", r.sampleId, "samples")
        ref(f"labResults/{r.id}.sourceId", r.sourceId, "sources")

    for o in case.objects:
        for i, sid in enumerate(o.sourceIds):
            ref(f"objects/{o.id}.sourceIds[{i}]", sid, "sources")

    # Показания и доска
    for s in case.statements:
        ref(f"statements/{s.id}.speakerId", s.speakerId, "objects")
        ref(f"statements/{s.id}.sourceId", s.sourceId, "sources")
    for th in case.board.threads:
        for end, value in (("from", th.from_), ("to", th.to)):
            if value not in seen or seen[value] == "board.threads":
                err(f"board/threads/{th.id}.{end}: {value!r} не найден среди ID дела")

    return errors


# ---------------------------------------------------------------------------
# Утверждения (9 видов) и черновики
# ---------------------------------------------------------------------------


class _Interval(Model):
    @model_validator(mode="after")
    def _order(self) -> Any:
        a, b = getattr(self, "from_"), getattr(self, "to")
        if a is not None and b is not None and a > b:
            raise ValueError("интервал: from должен быть не позже to")
        return self


class AtClaim(Model):
    kind: Literal["at"]
    objectId: Id
    placeId: Id
    t: Seconds


class ThroughoutClaim(_Interval):
    kind: Literal["throughout"]
    objectId: Id
    placeId: Id
    from_: Seconds = Field(alias="from")
    to: Seconds


class SometimeClaim(_Interval):
    kind: Literal["sometime"]
    objectId: Id
    placeId: Id
    from_: Seconds = Field(alias="from")
    to: Seconds


class ClearanceClaim(Model):
    kind: Literal["clearance"]
    configId: Id
    openingId: Id
    conditionsConfirmed: bool = False


class NoEntryClaim(_Interval):
    kind: Literal["no_entry"]
    checkpointId: Id
    from_: Seconds = Field(alias="from")
    to: Seconds


class BloodOriginClaim(Model):
    kind: Literal["blood_origin"]
    patternId: Id
    placeId: Id | None = None
    heightMm: Annotated[list[float], Field(min_length=2, max_length=2)]

    @field_validator("heightMm")
    @classmethod
    def _range(cls, v: list[float]) -> list[float]:
        if v[0] < 0 or v[0] > v[1]:
            raise ValueError("heightMm: ожидается [a, b] с 0 ≤ a ≤ b")
        return v


class DripDirectionClaim(Model):
    kind: Literal["drip_direction"]
    patternId: Id
    fromPlaceId: Id
    toPlaceId: Id


class SubstancePresentClaim(Model):
    kind: Literal["substance_present"]
    sampleId: Id
    substanceId: Id = Field(description="ID вещества из библиотеки спектров, не из дела")


class PresumptiveTestClaim(Model):
    kind: Literal["presumptive_test"]
    sampleId: Id
    test: PresumptiveTest


Claim = Annotated[
    Union[
        AtClaim, ThroughoutClaim, SometimeClaim, ClearanceClaim, NoEntryClaim,
        BloodOriginClaim, DripDirectionClaim, SubstancePresentClaim, PresumptiveTestClaim,
    ],
    Field(discriminator="kind"),
]
CLAIM_KINDS = (
    "at", "throughout", "sometime", "clearance", "no_entry",
    "blood_origin", "drip_direction", "substance_present", "presumptive_test",
)

# Черновики разбора показаний: время — строка как в тексте, None — не названо.
# Порядок from ≤ to проверяется после перевода в секунды (timeutil.claim_from_draft),
# потому что интервал может переходить через полночь.


class AtDraft(Model):
    kind: Literal["at"]
    objectId: Id
    placeId: Id
    t: ClockStr | None


class ThroughoutDraft(Model):
    kind: Literal["throughout"]
    objectId: Id
    placeId: Id
    from_: ClockStr | None = Field(alias="from")
    to: ClockStr | None


class SometimeDraft(Model):
    kind: Literal["sometime"]
    objectId: Id
    placeId: Id
    from_: ClockStr | None = Field(alias="from")
    to: ClockStr | None


class NoEntryDraft(Model):
    kind: Literal["no_entry"]
    checkpointId: Id
    from_: ClockStr | None = Field(alias="from")
    to: ClockStr | None


ClaimDraft = Annotated[
    Union[
        AtDraft, ThroughoutDraft, SometimeDraft, ClearanceClaim, NoEntryDraft,
        BloodOriginClaim, DripDirectionClaim, SubstancePresentClaim, PresumptiveTestClaim,
    ],
    Field(discriminator="kind"),
]


def claim_ref_errors(case: Case, claim: BaseModel) -> list[str]:
    """Ссылки утверждения (или черновика) на ID, которых нет в деле. Используют страж и API."""
    targets = {
        "objectId": ("objects",), "placeId": ("places",), "checkpointId": ("checkpoints",),
        "configId": ("configs",), "openingId": ("openings",), "patternId": ("patterns",),
        "fromPlaceId": ("places",), "toPlaceId": ("places",), "sampleId": ("samples",),
    }
    errors = []
    for field, sections in targets.items():
        value = getattr(claim, field, None)
        if value is not None and case.get(sections[0], value) is None:
            errors.append(f"{field}: {value!r} не найден в {sections[0]}")
    return errors


# ---------------------------------------------------------------------------
# Результаты, версии, проверки
# ---------------------------------------------------------------------------

ResultStatus = Literal["supported", "contradicted", "unknown", "source_conflict", "clearance_available"]


class Result(Model):
    status: ResultStatus
    reason: str
    sourceIds: list[Id] = Field(default_factory=list)
    details: dict[str, Any] = Field(default_factory=dict)


class DraftClaim(Model):
    claim: ClaimDraft
    quote: str = Field(min_length=1, description="дословная подстрока показания")


class Unresolved(Model):
    quote: str = Field(min_length=1)
    reason: str


class Draft(Model):
    statementId: Id | None = None
    claims: list[DraftClaim] = Field(default_factory=list)
    unresolved: list[Unresolved] = Field(default_factory=list)


class Prediction(Model):
    id: Id
    claim: Claim
    expect: bool = Field(description="true — версия предсказывает, что утверждение верно")
    rationale: str | None = None
    citations: list[Id] = Field(default_factory=list)


# Как получена травма: механизм падения или удара. Его физику считает сервер (backend/experts/physics.py).
Mechanism = Literal[
    "trip", "slip", "misstep", "fall_from_height", "push", "collapse",
    "strike_standing", "strike_sitting", "strike_lying",
]


class Hypothesis(Model):
    id: Id
    title: str
    category: Literal["accident", "crime", "other"] | None = None
    origin: Literal["human", "ai"] = "human"
    predictions: list[Prediction] = Field(default_factory=list)
    mechanism: Mechanism | None = Field(default=None, description="как получена травма; не задан — сервер выводит из предсказаний и обстановки")
    narrative: str | None = Field(default=None, description="версия словами автора (криминалиста): что, по его мнению, произошло")


class Check(Model):
    id: Id
    label: str
    options: list[str] = Field(min_length=2)
    outcomes: dict[Id, int | None] = Field(description="версия → индекс ожидаемого исхода, None — версия не предсказывает")

    @model_validator(mode="after")
    def _indices(self) -> "Check":
        for h, idx in self.outcomes.items():
            if idx is not None and not 0 <= idx < len(self.options):
                raise ValueError(f"checks/{self.id}: исход {idx} для {h} вне списка options")
        return self


class Finding(Model):
    text: str = Field(min_length=1)
    status: Literal["fact", "computed", "hypothesis", "unknown"]
    citations: list[Id] = Field(default_factory=list)


class ThreadProposal(Model):
    from_: Id = Field(alias="from")
    to: Id
    kind: ThreadKind = "relates"
    note: str | None = None


class LlmInfo(Model):
    model: str
    promptVersion: str
    cached: bool = False
    durationMs: int | None = None


class GuardInfo(Model):
    passed: bool
    errors: list[str] = Field(default_factory=list)
    retried: bool = False


class ExpertResponse(Model):
    expert: Literal["bpa", "chem", "detective", "parser"]
    computed: dict[str, Any] = Field(default_factory=dict, description="результат алгоритма как есть")
    findings: list[Finding] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)
    proposedThreads: list[ThreadProposal] = Field(default_factory=list)
    llmStatus: Literal["ok", "off", "unavailable", "fallback"] = Field(
        default="ok", description="off — ручной режим; unavailable — модель не ответила; fallback — страж отклонил, показаны только числа"
    )
    llm: LlmInfo | None = None
    guard: GuardInfo | None = None


# --- результаты алгоритмов (заполняют задания 02–04) ------------------------


class StainAngle(Model):
    stainId: Id
    alphaDeg: float
    alphaRangeDeg: Annotated[list[float], Field(min_length=2, max_length=2)]
    lineDistanceMm: float


class StainThread(Model):
    """Нить для 3D: от пятна назад по обратной прямой до точки, ближайшей к медиане."""
    stainId: Id
    startMm: Vec3
    endMm: Vec3


class BpaResult(Model):
    patternId: Id
    method: str
    samples: int
    seed: int
    stainIds: list[Id]
    bestMm: Vec3
    medianMm: Vec3
    p5Mm: Vec3
    p95Mm: Vec3
    heightRangeMm: Annotated[list[float], Field(min_length=2, max_length=2)]
    conditionNumber: float
    rmsLineDistanceMm: float
    angles: list[StainAngle]
    warnings: list[str] = Field(default_factory=list)
    threads: list[StainThread] = Field(default_factory=list, description="для 3D, по одной на пятно")
    cloudMm: list[Vec3] = Field(default_factory=list, description="до 200 точек облака Монте-Карло для 3D")


class DripResult(Model):
    patternId: Id
    stainIds: list[Id]
    directionXZ: Annotated[list[float], Field(min_length=2, max_length=2)]
    angleDegFromX: float
    resultantLength: float = Field(ge=0, le=1)


class SpectrumHit(Model):
    substanceId: Id
    name: str
    score: float = Field(ge=0, le=1)
    verdict: Literal["match", "possible", "not_detected"]


class ChemMatch(Model):
    sampleId: Id
    labResultId: Id | None
    hits: list[SpectrumHit] = Field(default_factory=list, description="топ-3 по убыванию сходства")
    libraryNote: str | None = None


class PresumptiveResult(Model):
    sampleId: Id
    test: PresumptiveTest
    result: Literal["positive", "negative", "inconclusive", "conflict", "none"]
    labResultIds: list[Id] = Field(default_factory=list)
    meaning: str = ""
    falsePositives: list[str] = Field(default_factory=list)
    confirmWith: list[str] = Field(default_factory=list)


class AchCell(Model):
    predictionId: Id
    mark: Literal["C", "I", "?"]
    weight: float = Field(default=0, ge=0, le=1, description="вес для I: минимальный reliabilityWeight материалов")
    result: Result


class AchRow(Model):
    hypothesisId: Id
    inconsistent: int
    score: float
    cells: list[AchCell]


class AchMatrix(Model):
    rows: list[AchRow]
    ranking: list[Id] = Field(description="по возрастанию счёта; первая — «наименее опровергнутая»")
    tie: bool = Field(default=False, description="у первых двух одинаковый счёт: «улики не различают версии»")


# ---------------------------------------------------------------------------
# Физика события версии (задание 14)
# ---------------------------------------------------------------------------


class PhysicsPhase(Model):
    kind: str = Field(description="фаза движения: catch, topple, slip, sit_drop, back_fall, climb, reach, lose_balance, flight, whip, shove, stagger, buckle")
    label: str
    durationS: float = Field(ge=0)


class PhysicsCheck(Model):
    id: Literal["head_height", "fall_cause", "reach", "transport"]
    label: str
    status: Literal["supported", "contradicted", "unknown"]
    basis: Literal["evidence", "version"] = Field(description="evidence — по уликам (расчёт брызг, наблюдения), version — по утверждениям самой версии")
    reason: str
    sourceIds: list[Id] = Field(default_factory=list)
    numbers: dict[str, float] = Field(default_factory=dict)


class EventPlan(Model):
    """Событие версии с физикой: механизм, причина, фазы, скорости и проверки правдоподобия. Числа считает сервер."""

    hypothesisId: Id
    mechanism: Mechanism | None
    mechanismLabel: str
    explicit: bool = Field(description="механизм назван в версии, а не выведен сервером")
    victimId: Id | None = None
    attackerId: Id | None = None
    viaOpeningId: Id | None = None
    weaponId: Id | None = None
    impactPlaceId: Id | None = None
    headMm: Vec3 | None = Field(default=None, description="голова в момент удара по версии: точка расчёта брызг, если она в зоне версии")
    headFromEvidence: bool = False
    posture: Literal["standing", "sitting", "lying"] | None = None
    causeId: Id | None = Field(default=None, description="мебель или предмет, из-за которого упал: стремянка, ступени, коробка")
    causeLabel: str | None = None
    causeRectMm: Rect | None = None
    supportMm: float | None = Field(default=None, description="высота опоры перед падением (ступенька стремянки), мм")
    backward: bool | None = Field(default=None, description="падает назад (навзничь), иначе вперёд")
    riseMm: float | None = None
    runMm: float | None = None
    phases: list[PhysicsPhase] = Field(default_factory=list)
    curves: dict[str, list[float]] = Field(default_factory=dict, description="ход поворота тела по фазе (0…1) в равные доли времени")
    params: dict[str, float] = Field(default_factory=dict, description="числа модели для сцены: углы начала и конца поворота (рад), смещения (мм)")
    headSpeedMs: float | None = None
    comSpeedMs: float | None = None
    reachMm: float | None = None
    reachRangeMm: Annotated[list[float], Field(min_length=2, max_length=2)] | None = None
    slideS: float | None = Field(default=None, description="скатывание или скольжение после удара, с")
    dragS: float | None = None
    dragForceN: float | None = None
    dragPulls: int | None = None
    strikeWindupS: float | None = None
    strikeBlowS: float | None = None
    strikeRecoverS: float | None = None
    blows: int | None = None
    notes: list[str] = Field(default_factory=list)
    checks: list[PhysicsCheck] = Field(default_factory=list)
    verdict: Literal["consistent", "gaps", "inconsistent"]
    summary: str


class PhysicsFact(Model):
    """Что физика говорит по уликам без всякой версии: голова в момент удара и какие механизмы так могут."""

    patternId: Id
    headMm: Vec3
    heightRangeMm: Annotated[list[float], Field(min_length=2, max_length=2)]
    aboveSupportMm: Annotated[list[float], Field(min_length=2, max_length=2)]
    compatible: list[Mechanism]
    text: str


class PhysicsReport(Model):
    plans: list[EventPlan] = Field(default_factory=list)
    facts: list[PhysicsFact] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Сверка версии криминалиста с уликами (задание 14): алгоритм и ИИ — отдельно
# ---------------------------------------------------------------------------


class ReviewPoint(Model):
    text: str = Field(min_length=1)
    sourceIds: list[Id] = Field(default_factory=list)


class ReviewSide(Model):
    """Вывод одной стороны сверки. Алгоритм — матрица ACH и физика события; ИИ — его прочтение тех же улик."""

    verdict: Literal["consistent", "inconsistent", "gaps"] = Field(
        description="consistent — улики согласуются с версией, inconsistent — версия расходится с уликами, gaps — опровержений нет, но и опоры мало")
    summary: str
    wrong: list[ReviewPoint] = Field(default_factory=list, description="где версия расходится с уликами")
    supported: list[ReviewPoint] = Field(default_factory=list, description="что в версии подтверждают улики")
    missing: list[str] = Field(default_factory=list, description="чего не хватает, чтобы решить")
    mechanism: Mechanism | None = Field(default=None, description="механизм травмы: у алгоритма — механизм версии, у ИИ — тот, на который указывают улики")


class VersionReview(Model):
    """Сверка одной версии. Ничего не сохраняет в деле: вывод ИИ — предложение для эксперта, не решение."""

    hypothesisId: Id
    title: str
    server: ReviewSide
    ai: ReviewSide | None = None
    llmStatus: Literal["ok", "off", "unavailable", "fallback"] | None = Field(default=None, description="None — ИИ не спрашивали")
    llm: LlmInfo | None = None
    guard: GuardInfo | None = None


class ReviewRequest(Model):
    hypothesisId: Id


class RankedCheck(Model):
    checkId: Id
    label: str
    diagnosticity: int
    pairs: list[Annotated[list[Id], Field(min_length=2, max_length=2)]] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Состояние пользователя и CaseView
# ---------------------------------------------------------------------------


class Clarification(Model):
    """Уточнение пользователя к черновику разбора: какое утверждение он принял."""

    id: Id
    statementId: Id | None = None
    quote: str
    claim: Claim
    note: str | None = None



# ---------------------------------------------------------------------------
# Сценарий событий с предметами (задание 23): подвинули, бросили, опрокинули
# ---------------------------------------------------------------------------

Region = Literal["ru", "us", "eu", "cn"]
StepKind = Literal["move", "throw", "topple"]
PlanPoint = Annotated[list[float], Field(min_length=2, max_length=2, description="[x, z] на плане, мм")]


class ScenarioStep(Model):
    """Шаг сценария. Куда и откуда — точкой на плане (toMm, fromMm) или ссылкой на предмет, метку, проём (toId, fromId):
    координаты по ссылке считает сервер. Модель ИИ выбирает только ссылки и порядок, числа не пишет."""

    id: Id
    kind: StepKind = Field(description="move — подвинули по полу или опоре, throw — бросили, topple — опрокинули")
    objectId: Id = Field(description="мебель (furniture) или предмет-метка (objects вида item)")
    atS: float = Field(default=0, ge=0, description="начало шага, секунды от startClock")
    toMm: PlanPoint | None = Field(default=None, description="move, throw — куда; topple — в какую сторону падает")
    toId: Id | None = Field(default=None, description="то же, что toMm, ссылкой: мебель, метка, проём, место")
    fromMm: Vec3 | None = Field(default=None, description="throw — откуда бросили: x, высота, z; без поля — с места предмета на высоте руки")
    fromId: Id | None = None
    yawDeg: float | None = Field(default=None, ge=-180, le=180, description="move — поворот в конце; без поля — как был")
    byId: Id | None = Field(default=None, description="кто это сделал (человек дела)")
    note: str | None = Field(default=None, max_length=500)

    @model_validator(mode="after")
    def _target(self) -> "ScenarioStep":
        if self.toMm is None and self.toId is None:
            raise ValueError(f"шаг {self.id}: нужна цель — toMm или toId")
        return self


class Scenario(Model):
    """Сценарий событий с предметами. Шаги идут по atS; каждый следующий видит обстановку после предыдущего.
    Сценарий ИИ всегда начинается со статуса proposed: в дело его принимает человек."""

    id: Id
    title: str = Field(min_length=1, max_length=200)
    hypothesisId: Id | None = None
    origin: Literal["human", "ai"] = "human"
    status: Literal["proposed", "confirmed", "rejected"] = "confirmed"
    steps: list[ScenarioStep] = Field(default_factory=list, max_length=40)

    @model_validator(mode="after")
    def _steps(self) -> "Scenario":
        ids = [s.id for s in self.steps]
        if len(ids) != len(set(ids)):
            raise ValueError(f"сценарий {self.id}: id шагов повторяются")
        return self


class SimPose(Model):
    """Положение предмета в момент t: центр габаритов, поворот вокруг вертикали и наклон (порядок YXZ, как в three.js)."""

    t: float = Field(description="секунды от startClock")
    centerMm: Vec3
    yawDeg: float = 0
    pitchDeg: float = Field(default=0, description="наклон вокруг своей оси x: падение вперёд или назад")
    rollDeg: float = Field(default=0, description="наклон вокруг своей оси z: падение вбок")


class SimCheck(Model):
    id: Literal["room", "path", "ceiling", "force", "speed", "landing", "support", "tip", "target"]
    label: str
    status: Literal["supported", "contradicted", "unknown"]
    reason: str
    numbers: dict[str, float] = Field(default_factory=dict)


class SimStep(Model):
    """Расчёт одного шага: траектория для сцены, проверки и числа. Всё считает сервер."""

    stepId: Id
    kind: StepKind
    objectId: Id
    objectLabel: str
    objectKind: Literal["furniture", "item"]
    sizeMm: Vec3 = Field(description="габариты предмета до поворота: ширина, высота, глубина")
    startS: float
    durationS: float = Field(ge=0)
    massKg: float = Field(gt=0, description="оценка массы по виду и габаритам")
    track: list[SimPose] = Field(default_factory=list)
    restsOn: str | None = Field(default=None, description="на чём оказался: floor, wall или id мебели")
    endMm: Vec3 = Field(description="где оказался центр предмета")
    checks: list[SimCheck] = Field(default_factory=list)
    numbers: dict[str, float] = Field(default_factory=dict)
    notes: list[str] = Field(default_factory=list)
    verdict: Literal["consistent", "gaps", "inconsistent"]
    summary: str


class SimulationResult(Model):
    scenarioId: Id | None = None
    steps: list[SimStep] = Field(default_factory=list)
    endS: float = 0
    verdict: Literal["consistent", "gaps", "inconsistent"]
    summary: str


class ReportOptions(Model):
    """Региональный стандарт отчёта и меток улик: ru — РФ (УПК), us — США (NIJ), eu — ЕС (ENFSI, ISO/IEC 17020), cn — Китай."""

    standard: Region = "ru"


class FurniturePatch(Model):
    """Перестановка мебели своего дела. centerMm — центр на плане [x, z]; onId — на что поставить:
    floor, wall (повесить на ближайшую стену) или id мебели. reset — вернуть как в скане. None — не менять."""

    centerMm: PlanPoint | None = None
    yawDeg: float | None = Field(default=None, ge=-180, le=180)
    onId: Id | None = None
    reset: bool = False


class FurnitureMove(Model):
    """Итог перестановки: что сдвинулось (сам предмет и то, что на нём стоит), на чём он стоит, что заметить."""

    furniture: list[Furniture]
    restsOn: str = Field(description="floor, wall или id мебели")
    notes: list[str] = Field(default_factory=list)


class BriefItem(Model):
    """Предмет сцены для модели ИИ: только ссылки, подписи и готовые числа сервера."""

    id: Id
    label: str
    kind: Literal["furniture", "item", "person", "opening", "place"]
    model: str | None = None
    centerMm: Vec3 | None = None
    sizeMm: Vec3 | None = None
    yawDeg: float | None = None
    restsOn: str | None = None
    massKg: float | None = None
    movable: bool = False
    throwable: bool = False


class SceneBrief(Model):
    """Описание места для модели, которая в следующей версии предложит сценарий событий.
    Модель выбирает шаги и ссылки на предметы; координаты, время полёта, силы и проверки считает сервер."""

    caseId: Id
    roomMm: RoomSize
    floorMm: list[PlanPoint]
    items: list[BriefItem]
    hypotheses: list[dict[str, str]] = Field(default_factory=list, description="id, title, narrative")
    stepKinds: dict[str, str] = Field(default_factory=dict, description="вид шага → что он значит и какие поля нужны")
    rules: list[str] = Field(default_factory=list)


class CardPosition(Model):
    x: float
    y: float


class CaseState(Model):
    threads: list[Thread] = Field(default_factory=list, description="нити пользователя и ИИ поверх board.threads")
    hypotheses: list[Hypothesis] = Field(default_factory=list, description="версии, принятые экспертом")
    checks: list[Check] = Field(default_factory=list)
    clarifications: list[Clarification] = Field(default_factory=list)
    cardPositions: dict[Id, CardPosition] = Field(default_factory=dict)
    scenarios: list[Scenario] = Field(default_factory=list, description="сценарии событий с предметами (задание 23)")


class CaseSummary(Model):
    id: Id
    title: str
    schemaVersion: Literal[1, 2]
    own: bool = Field(default=False, description="своё дело (создано в сервисе), а не показательное")


class ScanReport(Model):
    """Что получилось из скана помещения и что проверить человеку (задание 21)."""

    walls: int
    doors: int
    windows: int
    openings: int
    objects: int
    furniture: int
    rectangular: bool
    frames: int
    colored: int
    check: list[str] = Field(default_factory=list, description="что проверить в комнате, по-русски")


class ScanImportResponse(Model):
    case: CaseSummary
    report: ScanReport


# --- материалы и метки своего дела (задание 22) ------------------------------------------


class SourcePatch(Model):
    """Правка материала своего дела. Поле None не меняется; пустая оговорка "" — убрать оговорку."""
    label: str | None = Field(default=None, min_length=1, max_length=200)
    type: SourceType | None = None
    caveat: str | None = Field(default=None, max_length=500)
    reliabilityWeight: float | None = Field(default=None, gt=0, le=1)


class MarkIn(Model):
    """Новая метка улики своего дела. pointMm — точка в мм: x, высота над полом, z."""
    label: str = Field(min_length=1, max_length=120)
    pointMm: Vec3
    sourceIds: list[Id] = Field(default_factory=list)
    note: str | None = Field(default=None, max_length=500)


class MarkPatch(Model):
    """Правка метки: перенести, переименовать, связать с материалами. None — не менять, пустая заметка "" — убрать."""
    label: str | None = Field(default=None, min_length=1, max_length=120)
    pointMm: Vec3 | None = None
    sourceIds: list[Id] | None = None
    note: str | None = Field(default=None, max_length=500)


class CaseView(Model):
    case: Case
    state: CaseState = Field(default_factory=CaseState)


# ---------------------------------------------------------------------------
# Запросы и ответы API (задание 06)
# ---------------------------------------------------------------------------


class ThreadCreate(Model):
    """Нить, которую протянул человек: сразу confirmed."""

    from_: Id = Field(alias="from")
    to: Id
    kind: ThreadKind = "relates"
    note: str | None = None
    author: str = Field(default="эксперт", min_length=1, max_length=80)


class ThreadUpdate(Model):
    """Решение человека по нити от ИИ или алгоритма; у своей нити можно поменять только заметку."""

    status: Literal["confirmed", "rejected"] | None = None
    note: str | None = None
    author: str = Field(default="эксперт", min_length=1, max_length=80)


class BpaRequest(Model):
    patternId: Id


class ChemRequest(Model):
    sampleId: Id


class ClaimCheckRequest(Model):
    claims: list[dict[str, Any]] = Field(description="Claim с секундами или ClaimDraft со временем «ЧЧ:ММ»")


class ClaimCheckItem(Model):
    claim: Claim | None = Field(default=None, description="утверждение после перевода времени сервером")
    result: Result | None = None
    clarify: list[str] = Field(default_factory=list, description="какое время не названо: «нужно уточнить»")
    error: str | None = None


class ClaimCheckResponse(Model):
    items: list[ClaimCheckItem]


class ParseResponse(Model):
    draft: Draft
    llmStatus: Literal["ok", "off", "unavailable", "fallback"]
    note: str | None = None


class DetectiveResponse(Model):
    hypotheses: list[Hypothesis] = Field(default_factory=list)
    checks: list[Check] = Field(default_factory=list)
    proposedThreads: list[Thread] = Field(default_factory=list)
    llmStatus: Literal["ok", "off", "unavailable", "fallback"]
    llm: LlmInfo | None = None
    guard: GuardInfo | None = None


class HypothesesUpdate(Model):
    hypotheses: list[Hypothesis]
    checks: list[Check] = Field(default_factory=list)


class RunsResponse(Model):
    runs: list[dict[str, Any]] = Field(default_factory=list)
    summary: dict[str, Any] = Field(default_factory=dict)
    events: list[dict[str, Any]] = Field(default_factory=list, description="действия человека: нити, версии")


class Health(Model):
    status: Literal["ok"] = "ok"
    llm: dict[str, Any] = Field(default_factory=dict)


class AgentEvent(Model):
    """Событие потокового ответа агента (text/event-stream): этап, кусочек текста модели, решение стража, итог, ошибка."""
    type: Literal["stage", "delta", "guard", "result", "error"]
    text: str | None = None
    kind: Literal["answer", "think"] | None = Field(default=None, description="delta: ответ модели или её рассуждение")
    cached: bool | None = Field(default=None, description="delta: ответ из кэша, а не живой")
    attempt: int | None = None
    agent: str | None = None
    model: str | None = None
    passed: bool | None = None
    errors: list[str] | None = None
    data: dict[str, Any] | None = Field(default=None, description="result: тело обычного ответа того же метода")
    status: int | None = Field(default=None, description="error: HTTP-код, как у обычного ответа")
    detail: str | None = None
    errorId: str | None = Field(default=None, description="error: код записи в журнале var/logs/nit.log")


class ClientErrorReport(Model):
    """Ошибка интерфейса для журнала сервера. Без личных данных и ключей: сообщение, стек, где случилось."""
    message: str = Field(max_length=2000)
    stack: str | None = Field(default=None, max_length=8000)
    where: str | None = Field(default=None, max_length=200, description="панель или источник: scene, matrix, window, api…")
    caseId: str | None = None
    url: str | None = Field(default=None, max_length=500)


class ClientErrorAck(Model):
    errorId: str


# ---------------------------------------------------------------------------
# Вспомогательные функции
# ---------------------------------------------------------------------------


def _dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _norm(a: list[float]) -> float:
    return math.sqrt(_dot(a, a))


def _cross(a: list[float], b: list[float]) -> list[float]:
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]


__all__ = [name for name in dir() if not name.startswith("_")]
