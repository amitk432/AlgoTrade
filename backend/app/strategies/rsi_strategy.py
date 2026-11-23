import itertools


def signal(closes):
    window = closes[-15:]
    changes = [b - a for a, b in itertools.pairwise(window)]
    losses = sum(max(-x, 0) for x in changes)
    gains = sum(max(x, 0) for x in changes)
    return int(losses > 0 and 100 * gains / (losses + gains) < 30)
