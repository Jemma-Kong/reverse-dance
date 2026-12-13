"""Train and evaluate four local-motion detectors on synthetic pose signals."""

import json
from pathlib import Path

import numpy as np


REGIONS = ("arm", "leg", "torso", "head")
WINDOW = 8
FRAMES = 180
ROOT = Path(__file__).resolve().parent
FEATURES = [
    f"{region}_{stat}"
    for region in REGIONS
    for stat in ("peak_delta", "mean_delta", "range")
]


def features(signals):
    windows = np.lib.stride_tricks.sliding_window_view(signals, WINDOW, axis=0)
    steps = np.abs(np.diff(windows, axis=-1))
    return np.stack(
        [steps.max(axis=-1), steps.mean(axis=-1), np.ptp(windows, axis=-1)],
        axis=-1,
    ).reshape(-1, len(FEATURES))


def clip(rng, style):
    signals = rng.normal(0, style["noise"], (FRAMES, len(REGIONS)))
    signals += rng.normal(0, 0.08, (1, len(REGIONS)))
    labels = np.zeros_like(signals, dtype=bool)
    frames = np.arange(FRAMES)
    sway_phase = rng.uniform(0, 2 * np.pi)
    signals += 0.06 * np.sin(frames[:, None] / 15 + sway_phase)

    for region in range(len(REGIONS)):
        # Tracking spikes are independently generated nuisance events.
        spikes = rng.choice(FRAMES, 8, replace=False)
        signals[spikes, region] += rng.uniform(-0.16, 0.16, len(spikes))
        for segment in (10, 62, 115):
            if rng.random() < 0.35:
                continue
            start = segment + rng.integers(0, 18)
            duration = rng.integers(*style["duration"])
            phase = np.linspace(0, 1, duration)
            profile = (1 - np.cos(2 * np.pi * phase)) / 2
            if region in (0, 3):
                profile *= np.cos((phase - 0.15) * np.pi)
            profile *= rng.uniform(0.23, 0.60) * style["amplitude"][region]
            profile *= rng.choice([-1, 1])
            signals[start : start + duration, region] += profile
            neighbor = (region + rng.integers(1, len(REGIONS))) % len(REGIONS)
            signals[start : start + duration, neighbor] += profile * rng.uniform(0.08, 0.35)
            labels[start + 3 : start + duration, region] = True

    return signals, labels


def dataset(seed, people, clips_per_person, test=False):
    rng = np.random.default_rng(seed)
    clips = []
    for _ in range(people):
        style = {
            "noise": rng.uniform(0.006, 0.017) if test else rng.uniform(0.004, 0.012),
            "amplitude": rng.uniform(0.75, 1.25, len(REGIONS)),
            "duration": (14, 46) if test else (17, 38),
        }
        clips.extend(clip(rng, style) for _ in range(clips_per_person))
    x = np.concatenate([features(signals) for signals, _ in clips])
    y = np.concatenate([labels[WINDOW - 1 :] for _, labels in clips])
    return x, y


def sigmoid(x):
    return 1 / (1 + np.exp(-np.clip(x, -40, 40)))


def scores(predicted, actual):
    true_positive = np.sum(predicted & actual, axis=0)
    predicted_count = np.sum(predicted, axis=0)
    actual_count = np.sum(actual, axis=0)
    precision = true_positive / np.maximum(predicted_count, 1)
    recall = true_positive / np.maximum(actual_count, 1)
    f1 = 2 * true_positive / np.maximum(predicted_count + actual_count, 1)
    return {
        "macro_f1": round(float(f1.mean()), 4),
        "per_region": {
            name: dict(precision=round(float(p), 4), recall=round(float(r), 4), f1=round(float(f), 4))
            for name, p, r, f in zip(REGIONS, precision, recall, f1)
        },
    }


def tune(values, target, candidates):
    thresholds = []
    for index in range(len(REGIONS)):
        actual = target[:, index]
        predicted = values[:, index, None] >= candidates
        positives = np.sum(actual[:, None] & predicted, axis=0)
        f1 = 2 * positives / np.maximum(np.sum(predicted, axis=0) + actual.sum(), 1)
        thresholds.append(candidates[f1.argmax()])
    return np.array(thresholds)


def train(x, y):
    center = x.mean(axis=0)
    scale = x.std(axis=0).clip(1e-6)
    normalized = (x - center) / scale
    weights = np.zeros((x.shape[1], y.shape[1]))
    bias = np.zeros(y.shape[1])
    for _ in range(650):
        error = sigmoid(normalized @ weights + bias) - y
        weights -= 0.25 * (normalized.T @ error / len(x) + 0.002 * weights)
        bias -= 0.25 * error.mean(axis=0)
    weights /= scale[:, None]
    return weights, bias - center @ weights


def main():
    training = dataset(21, 12, 8)
    validation = dataset(117, 5, 5)
    held_out = dataset(647, 6, 7, test=True)
    weights, bias = train(*training)

    val_x, val_y = validation
    test_x, test_y = held_out
    simple_thresholds = tune(val_x[:, ::3], val_y, np.linspace(0.005, 0.26, 100))
    mean_thresholds = tune(val_x[:, 1::3], val_y, np.linspace(0.005, 0.12, 100))
    motion_probabilities = sigmoid(val_x @ weights + bias)
    model_thresholds = tune(motion_probabilities, val_y, np.linspace(0.15, 0.80, 66))

    model = {
        "version": 1,
        "windowSamples": WINDOW,
        "sampleRateHz": 30,
        "features": FEATURES,
        "labels": {
            name: {
                "weights": weights[:, index].tolist(),
                "bias": float(bias[index]),
                "threshold": float(model_thresholds[index]),
            }
            for index, name in enumerate(REGIONS)
        },
    }
    metrics = {
        "domain": "synthetic-only",
        "training": {"pseudo_subjects": 12, "clips": 96, "frames": len(training[0])},
        "validation": {"pseudo_subjects": 5, "clips": 25, "frames": len(val_x)},
        "test": {"pseudo_subjects": 6, "clips": 42, "frames": len(test_x)},
        "validation_tuned_peak_delta": simple_thresholds.tolist(),
        "peak_delta": scores(test_x[:, ::3] >= simple_thresholds, test_y),
        "validation_tuned_mean_delta": mean_thresholds.tolist(),
        "mean_delta": scores(test_x[:, 1::3] >= mean_thresholds, test_y),
        "temporal_logistic_regression": scores(
            sigmoid(test_x @ weights + bias) >= model_thresholds, test_y
        ),
    }
    fixture_signals, _ = clip(
        np.random.default_rng(333),
        {"noise": 0.01, "amplitude": [1] * len(REGIONS), "duration": (18, 35)},
    )
    fixture_signals = fixture_signals[14:22]
    fixture = {
        "signals": fixture_signals.tolist(),
        "features": features(fixture_signals)[0].tolist(),
        "probabilities": sigmoid(features(fixture_signals) @ weights + bias)[0].tolist(),
    }
    for filename, output in (
        ("demo-motion-model.json", model),
        ("synthetic-metrics.json", metrics),
        ("feature-parity-fixture.json", fixture),
    ):
        (ROOT / filename).write_text(json.dumps(output, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(metrics, indent=2))


if __name__ == "__main__":
    main()
