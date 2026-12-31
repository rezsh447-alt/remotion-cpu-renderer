//! The drawing process: takes frames as tiles, edges, paints and filter steps (see core/svg.mjs) on stdin, draws them on all
//! cores, answers on stdout and hands video frames to FFmpeg. Messages both ways: [u32 length][JSON][bytes].
//! One file, no crates; native/build.mjs compiles it. gl.rs has it inside as well, to draw canvases without a way through a pipe: see paint().
//!
//! open    start encoder number `to`: file, w, h, pix (a pixel format of FFmpeg), matrix, args (all that FFmpeg is called with)
//! frame   draw a picture; `sink` is "video" (to encoder `to`), or says how it is returned: "png" (its rows), "jpeg" or a pixel
//!         format; `sub`/`subs` average sub-frames
//! close   finish the file of encoder `to`; it ends on its own, and the next one may be opened at once
//! settle  wait until all files are finished; a file has its name only then, before it ends in .part
//! status  nothing but the answer
//!
//! A tile of 32 x 16 pixels is drawn command by command, all its pixels at once, so that the processor's wide registers are
//! used. Pictures are premultiplied and lie in one pool; offsets are in pixels.
use std::collections::HashMap;
use std::fs::{self, File};
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering::*};
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Instant;

const TW: usize = 32;
const TH: usize = 16;
const N: usize = TW * TH;
const EDGE: f32 = 0.001;
type P4 = [f32; 4];

/* ------------------------------------------------------------------------------------------------ all cores at one job */

type Job = *const (dyn Fn(usize) + Sync);
struct Shared { state: Mutex<(u64, Option<Send_>, usize)>, go: Condvar, done: Condvar, next: AtomicUsize }
#[derive(Clone, Copy)]
struct Send_(Job, usize);
unsafe impl Send for Send_ {}
/// `other`: whoever shares out the work instead.
struct Crew { s: Arc<Shared>, n: usize, other: Option<Share> }
pub type Share = fn(usize, &(dyn Fn(usize) + Sync));
impl Crew {
    fn new(n: usize) -> Crew {
        let s = Arc::new(Shared { state: Mutex::new((0, None, 0)), go: Condvar::new(), done: Condvar::new(), next: AtomicUsize::new(0) });
        for _ in 1..n {
            let s = s.clone();
            thread::spawn(move || {
                let mut seen = 0;
                loop {
                    let job = {
                        let mut g = s.state.lock().unwrap();
                        while g.0 == seen { g = s.go.wait(g).unwrap(); }
                        seen = g.0;
                        g.1.unwrap()
                    };
                    work(&s, job);
                    let mut g = s.state.lock().unwrap();
                    g.2 -= 1;
                    if g.2 == 0 { s.done.notify_one(); }
                }
            });
        }
        Crew { s, n, other: None }
    }
    /// f(0), f(1) ... f(count-1), on all cores; comes back when all are done.
    fn run(&self, count: usize, f: &(dyn Fn(usize) + Sync)) {
        if let Some(share) = self.other { return share(count, f); }
        // the job lives on this stack frame, and no thread touches it after `done`
        let job = Send_(unsafe { std::mem::transmute::<*const (dyn Fn(usize) + Sync + '_), Job>(f) }, count);
        self.s.next.store(0, SeqCst);
        if self.n > 1 {
            let mut g = self.s.state.lock().unwrap();
            *g = (g.0 + 1, Some(job), self.n - 1);
            self.s.go.notify_all();
        }
        work(&self.s, job);
        if self.n > 1 {
            let mut g = self.s.state.lock().unwrap();
            while g.2 > 0 { g = self.s.done.wait(g).unwrap(); }
        }
    }
}
fn work(s: &Shared, job: Send_) {
    loop {
        let i = s.next.fetch_add(1, SeqCst);
        if i >= job.1 { return; }
        unsafe { (*job.0)(i) }
    }
}

/* --------------------------------------------------------------------------------------------------------- small things */

#[derive(Clone, Copy)]
struct Mem(*mut P4);
unsafe impl Send for Mem {}
unsafe impl Sync for Mem {}
impl Mem {
    #[inline(always)]
    fn get(self, i: usize) -> P4 { unsafe { *self.0.add(i) } }
    #[inline(always)]
    fn put(self, i: usize, v: P4) { unsafe { *self.0.add(i) = v } }
    fn row<'a>(self, i: usize, n: usize) -> &'a [f32] { unsafe { std::slice::from_raw_parts(self.0.add(i) as *const f32, 4 * n) } }
    #[allow(clippy::mut_from_ref)]
    fn row_mut<'a>(self, i: usize, n: usize) -> &'a mut [f32] { unsafe { std::slice::from_raw_parts_mut(self.0.add(i) as *mut f32, 4 * n) } }
}
#[derive(Clone, Copy)]
struct Bytes(*mut u8);
unsafe impl Send for Bytes {}
unsafe impl Sync for Bytes {}
impl Bytes {
    #[inline(always)]
    fn at<T: Copy>(self, byte: usize) -> T { unsafe { (self.0.add(byte) as *const T).read_unaligned() } }
}
#[inline(always)]
fn sat(v: f32) -> f32 { v.max(0.).min(1.) }
#[inline(always)]
fn add(a: P4, b: P4) -> P4 { [a[0] + b[0], a[1] + b[1], a[2] + b[2], a[3] + b[3]] }
#[inline(always)]
fn mul(a: P4, k: f32) -> P4 { [a[0] * k, a[1] * k, a[2] * k, a[3] * k] }
#[inline(always)]
fn over(s: P4, b: P4) -> P4 { add(s, mul(b, 1. - s[3])) }

/* ------------------------------------------------------------------------------------------------------------- one tile */

/// Integral of the part of a pixel that lies right of an edge at x.
#[inline(always)]
fn right_of(x: f32) -> f32 { if x <= 0. { x } else if x >= 1. { 0.5 } else { x - 0.5 * x * x } }

#[repr(C, align(64))]
struct Plane([f32; N]);
#[repr(C, align(64))]
struct Layer { r: [f32; N], g: [f32; N], b: [f32; N], a: [f32; N] }
impl Layer {
    fn new() -> Box<Layer> { Box::new(Layer { r: [0.; N], g: [0.; N], b: [0.; N], a: [0.; N] }) }
    fn clear(&mut self) { self.r.fill(0.); self.g.fill(0.); self.b.fill(0.); self.a.fill(0.); }
    #[inline(always)]
    fn get(&self, i: usize) -> P4 { [self.r[i], self.g[i], self.b[i], self.a[i]] }
    #[inline(always)]
    fn put(&mut self, i: usize, v: P4) { self.r[i] = v[0]; self.g[i] = v[1]; self.b[i] = v[2]; self.a[i] = v[3]; }
}

/// How much of each pixel lies inside: edges in thousandths of a pixel from the corner of the tile.
fn coverage(segs: &[[i16; 5]], area: f32, evenodd: bool, out: &mut [f32; N]) {
    out.fill(area);
    for s in segs {
        if s[1] != s[3] {
            let (x0, y0, dx, y1) = (s[0] as f32 * EDGE, s[1] as f32 * EDGE, (s[2] as i32 - s[0] as i32) as f32 * EDGE, s[3] as f32 * EDGE);
            let slope = dx / (y1 - y0);
            let (top, end) = (y0.min(y1).floor().max(0.) as usize, y0.max(y1).ceil().clamp(0., TH as f32) as usize);
            for py in top..end {
                let (a0, a1) = (y0 - py as f32, y1 - py as f32);
                let (c0, c1) = (sat(a0), sat(a1));
                let dy = c0 - c1;
                if dy == 0. { continue; }
                let (xa, xb) = (x0 + (c0 - a0) * slope, x0 + (c1 - a0) * slope);
                let (lo, hi) = (xa.min(xb), xa.max(xb));
                let row = &mut out[py * TW..(py + 1) * TW];
                // left of the edge nothing, right of it all; only the pixels that it crosses are worked out
                let from = lo.floor().clamp(0., TW as f32) as usize;
                let to = (hi.ceil().clamp(0., TW as f32) as usize).max(from);
                for (px, v) in row.iter_mut().enumerate().take(to).skip(from) {
                    let (l, h) = (lo - px as f32, hi - px as f32);
                    *v += dy * if h - l < 1e-3 { 1. - sat(0.5 * (l + h)) } else { (right_of(h) - right_of(l)) / (h - l) };
                }
                for v in &mut row[to..] { *v += dy; }
            }
        }
        if s[4] != 0 {
            let (sign, y) = (if s[4] > 0 { 1f32 } else { -1. }, (s[4] as i32).abs() as f32 * EDGE);
            for py in 0..TH {
                let v = sign * sat(py as f32 + 2. - y);
                if v != 0. { for q in &mut out[py * TW..(py + 1) * TW] { *q += v; } }
            }
        }
    }
    if evenodd {
        for v in out.iter_mut() { let a = v.abs(); let a = a - 2. * (a * 0.5).floor(); *v = if a > 1. { 2. - a } else { a }; }
    } else {
        let mut twice = false;
        for v in out.iter_mut() { *v = v.abs(); twice |= *v > 1.002; }
        if twice { union(segs, area, out); } else { for v in out.iter_mut() { *v = v.min(1.); } }
    }
}

/// Lines per pixel on which shapes that lie over each other are looked at.
const FINE: usize = 16;
struct Lines { n: [u8; TH * FINE], at: [[(f32, i32); 48]; TH * FINE] }
thread_local!(static LINES: std::cell::RefCell<Box<Lines>> = std::cell::RefCell::new(Box::new(Lines { n: [0; TH * FINE], at: [[(0., 0); 48]; TH * FINE] })));
/// Where parts of one shape lie over each other their areas may not simply be added: what is covered twice counts once. `out` holds the
/// sums; they stay where they are right, because they are exact.
fn union(segs: &[[i16; 5]], area: f32, out: &mut [f32; N]) {
    LINES.with(|l| {
        let l = &mut *l.borrow_mut();
        l.n.fill(0);
        let mut left = [area as i32; TH * FINE];
        for s in segs {
            if s[1] != s[3] {
                let (x0, y0, y1) = (s[0] as f32 * EDGE, s[1] as f32 * EDGE, s[3] as f32 * EDGE);
                let (slope, dir) = ((s[2] as i32 - s[0] as i32) as f32 * EDGE / (y1 - y0), if y1 > y0 { -1 } else { 1 });
                let line = |y: f32| (y * FINE as f32 - 0.5).ceil().clamp(0., (TH * FINE) as f32) as usize;
                for i in line(y0.min(y1))..line(y0.max(y1)) {
                    let k = l.n[i] as usize;
                    if k == 48 { for v in out.iter_mut() { *v = v.min(1.); } return; }
                    let x = x0 + ((i as f32 + 0.5) / FINE as f32 - y0) * slope;
                    let mut j = k;
                    while j > 0 && l.at[i][j - 1].0 > x { l.at[i][j] = l.at[i][j - 1]; j -= 1; }
                    l.at[i][j] = (x, dir);
                    l.n[i] += 1;
                }
            }
            if s[4] != 0 {
                let y = (s[4] as i32).abs() as f32 * EDGE - 1.;
                for (i, v) in left.iter_mut().enumerate() { if (i as f32 + 0.5) / FINE as f32 > y { *v += if s[4] > 0 { 1 } else { -1 }; } }
            }
        }
        for py in 0..TH {
            let mut row = [0f32; TW];
            for i in py * FINE..(py + 1) * FINE {
                let (mut w, mut from) = (left[i], 0f32);
                let mut fill = |a: f32, b: f32| {
                    let (a, b) = (a.clamp(0., TW as f32), b.clamp(0., TW as f32));
                    if b <= a { return; }
                    let (p, q) = (a as usize, (b as usize).min(TW - 1));
                    if p == q { row[p] += b - a; return; }
                    row[p] += (p + 1) as f32 - a;
                    for v in &mut row[p + 1..q] { *v += 1.; }
                    row[q] += b - q as f32;
                };
                for &(x, dir) in &l.at[i][..l.n[i] as usize] {
                    if w == 0 { from = x; }
                    w += dir;
                    if w == 0 { fill(from, x); }
                }
                if w != 0 { fill(from, TW as f32); }
            }
            for (v, r) in out[py * TW..(py + 1) * TW].iter_mut().zip(row) {
                let r = r / FINE as f32;
                *v = v.min(1.);
                if (*v - r).abs() > 0.04 { *v = r; }
            }
        }
    });
}

/// `beyond`: what lies outside of a picture, 0 nothing, 1 the picture again, 2 its edge, 4 the picture again to the sides only, 5 up and
/// down only; 3 is 2 with square pixels, and so is anything with 8 added. With 16 it is enlarged softly.
fn texel(pool: Mem, off: usize, w: i32, h: i32, mut x: i32, mut y: i32, beyond: i32) -> P4 {
    let beyond = beyond & 7;
    if beyond == 4 { x = x.rem_euclid(w); } else if beyond == 5 { y = y.rem_euclid(h); }
    if beyond == 1 { x = x.rem_euclid(w); y = y.rem_euclid(h); } else if beyond == 2 || beyond == 3 { x = x.clamp(0, w - 1); y = y.clamp(0, h - 1); } else if x < 0 || y < 0 || x >= w || y >= h { return [0.; 4]; }
    pool.get(off + (y * w + x) as usize)
}
fn bilinear(pool: Mem, off: usize, w: i32, h: i32, u: f32, v: f32, beyond: i32) -> P4 {
    if beyond == 3 || beyond & 8 != 0 { return texel(pool, off, w, h, u.floor() as i32, v.floor() as i32, beyond); }
    let (u, v) = (u - 0.5, v - 0.5);
    let (fu, fv) = (u.floor(), v.floor());
    let (a, b, x, y) = (u - fu, v - fv, fu as i32, fv as i32);
    if beyond & 16 != 0 {
        // Mitchell's and Netravali's curve through four points each way
        let k = |t: f32| { let (q, r) = (t * t, t * t * t); [(1. - 9. * t + 15. * q - 7. * r) / 18., (16. - 36. * q + 21. * r) / 18., (1. + 9. * t + 27. * q - 21. * r) / 18., (7. * r - 6. * q) / 18.] };
        let (ka, kb) = (k(a), k(b));
        let mut o = [0f32; 4];
        for j in 0..4 { for i in 0..4 { o = add(o, mul(texel(pool, off, w, h, x + i as i32 - 1, y + j as i32 - 1, beyond), ka[i] * kb[j])); } }
        let alpha = sat(o[3]);
        return [o[0].clamp(0., alpha), o[1].clamp(0., alpha), o[2].clamp(0., alpha), alpha];
    }
    if a < 1e-3 && b < 1e-3 { return texel(pool, off, w, h, x, y, beyond); }
    let t = |i, j| texel(pool, off, w, h, x + i, y + j, beyond);
    add(mul(add(mul(t(0, 0), 1. - a), mul(t(1, 0), a)), 1. - b), mul(add(mul(t(0, 1), 1. - a), mul(t(1, 1), a)), b))
}

/// The same with nothing beyond the edges, for many pixels.
#[inline(always)]
fn smooth(pool: Mem, off: usize, w: i32, h: i32, u: f32, v: f32) -> P4 {
    let (p, q) = (u - 0.5, v - 0.5);
    let (fu, fv) = (p.floor(), q.floor());
    let (a, b, x, y) = (p - fu, q - fv, fu as i32, fv as i32);
    if x < 0 || y < 0 || x + 1 >= w || y + 1 >= h { return if x < -1 || y < -1 || x >= w || y >= h { [0.; 4] } else { bilinear(pool, off, w, h, u, v, 0) }; }
    let i = off + (y * w + x) as usize;
    let (c, d, e, f) = (pool.get(i), pool.get(i + 1), pool.get(i + w as usize), pool.get(i + w as usize + 1));
    std::array::from_fn(|k| { let (m, n) = (c[k] + (d[k] - c[k]) * a, e[k] + (f[k] - e[k]) * a); m + (n - m) * b })
}

/// Paints: 0 a colour, 1 a linear gradient, 2 a radial one, 3 a picture, 4 a gradient round a point, 5 one from a circle to another.
fn paint_at(kind: i32, p: &[f32; 16], x: f32, y: f32, luts: Bytes, pool: Mem) -> P4 {
    if kind == 3 {
        let q = |i: usize| p[i].to_bits() as i32;
        return mul(bilinear(pool, q(12) as usize, q(13), q(14), p[5] * x + p[6] * y + p[7], p[8] * x + p[9] * y + p[10], q(11)), p[4]);
    }
    let mut t = p[5] * x + p[6] * y + p[7];
    if kind == 2 {
        let (v, fx, fy) = (p[8] * x + p[9] * y + p[10], p[11], p[12]);
        if fx == 0. && fy == 0. { t = (t * t + v * v).sqrt(); } else {
            let (dx, dy) = (t - fx, v - fy);
            let (a, b, c) = (dx * dx + dy * dy, fx * dx + fy * dy, 1. - fx * fx - fy * fy);
            t = if a <= 0. { 0. } else { a / ((b * b + a * c).max(0.).sqrt() - b) };
        }
    }
    if kind == 4 { t = t.atan2(-(p[8] * x + p[9] * y + p[10])) * 0.15915494 - p[11]; }
    if kind == 4 || p[14] == 1. { t -= t.floor(); } else if p[14] == 2. { t = (t - 2. * (t * 0.5 + 0.5).floor()).abs(); }
    if kind == 5 {
        // the last circle on the way from the first one that passes here: how far the second centre lies from the first, its radius, how much it grows
        let (v, cx, cy, r, dr) = (p[8] * x + p[9] * y + p[10], p[1], p[2], p[3], p[11]);
        let (a, b, c) = (cx * cx + cy * cy - dr * dr, t * cx + v * cy + r * dr, t * t + v * v - r * r);
        let fits = |t: f32| r + t * dr >= 0.;
        t = if a.abs() < 1e-7 * (cx * cx + cy * cy + dr * dr) { if b == 0. || !fits(c / (2. * b)) { return [0.; 4]; } c / (2. * b) } else {
            let d = b * b - a * c;
            if d < 0. { return [0.; 4]; }
            let (one, two) = ((b + d.sqrt()) / a, (b - d.sqrt()) / a);
            let (far, near) = (one.max(two), one.min(two));
            if fits(far) { far } else if fits(near) { near } else { return [0.; 4]; }
        };
    }
    let t = sat(t) * 255.;
    let i = (t as usize).min(254);
    let (k, at) = (t - i as f32, 16 * (p[13] as usize * 256 + i));
    mul(add(mul(luts.at::<P4>(at), 1. - k), mul(luts.at::<P4>(at + 16), k)), p[4])
}

type P3 = [f32; 3];
fn lum(c: P3) -> f32 { 0.3 * c[0] + 0.59 * c[1] + 0.11 * c[2] }
fn least(c: P3) -> f32 { c[0].min(c[1]).min(c[2]) }
fn most(c: P3) -> f32 { c[0].max(c[1]).max(c[2]) }
fn set_lum(c: P3, l: f32) -> P3 {
    let d = l - lum(c);
    let mut c = c.map(|v| v + d);
    let (n, m, l) = (least(c), most(c), lum(c));
    if n < 0. { c = c.map(|v| l + (v - l) * (l / (l - n))); }
    if m > 1. { c = c.map(|v| l + (v - l) * ((1. - l) / (m - l))); }
    c
}
fn set_sat(c: P3, s: f32) -> P3 { let (n, d) = (least(c), most(c) - least(c)); if d > 0. { c.map(|v| (v - n) * s / d) } else { [0.; 3] } }
fn mode(m: i32, b: f32, s: f32) -> f32 {
    match m {
        1 => b * s,
        2 => b + s - b * s,
        3 => if b <= 0.5 { 2. * b * s } else { 1. - 2. * (1. - b) * (1. - s) },
        4 => b.min(s),
        5 => b.max(s),
        6 => if b <= 0. { 0. } else if s >= 1. { 1. } else { (b / (1. - s)).min(1.) },
        7 => if b >= 1. { 1. } else if s <= 0. { 0. } else { 1. - ((1. - b) / s).min(1.) },
        8 => if s <= 0.5 { 2. * b * s } else { 1. - 2. * (1. - b) * (1. - s) },
        9 => if s <= 0.5 { b - (1. - 2. * s) * b * (1. - b) } else {
            let d = if b <= 0.25 { ((16. * b - 12.) * b + 4.) * b } else { b.sqrt() };
            b + (2. * s - 1.) * (d - b)
        },
        10 => (b - s).abs(),
        11 => b + s - 2. * b * s,
        _ => s,
    }
}
fn blend(m: i32, s: P4, b: P4) -> P4 {
    if m == 0 { return over(s, b); }
    if m == 16 { return add(s, b).map(|v| v.min(1.)); }
    if s[3] <= 0. { return b; }
    if b[3] <= 0. { return s; }
    let (cs, cb) = ([s[0] / s[3], s[1] / s[3], s[2] / s[3]], [b[0] / b[3], b[1] / b[3], b[2] / b[3]]);
    let r = match m {
        12 => set_lum(set_sat(cs, most(cb) - least(cb)), lum(cb)),
        13 => set_lum(set_sat(cb, most(cs) - least(cs)), lum(cb)),
        14 => set_lum(cs, lum(cb)),
        15 => set_lum(cb, lum(cs)),
        _ => [mode(m, cb[0], cs[0]), mode(m, cb[1], cs[1]), mode(m, cb[2], cs[2])],
    };
    let k = s[3] * b[3];
    let q = |i: usize| s[i] * (1. - b[3]) + b[i] * (1. - s[3]) + k * r[i];
    [q(0), q(1), q(2), s[3] + b[3] - k]
}

/// Two pictures put together the way a canvas can: both premultiplied, `s` the new one. 17 in, 18 out, 19 atop; 20 below, 21 to 23 the same with
/// the old one kept; 24 either, 25 only the new one.
fn duff(m: i32, s: P4, b: P4) -> P4 {
    let (f, g) = match m {
        17 => (b[3], 0.),
        18 => (1. - b[3], 0.),
        19 => (b[3], 1. - s[3]),
        20 => (1. - b[3], 1.),
        21 => (0., s[3]),
        22 => (0., 1. - s[3]),
        23 => (1. - b[3], s[3]),
        24 => (1. - b[3], 1. - s[3]),
        _ => (1., 0.),
    };
    add(mul(s, f), mul(b, g))
}

/// Light letters are drawn a little heavier (Skia's text gamma and contrast). k: how light the letter is, 0..7.
fn weight(a: f32, k: i32) -> f32 {
    let s = ((k << 5) | (k << 2) | (k >> 1)) as f32 / 255.;
    let d = 1. - s;
    let (ls, ld) = (s.powf(2.2), d.powf(2.2));
    let a = a + (1. - a) * ld * a;
    sat(((ls * a + (1. - a) * ld).powf(1. / 2.2) - d) / (s - d))
}

struct Brush { layers: Vec<Box<Layer>>, mask: Box<Plane>, cov: Box<Plane>, ink: Box<Layer> }
impl Brush { fn new() -> Brush { Brush { layers: vec![Layer::new()], mask: Box::new(Plane([1.; N])), cov: Box::new(Plane([1.; N])), ink: Layer::new() } } }
thread_local!(static BRUSH: std::cell::RefCell<Brush> = std::cell::RefCell::new(Brush::new()));

#[derive(Clone, Copy)]
struct Fine { d: Bytes, tiles: usize, cmds: usize, paints: usize, segs: usize, luts: usize, pool: Mem, out: usize, w: usize, h: usize }
impl Fine {
    fn segs<'a>(&self, first: i32, info: i32) -> (&'a [[i16; 5]], f32) {
        let p = unsafe { self.d.0.add(self.segs + 10 * first as usize) } as *const [i16; 5];
        (unsafe { std::slice::from_raw_parts(p, (info & 0xffff) as usize) }, (info >> 16) as f32)
    }
    fn tile(&self, brush: &mut Brush, tx: usize, ty: usize) {
        let cols = self.w.div_ceil(TW);
        let (first, last) = (self.d.at::<i32>(self.tiles + 4 * (ty * cols + tx)), self.d.at::<i32>(self.tiles + 4 * (ty * cols + tx) + 4));
        let Brush { layers, mask, cov, ink } = brush;
        let (mut sp, mut open) = (0usize, true); // open: the mask lets everything through
        layers[0].clear();
        for i in first..last {
            let c: [i32; 4] = self.d.at(self.cmds + 16 * i as usize);
            match c[0] & 255 {
                op @ (1 | 2) => {
                    let mut whole = op == 2;
                    if op == 1 {
                        let (s, area) = self.segs(c[2], c[3]);
                        coverage(s, area, c[0] >> 8 & 1 != 0, &mut cov.0);
                        let k = (c[0] >> 9) - 1;
                        if k >= 0 { for v in cov.0.iter_mut() { if *v > 0. && *v < 1. { *v = weight(*v, k); } } }
                    }
                    if !open {
                        if whole { cov.0.copy_from_slice(&mask.0); whole = false; } else { for (v, m) in cov.0.iter_mut().zip(&mask.0) { *v *= *m; } }
                    }
                    let p: [f32; 16] = self.d.at(self.paints + 64 * c[1] as usize);
                    let (kind, to) = (p[0] as i32, &mut *layers[sp]);
                    if kind == 0 {
                        if whole && p[4] >= 1. { to.r.fill(p[1]); to.g.fill(p[2]); to.b.fill(p[3]); to.a.fill(p[4]); continue; }
                        if whole { cov.0.fill(1.); }
                        for i in 0..N {
                            let a = cov.0[i];
                            let k = 1. - p[4] * a;
                            to.r[i] = p[1] * a + to.r[i] * k;
                            to.g[i] = p[2] * a + to.g[i] * k;
                            to.b[i] = p[3] * a + to.b[i] * k;
                            to.a[i] = p[4] * a + to.a[i] * k;
                        }
                    } else {
                        if whole { cov.0.fill(1.); }
                        let luts = Bytes(unsafe { self.d.0.add(self.luts) });
                        for y in 0..TH { for x in 0..TW {
                            let i = y * TW + x;
                            ink.put(i, if cov.0[i] > 0. { paint_at(kind, &p, (tx * TW + x) as f32 + 0.5, (ty * TH + y) as f32 + 0.5, luts, self.pool) } else { [0.; 4] });
                        } }
                        for i in 0..N {
                            let a = cov.0[i];
                            let k = 1. - ink.a[i] * a;
                            to.r[i] = ink.r[i] * a + to.r[i] * k;
                            to.g[i] = ink.g[i] * a + to.g[i] * k;
                            to.b[i] = ink.b[i] * a + to.b[i] * k;
                            to.a[i] = ink.a[i] * a + to.a[i] * k;
                        }
                    }
                }
                3 => open = true,
                4 => {
                    let (s, area) = self.segs(c[2], c[3]);
                    let fresh = c[1] != 0 || open;
                    if fresh { coverage(s, area, c[0] >> 8 != 0, &mut mask.0); } else {
                        coverage(s, area, c[0] >> 8 != 0, &mut cov.0);
                        for (m, v) in mask.0.iter_mut().zip(&cov.0) { *m *= *v; }
                    }
                    open = false;
                }
                5 => {
                    sp += 1;
                    if layers.len() <= sp { layers.push(Layer::new()); } else { layers[sp].clear(); }
                }
                6 => {
                    let (low, high) = layers.split_at_mut(sp);
                    let (b, s, a) = (&mut *low[sp - 1], &*high[0], f32::from_bits(c[2] as u32));
                    if open { cov.0.fill(a); } else { for (v, m) in cov.0.iter_mut().zip(&mask.0) { *v = a * *m; } }
                    if c[1] == 0 {
                        for i in 0..N {
                            let a = cov.0[i];
                            let k = 1. - s.a[i] * a;
                            b.r[i] = s.r[i] * a + b.r[i] * k;
                            b.g[i] = s.g[i] * a + b.g[i] * k;
                            b.b[i] = s.b[i] * a + b.b[i] * k;
                            b.a[i] = s.a[i] * a + b.a[i] * k;
                        }
                    } else if c[1] > 16 {
                        for i in 0..N { let (k, o) = (cov.0[i], b.get(i)); if k > 0. { b.put(i, add(mul(duff(c[1], s.get(i), o), k), mul(o, 1. - k))); } }
                    } else { for i in 0..N { b.put(i, blend(c[1], mul(s.get(i), cov.0[i]), b.get(i))); } }
                    sp -= 1;
                }
                7 => {
                    let (low, high) = layers.split_at_mut(sp);
                    let (b, s) = (&mut *low[sp - 1], &*high[0]);
                    for i in 0..N {
                        let m = if c[1] != 0 { s.a[i] } else { 0.2125 * s.r[i] + 0.7154 * s.g[i] + 0.0721 * s.b[i] };
                        b.r[i] *= m; b.g[i] *= m; b.b[i] *= m; b.a[i] *= m;
                    }
                    sp -= 1;
                }
                8 => layers[sp].clear(),
                _ => {}
            }
        }
        let (l, x0, y0) = (&*layers[sp], tx * TW, ty * TH);
        let n = TW.min(self.w - x0);
        for y in 0..TH.min(self.h - y0) {
            let row = self.pool.row_mut(self.out + (y0 + y) * self.w + x0, n);
            for (x, q) in row.chunks_exact_mut(4).enumerate() { let i = y * TW + x; q[0] = l.r[i]; q[1] = l.g[i]; q[2] = l.b[i]; q[3] = l.a[i]; }
        }
    }
}

/* --------------------------------------------------------------------------------------------------- filters, pixel rows */

fn to_linear(c: f32) -> f32 { if c <= 0.04045 { c / 12.92 } else { ((c + 0.055) / 1.055).powf(2.4) } }
fn to_srgb(c: f32) -> f32 { if c <= 0.0031308 { c * 12.92 } else { 1.055 * c.powf(1. / 2.4) - 0.055 } }

/// The noise of feTurbulence as the SVG specification defines it.
fn noise2(lat: &[f32], ch: usize, vx: f32, vy: f32) -> f32 {
    let t = vx.floor(); let bx0 = (t as i32 & 255) as usize; let bx1 = (bx0 + 1) & 255; let rx0 = vx - t; let rx1 = rx0 - 1.;
    let t = vy.floor(); let by0 = (t as i32 & 255) as usize; let by1 = (by0 + 1) & 255; let ry0 = vy - t; let ry1 = ry0 - 1.;
    let (i, j) = (lat[bx0] as usize, lat[bx1] as usize);
    let (b00, b10, b01, b11) = (lat[i + by0] as usize, lat[j + by0] as usize, lat[i + by1] as usize, lat[j + by1] as usize);
    let (sx, sy) = (rx0 * rx0 * (3. - 2. * rx0), ry0 * ry0 * (3. - 2. * ry0));
    let g = &lat[514 + ch * 1028..];
    let (u, v) = (rx0 * g[2 * b00] + ry0 * g[2 * b00 + 1], rx1 * g[2 * b10] + ry0 * g[2 * b10 + 1]);
    let a = u + sx * (v - u);
    let (u, v) = (rx0 * g[2 * b01] + ry1 * g[2 * b01 + 1], rx1 * g[2 * b11] + ry1 * g[2 * b11 + 1]);
    let b = u + sx * (v - u);
    a + sy * (b - a)
}
/// A fixed ordered noise below one code value keeps soft gradients free of bands.
#[inline(always)]
fn grain(x: usize, y: usize) -> f32 { let t = 0.06711056 * x as f32 + 0.00583715 * y as f32; let v = 52.9829189 * (t - t.floor()); v - v.floor() }

/* ----------------------------------------------------------------------------------------------------------- messages */

#[derive(Debug, Clone)]
enum J { Null, Bool(bool), Num(f64), Str(String), Arr(Vec<J>), Obj(HashMap<String, J>) }
impl J {
    fn parse(s: &[u8]) -> J { Self::value(s, &mut 0) }
    fn space(s: &[u8], i: &mut usize) { while *i < s.len() && s[*i].is_ascii_whitespace() { *i += 1; } }
    fn value(s: &[u8], i: &mut usize) -> J {
        Self::space(s, i);
        match s[*i] {
            b'{' => {
                let mut o = HashMap::new();
                *i += 1;
                loop {
                    Self::space(s, i);
                    if s[*i] == b'}' { *i += 1; return J::Obj(o); }
                    if s[*i] == b',' { *i += 1; continue; }
                    let k = Self::string(s, i);
                    Self::space(s, i);
                    *i += 1;
                    o.insert(k, Self::value(s, i));
                }
            }
            b'[' => {
                let mut a = Vec::new();
                *i += 1;
                loop {
                    Self::space(s, i);
                    if s[*i] == b']' { *i += 1; return J::Arr(a); }
                    if s[*i] == b',' { *i += 1; continue; }
                    a.push(Self::value(s, i));
                }
            }
            b'"' => J::Str(Self::string(s, i)),
            b't' => { *i += 4; J::Bool(true) }
            b'f' => { *i += 5; J::Bool(false) }
            b'n' => { *i += 4; J::Null }
            _ => {
                let a = *i;
                while *i < s.len() && matches!(s[*i], b'0'..=b'9' | b'-' | b'+' | b'.' | b'e' | b'E') { *i += 1; }
                J::Num(std::str::from_utf8(&s[a..*i]).unwrap().parse().expect("a number"))
            }
        }
    }
    fn string(s: &[u8], i: &mut usize) -> String {
        let mut out = Vec::new();
        *i += 1;
        while s[*i] != b'"' {
            if s[*i] == b'\\' {
                *i += 1;
                match s[*i] {
                    b'n' => out.push(b'\n'), b't' => out.push(b'\t'), b'r' => out.push(b'\r'), b'b' => out.push(8), b'f' => out.push(12),
                    b'u' => {
                        let hex = |a: usize| u32::from_str_radix(std::str::from_utf8(&s[a..a + 4]).unwrap(), 16).unwrap();
                        let mut c = hex(*i + 1);
                        *i += 4;
                        if (0xd800..0xdc00).contains(&c) && s[*i + 1] == b'\\' { c = 0x10000 + ((c - 0xd800) << 10) + (hex(*i + 3) - 0xdc00); *i += 6; }
                        out.extend(char::from_u32(c).unwrap_or('?').to_string().bytes());
                    }
                    c => out.push(c),
                }
            } else { out.push(s[*i]); }
            *i += 1;
        }
        *i += 1;
        String::from_utf8_lossy(&out).into_owned()
    }
    fn get(&self, k: &str) -> &J { if let J::Obj(o) = self { o.get(k).unwrap_or(&J::Null) } else { &J::Null } }
    fn num(&self) -> f64 { match self { J::Num(v) => *v, J::Bool(b) => *b as i32 as f64, _ => 0. } }
    fn or(&self, d: f64) -> f64 { if let J::Num(v) = self { *v } else { d } }
    fn us(&self) -> usize { self.num() as usize }
    fn text(&self) -> &str { if let J::Str(s) = self { s } else { "" } }
    fn list(&self) -> &[J] { if let J::Arr(a) = self { a } else { &[] } }
}
fn quoted(s: &str) -> String {
    s.chars().fold(String::from("\""), |mut o, c| { match c { '"' => o += "\\\"", '\\' => o += "\\\\", c if (c as u32) < 32 => o += " ", c => o.push(c) } o }) + "\""
}

/* ------------------------------------------------------------------------------------------------------------- drawing */

/// A video file that is being read forwards: `last` is its frame number `at`, the next ones are decoded ahead.
struct Reel { key: String, at: usize, last: Vec<u8>, full: mpsc::Receiver<Vec<u8>>, back: mpsc::Sender<Vec<u8>>, child: Child, used: usize, over: bool }
impl Reel {
    fn open(key: String, a: &[J], size: usize) -> Result<Reel, String> {
        let (file, from, filter, clear, decoder) = (a[1].text(), a[3].num(), a[4].text(), a[5].num() != 0., a[6].text());
        let mut c = Command::new("ffmpeg");
        c.args(["-nostdin", "-v", "error"]);
        if !decoder.is_empty() { c.args(["-c:v", decoder]); }
        if from > 0. { c.args(["-ss", &format!("{from:.6}")]); }
        c.args(["-i", file, "-map", "0:v:0"]);
        if !filter.is_empty() { c.args(["-vf", filter]); }
        if !filter.contains("zscale") { c.args(["-sws_flags", "accurate_rnd+full_chroma_int"]); }
        c.args(["-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", if clear { "rgba" } else { "rgb24" }, "-"]);
        let mut child = c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().map_err(|e| format!("FFmpeg is needed on the PATH ({e})"))?;
        full_speed(child.id());
        let mut pipe = child.stdout.take().unwrap();
        let ((to, full), (back, free)) = (mpsc::sync_channel::<Vec<u8>>(2), mpsc::channel::<Vec<u8>>());
        thread::spawn(move || loop {
            let mut b = free.try_recv().unwrap_or_default();
            b.resize(size, 0);
            if pipe.read_exact(&mut b).is_err() || to.send(b).is_err() { return; }
        });
        Ok(Reel { key, at: usize::MAX, last: Vec::new(), full, back, child, used: 0, over: false })
    }
}
impl Drop for Reel { fn drop(&mut self) { let _ = self.child.kill(); let _ = self.child.wait(); } }
#[derive(Default)]
struct Reels { all: Vec<Reel> }
impl Reels {
    /// Brings frame a[2] of a file into the last of `all`. The same file may be open more than once, at different places.
    fn serve(&mut self, a: &[J], w: usize, h: usize, now: usize) -> Result<(), String> {
        let (i, clear) = (a[2].us(), a[5].num() != 0.);
        let key = format!("{}|{}|{clear}", a[1].text(), a[4].text());
        let far = |v: &Reel| if v.key != key || v.at == usize::MAX || v.at > i || (v.at < i && v.used == now) { usize::MAX } else { i - v.at };
        let best = self.all.iter().enumerate().map(|(k, v)| (far(v), k)).min().filter(|b| b.0 <= 60);
        let mut v = match best {
            Some((_, k)) => self.all.remove(k),
            None => {
                self.all.retain(|v| v.used + 100 > now);
                if self.all.len() >= 32 { self.all.remove(0); }
                let mut v = Reel::open(key, a, w * h * if clear { 4 } else { 3 })?;
                v.last = v.full.recv().map_err(|_| format!("{} could not be read", a[1].text()))?;
                v.at = i;
                v
            }
        };
        while v.at < i {
            // a file that ends early stays on its last picture
            if !v.over { match v.full.recv() { Ok(b) => { let _ = v.back.send(std::mem::replace(&mut v.last, b)); } Err(_) => v.over = true } }
            v.at += 1;
        }
        v.used = now;
        self.all.push(v);
        Ok(())
    }
}

struct Renderer { crew: Crew, pool: Vec<P4>, acc: Vec<P4>, files: HashMap<String, Vec<P4>>, reels: Reels, count: usize, times: Option<HashMap<String, f64>> }
impl Renderer {
    /// dst(x, y) = f(x, y) for a whole picture, rows shared out to all cores.
    fn each(&self, pool: Mem, dst: usize, w: usize, h: usize, f: &(dyn Fn(usize, usize) -> P4 + Sync)) {
        self.crew.run(h.div_ceil(8), &|k| for y in k * 8..(k * 8 + 8).min(h) { for x in 0..w { pool.put(dst + y * w + x, f(x, y)); } });
    }

    fn step(&mut self, s: &[J], m: &J, d: Bytes) -> Result<(), String> {
        let (op, w, h) = (s[0].text(), s[1].us(), s[2].us());
        let a = &s[3..];
        let u = |i: usize| a[i].us();
        let f = |i: usize| a.get(i).map_or(0., |v| v.num()) as f32;
        let pool = Mem(self.pool.as_mut_ptr());
        let (iw, ih) = (w as i32, h as i32);
        match op {
            "fine" => {
                let q = Fine { d, tiles: u(1), cmds: u(2), paints: u(3), segs: m.get("segs").us(), luts: m.get("luts").us(), pool, out: u(0), w, h };
                let (cols, rows) = (w.div_ceil(TW), h.div_ceil(TH));
                // eight tiles at a time: small enough to share out evenly, large enough not to queue for work
                self.crew.run((cols * rows).div_ceil(8), &|k| BRUSH.with(|b| for t in k * 8..(k * 8 + 8).min(cols * rows) { q.tile(&mut b.borrow_mut(), t % cols, t / cols); }));
            }
            "blur" => {
                let (src, dst, sigma, vertical) = (u(0), u(1), f(2), a[3].num() != 0.);
                let r = ((3. * sigma).ceil() as i32).min(64);
                let taps: Vec<f32> = (-r..=r).map(|i| (-0.5 / (sigma * sigma) * (i * i) as f32).exp()).collect();
                let total = 1. / taps.iter().sum::<f32>();
                self.crew.run(h.div_ceil(4), &|k| for y in k * 4..(k * 4 + 4).min(h) {
                    let to = pool.row_mut(dst + y * w, w);
                    to.fill(0.);
                    for (n, g) in taps.iter().enumerate() {
                        let (i, g) = (n as i32 - r, g * total);
                        if vertical {
                            let v = y as i32 + i;
                            if v >= 0 && v < ih { for (o, q) in to.iter_mut().zip(pool.row(src + v as usize * w, w)) { *o += q * g; } }
                        } else {
                            let (skip, from) = ((-i).max(0) as usize, i.max(0) as usize);
                            if skip >= w || from >= w { continue; }
                            let row = pool.row(src + y * w, w);
                            for (o, q) in to[4 * skip..].iter_mut().zip(&row[4 * from..]) { *o += q * g; }
                        }
                    }
                });
            }
            "convert" => {
                let (src, linear) = (u(0), a[2].num() != 0.);
                const T: usize = 1 << 14; // the curves as a table: a power for each colour of each pixel takes too long
                static TABLE: std::sync::OnceLock<[Vec<f32>; 2]> = std::sync::OnceLock::new();
                let table = &TABLE.get_or_init(|| [to_srgb as fn(f32) -> f32, to_linear].map(|g| (0..=T + 1).map(|i| g(i as f32 / T as f32)).collect()))[linear as usize];
                let look = |v: f32| { let t = sat(v) * T as f32; let i = t as usize; let k = t - i as f32; table[i] * (1. - k) + table[i + 1] * k };
                self.each(pool, u(1), w, h, &|x, y| {
                    let c = pool.get(src + y * w + x);
                    if c[3] > 0. { let q = 1. / c[3]; [look(c[0] * q) * c[3], look(c[1] * q) * c[3], look(c[2] * q) * c[3], c[3]] } else { c }
                });
            }
            "color_matrix" => {
                let (src, k): (usize, [f32; 20]) = (u(0), d.at(u(2)));
                self.each(pool, u(1), w, h, &|x, y| {
                    let c = pool.get(src + y * w + x);
                    let i = if c[3] > 0. { 1. / c[3] } else { 0. };
                    let row = |j: usize| sat(k[j] * c[0] * i + k[j + 1] * c[1] * i + k[j + 2] * c[2] * i + k[j + 3] * c[3] + k[j + 4]);
                    let a = row(15);
                    [row(0) * a, row(5) * a, row(10) * a, a]
                });
            }
            "transfer" => {
                let (src, t) = (u(0), u(2));
                self.each(pool, u(1), w, h, &|x, y| {
                    let c = pool.get(src + y * w + x);
                    let i = if c[3] > 0. { 1. / c[3] } else { 0. };
                    let look = |v: f32, ch: usize| d.at::<f32>(t + 16 * (sat(v) * 255. + 0.5) as usize + 4 * ch);
                    let a = look(c[3], 3);
                    [look(c[0] * i, 0) * a, look(c[1] * i, 1) * a, look(c[2] * i, 2) * a, a]
                });
            }
            "composite" => {
                let (src, src2, op, k) = (u(0), u(1), a[3].num() as i32, [f(4), f(5), f(6), f(7)]);
                self.each(pool, u(2), w, h, &|x, y| {
                    let (a, b) = (pool.get(src + y * w + x), pool.get(src2 + y * w + x));
                    match op {
                        0 => over(a, b),
                        1 => mul(a, b[3]),
                        2 => mul(a, 1. - b[3]),
                        3 => add(mul(a, b[3]), mul(b, 1. - a[3])),
                        4 => add(mul(a, 1. - b[3]), mul(b, 1. - a[3])),
                        5 => {
                            let q = |i: usize| k[0] * a[i] * b[i] + k[1] * a[i] + k[2] * b[i] + k[3];
                            let w = sat(q(3));
                            [q(0).max(0.).min(w), q(1).max(0.).min(w), q(2).max(0.).min(w), w]
                        }
                        _ => blend(op - 16, a, b),
                    }
                });
            }
            "morph" => {
                let (src, r, vertical, grow) = (u(0), a[2].num() as i32, a[3].num() != 0., a[4].num() != 0.);
                self.each(pool, u(1), w, h, &|x, y| {
                    let mut c = pool.get(src + y * w + x);
                    for i in -r..=r {
                        let q = texel(pool, src, iw, ih, x as i32 + if vertical { 0 } else { i }, y as i32 + if vertical { i } else { 0 }, 0);
                        for j in 0..4 { c[j] = if grow { c[j].max(q[j]) } else { c[j].min(q[j]) }; }
                    }
                    c
                });
            }
            "shrink" => {
                let (src, sw, sh, kx, ky) = (u(0), u(2), u(3), u(4), u(5));
                let k = 1. / (kx * ky) as f32;
                self.each(pool, u(1), w, h, &|x, y| {
                    let mut c = [0f32; 4];
                    for j in y * ky..(y * ky + ky).min(sh) { for i in x * kx..(x * kx + kx).min(sw) { c = add(c, pool.get(src + j * sw + i)); } }
                    mul(c, k)
                });
            }
            "grow" => {
                let (src, sw, sh, kx, ky) = (u(0), u(2) as i32, u(3) as i32, f(4), f(5));
                self.each(pool, u(1), w, h, &|x, y| bilinear(pool, src, sw, sh, (x as f32 + 0.5) / kx, (y as f32 + 0.5) / ky, 0));
            }
            "load" => {
                let file = a[1].text().to_string();
                if !self.files.contains_key(&file) {
                    let o = Command::new("ffmpeg").args(["-nostdin", "-v", "error", "-i", &file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgba", "-"]).output().map_err(|e| e.to_string())?;
                    if !o.status.success() || o.stdout.is_empty() { return Err(format!("{file} cannot be read as a picture: {}", String::from_utf8_lossy(&o.stderr).trim().lines().last().unwrap_or(""))); }
                    if o.stdout.len() != w * h * 4 { return Err(format!("{file} is not {w}x{h}")); }
                    if self.files.values().map(|v| v.len() * 16).sum::<usize>() > 1 << 29 { self.files.clear(); }
                    self.files.insert(file.clone(), o.stdout.chunks_exact(4).map(|c| { let a = c[3] as f32 / 255.; [c[0] as f32 / 255. * a, c[1] as f32 / 255. * a, c[2] as f32 / 255. * a, a] }).collect());
                }
                self.pool[u(0)..u(0) + w * h].copy_from_slice(&self.files[&file]);
            }
            // [w, h, to, where its bytes lie, whether its colours are multiplied already]
            "raw" => {
                let (dst, from, done) = (u(0), u(1), a[2].num() != 0.);
                self.crew.run(h.div_ceil(8), &|k| for y in k * 8..(k * 8 + 8).min(h) {
                    let row = pool.row_mut(dst + y * w, w);
                    for (x, o) in row.chunks_exact_mut(4).enumerate() {
                        let c: [u8; 4] = d.at(from + 4 * (y * w + x));
                        let q = if done { 1. } else { c[3] as f32 / 255. };
                        for i in 0..3 { o[i] = c[i] as f32 * q / 255.; }
                        o[3] = c[3] as f32 / 255.;
                    }
                });
            }
            // [w, h, to, file, frame, seconds to start from for it, filter, with transparency, decoder]
            "video" => {
                let (clear, dst) = (a[5].num() != 0., u(0));
                self.reels.serve(a, w, h, self.count)?;
                let v = self.reels.all.last().unwrap();
                let (b, n) = (&v.last[..], if clear { 4 } else { 3 });
                self.crew.run(h.div_ceil(8), &|k| for y in k * 8..(k * 8 + 8).min(h) {
                    for (o, c) in pool.row_mut(dst + y * w, w).chunks_exact_mut(4).zip(b[y * w * n..(y + 1) * w * n].chunks_exact(n)) {
                        let q = if clear { c[3] as f32 / 255. } else { 1. };
                        for i in 0..3 { o[i] = c[i] as f32 * q / 255.; }
                        o[3] = q;
                    }
                });
            }
            "crop" => {
                let (src, x0, y0, x1, y1) = (u(0), f(2) as i32, f(3) as i32, f(4) as i32, f(5) as i32);
                self.each(pool, u(1), w, h, &|x, y| { let (i, j) = (x as i32, y as i32); if i >= x0 && j >= y0 && i < x1 && j < y1 { pool.get(src + y * w + x) } else { [0.; 4] } });
            }
            "offset" => {
                let (src, dx, dy) = (u(0), f(2), f(3));
                self.each(pool, u(1), w, h, &|x, y| bilinear(pool, src, iw, ih, x as f32 + 0.5 - dx, y as f32 + 0.5 - dy, 0));
            }
            // [w, h, from, to, its w, its h, nine numbers from a pixel to a place in it]
            "tilt" => {
                let (src, dst, sw, sh, k) = (u(0), u(1), u(2) as i32, u(3) as i32, std::array::from_fn::<f64, 9, _>(|i| a[4 + i].num()));
                self.crew.run(h.div_ceil(4), &|n| for y in n * 4..(n * 4 + 4).min(h) {
                    let row = pool.row_mut(dst + y * w, w);
                    row.fill(0.);
                    // the pixels of this row that look into the picture, or just past its edge
                    let at: [f64; 3] = std::array::from_fn(|i| k[3 * i + 1] * (y as f64 + 0.5) + k[3 * i + 2]);
                    let (mut from, mut to, past) = (0f64, w as f64, 16.);
                    let r = [k[6], at[2]];
                    for [p, q] in [r, [k[0] + past * r[0], at[0] + past * r[1]], [k[3] + past * r[0], at[1] + past * r[1]], [(sw as f64 + past) * r[0] - k[0], (sw as f64 + past) * r[1] - at[0]], [(sh as f64 + past) * r[0] - k[3], (sh as f64 + past) * r[1] - at[1]]] {
                        if p > 0. { from = from.max(-q / p); } else if p < 0. { to = to.min(-q / p); } else if q <= 0. { to = 0.; }
                    }
                    for x in (from - 0.5).max(0.) as usize..((to + 1.).max(0.) as usize).min(w) {
                        let v = x as f64 + 0.5;
                        let r = k[6] * v + at[2];
                        if r <= 0. { continue; }
                        let i = 1. / r;
                        let (s, t) = ((k[0] * v + at[0]) * i, (k[3] * v + at[1]) * i);
                        // how far it goes on there from this pixel to the next one, across and down
                        let [ax, ay] = [0, 1].map(|j| [((k[j] - s * k[6 + j]) * i) as f32, ((k[3 + j] - t * k[6 + j]) * i) as f32]);
                        let (s, t) = (s as f32, t as f32);
                        let many = |v: [f32; 2]| ((v[0] * v[0] + v[1] * v[1]).sqrt() - 0.25).ceil().clamp(1., 16.);
                        let (nx, ny) = (many(ax), many(ay));
                        let mut c = [0f32; 4];
                        if nx * ny == 1. { c = smooth(pool, src, sw, sh, s, t); } else {
                            for j in 0..ny as i32 { for i in 0..nx as i32 {
                                let (p, q) = ((i as f32 + 0.5) / nx - 0.5, (j as f32 + 0.5) / ny - 0.5);
                                c = add(c, smooth(pool, src, sw, sh, s + ax[0] * p + ay[0] * q, t + ax[1] * p + ay[1] * q));
                            } }
                            c = mul(c, 1. / (nx * ny));
                        }
                        row[4 * x..4 * x + 4].copy_from_slice(&c);
                    }
                });
            }
            "flood" => { let c = [f(1), f(2), f(3), f(4)]; self.each(pool, u(0), w, h, &|_, _| c); }
            "displace" => {
                let (src, map, sx, sy, cx, cy) = (u(0), u(1), f(3), f(4), u(5), u(6));
                self.each(pool, u(2), w, h, &|x, y| {
                    let m = pool.get(map + y * w + x);
                    let i = if m[3] > 0. { 1. / m[3] } else { 0. };
                    let v = [m[0] * i, m[1] * i, m[2] * i, m[3]];
                    bilinear(pool, src, iw, ih, x as f32 + 0.5 + sx * (v[cx] - 0.5), y as f32 + 0.5 + sy * (v[cy] - 0.5), 0)
                });
            }
            "turbulence" => {
                let lat: Vec<f32> = (0..514 + 4 * 1028).map(|i| d.at(u(1) + 4 * i)).collect();
                let (k, fx, fy, octaves, fractal, steps): ([f32; 6], _, _, _, _, _) = (d.at(u(2)), f(3), f(4), u(5), a[6].num() != 0., a[7].num() != 0.);
                self.each(pool, u(0), w, h, &|x, y| {
                    let (x, y) = (x as f32 + 0.5, y as f32 + 0.5);
                    let (ux, uy) = (k[0] * x + k[2] * y + k[4] + 0.5, k[1] * x + k[3] * y + k[5] + 0.5);
                    let mut v = [0f32; 4];
                    for (ch, o) in v.iter_mut().enumerate() {
                        let (mut sum, mut vx, mut vy, mut ratio) = (0., ux * fx, uy * fy, 1.);
                        for _ in 0..octaves { let n = noise2(&lat, ch, vx, vy); sum += if fractal { n } else { n.abs() } / ratio; vx *= 2.; vy *= 2.; ratio *= 2.; }
                        *o = sat(if fractal { (sum + 1.) * 0.5 } else { sum });
                    }
                    let c = [v[0] * v[3], v[1] * v[3], v[2] * v[3], v[3]];
                    if steps { c.map(|v| (v * 255. + 0.5).floor() / 255.) } else { c }
                });
            }
            "lighting" => {
                let (src, scale, k, shine, lx, ly, lz, col) = (u(0), f(2), f(3), f(4), f(5), f(6), f(7), [f(8), f(9), f(10)]);
                let (specular, steps) = (a[11].num() != 0., a[12].num() != 0.);
                let height = |x: i32, y: i32| { let v = pool.get(src + y.clamp(0, ih - 1) as usize * w + x.clamp(0, iw - 1) as usize)[3]; if steps { (v * 255. + 0.5).floor() / 255. } else { v } };
                self.each(pool, u(1), w, h, &|x, y| {
                    let a = |i: i32, j: i32| height(x as i32 + i, y as i32 + j);
                    let nx = -scale * 0.25 * ((a(1, -1) + 2. * a(1, 0) + a(1, 1)) - (a(-1, -1) + 2. * a(-1, 0) + a(-1, 1)));
                    let ny = -scale * 0.25 * ((a(-1, 1) + 2. * a(0, 1) + a(1, 1)) - (a(-1, -1) + 2. * a(0, -1) + a(1, -1)));
                    let n = 1. / (nx * nx + ny * ny + 1.).sqrt();
                    if specular {
                        let hz = lz + 1.;
                        let hl = 1. / (lx * lx + ly * ly + hz * hz).sqrt();
                        let c = col.map(|q| sat(q * k * ((nx * lx + ny * ly + hz) * n * hl).max(0.).powf(shine)));
                        [c[0], c[1], c[2], most(c)]
                    } else {
                        let c = col.map(|q| sat(q * k * ((nx * lx + ny * ly + lz) * n).max(0.)));
                        [c[0], c[1], c[2], 1.]
                    }
                });
            }
            _ => return Err(format!("Unknown step {op}")),
        }
        Ok(())
    }

    /// Draws a picture; None while the sub-frames of one shutter opening are still being added up.
    fn draw(&mut self, m: &J, d: Bytes) -> Result<Option<Mem>, String> {
        self.count += 1;
        let need = m.get("pool").us();
        if need > self.pool.len() {
            self.pool = Vec::new();
            let n = need + need / 4;
            self.pool.try_reserve_exact(n).map_err(|_| format!("This frame needs {:.1} GB of memory", n as f64 / 67108864.))?;
            self.pool.resize(n, [0.; 4]);
        }
        for s in m.get("steps").list() {
            let t = Instant::now();
            self.step(s.list(), m, d)?;
            if let Some(q) = &mut self.times { *q.entry(s.list()[0].text().to_string()).or_default() += t.elapsed().as_secs_f64(); }
        }
        let (n, subs) = (m.get("w").us() * m.get("h").us(), m.get("subs").or(1.) as usize);
        let img = Mem(unsafe { self.pool.as_mut_ptr().add(m.get("main").us()) });
        if subs < 2 { return Ok(Some(img)); }
        if m.get("sub").us() == 0 { self.acc.clear(); self.acc.resize(n, [0.; 4]); }
        for (a, i) in self.acc.iter_mut().zip(0..n) { *a = add(*a, mul(img.get(i), 1. / subs as f32)); }
        Ok((m.get("sub").us() == subs - 1).then(|| Mem(self.acc.as_mut_ptr())))
    }

    /// Writes a picture as `f` wants it. Colours are handed over without their share of transparency, as files store them.
    /// `dither` 1 hides the steps between neighbouring shades and leaves every exact shade alone; 0 rounds.
    fn pack(&self, img: Mem, w: usize, h: usize, f: &Shape, dither: f32, out: &mut [u8]) {
        let o = Bytes(out.as_mut_ptr());
        if let Some(order) = f.rgb {
            let n = if f.alpha { 4 } else { 3 };
            self.crew.run(h.div_ceil(8), &|k| {
                let o = o;
                for y in k * 8..(k * 8 + 8).min(h) {
                    let to = unsafe { std::slice::from_raw_parts_mut(o.0.add(y * w * n), w * n) };
                    for (x, (t, c)) in to.chunks_exact_mut(n).zip(img.row(y * w, w).chunks_exact(4)).enumerate() {
                        let (d, a) = (0.5 + (grain(x, y) - 0.5) * 0.98 * dither, if f.alpha && c[3] < 1. { if c[3] > 0. { 1. / c[3] } else { 0. } } else { 1. });
                        for i in 0..3 { t[order[i]] = (sat(c[i] * a) * 255. + d) as u8; }
                        if f.alpha { t[3] = (sat(c[3]) * 255. + 0.5) as u8; }
                    }
                }
            });
            return;
        }
        if f.alpha { self.planes::<true>(img, w, h, f, dither, o) } else { self.planes::<false>(img, w, h, f, dither, o) }
    }
    /// Y, U, V and A planes. Chroma lies where video standards put it: on the left one of two pixels, halfway between two rows,
    /// weighted by nearness; in a JPEG in the middle of four.
    fn planes<const ALPHA: bool>(&self, img: Mem, w: usize, h: usize, f: &Shape, dither: f32, o: Bytes) {
        let (cw, ch, size, unit) = (w.div_ceil(f.sx), h.div_ceil(f.sy), if f.deep { 2 } else { 1 }, if f.deep { 4f32 } else { 1. });
        let ([kr, kg, kb], (low, high, mid, span)) = (f.k, if f.full { (0., 255., 128., 255.) } else { (16f32, 219f32, 128f32, 224f32) });
        let write = |plane: usize, x0: usize, line: &[f32], y: usize, d: f32| {
            let o = o;
            let at = unsafe { o.0.add((plane + x0) * size) };
            if f.deep {
                let to = unsafe { std::slice::from_raw_parts_mut(at as *mut u16, line.len()) };
                for (x, (t, v)) in to.iter_mut().zip(line).enumerate() { *t = (v * unit + 0.5 + (grain(x, y) - 0.5) * d).clamp(0., 1023.) as u16; }
            } else {
                let to = unsafe { std::slice::from_raw_parts_mut(at, line.len()) };
                for (x, (t, v)) in to.iter_mut().zip(line).enumerate() { *t = (v + 0.5 + (grain(x, y) - 0.5) * d).clamp(0., 255.) as u8; }
            }
        };
        let d = 0.98 * dither;
        self.crew.run(h.div_ceil(8), &|k| {
            let (top, end) = (k * 8, (k * 8 + 8).min(h));
            let near = if f.sy == 2 && !f.full { 1 } else { 0 };
            let (lo, hi) = (top.saturating_sub(near), (end + near).min(h));
            let (mut luma, mut clear, mut line) = (vec![0f32; w], vec![0f32; if ALPHA { w } else { 0 }], vec![0f32; cw]);
            // every row at the width of the chroma: red, green, blue, alpha one after the other
            let mut half = vec![0f32; (hi - lo) * 4 * cw];
            for y in lo..hi {
                let row = img.row(y * w, w);
                if y >= top && y < end {
                    for (x, (l, c)) in luma.iter_mut().zip(row.chunks_exact(4)).enumerate() {
                        let a = if ALPHA { clear[x] = sat(c[3]); if c[3] > 0. { 1. / sat(c[3]) } else { 0. } } else { 1. };
                        *l = low + high * (kr * sat(c[0] * a) + kg * sat(c[1] * a) + kb * sat(c[2] * a));
                    }
                    write(y * w, 0, &luma, y, d);
                    if ALPHA { for v in clear.iter_mut() { *v *= if f.deep { 255.75 } else { 255. }; } write(w * h + 2 * cw * ch, y * w, &clear, y, 0.); }
                }
                let to = &mut half[(y - lo) * 4 * cw..(y - lo + 1) * 4 * cw];
                let (r, rest) = to.split_at_mut(cw);
                let (g, rest) = rest.split_at_mut(cw);
                let (b, a) = rest.split_at_mut(cw);
                let mut set = |x: usize, p: P4| { r[x] = p[0]; g[x] = p[1]; b[x] = p[2]; a[x] = p[3]; };
                let px = |x: usize| -> P4 { let i = 4 * x; [sat(row[i]), sat(row[i + 1]), sat(row[i + 2]), sat(row[i + 3])] };
                if f.sx == 1 { for x in 0..w { set(x, px(x)); } }
                else if f.full { for x in 0..cw { set(x, mul(add(px(2 * x), px((2 * x + 1).min(w - 1))), 0.5)); } }
                else { for x in 0..cw { set(x, add(mul(px(2 * x), 0.5), mul(add(px((2 * x).saturating_sub(1)), px((2 * x + 1).min(w - 1))), 0.25))); } }
            }
            let (cu, cv) = (span / (2. - 2. * kb), span / (2. - 2. * kr));
            let mut sum = vec![0f32; 4 * cw];
            for j in top / f.sy..end.div_ceil(f.sy) {
                let at = |y: usize| { let y = y.clamp(lo, hi - 1) - lo; &half[y * 4 * cw..(y + 1) * 4 * cw] };
                if f.sy == 1 { sum.copy_from_slice(at(j)); }
                else if f.full { for ((s, a), b) in sum.iter_mut().zip(at(2 * j)).zip(at(2 * j + 1)) { *s = 0.5 * (a + b); } }
                else {
                    let (a, b, c, e) = (at((2 * j).saturating_sub(1)), at(2 * j), at(2 * j + 1), at(2 * j + 2));
                    for (i, s) in sum.iter_mut().enumerate() { *s = 0.125 * (a[i] + e[i]) + 0.375 * (b[i] + c[i]); }
                }
                for (plane, pick, scale) in [(w * h, 2, cu), (w * h + cw * ch, 0, cv)] {
                    let (r, g, b, a) = (&sum[..cw], &sum[cw..2 * cw], &sum[2 * cw..3 * cw], &sum[3 * cw..]);
                    let own = if pick == 2 { b } else { r };
                    for x in 0..cw {
                        let v = (own[x] - (kr * r[x] + kg * g[x] + kb * b[x])) * scale;
                        line[x] = mid + if ALPHA { if a[x] > 0. { v / a[x] } else { 0. } } else { v };
                    }
                    write(plane, j * cw, &line, j, d);
                }
            }
        });
    }
}

/// The pixel formats of FFmpeg that frames are handed over in: rgb24, rgba, bgra, and yuv(a|j)420p, 422p, 444p with 8 or 10 bits.
struct Shape { rgb: Option<[usize; 3]>, sx: usize, sy: usize, deep: bool, alpha: bool, full: bool, k: [f32; 3] }
impl Shape {
    fn of(name: &str, matrix: &str) -> Result<Shape, String> {
        let k = match matrix { "bt601" => [0.299, 0.587, 0.114], "bt2020" => [0.2627, 0.678, 0.0593], _ => [0.2126, 0.7152, 0.0722] };
        let plain = Shape { rgb: None, sx: 1, sy: 1, deep: name.ends_with("10le"), alpha: name.starts_with("yuva"), full: name.starts_with("yuvj"), k };
        match name {
            "rgb24" => return Ok(Shape { rgb: Some([0, 1, 2]), ..plain }),
            "rgba" => return Ok(Shape { rgb: Some([0, 1, 2]), alpha: true, ..plain }),
            "bgra" => return Ok(Shape { rgb: Some([2, 1, 0]), alpha: true, ..plain }),
            _ => {}
        }
        match name.trim_start_matches("yuv").trim_start_matches(['a', 'j']).trim_end_matches("10le") {
            "420p" => Ok(Shape { sx: 2, sy: 2, ..plain }),
            "422p" => Ok(Shape { sx: 2, ..plain }),
            "444p" => Ok(plain),
            _ => Err(format!("Unknown pixel format {name}")),
        }
    }
    fn bytes(&self, w: usize, h: usize) -> usize {
        if self.rgb.is_some() { return w * h * if self.alpha { 4 } else { 3 }; }
        (w * h * if self.alpha { 2 } else { 1 } + 2 * w.div_ceil(self.sx) * h.div_ceil(self.sy)) * if self.deep { 2 } else { 1 }
    }
}

/* -------------------------------------------------------------------------------------------------------------- images */

impl Renderer {
    /// The rows of a PNG before they are packed: every row stores the difference to its neighbours that comes out smallest.
    /// Returns them with the number of bytes per pixel: 3 when nothing is transparent.
    fn png(&self, img: Mem, w: usize, h: usize, dither: f32) -> (Vec<u8>, usize) {
        let mut px = vec![0u8; w * h * 4];
        self.pack(img, w, h, &Shape::of("rgba", "").unwrap(), dither, &mut px);
        let n = if px.chunks_exact(4).all(|p| p[3] == 255) { 3 } else { 4 };
        if n == 3 { for i in 1..w * h { px.copy_within(4 * i..4 * i + 3, 3 * i); } px.truncate(3 * w * h); }
        let mut out = vec![0u8; (w * n + 1) * h];
        let (o, len) = (Bytes(out.as_mut_ptr()), w * n);
        self.crew.run(h.div_ceil(16), &|k| {
            let o = o;
            let zero = vec![0u8; len];
            let mut tries = vec![vec![0u8; len]; 4];
            for y in k * 16..(k * 16 + 16).min(h) {
                let (row, up) = (&px[y * len..(y + 1) * len], if y > 0 { &px[(y - 1) * len..y * len] } else { &zero[..] });
                tries[0].copy_from_slice(row);
                for i in 0..len {
                    let (a, b, c) = (if i >= n { row[i - n] } else { 0 }, up[i], if i >= n { up[i - n] } else { 0 });
                    tries[1][i] = row[i].wrapping_sub(a);
                    tries[2][i] = row[i].wrapping_sub(b);
                    let (pa, pb, pc) = ((b as i32 - c as i32).abs(), (a as i32 - c as i32).abs(), (a as i32 + b as i32 - 2 * c as i32).abs());
                    tries[3][i] = row[i].wrapping_sub(if pa <= pb && pa <= pc { a } else if pb <= pc { b } else { c });
                }
                let best = (0..4).min_by_key(|&t| tries[t].iter().map(|&v| (v as i8).unsigned_abs() as usize).sum::<usize>()).unwrap();
                let to = unsafe { std::slice::from_raw_parts_mut(o.0.add(y * (len + 1)), len + 1) };
                to[0] = [0, 1, 2, 4][best];
                to[1..].copy_from_slice(&tries[best]);
            }
        });
        (out, n)
    }
    /// A baseline JPEG with the tables that `quality` has meant since the first JPEG library; the colours are stored at half the
    /// size both ways, as browsers do. Every row of blocks stands on its own, so that all cores can work.
    fn jpeg(&self, img: Mem, w: usize, h: usize, quality: f64) -> Vec<u8> {
        const ZIG: [usize; 64] = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
        const LUMA: [i32; 64] = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
        const TINT: [i32; 64] = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];
        // how many codes there are of each length, and what they stand for: run of zeros and size, in the order of the standard
        const LENGTHS: [[u8; 16]; 4] = [[0, 1, 5, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0], [0, 2, 1, 3, 3, 2, 4, 3, 5, 5, 4, 4, 0, 0, 1, 125], [0, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1, 0, 0, 0, 0, 0], [0, 2, 1, 2, 4, 4, 3, 4, 7, 5, 4, 4, 0, 1, 2, 119]];
        const FRONT: [&[u8]; 2] = [&[1, 2, 3, 0, 4, 0x11, 5, 0x12, 0x21, 0x31, 0x41, 6, 0x13, 0x51, 0x61, 7, 0x22, 0x71, 0x14, 0x32, 0x81, 0x91, 0xa1, 8, 0x23, 0x42, 0xb1, 0xc1, 0x15, 0x52, 0xd1, 0xf0, 0x24, 0x33, 0x62, 0x72, 0x82, 9, 10],
            &[0, 1, 2, 3, 0x11, 4, 5, 0x21, 0x31, 6, 0x12, 0x41, 0x51, 7, 0x61, 0x71, 0x13, 0x22, 0x32, 0x81, 8, 0x14, 0x42, 0x91, 0xa1, 0xb1, 0xc1, 9, 0x23, 0x33, 0x52, 0xf0, 0x15, 0x62, 0x72, 0xd1, 10, 0x16, 0x24, 0x34, 0xe1, 0x25, 0xf1]];
        let signs = |t: usize| -> Vec<u8> {
            if t % 2 == 0 { return (0..12).collect(); }
            let mut v = FRONT[t / 2].to_vec();
            for run in 0..16u8 { for size in 1..11u8 { let s = run << 4 | size; if !v.contains(&s) { v.push(s); } } }
            v
        };
        let codes: Vec<[(u32, u32); 256]> = (0..4).map(|t| {
            let (mut out, list, mut code, mut i) = ([(0, 0); 256], signs(t), 0u32, 0);
            for (l, &n) in LENGTHS[t].iter().enumerate() { for _ in 0..n { out[list[i] as usize] = (code, l as u32 + 1); code += 1; i += 1; } code <<= 1; }
            out
        }).collect();
        let q = quality.clamp(1., 100.) as i32;
        let share = if q < 50 { 5000 / q } else { 200 - 2 * q };
        let tables = [LUMA, TINT].map(|t| t.map(|v| ((v * share + 50) / 100).clamp(1, 255)));
        let shape = Shape::of("yuvj420p", "bt601").unwrap();
        let mut px = vec![0u8; shape.bytes(w, h)];
        self.pack(img, w, h, &shape, 0., &mut px);
        let (cw, ch, wide, rows) = (w.div_ceil(2), h.div_ceil(2), w.div_ceil(16), h.div_ceil(16));
        let mut wave = [[0f32; 8]; 8];
        for (u, r) in wave.iter_mut().enumerate() { for (x, v) in r.iter_mut().enumerate() { *v = ((2 * x + 1) as f32 * u as f32 * std::f32::consts::PI / 16.).cos() * if u == 0 { 0.125f32.sqrt() } else { 0.5 }; } }
        let made: Vec<Mutex<Vec<u8>>> = (0..rows).map(|_| Mutex::new(Vec::new())).collect();
        self.crew.run(rows, &|my| {
            let (mut out, mut hold, mut bits, mut before) = (Vec::with_capacity(wide * 64), 0u64, 0u32, [0i32; 3]);
            let mut put = |v: u32, n: u32, out: &mut Vec<u8>| {
                hold = hold << n | v as u64;
                bits += n;
                while bits >= 8 { bits -= 8; let b = (hold >> bits) as u8; out.push(b); if b == 255 { out.push(0); } }
            };
            for mx in 0..wide { for b in 0..6 {
                let c = [0, 0, 0, 0, 1, 2][b];
                let (plane, pw, ph, bx, by) = match c { 0 => (0, w, h, 2 * mx + b % 2, 2 * my + b / 2), 1 => (w * h, cw, ch, mx, my), _ => (w * h + cw * ch, cw, ch, mx, my) };
                let (mut a, mut t) = ([[0f32; 8]; 8], [[0f32; 8]; 8]);
                for y in 0..8 {
                    let row = plane + (8 * by + y).min(ph - 1) * pw;
                    let line: [f32; 8] = std::array::from_fn(|x| px[row + (8 * bx + x).min(pw - 1)] as f32 - 128.);
                    for u in 0..8 { t[y][u] = (0..8).map(|x| line[x] * wave[u][x]).sum(); }
                }
                for v in 0..8 { for u in 0..8 { a[v][u] = (0..8).map(|y| t[y][u] * wave[v][y]).sum(); } }
                let table = &tables[(c > 0) as usize];
                let z: [i32; 64] = std::array::from_fn(|i| (a[ZIG[i] / 8][ZIG[i] % 8] / table[ZIG[i]] as f32).round() as i32);
                let (dc, ac) = (&codes[2 * (c > 0) as usize], &codes[2 * (c > 0) as usize + 1]);
                let mut value = |run: usize, v: i32, book: &[(u32, u32); 256], out: &mut Vec<u8>| {
                    let n = 32 - v.unsigned_abs().leading_zeros();
                    let (code, len) = book[run << 4 | n as usize];
                    put(code, len, out);
                    if n > 0 { put((if v < 0 { v - 1 } else { v }) as u32 & ((1 << n) - 1), n, out); }
                };
                value(0, z[0] - before[c], dc, &mut out);
                before[c] = z[0];
                let last = (1..64).rev().find(|&i| z[i] != 0).unwrap_or(0);
                let mut run = 0;
                for &v in &z[1..=last] {
                    if v == 0 { run += 1; continue; }
                    while run > 15 { value(15, 0, ac, &mut out); run -= 16; }
                    value(run, v, ac, &mut out);
                    run = 0;
                }
                if last < 63 { value(0, 0, ac, &mut out); }
            } }
            put(127, 7, &mut out); // the last byte is filled up with ones
            *made[my].lock().unwrap() = out;
        });
        let mut out = vec![0xff, 0xd8, 0xff, 0xe0, 0, 16, b'J', b'F', b'I', b'F', 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
        for (i, t) in tables.iter().enumerate() { out.extend([0xff, 0xdb, 0, 67, i as u8]); out.extend(ZIG.map(|z| t[z] as u8)); }
        out.extend([0xff, 0xc0, 0, 17, 8, (h >> 8) as u8, h as u8, (w >> 8) as u8, w as u8, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]);
        for t in 0..4 { let v = signs(t); out.extend([0xff, 0xc4, 0, 19 + v.len() as u8, [0, 0x10, 1, 0x11][t]]); out.extend(LENGTHS[t]); out.extend(v); }
        out.extend([0xff, 0xdd, 0, 4, (wide >> 8) as u8, wide as u8, 0xff, 0xda, 0, 12, 3, 1, 0, 2, 0x11, 3, 0x11, 0, 63, 0]);
        for (i, m) in made.iter().enumerate() { if i > 0 { out.extend([0xff, 0xd0 + ((i - 1) % 8) as u8]); } out.append(&mut m.lock().unwrap()); }
        out.extend([0xff, 0xd9]);
        out
    }
}

/* ------------------------------------------------------------------------------------------------------------- encoder */

/// FFmpeg behind a short queue, so that drawing and encoding overlap. A file, or a folder of pictures, has its name only when it
/// is whole: FFmpeg writes to the same name with .part.
struct Encoder { to: mpsc::Sender<Option<Vec<u8>>>, free: mpsc::Receiver<Vec<u8>>, end: JoinHandle<Result<(), String>>, lost: Arc<AtomicUsize>, shape: Shape }
impl Encoder {
    fn open(m: &J) -> Result<Encoder, String> {
        let (file, shape) = (m.get("file").text().to_string(), Shape::of(m.get("pix").text(), m.get("matrix").text())?);
        let (part, log) = (format!("{file}.part"), format!("{file}.log"));
        let mut p: Child = Command::new("ffmpeg").args(m.get("args").list().iter().map(|a| a.text()))
            .stdin(Stdio::piped()).stdout(Stdio::null()).stderr(File::create(&log).map_err(|e| e.to_string())?).spawn().map_err(|e| format!("FFmpeg is needed on the PATH ({e})"))?;
        full_speed(p.id());
        let ((to, full), (back, free)) = (mpsc::channel::<Option<Vec<u8>>>(), mpsc::channel());
        for _ in 0..5 { back.send(vec![0u8; shape.bytes(m.get("w").us(), m.get("h").us())]).unwrap(); }
        let lost = Arc::new(AtomicUsize::new(0));
        let gone = lost.clone();
        let end = thread::spawn(move || {
            let mut pipe = p.stdin.take().unwrap();
            let mut bad = false;
            while let Ok(Some(buf)) = full.recv() { bad = bad || pipe.write_all(&buf).is_err(); let _ = back.send(buf); }
            drop(pipe);
            let ok = p.wait().map(|s| s.success()).unwrap_or(false) && !bad;
            let text = fs::read_to_string(&log).unwrap_or_default();
            let _ = fs::remove_file(&log);
            if gone.load(SeqCst) != 0 || !ok {
                let _ = if Path::new(&part).is_dir() { fs::remove_dir_all(&part) } else { fs::remove_file(&part) };
                return if ok || gone.load(SeqCst) != 0 { Ok(()) } else { Err(format!("FFmpeg failed: {}", text.trim())) };
            }
            fs::rename(&part, &file).map_err(|e| e.to_string())
        });
        Ok(Encoder { to, free, end, lost, shape })
    }
}

/* ------------------------------------------------------------------------------------------------ how the computer is doing */

/// Windows may keep a background program on the small cores, three to four times slower: this asks for full speed for the
/// process `id`.
#[cfg(windows)]
fn full_speed(id: u32) {
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn OpenProcess(access: u32, inherit: i32, id: u32) -> isize;
        fn SetProcessInformation(process: isize, class: i32, info: *const [u32; 3], size: u32) -> i32;
        fn CloseHandle(handle: isize) -> i32;
    }
    unsafe {
        let h = OpenProcess(0x200, 0, id); // PROCESS_SET_INFORMATION
        if h != 0 { SetProcessInformation(h, 4, &[1, 1, 0], 12); CloseHandle(h); } // ProcessPowerThrottling: execution speed, off
    }
}
#[cfg(not(windows))]
fn full_speed(_: u32) {}

#[cfg(windows)]
fn status(at: &Path) -> String {
    use std::os::windows::ffi::OsStrExt;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn GlobalMemoryStatusEx(s: *mut [u64; 8]) -> i32;
        fn GetDiskFreeSpaceExW(dir: *const u16, free: *mut u64, total: *mut u64, all: *mut u64) -> i32;
    }
    let (mut m, mut disk, mut x, mut y) = ([0u64; 8], 1u64 << 40, 0, 0);
    m[0] = 64; // the size of the structure, a 32-bit number in front
    let dir: Vec<u16> = at.ancestors().find(|p| p.is_dir()).unwrap_or(Path::new(".")).as_os_str().encode_wide().chain([0]).collect();
    unsafe { GlobalMemoryStatusEx(&mut m); GetDiskFreeSpaceExW(dir.as_ptr(), &mut disk, &mut x, &mut y); }
    format!("{{\"ram\":{},\"commit\":{},\"disk\":{}}}", m[2] >> 20, m[4] >> 20, disk >> 20)
}
#[cfg(not(windows))]
fn status(_: &Path) -> String { "{\"ram\":1048576,\"commit\":1048576,\"disk\":1048576}".into() }

thread_local!(static HERE: std::cell::RefCell<Option<Renderer>> = const { std::cell::RefCell::new(None) });
/// Draws one picture for the thread that asks, as four bytes for each pixel, colours multiplied. `head`: what a "frame" message says, `share`: who
/// has the cores.
pub fn paint(head: &str, data: &[u8], out: &mut [u8], share: Share) -> Result<(), String> {
    HERE.with(|r| {
        let mut r = r.borrow_mut();
        let r = r.get_or_insert_with(|| {
            let mut crew = Crew::new(1);
            crew.other = Some(share);
            Renderer { crew, pool: Vec::new(), acc: Vec::new(), files: HashMap::new(), reels: Reels::default(), count: 0, times: None }
        });
        let m = J::parse(head.as_bytes());
        let (w, h) = (m.get("w").us(), m.get("h").us());
        if out.len() < 4 * w * h { return Err("too little room for a picture".into()); }
        let img = r.draw(&m, Bytes(data.as_ptr() as *mut u8))?.ok_or("nothing was drawn")?;
        let o = Bytes(out.as_mut_ptr());
        r.crew.run(h.div_ceil(16), &|k| {
            let o = o;
            for y in k * 16..(k * 16 + 16).min(h) {
                let to = unsafe { std::slice::from_raw_parts_mut(o.0.add(4 * y * w), 4 * w) };
                for (t, c) in to.iter_mut().zip(img.row(y * w, w)) { *t = (sat(*c) * 255. + 0.5) as u8; }
            }
        });
        // one large picture is no reason to hold on to its room
        if r.pool.len() > 1 << 24 { r.pool = Vec::new(); }
        Ok(())
    })
}

fn main() {
    full_speed(std::process::id());
    if let Some(id) = std::env::args().nth(1).and_then(|v| v.parse().ok()) { full_speed(id); }
    let cores = std::env::var("CPU_RENDERER_CORES").ok().and_then(|v| v.parse().ok()).unwrap_or_else(|| thread::available_parallelism().map_or(4, |n| n.get()));
    let mut r = Renderer { crew: Crew::new(cores), pool: Vec::new(), acc: Vec::new(), files: HashMap::new(), reels: Reels::default(), count: 0, times: std::env::var("CPU_RENDERER_TIMES").ok().map(|_| HashMap::new()) };
    let (mut src, mut dst) = (io::stdin().lock(), io::stdout().lock());
    let (mut enc, mut ending): (HashMap<usize, Encoder>, Vec<Encoder>) = (HashMap::new(), Vec::new());
    let (mut place, mut busy, mut told): (PathBuf, f64, Option<Instant>) = (std::env::current_dir().unwrap_or_default(), 0., None);
    let mut blob: Vec<P4> = Vec::new(); // in fours, so that the data starts on a round address
    let mut reply = |body: String, data: &[u8], place: &Path, now: bool| {
        let s = if now || told.is_none_or(|t| t.elapsed().as_millis() > 500) { told = Some(Instant::now()); format!(",\"s\":{}", status(place)) } else { String::new() };
        let head = format!("{{{body}{s},\"bytes\":{}}}", data.len());
        let sent = dst.write_all(&(head.len() as u32).to_le_bytes()).and_then(|_| dst.write_all(head.as_bytes())).and_then(|_| dst.write_all(data)).and_then(|_| dst.flush());
        if sent.is_err() { std::process::exit(0); }
    };
    reply(format!("\"ready\":\"processor, {cores} threads\""), &[], &place, true);
    let mut size = [0u8; 4];
    while src.read_exact(&mut size).is_ok() {
        let mut head = vec![0u8; u32::from_le_bytes(size) as usize];
        if src.read_exact(&mut head).is_err() { break; }
        let m = J::parse(&head);
        let n = m.get("bytes").us();
        if blob.len() * 16 < n { blob = vec![[0.; 4]; (n + n / 4).div_ceil(16)]; }
        let d = Bytes(blob.as_mut_ptr() as *mut u8);
        if src.read_exact(unsafe { std::slice::from_raw_parts_mut(d.0, n) }).is_err() { break; }
        let mut answer = || -> Result<(String, Vec<u8>, bool), String> {
            let good = || Ok(("\"ok\":true".to_string(), Vec::new(), false));
            while let Some(i) = ending.iter().position(|e| e.end.is_finished()) { ending.remove(i).end.join().unwrap_or(Err("The encoder's thread fell over".into()))?; }
            match m.get("cmd").text() {
                "open" => { place = Path::new(m.get("file").text()).parent().unwrap_or(Path::new(".")).to_path_buf(); let e = Encoder::open(&m)?; enc.insert(m.get("to").us(), e); good() }
                "status" => Ok(("\"now\":true".into(), Vec::new(), true)),
                "frame" => {
                    let t = Instant::now();
                    let Some(img) = r.draw(&m, d)? else { busy += t.elapsed().as_secs_f64(); return good() };
                    let (w, h) = (m.get("w").us(), m.get("h").us());
                    let (sink, dither) = (m.get("sink").text(), m.get("dither").or(1.) as f32);
                    if sink == "png" { let (rows, n) = r.png(img, w, h, dither); return Ok((format!("\"ok\":true,\"depth\":{n}"), rows, false)); }
                    if sink == "jpeg" { return Ok(("\"ok\":true".into(), r.jpeg(img, w, h, m.get("quality").or(80.)), false)); }
                    if sink != "video" {
                        let shape = Shape::of(sink, m.get("matrix").text())?;
                        let mut buf = vec![0u8; shape.bytes(w, h)];
                        r.pack(img, w, h, &shape, dither, &mut buf);
                        return Ok(("\"ok\":true".into(), buf, false));
                    }
                    busy += t.elapsed().as_secs_f64();
                    let e = enc.get(&m.get("to").us()).ok_or("No file is open")?;
                    let mut buf = e.free.recv().map_err(|_| "Encoder stopped")?;
                    let t = Instant::now();
                    r.pack(img, w, h, &e.shape, dither, &mut buf);
                    let s = t.elapsed().as_secs_f64();
                    busy += s;
                    if let Some(q) = &mut r.times { *q.entry("pack".into()).or_default() += s; }
                    e.to.send(Some(buf)).map_err(|_| "Encoder stopped")?;
                    good()
                }
                "close" => {
                    if let Some(e) = enc.remove(&m.get("to").us()) { e.lost.store((m.get("lost").num() != 0.) as usize, SeqCst); let _ = e.to.send(None); ending.push(e); }
                    good()
                }
                "settle" => {
                    r.reels.all.clear();
                    let all: Vec<_> = ending.drain(..).map(|e| e.end.join().unwrap_or(Err("The encoder's thread fell over".into()))).collect();
                    for q in all { q?; }
                    if let Some(q) = &mut r.times { eprintln!("{q:?}"); q.clear(); }
                    Ok((format!("\"ok\":true,\"draw_seconds\":{:.3}", std::mem::take(&mut busy)), Vec::new(), false))
                }
                c => Err(format!("Unknown message {c}")),
            }
        };
        match answer() {
            Ok((body, data, now)) => reply(body, &data, &place, now),
            Err(e) => reply(format!("\"error\":{}", quoted(&e)), &[], &place, false),
        }
    }
}
