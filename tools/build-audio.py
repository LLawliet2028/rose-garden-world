#!/usr/bin/env python3
"""Offline sound design for the garden. Everything is synthesised here (original material, no samples):
 - two generative piano/pad pieces (golden-hour and night), rendered with a stereo hall reverb
 - loops: wind, leaves, water, crickets (crossfaded at runtime, so encoder padding never clicks)
 - a one-shot sprite sheet: bird species, doves, owl, frogs, wind chimes, meteor shimmers, the 11:11 bells
Usage: python3 tools/build-audio.py   (needs numpy, scipy, ffmpeg)"""
import numpy as np, subprocess, json, os, sys
from scipy.signal import oaconvolve, butter, sosfilt, sosfiltfilt

SR = 44100
OUT = os.path.join(os.path.dirname(__file__), '..', 'assets', 'audio')
os.makedirs(OUT, exist_ok=True)
rng = np.random.default_rng(1111)
mid2f = lambda m: 440.0 * 2 ** ((m - 69) / 12)

def env_ad(n, a, d_tau):
    t = np.arange(n) / SR
    return np.minimum(1, t / max(a, 1e-4)) * np.exp(-t / d_tau)

def lp(x, fc, order=2):
    return sosfilt(butter(order, fc, 'low', fs=SR, output='sos'), x, axis=0)

def hp(x, fc, order=2):
    return sosfilt(butter(order, fc, 'high', fs=SR, output='sos'), x, axis=0)

def bp(x, lo, hi, order=2):
    return sosfilt(butter(order, [lo, hi], 'band', fs=SR, output='sos'), x, axis=0)

def pink(n):
    w = rng.standard_normal(n)
    f = np.fft.rfft(w); k = np.arange(len(f)); k[0] = 1
    return np.fft.irfft(f / np.sqrt(k), n) * 40

def smooth_noise(n, fs_ctrl, seed=None):
    """slowly varying 0..1 control signal"""
    r = np.random.default_rng(seed) if seed is not None else rng
    m = int(n / SR * fs_ctrl) + 4
    c = r.random(m)
    x = np.interp(np.arange(n) / SR * fs_ctrl, np.arange(m), c)
    return x

def stereo(l, r): return np.stack([l, r], 1)

def add(buf, sig, start, pan=0.0):
    """mix mono sig into stereo buf at sample index `start` with equal-power pan (-1..1)"""
    s = int(start)
    if s >= len(buf): return
    e = min(len(buf), s + len(sig)); sig = sig[:e - s]
    ang = (pan + 1) * np.pi / 4
    buf[s:e, 0] += sig * np.cos(ang); buf[s:e, 1] += sig * np.sin(ang)

# ------------------------------------------------------------------ reverb (synthetic hall)
def make_ir(rt60=4.0, pre=0.022, bright=.5):
    n = int(SR * rt60 * 1.15)
    t = np.arange(n) / SR
    ir = np.zeros((n, 2))
    for ch in range(2):
        r = np.random.default_rng(40 + ch)
        x = r.standard_normal(n)
        # frequency-dependent decay: highs die faster
        lo = lp(x, 900) ; hi = hp(x, 900)
        env_lo = np.exp(-6.9 * t / rt60); env_hi = np.exp(-6.9 * t / (rt60 * (.35 + .5 * bright)))
        y = lo * env_lo + hi * env_hi * .55
        y[:int(pre * SR)] = 0
        # a few early reflections
        for d, g in [(.031, .5), (.047, .35), (.071, .3), (.093, .22)]:
            i = int((d + ch * .004) * SR); y[i] += g * 8
        ir[:, ch] = y
    ir /= np.sqrt((ir ** 2).sum()) / 1.0
    return ir

def reverb(x, ir, wet=.35):
    w = np.stack([oaconvolve(x[:, c], ir[:, c]) for c in range(2)], 1)[:len(x) + len(ir)]
    out = np.zeros_like(w); out[:len(x)] += x * (1 - wet * .5); out += w * wet * 3.2
    return out

# ------------------------------------------------------------------ instruments
def piano(f, dur, vel=.7, bright=1.0):
    """felt-piano-ish: inharmonic partials, two detuned strings, hammer thump, two-stage decay"""
    n = int(SR * dur); t = np.arange(n) / SR
    B = .00035 * (1 + (440 / f) ** 1.2 * .5)
    parts = []
    tau1 = 7.5 * (220 / f) ** .6 + 1.2
    out = np.zeros((n, 2))
    for s, det in enumerate((-.7, .7)):
        y = np.zeros(n)
        fs = f * 2 ** (det / 1200)
        for k in range(1, 22):
            fk = k * fs * np.sqrt(1 + B * k * k)
            if fk > 9000: break
            a = (1 / k ** 1.05) * np.exp(-k * (.16 + .28 * (1 - vel)) / bright)
            if k % 7 == 0: a *= .25
            tk = tau1 / (1 + .55 * k)
            ph = rng.uniform(0, 2 * np.pi)
            # fast then slow decay (double decay of coupled strings)
            e = .65 * np.exp(-t / tk) + .35 * np.exp(-t / (tk * 3.2))
            y += a * e * np.sin(2 * np.pi * fk * t + ph)
        out[:, s] = y
    sig = out
    # hammer / key thump
    th = int(.045 * SR); noise = lp(rng.standard_normal(th), 1400 + 900 * vel) * np.hanning(th * 2)[th:] * .35 * vel
    sig[:th, 0] += noise; sig[:th, 1] += noise
    atk = np.minimum(1, t / .003)[:, None]
    rel = np.minimum(1, np.maximum(0, (dur - t) / .4))[:, None]
    return sig * atk * rel * vel * .55

def pad_voice(f, dur, att=2.5, rel=3.0, wob=.0):
    n = int(SR * dur); t = np.arange(n) / SR
    L = np.zeros(n); R = np.zeros(n)
    for det, cl, cr in [(-9, 1, .35), (-3, .9, .7), (4, .7, .9), (10, .4, 1)]:
        fd = f * 2 ** (det / 1200)
        for k, a in [(1, 1), (2, .38), (3, .16), (4, .08), (5, .04)]:
            ph = rng.uniform(0, 6.28)
            s = a * np.sin(2 * np.pi * fd * k * t + ph + wob * np.sin(2 * np.pi * .2 * t))
            L += s * cl; R += s * cr
    e = np.minimum(1, t / att) * np.minimum(1, np.maximum(0, (dur - t) / rel))
    e = e ** 1.5
    # slow tremolo breath
    br = .85 + .15 * np.sin(2 * np.pi * (.07 + rng.random() * .05) * t + rng.uniform(0, 6))
    return np.stack([L, R], 1) * (e * br)[:, None] * .08

def bell(f, dur, vel=.6, metallic=1.0):
    n = int(SR * dur); t = np.arange(n) / SR
    y = np.zeros(n)
    for r, a, tau in [(1, 1, 2.6), (2.0, .25, 1.6), (2.756, .35 * metallic, 1.1), (4.07, .12, .7), (5.404, .16 * metallic, .5), (8.93, .05 * metallic, .3)]:
        y += a * np.exp(-t / (tau * dur / 3)) * np.sin(2 * np.pi * f * r * t + rng.uniform(0, 6))
    y *= np.minimum(1, t / .0015)
    return y * vel * .3

# ------------------------------------------------------------------ the pieces
def render_piece(kind):
    bpm = 58 if kind == 'day' else 52
    beat = 60 / bpm
    cycles = 4
    bars_per_chord = 2
    # D major world: Dmaj9 - Bm11 - Gmaj9 - Asus/add9
    chords = [
        dict(root=38, tones=[50, 54, 57, 61, 64]),     # Dmaj9   D F# A C# E
        dict(root=35, tones=[47, 50, 54, 57, 62]),     # Bm11    B D F# A E
        dict(root=43, tones=[47, 50, 54, 57, 62]),     # Gmaj9   G B D F# A
        dict(root=45, tones=[52, 57, 61, 64, 59]),     # A add9  A E A C# B
    ]
    chord_len = 8 * beat
    total = cycles * len(chords) * chord_len + 9
    N = int(total * SR)
    buf = np.zeros((N, 2))
    rr = np.random.default_rng(7 if kind == 'day' else 77)
    scale = [62, 64, 66, 69, 71]  # D pentatonic degrees (D E F# A B)
    mel = {
        0: [(0, 1.5, 78), (1.5, .5, 76), (2, 2, 74), (4, 1, 76), (5, 1, 78), (6, 2, 81)],
        1: [(0, 2, 83), (2, 1, 81), (3, 1, 78), (4, 2, 78), (6, 2, 74)],
        2: [(0, 2, 79), (2, 1, 78), (3, 1, 76), (4, 2, 74), (6, 2, 71)],
        3: [(0, 1, 76), (1, 1, 78), (2, 2, 81), (4, 2, 81), (6, 2, 76)],
    }
    t0 = 1.0
    for cy in range(cycles):
        for ci, ch in enumerate(chords):
            cs = t0 + (cy * len(chords) + ci) * chord_len
            dur = chord_len + 3.5
            if kind == 'day':
                # pad
                for tn in ch['tones'][:4]:
                    add_st = pad_voice(mid2f(tn), dur, att=2.8, rel=3.2)
                    s = int(cs * SR); e = min(N, s + len(add_st)); buf[s:e] += add_st[:e - s] * (.9 if cy else .6)
                # bass
                bn = piano(mid2f(ch['root']), 7.5, vel=.55, bright=.7)
                s = int(cs * SR); e = min(N, s + len(bn)); buf[s:e] += bn[:e - s] * .9
                # arpeggio (left hand) - flowing eighths, softer in cycle 0
                tones = ch['tones']
                pat = [0, 2, 1, 3, 2, 4, 3, 1] * 2
                for i, pi in enumerate(pat[:16]):
                    tt = cs + i * beat * .5 + (rr.random() - .5) * .015
                    m = tones[pi % len(tones)] + (12 if cy >= 2 and pi % 2 else 0)
                    v = (.30 + .07 * (i % 4 == 0)) * (.7 + .15 * cy)
                    nt = piano(mid2f(m), 5.0, vel=v + .22, bright=.9)
                    s = int(tt * SR); e = min(N, s + len(nt)); buf[s:e] += nt[:e - s] * .55
                # melody enters from cycle 1
                if cy >= 1:
                    for (b, d, m) in mel[ci]:
                        shift = 12 if (cy == 3 and rr.random() < .35) else 0
                        tt = cs + b * beat + (rr.random() - .5) * .03
                        nt = piano(mid2f(m + shift), d * beat * 1.6 + 2.5, vel=.62 + rr.random() * .1, bright=1.1)
                        s = int(tt * SR); e = min(N, s + len(nt)); buf[s:e] += nt[:e - s] * .95
                        # soft octave bell shimmer on long notes
                        if d >= 2 and cy >= 2:
                            bl = bell(mid2f(m + 12), 4.0, vel=.35); s = int((tt + .02) * SR); e = min(N, s + len(bl)); buf[s:e, 0] += bl[:e - s] * .5; buf[s:e, 1] += bl[:e - s] * .4
            else:
                # night: long pads, deep drone, sparse music-box notes with echoes
                for tn in ch['tones'][:5]:
                    add_st = pad_voice(mid2f(tn - 12 if tn > 60 else tn), dur + 2, att=4.5, rel=4.5, wob=.4)
                    s = int(cs * SR); e = min(N, s + len(add_st)); buf[s:e] += add_st[:e - s] * 1.0
                dr = pad_voice(mid2f(ch['root'] - 12 + 0), dur + 3, att=4, rel=4) * 1.3
                s = int(cs * SR); e = min(N, s + len(dr)); buf[s:e] += dr[:e - s]
                nnotes = 5 + (cy % 2)
                for i in range(nnotes):
                    tt = cs + rr.random() * (chord_len - 1.5)
                    m = int(rr.choice([m for m in ch['tones'] if True]) + 12 * rr.choice([1, 1, 2]))
                    if kind == 'night' and rr.random() < .4: m = int(rr.choice([74, 76, 78, 81, 83, 86, 88]))
                    bl = bell(mid2f(m), 5.0, vel=.5 + rr.random() * .3, metallic=.55)
                    pan = rr.uniform(-.7, .7)
                    for ec, (d, g) in enumerate([(0, 1), (beat * 1.5, .38), (beat * 3.0, .16)]):
                        s = int((tt + d) * SR); e = min(N, s + len(bl))
                        a = (pan + (.3 if ec % 2 else -.3)); ang = (np.clip(a, -1, 1) + 1) * np.pi / 4
                        buf[s:e, 0] += bl[:e - s] * g * np.cos(ang); buf[s:e, 1] += bl[:e - s] * g * np.sin(ang)
                # a very soft piano note now and then
                if rr.random() < .7:
                    m = int(rr.choice(ch['tones']) + 12)
                    nt = piano(mid2f(m), 6.0, vel=.38, bright=.7); tt = cs + rr.random() * chord_len * .6
                    s = int(tt * SR); e = min(N, s + len(nt)); buf[s:e] += nt[:e - s] * .8
    # airy high shimmer bed for the night piece
    if kind == 'night':
        air = bp(pink(N), 2500, 7000) * smooth_noise(N, .12, 5)[:, None].T[0] * .004
        buf[:, 0] += air; buf[:, 1] += np.roll(air, 4000)
    ir = make_ir(5.2 if kind == 'night' else 3.6, bright=.45 if kind == 'night' else .6)
    wet = reverb(buf, ir, wet=.55 if kind == 'night' else .4)
    wet = wet[:int((total + 4) * SR)]
    # gentle tone shaping: low-end tidy + soft top roll-off
    wet = hp(wet, 32); wet = lp(wet, 12500, 1)
    # fade head/tail so the runtime crossfade is silky
    fi = int(2.5 * SR); fo = int(5.5 * SR)
    wet[:fi] *= np.linspace(0, 1, fi)[:, None] ** 1.5; wet[-fo:] *= np.linspace(1, 0, fo)[:, None] ** 1.5
    return wet

def normalise(x, peak_db=-3.0, lufs_like=None):
    p = np.abs(x).max(); x = x / (p + 1e-9) * 10 ** (peak_db / 20)
    return x

def save_mp3(name, x, kbps=112, mono=False):
    x = np.clip(x, -1, 1)
    if mono and x.ndim == 2: x = x.mean(1)
    pcm = (x * 32767).astype('<i2')
    ch = 1 if pcm.ndim == 1 else 2
    p = subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-f', 's16le', '-ar', str(SR), '-ac', str(ch), '-i', '-', '-codec:a', 'libmp3lame', '-b:a', f'{kbps}k', os.path.join(OUT, name)], input=pcm.tobytes(), capture_output=True)
    if p.returncode: print(p.stderr.decode()); sys.exit(1)
    print(name, round(os.path.getsize(os.path.join(OUT, name)) / 1024), 'KB', round(len(x) / SR, 1), 's')

# ------------------------------------------------------------------ loops
def loop_wind(dur=26):
    n = int(SR * dur)
    base = pink(n)
    low = lp(base, 420) * (.5 + .9 * smooth_noise(n, .18, 1)) * 1.4
    mid = bp(base, 380, 1500) * (.2 + 1.0 * smooth_noise(n, .26, 2)) * 1.0
    high = bp(base, 2000, 5200) * (.0 + .8 * smooth_noise(n, .33, 3) ** 2) * .35
    whistle = bp(rng.standard_normal(n), 780, 920, 3) * (smooth_noise(n, .09, 4) ** 3) * 1.4
    l = low + mid + high + whistle
    r = np.roll(low, 7000) + np.roll(mid, 3500) + np.roll(high, 1500) + np.roll(whistle, 9000) * .8
    return stereo(l, r) * .055

def loop_leaves(dur=18):
    n = int(SR * dur)
    x = hp(rng.standard_normal(n), 3200)
    burst = smooth_noise(n, 9, 9) ** 4 * (.4 + .6 * smooth_noise(n, .5, 10))
    l = x * burst; r = np.roll(hp(rng.standard_normal(n), 3000) * smooth_noise(n, 9, 11) ** 4, 100)
    return stereo(l, r) * .09

def loop_water(dur=20):
    n = int(SR * dur); out = np.zeros((n, 2))
    # gentle bed
    bed = bp(pink(n), 500, 2600) * (.5 + .5 * smooth_noise(n, .4, 20)) * .018
    out[:, 0] += bed; out[:, 1] += np.roll(bed, 2000)
    # bubbles/drips: rising sinusoids with fast decay
    for _ in range(int(dur * 7)):
        f0 = rng.uniform(500, 2200); d = rng.uniform(.03, .11); m = int(d * 3 * SR); t = np.arange(m) / SR
        f = f0 * (1 + rng.uniform(1.5, 4) * t / d)
        ph = 2 * np.pi * np.cumsum(f) / SR
        b = np.sin(ph) * np.exp(-t / d) * rng.uniform(.015, .06)
        add(out, b, rng.integers(0, n - m), rng.uniform(-.8, .8))
    # soft lapping
    lap = lp(rng.standard_normal(n), 700) * smooth_noise(n, .5, 22) ** 3 * .05
    out[:, 0] += lap; out[:, 1] += np.roll(lap, 1500)
    return out

def loop_crickets(dur=22):
    n = int(SR * dur); out = np.zeros((n, 2))
    for ci in range(9):
        f = rng.uniform(4000, 5200); period = rng.uniform(.55, 1.15); pulses = rng.integers(3, 5); gap = rng.uniform(.028, .042)
        pan = rng.uniform(-.9, .9); vol = rng.uniform(.25, .6)
        tm = rng.uniform(0, period)
        while tm < dur - 1:
            for p in range(pulses):
                m = int(.022 * SR); t = np.arange(m) / SR
                s = np.sin(2 * np.pi * f * t) * np.hanning(m) * vol * .05 * (1 + .25 * np.sin(2 * np.pi * 70 * t))
                add(out, s, (tm + p * gap) * SR, pan)
            tm += period * rng.uniform(.9, 1.1) * (1 + .6 * (rng.random() < .15))
    return out

def loop_night_air(dur=24):
    n = int(SR * dur)
    x = lp(pink(n), 300) * (.4 + .6 * smooth_noise(n, .1, 31)) * .02
    return stereo(x, np.roll(x, 5000))

# ------------------------------------------------------------------ one-shots
def chirp(f0, f1, dur, vol=1.0, harm=.25, vib=0):
    n = int(dur * SR); t = np.arange(n) / SR
    f = f0 + (f1 - f0) * (t / dur) ** 1.2 + vib * np.sin(2 * np.pi * 40 * t)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) + harm * np.sin(2 * ph) + harm * .3 * np.sin(3 * ph)
    return y * np.sin(np.pi * t / dur) ** 1.2 * vol

def seq(parts, total):
    out = np.zeros(int(total * SR))
    for st, sig in parts:
        s = int(st * SR); e = min(len(out), s + len(sig)); out[s:e] += sig[:e - s]
    return out

def bird_warbler():
    parts = []; t = 0; base = rng.uniform(2800, 3700)
    for i in range(9):
        d = rng.uniform(.05, .11); f0 = base * (1 + .15 * rng.standard_normal()); parts.append((t, chirp(f0, f0 * rng.uniform(.7, 1.45), d, .8 - .04 * i, vib=30 if i % 3 == 0 else 0))); t += d + rng.uniform(.015, .05)
    return seq(parts, t + .1) * .5

def bird_robin():
    parts = []; t = 0
    for f0 in [4200, 3600, 3900, 3000, 3400, 2800]:
        d = rng.uniform(.09, .16); parts.append((t, chirp(f0, f0 * rng.uniform(.75, 1.2), d, .8))); t += d + rng.uniform(.04, .09)
    # soft trill at the end
    for k in range(9): parts.append((t + k * .035, chirp(3200, 2900, .03, .5)))
    return seq(parts, t + .45) * .5

def bird_finch():
    parts = []; t = 0
    for i in range(4): parts.append((t, chirp(5200, 3900, .09, .8, harm=.15))); t += .17
    parts.append((t, chirp(3000, 5400, .22, .9, harm=.3))); t += .34
    return seq(parts, t + .1) * .45

def bird_trill():
    n = int(1.1 * SR); t = np.arange(n) / SR; f = 3300 + 500 * np.sin(2 * np.pi * 3 * t)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * (.5 + .5 * np.sign(np.sin(2 * np.pi * 26 * t)) * .6) * np.sin(np.pi * t / 1.1) ** 1.5
    return y * .4

def bird_dove():
    parts = []; t = 0
    for i, (f, d) in enumerate([(430, .35), (500, .6), (470, .45), (470, .75)]):
        n = int(d * SR); tt = np.arange(n) / SR; ff = f + 18 * np.sin(2 * np.pi * 5 * tt)
        y = (np.sin(2 * np.pi * np.cumsum(ff) / SR) + .35 * np.sin(4 * np.pi * np.cumsum(ff) / SR)) * np.sin(np.pi * tt / d) ** 1.6
        parts.append((t, lp(y, 1600) * .5)); t += d * .85 + .08
    return seq(parts, t + .3)

def bird_chirp_pair():
    parts = [(0, chirp(3800, 4600, .06, .8)), (.13, chirp(4300, 3700, .08, .8)), (.35, chirp(3800, 4700, .06, .7)), (.48, chirp(4400, 3600, .09, .7))]
    return seq(parts, .8) * .55

def owl():
    parts = []; t = 0
    for f, d in [(340, .38), (300, .55)]:
        n = int(d * SR); tt = np.arange(n) / SR; ff = f * (1 - .06 * tt / d)
        y = (np.sin(2 * np.pi * np.cumsum(ff) / SR) + .4 * np.sin(4 * np.pi * np.cumsum(ff) / SR)) * np.sin(np.pi * tt / d) ** 1.4
        y += lp(rng.standard_normal(n), 900) * .08 * np.sin(np.pi * tt / d)
        parts.append((t, lp(y, 1500) * .6)); t += d + .22
    return seq(parts, t + .8)

def frog(n_calls=3):
    parts = []; t = 0
    for i in range(n_calls):
        d = .14; n = int(d * SR); tt = np.arange(n) / SR
        pulse = (.55 + .45 * np.sign(np.sin(2 * np.pi * 52 * tt)))
        y = np.sin(2 * np.pi * (620 + 140 * tt / d) * tt) + .5 * np.sin(2 * np.pi * 1240 * tt)
        y = bp(y * pulse, 400, 2200) * np.sin(np.pi * tt / d)
        parts.append((t, y * .6)); t += d + rng.uniform(.06, .12)
    return seq(parts, t + .2)

def chime_cluster(k=3):
    parts = []; t = 0
    notes = [88, 91, 93, 95, 98, 100]
    for i in range(k):
        m = int(rng.choice(notes)); parts.append((t, bell(mid2f(m), 4.5, vel=.7, metallic=1.0))); t += rng.uniform(.18, .6)
    return seq(parts, t + 4.5)

def meteor_shimmer(seed):
    r = np.random.default_rng(seed); d = r.uniform(.9, 1.5); n = int(d * SR); t = np.arange(n) / SR
    f = 7500 * (1 - .75 * (t / d) ** .6)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * .5 + np.sin(2 * np.pi * np.cumsum(f * 1.5) / SR) * .15
    e = np.sin(np.pi * np.minimum(1, t / d) ** .6) ** 2 * np.exp(-t * 1.2)
    sp = hp(r.standard_normal(n), 5000) * e * .35
    return (y * e + sp) * .22

def bells_1111():
    parts = []
    t = 0
    for m in [81, 85, 88, 93]:   # a rising, hushed A-major arpeggio
        parts.append((t, bell(mid2f(m), 6.0, vel=.9, metallic=.7))); t += .62
    return seq(parts, t + 5.0)

def render_oneshots():
    clips = {}
    for i in range(3): clips[f'warbler{i}'] = bird_warbler()
    for i in range(2): clips[f'robin{i}'] = bird_robin()
    clips['finch0'] = bird_finch(); clips['finch1'] = bird_finch()
    clips['trill0'] = bird_trill(); clips['dove0'] = bird_dove(); clips['dove1'] = bird_dove() * .9
    clips['pair0'] = bird_chirp_pair(); clips['pair1'] = bird_chirp_pair()
    clips['owl0'] = owl(); clips['owl1'] = owl() * .8
    clips['frog0'] = frog(3); clips['frog1'] = frog(4); clips['frog2'] = frog(2)
    for i in range(4): clips[f'chime{i}'] = chime_cluster(2 + i % 3)
    for i in range(4): clips[f'shimmer{i}'] = meteor_shimmer(i + 3)
    clips['bells1111'] = bells_1111()
    ir = make_ir(2.2, bright=.5)
    sheet = []; index = {}; cursor = 0
    for name, sig in clips.items():
        st = np.stack([sig, sig], 1)
        v = reverb(st, ir, wet=.25 if name.startswith(('chime', 'bells', 'shimmer')) else .12)
        v = v[:int((len(sig) / SR + (3.0 if name.startswith(('chime', 'bells', 'shimmer')) else .8)) * SR)]
        v = v.mean(1)                         # mono one-shots: they get positioned in 3D at runtime
        v = v / (np.abs(v).max() + 1e-9) * .8
        f = int(.01 * SR); v[:f] *= np.linspace(0, 1, f); v[-int(.05 * SR):] *= np.linspace(1, 0, int(.05 * SR))
        pad = np.zeros(int(.35 * SR))
        index[name] = [round(cursor / SR, 3), round(len(v) / SR, 3)]
        sheet.append(np.concatenate([v, pad])); cursor += len(v) + len(pad)
    return np.concatenate(sheet), index


# ================================================================ v2: calmer, nature-first sound design
def slow_swell(n, period, seed, depth=.85, floor=.15):
    """smooth, breathing 0..1 envelope (gusts rising and falling over ~period seconds); periodic, so loops join cleanly"""
    from scipy.interpolate import PchipInterpolator
    r = np.random.default_rng(seed); m = max(4, int(n / SR / period * 2)); c = r.random(m) ** 1.4; c = np.append(c, c[0])
    x = PchipInterpolator(np.linspace(0, n, m + 1), c)(np.arange(n))
    x = (x - x.min()) / (x.max() - x.min() + 1e-9)
    return floor + depth * x

def loop_wind_day(dur=40):
    n = int(SR * dur); b = pink(n)
    body = lp(b, 520, 2) * slow_swell(n, 11, 1, .8, .22) * 1.5            # soft low breath
    sway = bp(b, 450, 1500) * slow_swell(n, 7, 2, .9, .1) * .9             # wind moving through the air
    canopy = bp(pink(n), 1200, 3200) * slow_swell(n, 9, 3, .95, .05) ** 1.6 * .5   # leaves swishing in the canopy
    l = body + sway + canopy; r = np.roll(body, 5000) + np.roll(sway, 2500) + np.roll(canopy, 8000) * .9
    return stereo(l, r) * .06

def loop_wind_night(dur=40):
    n = int(SR * dur); b = pink(n)
    body = lp(b, 330, 2) * slow_swell(n, 14, 11, .7, .3) * 1.7             # darker, slower, lower
    sway = bp(b, 250, 900) * slow_swell(n, 10, 12, .85, .1) * .8
    hush = bp(pink(n), 900, 2200) * slow_swell(n, 12, 13, .95, .03) ** 2 * .22
    l = body + sway + hush; r = np.roll(body, 6500) + np.roll(sway, 3000) + np.roll(hush, 9000) * .9
    return stereo(l, r) * .06

def loop_leaves(dur=30):
    n = int(SR * dur)
    def side(seed):
        x = bp(np.random.default_rng(seed).standard_normal(n), 2200, 6500, 2)
        rustle = (smooth_noise(n, 11, seed + 1) ** 5) * slow_swell(n, 8, seed + 2, .95, .05)   # tiny crackles, only when the breeze lifts
        return x * rustle
    return stereo(side(50), side(60)) * .075

def loop_water(dur=24):
    n = int(SR * dur); out = np.zeros((n, 2))
    bed = bp(pink(n), 350, 1800) * slow_swell(n, 6, 21, .5, .5) * .02
    out[:, 0] += bed; out[:, 1] += np.roll(bed, 2200)
    for _ in range(int(dur * 4)):
        f0 = rng.uniform(420, 1500); d = rng.uniform(.05, .13); m = int(d * 3 * SR); t = np.arange(m) / SR
        f = f0 * (1 + rng.uniform(1.2, 3) * t / d); ph = 2 * np.pi * np.cumsum(f) / SR
        b = np.sin(ph) * np.exp(-t / d) * rng.uniform(.01, .035)
        add(out, lp(b, 2600), rng.integers(0, n - m), rng.uniform(-.7, .7))
    lap = lp(rng.standard_normal(n), 500) * slow_swell(n, 5, 22, .8, .1) ** 2 * .05
    out[:, 0] += lap; out[:, 1] += np.roll(lap, 1800)
    return out

def loop_crickets(dur=30):
    """softer and warmer than before: lower pitch, slower chirps, rounded edges"""
    n = int(SR * dur); out = np.zeros((n, 2))
    for ci in range(7):
        f = rng.uniform(3000, 3900); period = rng.uniform(.9, 1.7); pulses = rng.integers(3, 5); gap = rng.uniform(.04, .055)
        pan = rng.uniform(-.9, .9); vol = rng.uniform(.25, .5); tm = rng.uniform(0, period)
        while tm < dur - 1.5:
            for p in range(pulses):
                m = int(.03 * SR); t = np.arange(m) / SR
                sg = np.sin(2 * np.pi * f * t) * np.hanning(m) * vol * .05 * (1 + .2 * np.sin(2 * np.pi * 55 * t))
                add(out, sg, (tm + p * gap) * SR, pan)
            tm += period * rng.uniform(.9, 1.15) * (1 + 1.2 * (rng.random() < .2))
    return lp(out, 5200, 2)

def loop_night_air(dur=40):
    n = int(SR * dur)
    x = lp(pink(n), 220) * slow_swell(n, 16, 31, .6, .4) * .03
    y = bp(pink(n), 600, 1400) * slow_swell(n, 20, 32, .9, .05) ** 2 * .012
    return stereo(x + y, np.roll(x, 6000) + np.roll(y, 3000))

# ---- gentler, lower, rounder birds (sine-based songbird phrases, long soft attack, distance reverb applied later)
def soft_note(f0, f1, dur, vol=1.0, att=.12, vib=0, h2=.12):
    n = int(dur * SR); t = np.arange(n) / SR
    f = f0 + (f1 - f0) * (t / dur) ** 1.3 + vib * np.sin(2 * np.pi * 22 * t)
    ph = 2 * np.pi * np.cumsum(f) / SR
    y = np.sin(ph) + h2 * np.sin(2 * ph)
    e = np.minimum(1, t / (dur * att)) * np.minimum(1, (dur - t) / (dur * .45))
    return y * e ** 1.4 * vol

def bird_warbler():
    parts = []; t = 0; base = rng.uniform(1900, 2500)
    for i in range(rng.integers(5, 8)):
        d = rng.uniform(.09, .18); f0 = base * (1 + .12 * rng.standard_normal()); parts.append((t, soft_note(f0, f0 * rng.uniform(.8, 1.3), d, .8 - .05 * i, vib=18 if i % 2 else 0))); t += d + rng.uniform(.04, .1)
    return lp(seq(parts, t + .15), 5200) * .5

def bird_robin():
    parts = []; t = 0
    for f0 in [2900, 2500, 2700, 2100, 2400]:
        d = rng.uniform(.14, .24); parts.append((t, soft_note(f0, f0 * rng.uniform(.8, 1.15), d, .8))); t += d + rng.uniform(.07, .14)
    return lp(seq(parts, t + .3), 5000) * .5

def bird_finch():
    parts = []; t = 0
    for i in range(3): parts.append((t, soft_note(3300, 2700, .13, .7))); t += .24
    parts.append((t, soft_note(2300, 3400, .3, .8, vib=20))); t += .4
    return lp(seq(parts, t + .1), 5000) * .45

def bird_trill():
    n = int(1.2 * SR); t = np.arange(n) / SR; f = 2500 + 300 * np.sin(2 * np.pi * 2.2 * t)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * (.6 + .4 * np.sin(2 * np.pi * 14 * t)) * np.sin(np.pi * t / 1.2) ** 1.8
    return lp(y, 4800) * .4

def bird_chirp_pair():
    parts = [(0, soft_note(2800, 3300, .09, .8)), (.2, soft_note(3200, 2700, .12, .8)), (.55, soft_note(2800, 3300, .09, .6)), (.75, soft_note(3200, 2700, .13, .6))]
    return lp(seq(parts, 1.0), 5000) * .5

def meteor_shimmer(seed):
    r = np.random.default_rng(seed); d = r.uniform(1.1, 1.7); n = int(d * SR); t = np.arange(n) / SR
    f = 4200 * (1 - .65 * (t / d) ** .6)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * .5 + np.sin(2 * np.pi * np.cumsum(f * 1.5) / SR) * .1
    e = np.sin(np.pi * np.minimum(1, t / d) ** .7) ** 2 * np.exp(-t * 1.0)
    return lp(y * e, 5000) * .16

# ---- optional soft pad (no melody, no rhythm): long breathing chords with very distant bell tones
def render_pad(kind):
    beat = 1.0; chord_len = 14.0; cycles = 5 if kind == 'day' else 6
    chords = [[50, 54, 57, 61], [47, 50, 54, 57], [43, 47, 50, 54], [45, 52, 57, 61]]
    total = cycles * 4 * chord_len * .5 + 12; N = int(total * SR); buf = np.zeros((N, 2)); rr = np.random.default_rng(5 if kind == 'day' else 55)
    step = chord_len * .5
    for k in range(cycles * 4):
        cs = 1 + k * step; ch = chords[k % 4]
        for tn in ch + [ch[0] - 12]:
            m = tn if kind == 'day' else tn - 12
            v = pad_voice(mid2f(m), step + 9, att=5.5, rel=7.0, wob=.3); s = int(cs * SR); e = min(N, s + len(v)); buf[s:e] += v[:e - s] * (.75 if kind == 'day' else .85)
        if rr.random() < (.5 if kind == 'day' else .7):
            m = int(rr.choice([74, 78, 81, 86, 90])); bl = bell(mid2f(m), 7.0, vel=.35, metallic=.4); s = int((cs + rr.uniform(2, step)) * SR); e = min(N, s + len(bl)); buf[s:e, 0] += bl[:e - s] * .5; buf[s:e, 1] += bl[:e - s] * .35
    wet = reverb(buf, make_ir(6.0, bright=.4), wet=.55)[:int((total + 4) * SR)]
    wet = lp(hp(wet, 40), 9000, 1); fi = int(6 * SR); fo = int(8 * SR)
    wet[:fi] *= np.linspace(0, 1, fi)[:, None]; wet[-fo:] *= np.linspace(1, 0, fo)[:, None]
    return wet


def loop_lap(dur=36):
    """soft waves lapping at a shore: slow swells of filtered water noise, tiny slaps and trickles, seamless (periodic)"""
    n = int(SR * dur); out = np.zeros((n, 2)); t = np.arange(n) / SR
    base = pink(n)
    lowb = bp(base, 180, 900) ; midb = bp(pink(n), 700, 2600); hiss = bp(pink(n), 2200, 6500)
    env = np.zeros(n); slap_t = []
    tk = 1.5
    while tk < dur - 3:
        w = rng.uniform(1.3, 2.0); amp = rng.uniform(.55, 1.0)
        d = (t - tk); rise = np.exp(-(np.minimum(d, 0) / (w * .8)) ** 2); fall = np.exp(-(np.maximum(d, 0) / (w * 1.9)) ** 2)
        env += amp * rise * fall; slap_t.append((tk + w * .35, amp)); tk += rng.uniform(4.8, 8.2)
    # wrap the final tail into the start so the loop is seamless
    env = env + np.roll(env, n) * 0
    env = np.clip(env, 0, 1.3) ** 1.2
    l = (lowb * 1.1 + midb * .6 * env + hiss * .25 * env ** 2) * (.25 + .75 * env)
    r = (np.roll(lowb, 4000) * 1.1 + np.roll(midb, 2500) * .6 * env + np.roll(hiss, 7000) * .25 * env ** 2) * (.25 + .75 * env)
    out[:, 0] = l; out[:, 1] = r
    # small slaps and plips where each wave arrives
    for (ts, amp) in slap_t:
        for _ in range(rng.integers(2, 5)):
            m = int(rng.uniform(.05, .14) * SR); tt = np.arange(m) / SR
            sl = lp(rng.standard_normal(m), rng.uniform(600, 1500)) * np.exp(-tt / rng.uniform(.02, .05)) * amp * rng.uniform(.25, .6) * .8
            add(out, sl, (ts + rng.uniform(-.2, .5)) * SR, rng.uniform(-.7, .7))
    for _ in range(int(dur * 2)):
        f0 = rng.uniform(500, 1500); d = rng.uniform(.04, .1); m = int(d * 3 * SR); tt = np.arange(m) / SR
        f = f0 * (1 + rng.uniform(1.0, 2.5) * tt / d); b = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-tt / d) * rng.uniform(.01, .03)
        add(out, lp(b, 2400), rng.integers(0, n - m), rng.uniform(-.8, .8))
    # circular crossfade so the two ends meet
    k = int(2.5 * SR); fade = np.linspace(0, 1, k)[:, None]; out[:k] = out[:k] * fade + out[-k:] * (1 - fade)[::-1][::-1] * 0 + out[-k:] * (1 - fade); out = out[:-k]
    return out * .085

if __name__ == '__main__':
    only = sys.argv[1:]
    def want(n): return not only or n in only
    if want('music'):
        for kind in ('day', 'night'):
            save_mp3(f'music_{kind}.mp3', normalise(render_pad(kind), -4.0), 96)
    if want('loops'):
        for name, fn, kb in [('wind_day', loop_wind_day, 96), ('wind_night', loop_wind_night, 80), ('leaves', loop_leaves, 64), ('water', loop_water, 96), ('crickets', loop_crickets, 72), ('nightair', loop_night_air, 48), ('lap', loop_lap, 96)]:
            save_mp3(f'{name}.mp3', normalise(fn(), -3.0), kb)
    if want('oneshots'):
        sheet, idx = render_oneshots(); save_mp3('oneshots.mp3', sheet, 96, mono=True)
        json.dump(idx, open(os.path.join(OUT, 'oneshots.json'), 'w'))
