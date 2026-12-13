"""Train a causal foot-contact detector on reproducible synthetic sequences."""

import json
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parent
INPUTS = ("descent", "braking", "excursion", "above_floor", "knee_speed", "now_speed")
COOLDOWN_MS = 240
SLOW_INTERVAL_MS = 70
MAX_GAP_MS = 320
SLOW_INPUTS = ("return_speed", "excursion", "above_floor", "previous_above_floor", "knee_speed", "knee_from_stance")


def frames(seed, count, held_out=False, slow=False, fixed_fps=None):
    rng = np.random.default_rng(seed)
    for _ in range(count):
        if slow:
            fps = rng.choice([5, 6, 8, 10, 12, 15] if held_out else [5, 7, 9, 11, 13, 15])
        else:
            fps = rng.choice([22, 25, 30, 36, 50] if held_out else [24, 30, 42, 48])
        if fixed_fps is not None:
            fps = fixed_fps
        times = np.r_[0, np.cumsum(1000 / fps * rng.uniform(0.86, 1.14, int(9 * fps)))]
        offset = rng.uniform(1.3, 4.0)
        drift = rng.uniform(0.008, 0.032) * np.sin(times / 530 + rng.uniform(0, 6))
        noise = rng.uniform(0.003, 0.009 if held_out else 0.007)
        ankle = offset + drift + rng.normal(0, noise, len(times))
        knee = offset - 0.52 + 0.9 * drift + rng.normal(0, noise, len(times))
        labels = []
        contact = 580 + rng.uniform(10, 220)
        while contact < times[-1] - 350:
            stride = rng.choice(["accent", "walk", "swing", "shift"], p=[0.40, 0.32, 0.17, 0.11])
            if stride == "accent":
                height = rng.uniform(0.11, 0.30)
                exponent = rng.uniform(1.05, 1.60)
                labels.append(contact)
            elif stride == "walk":
                height = rng.uniform(0.045, 0.16)
                exponent = rng.uniform(0.64, 1.10)
            elif stride == "swing":
                height = rng.uniform(0.08, 0.25)
                exponent = rng.uniform(1.0, 1.7)
            else:
                height = rng.uniform(0.018, 0.060)
                exponent = rng.uniform(0.55, 0.90)
            down = rng.uniform(95, 185) if stride == "accent" else rng.uniform(120, 240)
            up = rng.uniform(90, 200)
            lift = np.sin(np.clip((times - contact + down + up) / up, 0, 1) * np.pi / 2)
            fall = np.clip((times - contact + down) / down, 0, 1) ** exponent
            foot = -height * lift * (1 - fall)
            if stride == "swing":
                turn = (times > contact - 35) & (times < contact + 180)
                foot[turn] -= height * 0.37 * np.sin(
                    np.pi * (times[turn] - contact + 35) / 215
                ) ** 2
            ankle += foot
            knee += foot * rng.uniform(0.20, 0.75)
            if stride == "accent":
                loading = (times > contact - 45) & (times < contact + 210)
                knee[loading] += rng.uniform(0.024, 0.092) * np.sin(
                    np.pi * (times[loading] - contact + 45) / 255
                )
            contact += rng.uniform(455, 750)
        keep = rng.random(len(times)) > (0.04 if held_out else 0.02)
        yield list(zip(times[keep], ankle[keep], knee[keep])), np.array(labels)


def slow_features(history, current):
    t, ankle, knee = current
    previous = history[-1]
    elapsed = t - previous[0]
    floor = max(history, key=lambda sample: sample[1])
    excursion = ankle - min(p[1] for p in history if t - p[0] <= 450)
    above_floor = max(0, floor[1] - ankle)
    speed = (ankle - previous[1]) * 1000 / elapsed
    if speed <= 0.13 or excursion <= 0.028 or above_floor > 0.12:
        return None
    return np.array([
        speed, excursion, above_floor, floor[1] - previous[1],
        (knee - previous[2]) * 1000 / elapsed, knee - floor[2],
    ])


def fast_features(history, current):
    t, ankle, knee = current
    previous = history[-1]
    past = next((p for p in reversed(history[:-1]) if previous[0] - p[0] >= 35), None)
    if past is None:
        return None
    descent = (previous[1] - past[1]) * 1000 / (previous[0] - past[0])
    speed = (ankle - previous[1]) * 1000 / (t - previous[0])
    braking = descent - speed
    excursion = previous[1] - min(p[1] for p in history if previous[0] - p[0] <= 320)
    above_floor = max(0, max(p[1] for p in history) - ankle)
    knee_speed = (knee - past[2]) * 1000 / (t - past[0])
    if descent <= 0.15 or braking <= 0.12 or excursion <= 0.032:
        return None
    return np.array([descent, braking, excursion, above_floor, knee_speed, speed])


def candidates(frames_):
    history = []
    interval = None
    for point in frames_:
        t = point[0]
        if history:
            elapsed = t - history[-1][0]
            if elapsed > MAX_GAP_MS:
                history.clear()
                interval = None
            else:
                interval = elapsed if interval is None else 0.7 * interval + 0.3 * elapsed
        while history and t - history[0][0] > 750:
            history.pop(0)
        if len(history) >= 2:
            slow = interval > SLOW_INTERVAL_MS
            values = (slow_features if slow else fast_features)(history, point)
            if values is not None:
                yield t, slow, values
        history.append(point)


def dataset(seed, count, held_out=False, slow=False, fixed_fps=None):
    return [(list(candidates(seq)), labels) for seq, labels in frames(seed, count, held_out, slow, fixed_fps)]


def sigmoid(values):
    return 1 / (1 + np.exp(-np.clip(values, -40, 40)))


def fit(clips, slow):
    x = np.array([row for options, _ in clips for _, mode, row in options if mode == slow])
    y = np.array([
        np.any((time - truth >= (-20 if slow else 0)) & (time - truth <= (205 if slow else 90)))
        for options, truth in clips for time, mode, _ in options if mode == slow
    ])
    mean = x.mean(axis=0)
    scale = x.std(axis=0)
    z = (x - mean) / scale
    weights = np.zeros(x.shape[1])
    bias = 0.0
    for _ in range(720):
        error = sigmoid(z @ weights + bias) - y
        weights -= 0.23 * (z.T @ error / len(z) + 0.005 * weights)
        bias -= 0.23 * error.mean()
    weights /= scale
    return weights, bias - mean @ weights


def scored(clips, score):
    return [([(time, score(row, slow)) for time, slow, row in options], truth) for options, truth in clips]


def measure(clips, threshold, tolerance):
    matched, extras, missed = [], 0, 0
    for options, truth in clips:
        used = set()
        last = -np.inf
        for time, score in options:
            if score < threshold or time - last < COOLDOWN_MS:
                continue
            last = time
            possible = [
                (abs(time - target), index)
                for index, target in enumerate(truth) if index not in used and abs(time - target) <= tolerance
            ]
            if not possible:
                extras += 1
                continue
            _, index = min(possible)
            used.add(index)
            matched.append(time - truth[index])
        missed += len(truth) - len(used)
    return {
        "matches": len(matched),
        "false_triggers": extras,
        "misses": missed,
        "event_f1": round(2 * len(matched) / max(1, 2 * len(matched) + extras + missed), 4),
        "median_offset_ms": round(float(np.median(matched)), 1) if matched else None,
        "p90_absolute_offset_ms": round(float(np.percentile(np.abs(matched), 90)), 1) if matched else None,
    }


def train_and_evaluate():
    train = dataset(2305, 84) + dataset(9141, 84, slow=True)
    suites = [
        ("22_to_50_fps", False, 105, dataset(4617, 24), dataset(5519, 36, held_out=True)),
        ("5_to_15_fps", True, 225, dataset(7550, 24, slow=True), dataset(9148, 36, held_out=True, slow=True)),
    ]
    weights = {slow: fit(train, slow) for _, slow, *_ in suites}
    model = {
        "version": 2,
        "cooldownMs": COOLDOWN_MS,
        "maxGapMs": MAX_GAP_MS,
        "slowIntervalMs": SLOW_INTERVAL_MS,
    }
    report = {"domain": "synthetic only"}
    for name, slow, tolerance, validation, _ in suites:
        coeff, bias = weights[slow]
        seam = [
            ([(t, mode, row) for t, mode, row in options if mode == slow], truth)
            for options, truth in validation
        ]
        val = scored(seam, lambda row, _: sigmoid(row @ coeff + bias))
        threshold = max(np.linspace(0.08, 0.92, 85), key=lambda x: measure(val, x, tolerance)["event_f1"])
        model["slow" if slow else "fast"] = {
            "inputs": SLOW_INPUTS if slow else INPUTS,
            "weights": coeff.tolist(),
            "bias": float(bias),
            "threshold": float(threshold),
        }

    def normalized_model_score(row, slow):
        entry = model["slow" if slow else "fast"]
        return sigmoid(row @ entry["weights"] + entry["bias"]) - entry["threshold"]

    for name, slow, tolerance, validation, test in suites:
        # Identical causal candidate selection for both methods at each cadence.
        baseline_index = 0 if slow else 1
        val = scored(validation, lambda row, mode: row[0 if mode else 1])
        cutoff = max(np.linspace(.15, 4.5, 110), key=lambda x: measure(val, x, tolerance)["event_f1"])
        baseline = scored(test, lambda row, mode: row[0 if mode else 1])
        trained = scored(test, normalized_model_score)
        report[name] = {
            "sequence_counts": {"training_per_band": 84, "validation": 24, "test": 36},
            "match_tolerance_ms": tolerance,
            "threshold_baseline": {
                "feature": (SLOW_INPUTS if slow else INPUTS)[baseline_index],
                "threshold": float(cutoff),
                **measure(baseline, cutoff, tolerance),
            },
            "mixed_causal_logistic": measure(trained, 0, tolerance),
        }
        if slow:
            report[name]["shared_105_ms"] = {
                "threshold_baseline": measure(baseline, cutoff, 105),
                "mixed_causal_logistic": measure(trained, 0, 105),
            }
    cpu_test = dataset(5037, 20, held_out=True, slow=True, fixed_fps=1000 / 150)
    cpu_scores = scored(cpu_test, normalized_model_score)
    report["approximately_150_ms_per_frame"] = {
        "test_sequences": 20,
        "mean_frame_interval_target_ms": 150,
        "match_105_ms": measure(cpu_scores, 0, 105),
        "match_225_ms": measure(cpu_scores, 0, 225),
    }
    return model, report


def main():
    model, report = train_and_evaluate()
    (ROOT / "landing-model.json").write_text(json.dumps(model, indent=2) + "\n", encoding="utf-8")
    (ROOT / "landing-metrics.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    module = ROOT.parent / "landing.mjs"
    contents = module.read_text(encoding="utf-8-sig").splitlines(keepends=True)
    index = next(i for i, line in enumerate(contents) if line.startswith("const MODEL = "))
    contents[index] = "const MODEL = " + json.dumps(model, separators=(",", ":")) + ";\n"
    module.write_text("".join(contents), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
