"""Физика тела при падении, ударе и перемещении. Задание 14.

Версия события должна быть физически возможной. Этот модуль считает, сколько длится падение, с какой
скоростью голова встречает пол или ступень, куда она может попасть и может ли тело само оказаться там,
где его нашли. Сцена берёт отсюда фазы и тайминги движения, правила — числа для проверок версий.

Модели упрощённые и детерминированные: фиксированный шаг RK4, без случайности, один вход — одни числа.
Они дают порядок величин, а не судебно-медицинское заключение. Внутри — СИ (м, с, рад), наружу — мм и с.

Тело — средний взрослый: рост 1,75 м, масса 75 кг, центр масс на 0,55 роста, радиус инерции вокруг
центра масс 0,23 роста (сагиттальная плоскость). Корпус с головой и руками — отдельное звено от
тазобедренного сустава: центр масс в 0,30 м, радиус инерции 0,22 м, центр головы в 0,75 м.
Разброс («от и до») считается по росту 1,60–1,90 м и по начальным условиям каждого механизма.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable

G = 9.81
DT = 0.0005
CURVE_POINTS = 21
HEAD_R = 0.10
# Ягодицы и спина: насколько тазобедренный сустав выше пола, когда человек сел или лёг.
SEAT_LIFT = 0.10
# Какая доля удара ягодицами о пол переходит во вращение корпуса назад («хлыст»).
WHIP_TRANSFER = 0.5
# Человек выставляет руки через это время после потери равновесия (защитная реакция).
REACTION_S = 0.25
# Трение тела в одежде о пол: волочение, скольжение после падения.
FLOOR_MU = {"parquet": 0.40, "linoleum": 0.45, "tile": 0.35, "concrete": 0.60, None: 0.45}
# Тело на ступенях теряет энергию на каждом ребре: эффективное трение выше, чем на ровном полу.
STAIRS_MU = 0.55
# Сила, которую взрослый долго держит, волоча тело спиной вперёд, Н.
DRAG_FORCE_MAX = 400.0
STATURES = (1.60, 1.75, 1.90)
# Оступился назад на лестнице: тело съезжает на спине на столько ступеней; мокрые ступени скользят сильнее.
SLIDE_STEPS = 4
WET_STAIRS_MU = 0.45

Ground = Callable[[float], float]


def flat(level: float = 0.0) -> Ground:
    """Ровная поверхность на высоте level относительно опоры, м."""
    return lambda x: level


def stairs_down(rise: float, run: float, depth: float) -> Ground:
    """Ступени вниз от опоры (ступня на краю ступени): каждая следующая ниже на rise, до пола на depth."""
    return lambda x: -min(depth, rise * (math.floor(max(0.0, x) / run) + 1)) if x > 0 else 0.0


def stairs_up(rise: float, run: float, level: float = 0.0) -> Ground:
    """Ступени вверх от опоры (корпус падает назад на лестницу): level — опора относительно своей ступени."""
    return lambda x: level + rise * math.floor(max(0.0, x) / run)


@dataclass(frozen=True)
class Body:
    stature: float = 1.75
    mass: float = 75.0

    @property
    def s(self) -> float:
        return self.stature / 1.75

    @property
    def com(self) -> float:
        return 0.55 * self.stature

    @property
    def rg(self) -> float:
        return 0.23 * self.stature

    @property
    def head(self) -> float:
        return 1.65 * self.s

    @property
    def hip(self) -> float:
        return 0.90 * self.s

    @property
    def trunk_head(self) -> float:
        return 0.75 * self.s

    @property
    def trunk_com(self) -> float:
        return 0.30 * self.s

    @property
    def trunk_rg(self) -> float:
        return 0.22 * self.s


BODY = Body()


@dataclass
class Swing:
    """Поворот звена вокруг опоры: время, конечный угол и угловая скорость, ход угла во времени."""

    duration: float
    theta0: float
    theta_end: float
    omega_end: float
    times: list[float]
    thetas: list[float]
    contact: bool

    def progress(self, n: int = CURVE_POINTS) -> list[float]:
        """Доля поворота (0…1) в равноотстоящие моменты фазы: сцена ведёт по ней позу."""
        span = self.theta_end - self.theta0
        out, j = [], 0
        for i in range(n):
            t = self.duration * i / (n - 1)
            while j + 1 < len(self.times) and self.times[j + 1] < t:
                j += 1
            if j + 1 < len(self.times):
                a, b = self.times[j], self.times[j + 1]
                k = (t - a) / (b - a) if b > a else 0.0
                th = self.thetas[j] + (self.thetas[j + 1] - self.thetas[j]) * k
            else:
                th = self.thetas[-1]
            out.append(round((th - self.theta0) / span, 4) if abs(span) > 1e-9 else 1.0)
        out[-1] = 1.0
        return out


def swing(*, d: float, rg: float, reach: float, theta0: float, omega0: float, ground: Ground = flat(),
          theta_max: float = math.pi - 0.05, t_max: float = 4.0) -> Swing:
    """Звено поворачивается вокруг неподвижной опоры под силой тяжести: (d² + rg²)·θ'' = g·d·sin θ.

    θ — угол от вертикали в сторону падения. Конец — когда центр головы (reach от опоры) опустится
    до поверхности плюс радиус головы: reach·cos θ − r ≤ ground(reach·sin θ). RK4, шаг DT.
    """
    k = G * d / (d * d + rg * rg)
    th, om, t = theta0, omega0, 0.0
    times, thetas = [0.0], [th]
    contact = False
    while t < t_max:
        a1 = k * math.sin(th)
        a2 = k * math.sin(th + 0.5 * DT * om)
        a3 = k * math.sin(th + 0.5 * DT * (om + 0.5 * DT * a1))
        a4 = k * math.sin(th + DT * (om + 0.5 * DT * a2))
        th += DT * (om + DT * (a1 + a2 + a3) / 6)
        om += DT * (a1 + 2 * a2 + 2 * a3 + a4) / 6
        t += DT
        times.append(t)
        thetas.append(th)
        if reach * math.cos(th) - HEAD_R <= ground(reach * math.sin(th)):
            contact = True
            break
        if th >= theta_max:
            break
    return Swing(duration=t, theta0=theta0, theta_end=th, omega_end=om, times=times, thetas=thetas, contact=contact)


def drop_time(height: float, v_down: float = 0.0) -> tuple[float, float]:
    """Свободное падение на height м с начальной скоростью вниз: (время, скорость в конце)."""
    if height <= 0:
        return 0.0, v_down
    v = math.sqrt(v_down * v_down + 2 * G * height)
    return (v - v_down) / G, v


def whip_omega(omega: float, v_down: float, trunk_angle: float, body: Body = BODY) -> float:
    """Угловая скорость корпуса назад сразу после удара ягодицами: часть вертикального импульса уходит во вращение."""
    d, rg = body.trunk_com, body.trunk_rg
    v_perp = v_down * math.sin(max(0.0, trunk_angle))
    return omega + WHIP_TRANSFER * v_perp * d / (d * d + rg * rg)


@dataclass
class Phase:
    kind: str
    label: str
    duration: float


@dataclass
class FallModel:
    """Механизм падения: фазы с длительностью, ход поворота по фазам, скорости и досягаемость головы."""

    mechanism: str
    phases: list[Phase]
    curves: dict[str, list[float]]
    head_speed: float
    com_speed: float
    reach: float
    reach_range: tuple[float, float]
    head_drop: float
    notes: list[str] = field(default_factory=list)
    numbers: dict[str, float] = field(default_factory=dict)

    @property
    def duration(self) -> float:
        return sum(p.duration for p in self.phases)


# ---------------------------------------------------------------------------
# Механизмы падения. Каждый — функция одного роста; fall_model собирает разброс по росту и условиям.
# ---------------------------------------------------------------------------

def _trip(body: Body, walk: float, ground: Ground) -> tuple[FallModel, float]:
    """Споткнулся: ступня зацепилась, центр масс по инерции идёт вперёд — тело поворачивается вокруг ступни."""
    catch = 0.12
    sw = swing(d=body.com, rg=body.rg, reach=body.head, theta0=0.05, omega0=walk / body.com, ground=ground)
    reach = body.head * math.sin(sw.theta_end)
    m = FallModel(
        "trip",
        [Phase("catch", "нога цепляется", catch), Phase("topple", "падает вперёд", sw.duration)],
        {"topple": sw.progress()},
        head_speed=sw.omega_end * body.head,
        com_speed=sw.omega_end * body.com,
        reach=reach,
        reach_range=(reach, reach),
        head_drop=body.head - body.head * math.cos(sw.theta_end),
        notes=[f"Руки успевают выставиться через {REACTION_S:.2f} с; если голова всё же ударилась — руки не смягчили удар."],
        numbers={"toppleStartRad": sw.theta0, "toppleEndRad": sw.theta_end},
    )
    return m, reach


def _slip(body: Body, omega_a: float, ground_back: Ground) -> tuple[FallModel, float]:
    """Поскользнулся: ступни уезжают вперёд, таз падает почти свободно, корпус запрокидывается, затылок бьётся о пол."""
    slip = 0.12
    drop, v_hip = drop_time(body.hip - SEAT_LIFT)
    trunk_a = 0.5
    om = whip_omega(omega_a, v_hip, trunk_a, body)
    sw = swing(d=body.trunk_com, rg=body.trunk_rg, reach=body.trunk_head, theta0=trunk_a, omega0=om, ground=ground_back)
    # таз садится чуть позади исходной стойки, голова — ещё на длину корпуса дальше
    seat = 0.2 * body.s
    reach = seat + body.trunk_head * math.sin(sw.theta_end)
    m = FallModel(
        "slip",
        [Phase("slip", "ноги уезжают вперёд", slip), Phase("sit_drop", "падает на ягодицы", drop),
         Phase("back_fall", "корпус запрокидывается", sw.duration)],
        {"back_fall": sw.progress()},
        head_speed=sw.omega_end * body.trunk_head,
        com_speed=v_hip,
        reach=reach,
        reach_range=(reach, reach),
        head_drop=body.head - SEAT_LIFT,
        notes=["Таз ударяется о пол первым; затылок — следом, «хлыстом»: скорость головы больше, чем при простом наклоне."],
        numbers={"hipSpeedMs": v_hip, "trunkStartRad": trunk_a, "backFallEndRad": sw.theta_end, "seatMm": seat * 1000},
    )
    return m, reach


def _ladder(body: Body, support: float, omega0: float) -> tuple[FallModel, float]:
    """Падение со стремянки назад: теряет равновесие на ступеньке, летит, садится на пол и бьётся затылком."""
    lose = swing(d=body.com, rg=body.rg, reach=body.head, theta0=0.03, omega0=omega0, theta_max=0.30)
    th, om = lose.theta_end, lose.omega_end
    # полёт: тазобедренный сустав — по баллистике, тело продолжает вращаться с той же скоростью
    hip_y = support + body.hip * math.cos(th)
    vx = om * body.hip * math.cos(th)
    vy = -om * body.hip * math.sin(th)
    flight, v_land = drop_time(hip_y - SEAT_LIFT, -vy)
    trunk = th + om * flight
    hip_x = body.hip * math.sin(th) + vx * flight
    if trunk >= math.pi / 2:
        # тело уже легло в воздухе: голова встречает пол в полёте
        whip = Swing(0.0, trunk, trunk, om, [0.0], [trunk], True)
        head_speed = math.hypot(vx, v_land) + om * (body.trunk_head - body.trunk_com)
    else:
        whip = swing(d=body.trunk_com, rg=body.trunk_rg, reach=body.trunk_head, theta0=trunk,
                     omega0=whip_omega(om, v_land, trunk, body), ground=flat(-SEAT_LIFT))
        head_speed = whip.omega_end * body.trunk_head
    reach = hip_x + body.trunk_head * math.sin(max(trunk, whip.theta_end))
    m = FallModel(
        "fall_from_height",
        [Phase("climb", "встаёт на ступеньку", 1.2), Phase("reach", "тянется вверх", 1.4),
         Phase("lose_balance", "теряет равновесие", lose.duration), Phase("flight", "летит", flight),
         Phase("whip", "ударяется о пол", whip.duration)],
        {"lose_balance": lose.progress(), "whip": whip.progress() if whip.duration else [1.0] * CURVE_POINTS},
        head_speed=head_speed,
        com_speed=v_land,
        reach=reach,
        reach_range=(reach, reach),
        head_drop=support + body.head - SEAT_LIFT,
        notes=["Падает назад вместе со стремянкой: сначала ягодицы и спина, затем затылок."],
        numbers={"hipLandMm": hip_x * 1000, "landSpeedMs": math.hypot(vx, v_land), "flightS": flight,
                 "releaseRad": th, "landTrunkRad": min(trunk, math.pi / 2), "whipEndRad": max(trunk, whip.theta_end)},
    )
    return m, reach


def _push(body: Body, impulse: float, ground: Ground) -> tuple[FallModel, float]:
    """Толчок в спину: скорость центра масс J/m, шаг-подставка не успевает, тело валится вперёд."""
    shove = 0.2
    v = impulse / body.mass
    stagger = 0.32
    step = 0.6 * body.s
    sw = swing(d=body.com, rg=body.rg, reach=body.head, theta0=0.15, omega0=v / body.com + 0.6, ground=ground)
    reach = step + body.head * math.sin(sw.theta_end)
    m = FallModel(
        "push",
        [Phase("shove", "толчок в спину", shove), Phase("stagger", "шаг вперёд", stagger),
         Phase("topple", "падает вперёд", sw.duration)],
        {"topple": sw.progress()},
        head_speed=sw.omega_end * body.head,
        com_speed=sw.omega_end * body.com,
        reach=reach,
        reach_range=(reach, reach),
        head_drop=body.head - body.head * math.cos(sw.theta_end),
        notes=["На ровном полу шаг вперёд обычно гасит толчок; падение — при сильном толчке или если шаг пришёлся на край ступени."],
        numbers={"comSpeedAfterShoveMs": v, "stepMm": step * 1000, "toppleStartRad": sw.theta0, "toppleEndRad": sw.theta_end},
    )
    return m, reach


def _collapse(body: Body) -> tuple[FallModel, float]:
    """Потерял сознание стоя: колени подламываются, таз падает почти свободно, корпус валится с колен без защиты рук."""
    knee_h = 0.5 * body.s
    buckle, v = drop_time(body.hip - knee_h)
    # с колен: опора — колени на полу, до центра головы ~1,2 м, центр масс ~0,55 м
    sw = swing(d=0.55 * body.s, rg=0.30 * body.s, reach=1.2 * body.s, theta0=0.1, omega0=0.6)
    reach = 1.2 * body.s * math.sin(sw.theta_end)
    m = FallModel(
        "collapse",
        [Phase("buckle", "колени подламываются", buckle), Phase("topple", "валится вперёд", sw.duration)],
        {"topple": sw.progress()},
        head_speed=sw.omega_end * 1.2 * body.s,
        com_speed=v,
        reach=reach,
        reach_range=(reach, reach),
        head_drop=body.head,
        notes=["Без сознания руки не выставляются: лицо и голова встречают пол без защиты."],
        numbers={"kneeMm": knee_h * 1000, "toppleStartRad": sw.theta0, "toppleEndRad": sw.theta_end},
    )
    return m, reach


def _misstep(body: Body, rise: float, run: float, depth: float, backward: bool, walk: float) -> tuple[FallModel, float]:
    """Оступился на ступенях при спуске. Назад — нога соскальзывает с края, садится на ступень, корпус падает
    на ступени выше, тело съезжает вниз ногами вперёд. Вперёд — нога промахивается, тело валится вниз по маршу."""
    if not backward:
        m, reach = _trip(body, walk, stairs_down(rise, run, depth))
        m.mechanism = "misstep"
        m.phases[0] = Phase("catch", "нога промахивается мимо ступени", 0.12)
        m.notes = ["Падает вниз по маршу лицом вперёд; дальше тело может скатиться до площадки."]
        return m, reach
    m, reach = _slip(body, 1.6, stairs_up(rise, run, -SEAT_LIFT))
    m.mechanism = "misstep"
    m.phases[0] = Phase("slip", "нога соскальзывает с края ступени", 0.12)
    # съезжает на спине ногами вперёд на SLIDE_STEPS ступеней: мокрые ступени, трение меньше, чем у сухого марша
    slope = math.atan2(rise, run)
    length = SLIDE_STEPS * run
    sl = slide(0.3 * m.numbers["hipSpeedMs"], slope, WET_STAIRS_MU, length / math.cos(slope))
    m.phases.append(Phase("slide", "съезжает вниз по ступеням", sl.duration))
    # удар, после которого кровь, — в конце: тело останавливается, затылок падает с ребра ступени на нижнюю.
    # Скорость головы — скорость скольжения в конце и падение на высоту ступени; первый удар (корпус упал
    # на ступени выше) сильнее, его скорость остаётся в числах
    first = m.head_speed
    m.head_speed = math.hypot(sl.v_end, math.sqrt(2 * G * rise))
    m.numbers.update(slideMm=length * 1000, slopeRad=slope, firstHeadSpeedMs=first, slideEndSpeedMs=sl.v_end)
    m.notes = ["Садится на ступень, корпус падает назад на ступени выше, тело съезжает вниз ногами вперёд; "
               "затылок бьётся о ребро нижней ступени, когда тело останавливается.",
               f"Первый удар затылком — о ступени выше, ~{first:.1f} м/с: там тоже могут быть следы.".replace(".", ",", 1)]
    return m, reach


def fall_model(mechanism: str, *, support_mm: float = 0.0, rise_mm: float = 0.0, run_mm: float = 0.0,
               depth_mm: float = 0.0, backward: bool = True) -> FallModel:
    """Модель падения для механизма версии: средний рост — основные числа, 1,60–1,90 м — разброс досягаемости.

    support_mm — высота ступеньки стремянки; rise_mm/run_mm/depth_mm — подъём и проступь ступени, высота
    стойки над площадкой внизу (для падения на лестнице); backward — оступился назад (садится на ступени).
    """
    rise, run, depth, support = rise_mm / 1000, max(run_mm, 1.0) / 1000, depth_mm / 1000, support_mm / 1000
    stairs = rise > 0 and run > 0.001

    def one(body: Body, var: int) -> tuple[FallModel, float]:
        walk = (0.9, 1.3, 1.6)[var]
        if mechanism == "trip":
            return _trip(body, walk, stairs_down(rise, run, depth) if stairs else flat())
        if mechanism == "slip":
            return _slip(body, (1.2, 1.6, 2.0)[var], flat(-SEAT_LIFT))
        if mechanism == "misstep":
            return _misstep(body, rise or 0.15, run if stairs else 0.30, depth or 0.45, backward, walk)
        if mechanism == "fall_from_height":
            return _ladder(body, support or 0.6, (0.1, 0.25, 0.5)[var])
        if mechanism == "push":
            return _push(body, (50.0, 75.0, 110.0)[var], stairs_down(rise, run, depth) if stairs else flat())
        if mechanism == "collapse":
            return _collapse(body)
        raise ValueError(f"нет модели падения для механизма {mechanism!r}")

    main, _ = one(BODY, 1)
    reaches = [one(Body(stature=s), v)[1] for s in STATURES for v in range(3)]
    main.reach_range = (min(reaches), max(reaches))
    return main


# ---------------------------------------------------------------------------
# После удара: скольжение по ступеням, волочение. Удар орудием.
# ---------------------------------------------------------------------------

@dataclass
class Slide:
    """Тело скользит или скатывается по наклону: где остановится и за сколько."""

    distance: float
    duration: float
    stops: bool
    #: скорость в конце пути, м/с (0 — остановилось трением)
    v_end: float = 0.0


def slide(v0: float, slope: float, mu: float, length: float) -> Slide:
    """Скольжение с начальной скоростью v0 по наклону slope (рад, вниз) с трением mu на длине length, м.
    Замедление a = g·(mu·cos α − sin α); если a ≤ 0, тело доезжает до конца наклона."""
    a = G * (mu * math.cos(slope) - math.sin(slope))
    if a > 1e-9:
        stop = v0 * v0 / (2 * a)
        if stop < length:
            return Slide(stop, v0 / a if v0 > 0 else 0.0, True)
    # доезжает до конца: s = v0·t − a·t²/2, v = v0 − a·t
    if abs(a) < 1e-9:
        t = length / v0 if v0 > 0 else math.inf
    else:
        disc = v0 * v0 - 2 * a * length
        t = (v0 - math.sqrt(max(0.0, disc))) / a
    return Slide(length, t, False, max(0.0, v0 - a * t))


@dataclass
class Drag:
    force: float
    duration: float
    pulls: int
    feasible: bool


def drag(distance_mm: float, floor: str | None, body: Body = BODY) -> Drag:
    """Волочение за плечи спиной вперёд: верх тела приподнят (на полу ~65 % веса), рывками по 0,7 м
    с перехватом — в среднем 0,55 м/с. Сила трения F = μ·0,65·m·g."""
    mu = FLOOR_MU.get(floor, FLOOR_MU[None])
    force = mu * 0.65 * body.mass * G
    pulls = max(1, math.ceil(distance_mm / 700))
    return Drag(force=force, duration=pulls * 1.0 + 0.6, pulls=pulls, feasible=force <= DRAG_FORCE_MAX)


@dataclass
class Strike:
    windup: float
    blow: float
    recover: float
    tip_speed: float
    blows: int


def strike(weapon_mm: float = 0.0) -> Strike:
    """Удар сверху: замах 0,4 с, удар 0,15 с (рука проходит ~1,9 рад: кисть ~7–8 м/с), возврат 0,3 с.
    Брызги от удара появляются, когда на месте удара уже есть кровь, — значит, ударов не меньше двух."""
    blow = 0.15
    omega = 1.9 / blow
    return Strike(windup=0.4, blow=blow, recover=0.3, tip_speed=omega * (0.6 + weapon_mm / 1000), blows=2)


def slump(lean0: float, desk_gap: float) -> Swing:
    """Сидящий после удара валится вперёд вокруг таза, пока голова не ляжет на стол (desk_gap — на сколько
    центр головы должен опуститься, м) или корпус не повиснет (наклон 1,25 рад)."""
    reach = BODY.trunk_head
    level = reach * math.cos(lean0) - desk_gap
    return swing(d=BODY.trunk_com, rg=BODY.trunk_rg, reach=reach, theta0=lean0, omega0=1.2,
                 ground=flat(level - HEAD_R) if desk_gap > 0 else flat(-10.0), theta_max=1.25)
