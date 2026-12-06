#!/usr/bin/env python3
"""Independent re-implementation of the squares draw, written from the rules page text.

Anyone can re-run the draw:
    python3 tests/verify_draw.py                      # uses pool.json (beacon randomness + players)
    python3 tests/verify_draw.py <randomness> p1 p2   # explicit
Writes tests/expected-draw.json, which the JS tests compare against.
"""
import hashlib, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SLOTS = ["R1-G1", "R1-G2", "R1-G3", "R1-G4", "QF-1", "QF-2", "QF-3", "QF-4", "SF-1", "SF-2", "CHAMP", "TEST"]


def stream(randomness, label):
    counter = 0
    while True:
        h = hashlib.sha256(f"{randomness}:{label}:{counter}".encode("ascii")).digest()
        counter += 1
        for i in range(0, 32, 4):
            yield int.from_bytes(h[i:i + 4], "big")


def rand_int(s, bound):
    limit = (2 ** 32 // bound) * bound
    while True:
        x = next(s)
        if x < limit:
            return x % bound


def shuffle(items, randomness, label):
    a, s = list(items), stream(randomness, label)
    for i in range(len(a) - 1, 0, -1):
        j = rand_int(s, i + 1)
        a[i], a[j] = a[j], a[i]
    return a


def assign(randomness, players):
    ids = sorted(set(players))
    k = 100 // len(ids)
    order = shuffle(range(100), randomness, "squares")
    owners = [None] * 100
    for p, pid in enumerate(ids):
        for s in range(k):
            owners[order[p * k + s]] = pid
    return owners


def main():
    if len(sys.argv) > 2:
        randomness, players = sys.argv[1], sys.argv[2:]
    elif len(sys.argv) == 1 and os.path.exists(os.path.join(ROOT, "pool.json")) and json.load(open(os.path.join(ROOT, "pool.json")))["draw"].get("randomness"):
        pool = json.load(open(os.path.join(ROOT, "pool.json")))
        randomness, players = pool["draw"]["randomness"], [p["id"] for p in pool["players"]]
    else:
        randomness = "c414f9c128c4ff7b72b65825ad6f47bb95059a02d65fb084075184e03c0d1e74"
        players = ["p%02d" % i for i in range(13)]
    out = {
        "randomness": randomness,
        "players": players,
        "owners": assign(randomness, players),
        "digits": {s: {"rows": shuffle(range(10), randomness, f"{s}:rows"), "cols": shuffle(range(10), randomness, f"{s}:cols")} for s in SLOTS},
    }
    json.dump(out, open(os.path.join(HERE, "expected-draw.json"), "w"), indent=1)
    for s in SLOTS:
        print(f"{s:6} rows {''.join(map(str, out['digits'][s]['rows']))}  cols {''.join(map(str, out['digits'][s]['cols']))}")


if __name__ == "__main__":
    main()
