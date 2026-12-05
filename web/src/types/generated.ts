/* Сгенерировано: npm run gen:types из contracts/generated/bundle.schema.json. Не править руками. */

/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Claim".
 */
export type Claim =
  | AtClaim
  | ThroughoutClaim
  | SometimeClaim
  | ClearanceClaim
  | NoEntryClaim
  | BloodOriginClaim
  | DripDirectionClaim
  | SubstancePresentClaim
  | PresumptiveTestClaim;
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClaimDraft".
 */
export type ClaimDraft =
  | AtDraft
  | ThroughoutDraft
  | SometimeDraft
  | ClearanceClaim
  | NoEntryDraft
  | BloodOriginClaim
  | DripDirectionClaim
  | SubstancePresentClaim
  | PresumptiveTestClaim;

/**
 * Сгенерировано python -m contracts.export. Не править руками.
 */
export interface NitContracts {
  Case: Case;
  CaseView: CaseView;
  CaseState: CaseState;
  CaseSummary: CaseSummary;
  Health: Health;
  Result: Result;
  Draft: Draft;
  Hypothesis: Hypothesis;
  Check: Check;
  Thread: Thread;
  ThreadProposal: ThreadProposal;
  Finding: Finding;
  ExpertResponse: ExpertResponse;
  BpaResult: BpaResult;
  DripResult: DripResult;
  ChemMatch: ChemMatch;
  PresumptiveResult: PresumptiveResult;
  AchMatrix: AchMatrix;
  RankedCheck: RankedCheck;
  Clarification: Clarification;
  PhysicsReport: PhysicsReport;
  EventPlan: EventPlan;
  PhysicsCheck: PhysicsCheck;
  PhysicsFact: PhysicsFact;
  VersionReview: VersionReview;
  ReviewSide: ReviewSide;
  ReviewPoint: ReviewPoint;
  ReviewRequest: ReviewRequest;
  ThreadCreate: ThreadCreate;
  ThreadUpdate: ThreadUpdate;
  BpaRequest: BpaRequest;
  ChemRequest: ChemRequest;
  ClaimCheckRequest: ClaimCheckRequest;
  ClaimCheckItem: ClaimCheckItem;
  ClaimCheckResponse: ClaimCheckResponse;
  ParseResponse: ParseResponse;
  DetectiveResponse: DetectiveResponse;
  HypothesesUpdate: HypothesesUpdate;
  RunsResponse: RunsResponse;
  AgentEvent: AgentEvent;
  ClientErrorReport: ClientErrorReport;
  ClientErrorAck: ClientErrorAck;
  ScanReport: ScanReport;
  ScanImportResponse: ScanImportResponse;
  SourcePatch: SourcePatch;
  MarkIn: MarkIn;
  MarkPatch: MarkPatch;
  FurniturePatch: FurniturePatch;
  FurnitureMove: FurnitureMove;
  Scenario: Scenario;
  ScenarioStep: ScenarioStep;
  SimulationResult: SimulationResult;
  SimStep: SimStep;
  SimPose: SimPose;
  SimCheck: SimCheck;
  SceneBrief: SceneBrief;
  BriefItem: BriefItem;
  ReportOptions: ReportOptions;
  Claim: Claim;
  ClaimDraft: ClaimDraft;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Case".
 */
export interface Case {
  schemaVersion: 1 | 2;
  id: string;
  title: string;
  summary: string;
  disclaimer: string;
  /**
   * ЧЧ:ММ или ЧЧ:ММ:СС
   */
  startClock: string;
  /**
   * длина сцены в секундах; None — не задана
   */
  durationS: number | null;
  roomMm: RoomSize;
  /**
   * контур пола [[x, z], …] в мм, если комната не прямоугольная (скан); внутри roomMm
   */
  floorMm: [number, number][] | null;
  scene: Scene;
  furniture: Furniture[];
  objects: CaseObject[];
  places: Place[];
  checkpoints: Checkpoint[];
  configs: Config[];
  openings: Opening[];
  measures: Measure[];
  sources: Source[];
  observations: Observation[];
  surfaces: Surface[];
  patterns: Pattern[];
  stains: Stain[];
  samples: Sample[];
  labResults: (GcmsResult | PresumptiveLabResult)[];
  statements: Statement[];
  board: Board;
  /**
   * устаревшее поле v1, не используется
   */
  versions: {
    [k: string]: unknown;
  }[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "RoomSize".
 */
export interface RoomSize {
  width: number;
  height: number;
  depth: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Scene".
 */
export interface Scene {
  mode: "primitives" | "mesh" | "splat";
  floor: ("parquet" | "tile" | "concrete" | "linoleum") | null;
  splatAsset: string | null;
  meshAsset: string | null;
  controlPoints: ControlPoint[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ControlPoint".
 */
export interface ControlPoint {
  id: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  roomMm: [number, number, number];
  /**
   * та же точка в координатах скана
   *
   * @minItems 3
   * @maxItems 3
   */
  scan: [number, number, number];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Furniture".
 */
export interface Furniture {
  id: string;
  label: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  minMm: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  maxMm: [number, number, number];
  model:
    | (
        | "desk"
        | "chair"
        | "shelf"
        | "ladder"
        | "sink"
        | "bench"
        | "device"
        | "fume_hood"
        | "window"
        | "door"
        | "step"
        | "landing"
        | "rail"
        | "cabinet"
        | "table"
        | "bed"
        | "sofa"
        | "appliance"
        | "tv"
        | "toilet"
        | "bathtub"
      )
    | null;
  yawDeg: number;
  /**
   * основной цвет, #rrggbb; без поля — цвет модели
   */
  color: string | null;
  scan: ScanInfo | null;
  /**
   * как предмет стоял в скане до правки человеком; без поля — не двигали
   */
  scanPose: FurniturePose | null;
}
/**
 * Откуда предмет: категория сканера (RoomPlan) и его уверенность. Только для проверки человеком.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ScanInfo".
 */
export interface ScanInfo {
  category: string;
  confidence: "low" | "medium" | "high";
}
/**
 * Положение предмета обстановки: габариты до поворота (мм) и поворот вокруг вертикали (градусы).
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "FurniturePose".
 */
export interface FurniturePose {
  /**
   * @minItems 3
   * @maxItems 3
   */
  minMm: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  maxMm: [number, number, number];
  yawDeg: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "CaseObject".
 */
export interface CaseObject {
  id: string;
  label: string;
  kind: "person" | "item";
  pointMm: [number, number, number] | null;
  model: ("mug" | "stand" | "box" | "briefcase" | "glasses" | "ladder" | "bag" | "phone") | null;
  /**
   * материалы, на которых видна улика (метка своего дела)
   */
  sourceIds: string[];
  /**
   * заметка к метке: где лежит, в каком состоянии
   */
  note: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Place".
 */
export interface Place {
  id: string;
  label: string;
  parentId: string | null;
  rectMm: [number, number, number, number] | null;
  pointMm: [number, number, number] | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Checkpoint".
 */
export interface Checkpoint {
  id: string;
  label: string;
  placeId: string;
}
/**
 * Конфигурация предмета, у которой меряют габарит (height, min_size).
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Config".
 */
export interface Config {
  id: string;
  label: string;
  objectId: string | null;
}
/**
 * Проём, у которого меряют зазор (clear_height, clear_size).
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Opening".
 */
export interface Opening {
  id: string;
  label: string;
  anchorMm: [number, number, number] | null;
  widthMm: number | null;
  /**
   * условия, при которых сделан замер
   */
  conditions: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Measure".
 */
export interface Measure {
  id: string;
  targetId: string;
  kind: "height" | "min_size" | "clear_height" | "clear_size";
  valueMm: number;
  errorMm: number;
  sourceId: string;
  reviewed: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Source".
 */
export interface Source {
  id: string;
  label: string;
  type: "photo" | "video" | "log" | "document" | "measurement" | "reference" | "lab" | "statement" | "scan" | "other";
  /**
   * путь к оригиналу относительно папки дела
   */
  asset: string | null;
  capturedAt: string | null;
  reliabilityWeight: number;
  caveat: string | null;
  sha256: string | null;
  bytes: number | null;
  /**
   * имя файла, как его загрузили
   */
  fileName: string | null;
  /**
   * когда загружен в сервис, ISO 8601 UTC
   */
  addedAt: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Observation".
 */
export interface Observation {
  id: string;
  objectId: string;
  placeId: string;
  t: number | null;
  sourceId: string;
  reviewed: boolean;
  checkpointId: string | null;
  direction: ("in" | "out") | null;
  note: string | null;
  pose: ("standing" | "sitting" | "lying") | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Surface".
 */
export interface Surface {
  id: string;
  label: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  originMm: [number, number, number];
  /**
   * единичная нормаль, смотрит в комнату
   *
   * @minItems 3
   * @maxItems 3
   */
  normal: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  up: [number, number, number];
  /**
   * right = up × normal
   *
   * @minItems 3
   * @maxItems 3
   */
  right: [number, number, number];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Pattern".
 */
export interface Pattern {
  id: string;
  label: string;
  kind: "impact" | "drip_trail";
  surfaceId: string;
  sourceId: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Stain".
 */
export interface Stain {
  id: string;
  patternId: string;
  surfaceId: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  positionMm: [number, number, number];
  widthMm: number;
  /**
   * длина эллипса без хвоста
   */
  lengthMm: number;
  /**
   * от up к right, в сторону хвоста
   */
  directionDeg: number;
  measureErrorMm: number;
  directionErrorDeg: number;
  sourceId: string;
  reviewed: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Sample".
 */
export interface Sample {
  id: string;
  label: string;
  objectId: string | null;
  placeId: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "GcmsResult".
 */
export interface GcmsResult {
  id: string;
  sampleId: string;
  method: "gcms";
  spectrumAsset: string;
  sourceId: string;
  reviewed: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PresumptiveLabResult".
 */
export interface PresumptiveLabResult {
  id: string;
  sampleId: string;
  method: "presumptive";
  test: "kastle_meyer" | "luminol" | "leucomalachite_green" | "tetramethylbenzidine";
  result: "positive" | "negative" | "inconclusive";
  sourceId: string;
  reviewed: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Statement".
 */
export interface Statement {
  id: string;
  speakerId: string;
  sourceId: string;
  text: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Board".
 */
export interface Board {
  threads: Thread[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Thread".
 */
export interface Thread {
  id: string;
  from: string;
  to: string;
  kind: "relates" | "same_entity" | "same_place" | "time_link" | "derived_from" | "supports" | "contradicts";
  origin: "human" | "algorithm" | "ai";
  status: "proposed" | "confirmed" | "rejected";
  note: string | null;
  confirmedBy: string | null;
  confirmedAt: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "CaseView".
 */
export interface CaseView {
  case: Case;
  state: CaseState;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "CaseState".
 */
export interface CaseState {
  /**
   * нити пользователя и ИИ поверх board.threads
   */
  threads: Thread[];
  /**
   * версии, принятые экспертом
   */
  hypotheses: Hypothesis[];
  checks: Check[];
  clarifications: Clarification[];
  cardPositions: {
    [k: string]: CardPosition;
  };
  /**
   * сценарии событий с предметами (задание 23)
   */
  scenarios: Scenario[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Hypothesis".
 */
export interface Hypothesis {
  id: string;
  title: string;
  category: ("accident" | "crime" | "other") | null;
  origin: "human" | "ai";
  predictions: Prediction[];
  /**
   * как получена травма; не задан — сервер выводит из предсказаний и обстановки
   */
  mechanism:
    | (
        | "trip"
        | "slip"
        | "misstep"
        | "fall_from_height"
        | "push"
        | "collapse"
        | "strike_standing"
        | "strike_sitting"
        | "strike_lying"
      )
    | null;
  /**
   * версия словами автора (криминалиста): что, по его мнению, произошло
   */
  narrative: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Prediction".
 */
export interface Prediction {
  id: string;
  claim:
    | AtClaim
    | ThroughoutClaim
    | SometimeClaim
    | ClearanceClaim
    | NoEntryClaim
    | BloodOriginClaim
    | DripDirectionClaim
    | SubstancePresentClaim
    | PresumptiveTestClaim;
  /**
   * true — версия предсказывает, что утверждение верно
   */
  expect: boolean;
  rationale: string | null;
  citations: string[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "AtClaim".
 */
export interface AtClaim {
  kind: "at";
  objectId: string;
  placeId: string;
  /**
   * секунды от startClock
   */
  t: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ThroughoutClaim".
 */
export interface ThroughoutClaim {
  kind: "throughout";
  objectId: string;
  placeId: string;
  /**
   * секунды от startClock
   */
  from: number;
  /**
   * секунды от startClock
   */
  to: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SometimeClaim".
 */
export interface SometimeClaim {
  kind: "sometime";
  objectId: string;
  placeId: string;
  /**
   * секунды от startClock
   */
  from: number;
  /**
   * секунды от startClock
   */
  to: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClearanceClaim".
 */
export interface ClearanceClaim {
  kind: "clearance";
  configId: string;
  openingId: string;
  conditionsConfirmed: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "NoEntryClaim".
 */
export interface NoEntryClaim {
  kind: "no_entry";
  checkpointId: string;
  /**
   * секунды от startClock
   */
  from: number;
  /**
   * секунды от startClock
   */
  to: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "BloodOriginClaim".
 */
export interface BloodOriginClaim {
  kind: "blood_origin";
  patternId: string;
  placeId: string | null;
  /**
   * @minItems 2
   * @maxItems 2
   */
  heightMm: [number, number];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "DripDirectionClaim".
 */
export interface DripDirectionClaim {
  kind: "drip_direction";
  patternId: string;
  fromPlaceId: string;
  toPlaceId: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SubstancePresentClaim".
 */
export interface SubstancePresentClaim {
  kind: "substance_present";
  sampleId: string;
  /**
   * ID вещества из библиотеки спектров, не из дела
   */
  substanceId: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PresumptiveTestClaim".
 */
export interface PresumptiveTestClaim {
  kind: "presumptive_test";
  sampleId: string;
  test: "kastle_meyer" | "luminol" | "leucomalachite_green" | "tetramethylbenzidine";
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Check".
 */
export interface Check {
  id: string;
  label: string;
  /**
   * @minItems 2
   */
  options: [string, string, ...string[]];
  /**
   * версия → индекс ожидаемого исхода, None — версия не предсказывает
   */
  outcomes: {
    /**
     * This interface was referenced by `undefined`'s JSON-Schema definition
     * via the `patternProperty` "^[A-Za-z0-9_\-]+$".
     */
    [k: string]: number | null;
  };
}
/**
 * Уточнение пользователя к черновику разбора: какое утверждение он принял.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Clarification".
 */
export interface Clarification {
  id: string;
  statementId: string | null;
  quote: string;
  claim:
    | AtClaim
    | ThroughoutClaim
    | SometimeClaim
    | ClearanceClaim
    | NoEntryClaim
    | BloodOriginClaim
    | DripDirectionClaim
    | SubstancePresentClaim
    | PresumptiveTestClaim;
  note: string | null;
}
/**
 * This interface was referenced by `undefined`'s JSON-Schema definition
 * via the `patternProperty` "^[A-Za-z0-9_\-]+$".
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "CardPosition".
 */
export interface CardPosition {
  x: number;
  y: number;
}
/**
 * Сценарий событий с предметами. Шаги идут по atS; каждый следующий видит обстановку после предыдущего.
 * Сценарий ИИ всегда начинается со статуса proposed: в дело его принимает человек.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Scenario".
 */
export interface Scenario {
  id: string;
  title: string;
  hypothesisId: string | null;
  origin: "human" | "ai";
  status: "proposed" | "confirmed" | "rejected";
  /**
   * @maxItems 40
   */
  steps: ScenarioStep[];
}
/**
 * Шаг сценария. Куда и откуда — точкой на плане (toMm, fromMm) или ссылкой на предмет, метку, проём (toId, fromId):
 * координаты по ссылке считает сервер. Модель ИИ выбирает только ссылки и порядок, числа не пишет.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ScenarioStep".
 */
export interface ScenarioStep {
  id: string;
  /**
   * move — подвинули по полу или опоре, throw — бросили, topple — опрокинули
   */
  kind: "move" | "throw" | "topple";
  /**
   * мебель (furniture) или предмет-метка (objects вида item)
   */
  objectId: string;
  /**
   * начало шага, секунды от startClock
   */
  atS: number;
  /**
   * move, throw — куда; topple — в какую сторону падает
   */
  toMm: [number, number] | null;
  /**
   * то же, что toMm, ссылкой: мебель, метка, проём, место
   */
  toId: string | null;
  /**
   * throw — откуда бросили: x, высота, z; без поля — с места предмета на высоте руки
   */
  fromMm: [number, number, number] | null;
  fromId: string | null;
  /**
   * move — поворот в конце; без поля — как был
   */
  yawDeg: number | null;
  /**
   * кто это сделал (человек дела)
   */
  byId: string | null;
  note: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "CaseSummary".
 */
export interface CaseSummary {
  id: string;
  title: string;
  schemaVersion: 1 | 2;
  /**
   * своё дело (создано в сервисе), а не показательное
   */
  own: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Health".
 */
export interface Health {
  status: "ok";
  llm: {
    [k: string]: unknown;
  };
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Result".
 */
export interface Result {
  status: "supported" | "contradicted" | "unknown" | "source_conflict" | "clearance_available";
  reason: string;
  sourceIds: string[];
  details: {
    [k: string]: unknown;
  };
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Draft".
 */
export interface Draft {
  statementId: string | null;
  claims: DraftClaim[];
  unresolved: Unresolved[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "DraftClaim".
 */
export interface DraftClaim {
  claim:
    | AtDraft
    | ThroughoutDraft
    | SometimeDraft
    | ClearanceClaim
    | NoEntryDraft
    | BloodOriginClaim
    | DripDirectionClaim
    | SubstancePresentClaim
    | PresumptiveTestClaim;
  /**
   * дословная подстрока показания
   */
  quote: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "AtDraft".
 */
export interface AtDraft {
  kind: "at";
  objectId: string;
  placeId: string;
  t: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ThroughoutDraft".
 */
export interface ThroughoutDraft {
  kind: "throughout";
  objectId: string;
  placeId: string;
  from: string | null;
  to: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SometimeDraft".
 */
export interface SometimeDraft {
  kind: "sometime";
  objectId: string;
  placeId: string;
  from: string | null;
  to: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "NoEntryDraft".
 */
export interface NoEntryDraft {
  kind: "no_entry";
  checkpointId: string;
  from: string | null;
  to: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Unresolved".
 */
export interface Unresolved {
  quote: string;
  reason: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ThreadProposal".
 */
export interface ThreadProposal {
  from: string;
  to: string;
  kind: "relates" | "same_entity" | "same_place" | "time_link" | "derived_from" | "supports" | "contradicts";
  note: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "Finding".
 */
export interface Finding {
  text: string;
  status: "fact" | "computed" | "hypothesis" | "unknown";
  citations: string[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ExpertResponse".
 */
export interface ExpertResponse {
  expert: "bpa" | "chem" | "detective" | "parser";
  /**
   * результат алгоритма как есть
   */
  computed: {
    [k: string]: unknown;
  };
  findings: Finding[];
  limitations: string[];
  proposedThreads: ThreadProposal[];
  /**
   * off — ручной режим; unavailable — модель не ответила; fallback — страж отклонил, показаны только числа
   */
  llmStatus: "ok" | "off" | "unavailable" | "fallback";
  llm: LlmInfo | null;
  guard: GuardInfo | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "LlmInfo".
 */
export interface LlmInfo {
  model: string;
  promptVersion: string;
  cached: boolean;
  durationMs: number | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "GuardInfo".
 */
export interface GuardInfo {
  passed: boolean;
  errors: string[];
  retried: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "BpaResult".
 */
export interface BpaResult {
  patternId: string;
  method: string;
  samples: number;
  seed: number;
  stainIds: string[];
  /**
   * @minItems 3
   * @maxItems 3
   */
  bestMm: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  medianMm: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  p5Mm: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  p95Mm: [number, number, number];
  /**
   * @minItems 2
   * @maxItems 2
   */
  heightRangeMm: [number, number];
  conditionNumber: number;
  rmsLineDistanceMm: number;
  angles: StainAngle[];
  warnings: string[];
  /**
   * для 3D, по одной на пятно
   */
  threads: StainThread[];
  /**
   * до 200 точек облака Монте-Карло для 3D
   */
  cloudMm: [number, number, number][];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "StainAngle".
 */
export interface StainAngle {
  stainId: string;
  alphaDeg: number;
  /**
   * @minItems 2
   * @maxItems 2
   */
  alphaRangeDeg: [number, number];
  lineDistanceMm: number;
}
/**
 * Нить для 3D: от пятна назад по обратной прямой до точки, ближайшей к медиане.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "StainThread".
 */
export interface StainThread {
  stainId: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  startMm: [number, number, number];
  /**
   * @minItems 3
   * @maxItems 3
   */
  endMm: [number, number, number];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "DripResult".
 */
export interface DripResult {
  patternId: string;
  stainIds: string[];
  /**
   * @minItems 2
   * @maxItems 2
   */
  directionXZ: [number, number];
  angleDegFromX: number;
  resultantLength: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ChemMatch".
 */
export interface ChemMatch {
  sampleId: string;
  labResultId: string | null;
  /**
   * топ-3 по убыванию сходства
   */
  hits: SpectrumHit[];
  libraryNote: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SpectrumHit".
 */
export interface SpectrumHit {
  substanceId: string;
  name: string;
  score: number;
  verdict: "match" | "possible" | "not_detected";
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PresumptiveResult".
 */
export interface PresumptiveResult {
  sampleId: string;
  test: "kastle_meyer" | "luminol" | "leucomalachite_green" | "tetramethylbenzidine";
  result: "positive" | "negative" | "inconclusive" | "conflict" | "none";
  labResultIds: string[];
  meaning: string;
  falsePositives: string[];
  confirmWith: string[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "AchMatrix".
 */
export interface AchMatrix {
  rows: AchRow[];
  /**
   * по возрастанию счёта; первая — «наименее опровергнутая»
   */
  ranking: string[];
  /**
   * у первых двух одинаковый счёт: «улики не различают версии»
   */
  tie: boolean;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "AchRow".
 */
export interface AchRow {
  hypothesisId: string;
  inconsistent: number;
  score: number;
  cells: AchCell[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "AchCell".
 */
export interface AchCell {
  predictionId: string;
  mark: "C" | "I" | "?";
  /**
   * вес для I: минимальный reliabilityWeight материалов
   */
  weight: number;
  result: Result;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "RankedCheck".
 */
export interface RankedCheck {
  checkId: string;
  label: string;
  diagnosticity: number;
  pairs: [string, string][];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PhysicsReport".
 */
export interface PhysicsReport {
  plans: EventPlan[];
  facts: PhysicsFact[];
}
/**
 * Событие версии с физикой: механизм, причина, фазы, скорости и проверки правдоподобия. Числа считает сервер.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "EventPlan".
 */
export interface EventPlan {
  hypothesisId: string;
  mechanism:
    | (
        | "trip"
        | "slip"
        | "misstep"
        | "fall_from_height"
        | "push"
        | "collapse"
        | "strike_standing"
        | "strike_sitting"
        | "strike_lying"
      )
    | null;
  mechanismLabel: string;
  /**
   * механизм назван в версии, а не выведен сервером
   */
  explicit: boolean;
  victimId: string | null;
  attackerId: string | null;
  viaOpeningId: string | null;
  weaponId: string | null;
  impactPlaceId: string | null;
  /**
   * голова в момент удара по версии: точка расчёта брызг, если она в зоне версии
   */
  headMm: [number, number, number] | null;
  headFromEvidence: boolean;
  posture: ("standing" | "sitting" | "lying") | null;
  /**
   * мебель или предмет, из-за которого упал: стремянка, ступени, коробка
   */
  causeId: string | null;
  causeLabel: string | null;
  causeRectMm: [number, number, number, number] | null;
  /**
   * высота опоры перед падением (ступенька стремянки), мм
   */
  supportMm: number | null;
  /**
   * падает назад (навзничь), иначе вперёд
   */
  backward: boolean | null;
  riseMm: number | null;
  runMm: number | null;
  phases: PhysicsPhase[];
  /**
   * ход поворота тела по фазе (0…1) в равные доли времени
   */
  curves: {
    [k: string]: number[];
  };
  /**
   * числа модели для сцены: углы начала и конца поворота (рад), смещения (мм)
   */
  params: {
    [k: string]: number;
  };
  headSpeedMs: number | null;
  comSpeedMs: number | null;
  reachMm: number | null;
  reachRangeMm: [number, number] | null;
  /**
   * скатывание или скольжение после удара, с
   */
  slideS: number | null;
  dragS: number | null;
  dragForceN: number | null;
  dragPulls: number | null;
  strikeWindupS: number | null;
  strikeBlowS: number | null;
  strikeRecoverS: number | null;
  blows: number | null;
  notes: string[];
  checks: PhysicsCheck[];
  verdict: "consistent" | "gaps" | "inconsistent";
  summary: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PhysicsPhase".
 */
export interface PhysicsPhase {
  /**
   * фаза движения: catch, topple, slip, sit_drop, back_fall, climb, reach, lose_balance, flight, whip, shove, stagger, buckle
   */
  kind: string;
  label: string;
  durationS: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PhysicsCheck".
 */
export interface PhysicsCheck {
  id: "head_height" | "fall_cause" | "reach" | "transport";
  label: string;
  status: "supported" | "contradicted" | "unknown";
  /**
   * evidence — по уликам (расчёт брызг, наблюдения), version — по утверждениям самой версии
   */
  basis: "evidence" | "version";
  reason: string;
  sourceIds: string[];
  numbers: {
    [k: string]: number;
  };
}
/**
 * Что физика говорит по уликам без всякой версии: голова в момент удара и какие механизмы так могут.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "PhysicsFact".
 */
export interface PhysicsFact {
  patternId: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  headMm: [number, number, number];
  /**
   * @minItems 2
   * @maxItems 2
   */
  heightRangeMm: [number, number];
  /**
   * @minItems 2
   * @maxItems 2
   */
  aboveSupportMm: [number, number];
  compatible: (
    | "trip"
    | "slip"
    | "misstep"
    | "fall_from_height"
    | "push"
    | "collapse"
    | "strike_standing"
    | "strike_sitting"
    | "strike_lying"
  )[];
  text: string;
}
/**
 * Сверка одной версии. Ничего не сохраняет в деле: вывод ИИ — предложение для эксперта, не решение.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "VersionReview".
 */
export interface VersionReview {
  hypothesisId: string;
  title: string;
  server: ReviewSide;
  ai: ReviewSide | null;
  /**
   * None — ИИ не спрашивали
   */
  llmStatus: ("ok" | "off" | "unavailable" | "fallback") | null;
  llm: LlmInfo | null;
  guard: GuardInfo | null;
}
/**
 * Вывод одной стороны сверки. Алгоритм — матрица ACH и физика события; ИИ — его прочтение тех же улик.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ReviewSide".
 */
export interface ReviewSide {
  /**
   * consistent — улики согласуются с версией, inconsistent — версия расходится с уликами, gaps — опровержений нет, но и опоры мало
   */
  verdict: "consistent" | "inconsistent" | "gaps";
  summary: string;
  /**
   * где версия расходится с уликами
   */
  wrong: ReviewPoint[];
  /**
   * что в версии подтверждают улики
   */
  supported: ReviewPoint[];
  /**
   * чего не хватает, чтобы решить
   */
  missing: string[];
  /**
   * механизм травмы: у алгоритма — механизм версии, у ИИ — тот, на который указывают улики
   */
  mechanism:
    | (
        | "trip"
        | "slip"
        | "misstep"
        | "fall_from_height"
        | "push"
        | "collapse"
        | "strike_standing"
        | "strike_sitting"
        | "strike_lying"
      )
    | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ReviewPoint".
 */
export interface ReviewPoint {
  text: string;
  sourceIds: string[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ReviewRequest".
 */
export interface ReviewRequest {
  hypothesisId: string;
}
/**
 * Нить, которую протянул человек: сразу confirmed.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ThreadCreate".
 */
export interface ThreadCreate {
  from: string;
  to: string;
  kind: "relates" | "same_entity" | "same_place" | "time_link" | "derived_from" | "supports" | "contradicts";
  note: string | null;
  author: string;
}
/**
 * Решение человека по нити от ИИ или алгоритма; у своей нити можно поменять только заметку.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ThreadUpdate".
 */
export interface ThreadUpdate {
  status: ("confirmed" | "rejected") | null;
  note: string | null;
  author: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "BpaRequest".
 */
export interface BpaRequest {
  patternId: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ChemRequest".
 */
export interface ChemRequest {
  sampleId: string;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClaimCheckRequest".
 */
export interface ClaimCheckRequest {
  /**
   * Claim с секундами или ClaimDraft со временем «ЧЧ:ММ»
   */
  claims: {
    [k: string]: unknown;
  }[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClaimCheckItem".
 */
export interface ClaimCheckItem {
  /**
   * утверждение после перевода времени сервером
   */
  claim:
    | (
        | AtClaim
        | ThroughoutClaim
        | SometimeClaim
        | ClearanceClaim
        | NoEntryClaim
        | BloodOriginClaim
        | DripDirectionClaim
        | SubstancePresentClaim
        | PresumptiveTestClaim
      )
    | null;
  result: Result | null;
  /**
   * какое время не названо: «нужно уточнить»
   */
  clarify: string[];
  error: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClaimCheckResponse".
 */
export interface ClaimCheckResponse {
  items: ClaimCheckItem[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ParseResponse".
 */
export interface ParseResponse {
  draft: Draft;
  llmStatus: "ok" | "off" | "unavailable" | "fallback";
  note: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "DetectiveResponse".
 */
export interface DetectiveResponse {
  hypotheses: Hypothesis[];
  checks: Check[];
  proposedThreads: Thread[];
  llmStatus: "ok" | "off" | "unavailable" | "fallback";
  llm: LlmInfo | null;
  guard: GuardInfo | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "HypothesesUpdate".
 */
export interface HypothesesUpdate {
  hypotheses: Hypothesis[];
  checks: Check[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "RunsResponse".
 */
export interface RunsResponse {
  runs: {
    [k: string]: unknown;
  }[];
  summary: {
    [k: string]: unknown;
  };
  /**
   * действия человека: нити, версии
   */
  events: {
    [k: string]: unknown;
  }[];
}
/**
 * Событие потокового ответа агента (text/event-stream): этап, кусочек текста модели, решение стража, итог, ошибка.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "AgentEvent".
 */
export interface AgentEvent {
  type: "stage" | "delta" | "guard" | "result" | "error";
  text: string | null;
  /**
   * delta: ответ модели или её рассуждение
   */
  kind: ("answer" | "think") | null;
  /**
   * delta: ответ из кэша, а не живой
   */
  cached: boolean | null;
  attempt: number | null;
  agent: string | null;
  model: string | null;
  passed: boolean | null;
  errors: string[] | null;
  /**
   * result: тело обычного ответа того же метода
   */
  data: {
    [k: string]: unknown;
  } | null;
  /**
   * error: HTTP-код, как у обычного ответа
   */
  status: number | null;
  detail: string | null;
  /**
   * error: код записи в журнале var/logs/nit.log
   */
  errorId: string | null;
}
/**
 * Ошибка интерфейса для журнала сервера. Без личных данных и ключей: сообщение, стек, где случилось.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClientErrorReport".
 */
export interface ClientErrorReport {
  message: string;
  stack: string | null;
  /**
   * панель или источник: scene, matrix, window, api…
   */
  where: string | null;
  caseId: string | null;
  url: string | null;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ClientErrorAck".
 */
export interface ClientErrorAck {
  errorId: string;
}
/**
 * Что получилось из скана помещения и что проверить человеку (задание 21).
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ScanReport".
 */
export interface ScanReport {
  walls: number;
  doors: number;
  windows: number;
  openings: number;
  objects: number;
  furniture: number;
  rectangular: boolean;
  frames: number;
  colored: number;
  /**
   * что проверить в комнате, по-русски
   */
  check: string[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ScanImportResponse".
 */
export interface ScanImportResponse {
  case: CaseSummary;
  report: ScanReport;
}
/**
 * Правка материала своего дела. Поле None не меняется; пустая оговорка "" — убрать оговорку.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SourcePatch".
 */
export interface SourcePatch {
  label: string | null;
  type:
    | ("photo" | "video" | "log" | "document" | "measurement" | "reference" | "lab" | "statement" | "scan" | "other")
    | null;
  caveat: string | null;
  reliabilityWeight: number | null;
}
/**
 * Новая метка улики своего дела. pointMm — точка в мм: x, высота над полом, z.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "MarkIn".
 */
export interface MarkIn {
  label: string;
  /**
   * @minItems 3
   * @maxItems 3
   */
  pointMm: [number, number, number];
  sourceIds: string[];
  note: string | null;
}
/**
 * Правка метки: перенести, переименовать, связать с материалами. None — не менять, пустая заметка "" — убрать.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "MarkPatch".
 */
export interface MarkPatch {
  label: string | null;
  pointMm: [number, number, number] | null;
  sourceIds: string[] | null;
  note: string | null;
}
/**
 * Перестановка мебели своего дела. centerMm — центр на плане [x, z]; onId — на что поставить:
 * floor, wall (повесить на ближайшую стену) или id мебели. reset — вернуть как в скане. None — не менять.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "FurniturePatch".
 */
export interface FurniturePatch {
  centerMm: [number, number] | null;
  yawDeg: number | null;
  onId: string | null;
  reset: boolean;
}
/**
 * Итог перестановки: что сдвинулось (сам предмет и то, что на нём стоит), на чём он стоит, что заметить.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "FurnitureMove".
 */
export interface FurnitureMove {
  furniture: Furniture[];
  /**
   * floor, wall или id мебели
   */
  restsOn: string;
  notes: string[];
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SimulationResult".
 */
export interface SimulationResult {
  scenarioId: string | null;
  steps: SimStep[];
  endS: number;
  verdict: "consistent" | "gaps" | "inconsistent";
  summary: string;
}
/**
 * Расчёт одного шага: траектория для сцены, проверки и числа. Всё считает сервер.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SimStep".
 */
export interface SimStep {
  stepId: string;
  kind: "move" | "throw" | "topple";
  objectId: string;
  objectLabel: string;
  objectKind: "furniture" | "item";
  /**
   * габариты предмета до поворота: ширина, высота, глубина
   *
   * @minItems 3
   * @maxItems 3
   */
  sizeMm: [number, number, number];
  startS: number;
  durationS: number;
  /**
   * оценка массы по виду и габаритам
   */
  massKg: number;
  track: SimPose[];
  /**
   * на чём оказался: floor, wall или id мебели
   */
  restsOn: string | null;
  /**
   * где оказался центр предмета
   *
   * @minItems 3
   * @maxItems 3
   */
  endMm: [number, number, number];
  checks: SimCheck[];
  numbers: {
    [k: string]: number;
  };
  notes: string[];
  verdict: "consistent" | "gaps" | "inconsistent";
  summary: string;
}
/**
 * Положение предмета в момент t: центр габаритов, поворот вокруг вертикали и наклон (порядок YXZ, как в three.js).
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SimPose".
 */
export interface SimPose {
  /**
   * секунды от startClock
   */
  t: number;
  /**
   * @minItems 3
   * @maxItems 3
   */
  centerMm: [number, number, number];
  yawDeg: number;
  /**
   * наклон вокруг своей оси x: падение вперёд или назад
   */
  pitchDeg: number;
  /**
   * наклон вокруг своей оси z: падение вбок
   */
  rollDeg: number;
}
/**
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SimCheck".
 */
export interface SimCheck {
  id: "room" | "path" | "ceiling" | "force" | "speed" | "landing" | "support" | "tip" | "target";
  label: string;
  status: "supported" | "contradicted" | "unknown";
  reason: string;
  numbers: {
    [k: string]: number;
  };
}
/**
 * Описание места для модели, которая в следующей версии предложит сценарий событий.
 * Модель выбирает шаги и ссылки на предметы; координаты, время полёта, силы и проверки считает сервер.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "SceneBrief".
 */
export interface SceneBrief {
  caseId: string;
  roomMm: RoomSize;
  floorMm: [number, number][];
  items: BriefItem[];
  /**
   * id, title, narrative
   */
  hypotheses: {
    [k: string]: string;
  }[];
  /**
   * вид шага → что он значит и какие поля нужны
   */
  stepKinds: {
    [k: string]: string;
  };
  rules: string[];
}
/**
 * Предмет сцены для модели ИИ: только ссылки, подписи и готовые числа сервера.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "BriefItem".
 */
export interface BriefItem {
  id: string;
  label: string;
  kind: "furniture" | "item" | "person" | "opening" | "place";
  model: string | null;
  centerMm: [number, number, number] | null;
  sizeMm: [number, number, number] | null;
  yawDeg: number | null;
  restsOn: string | null;
  massKg: number | null;
  movable: boolean;
  throwable: boolean;
}
/**
 * Региональный стандарт отчёта и меток улик: ru — РФ (УПК), us — США (NIJ), eu — ЕС (ENFSI, ISO/IEC 17020), cn — Китай.
 *
 * This interface was referenced by `NitContracts`'s JSON-Schema
 * via the `definition` "ReportOptions".
 */
export interface ReportOptions {
  standard: "ru" | "us" | "eu" | "cn";
}
