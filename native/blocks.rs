//! Compressed textures: every block of S3TC, RGTC, BPTC, ETC and ASTC becomes plain pixels, so that whoever draws knows only those.

/// What a kind of block turns into: four bytes for each pixel, or one, two or four half floats.
#[derive(Clone, Copy, PartialEq)]
pub enum Out {
    Bytes,
    Half(usize),
}
#[derive(Clone, Copy)]
enum Kind {
    Bc1 { clear: bool },
    Bc2,
    Bc3,
    Bc4 { sides: usize, signed: bool },
    Bc6 { signed: bool },
    Bc7,
    Etc { alpha: u8 },
    Eac { sides: usize, signed: bool },
    Astc { srgb: bool },
}
/// Width, height and bytes of a block of a format, by the number that WebGL has for it.
fn known(format: u32) -> Option<(usize, usize, usize, Kind)> {
    const ASTC: [(usize, usize); 14] = [(4, 4), (5, 4), (5, 5), (6, 5), (6, 6), (8, 5), (8, 6), (8, 8), (10, 5), (10, 6), (10, 8), (10, 10), (12, 10), (12, 12)];
    Some(match format {
        0x83f0 | 0x8c4c => (4, 4, 8, Kind::Bc1 { clear: false }),
        0x83f1 | 0x8c4d => (4, 4, 8, Kind::Bc1 { clear: true }),
        0x83f2 | 0x8c4e => (4, 4, 16, Kind::Bc2),
        0x83f3 | 0x8c4f => (4, 4, 16, Kind::Bc3),
        0x8dbb | 0x8dbc => (4, 4, 8, Kind::Bc4 { sides: 1, signed: format == 0x8dbc }),
        0x8dbd | 0x8dbe => (4, 4, 16, Kind::Bc4 { sides: 2, signed: format == 0x8dbe }),
        0x8e8c | 0x8e8d => (4, 4, 16, Kind::Bc7),
        0x8e8e | 0x8e8f => (4, 4, 16, Kind::Bc6 { signed: format == 0x8e8e }),
        0x8d64 | 0x9274 | 0x9275 => (4, 4, 8, Kind::Etc { alpha: 0 }),
        0x9276 | 0x9277 => (4, 4, 8, Kind::Etc { alpha: 1 }),
        0x9278 | 0x9279 => (4, 4, 16, Kind::Etc { alpha: 8 }),
        0x9270 | 0x9271 => (4, 4, 8, Kind::Eac { sides: 1, signed: format == 0x9271 }),
        0x9272 | 0x9273 => (4, 4, 16, Kind::Eac { sides: 2, signed: format == 0x9273 }),
        0x93b0..=0x93bd | 0x93d0..=0x93dd => {
            let (w, h) = ASTC[(format & 15) as usize];
            (w, h, 16, Kind::Astc { srgb: format >= 0x93d0 })
        }
        _ => return None,
    })
}
/// The pixels of a picture of `w` x `h`, `d` of them one after the other. `share` shares out the work.
pub fn decode(
    format: u32,
    w: usize,
    h: usize,
    d: usize,
    data: &[u8],
    out: &mut [u8],
    half: fn(f32) -> u16,
    share: fn(usize, &(dyn Fn(usize) + Sync)),
) -> Result<(), String> {
    let (bw, bh, size, kind) = known(format).ok_or("this kind of compressed texture is not known")?;
    let (cols, rows) = (w.div_ceil(bw), h.div_ceil(bh));
    let step = match kind {
        Kind::Bc4 { sides, .. } | Kind::Eac { sides, .. } => 2 * sides,
        Kind::Bc6 { .. } => 8,
        _ => 4,
    };
    if data.len() < cols * rows * d * size || out.len() < w * h * d * step {
        return Err("a compressed texture is shorter than its size says".into());
    }
    let to = out.as_mut_ptr() as usize;
    share(rows * d, &|line| {
        let (z, j) = (line / rows, line % rows);
        for i in 0..cols {
            let at = (line * cols + i) * size;
            let b: &[u8] = &data[at..at + size];
            let mut bytes = [[0u8; 4]; 144];
            let mut words = [[0u16; 4]; 16];
            match kind {
                Kind::Bc1 { clear } => bc1(b, &mut bytes, false, clear),
                Kind::Bc2 => {
                    bc1(&b[8..], &mut bytes, true, false);
                    let a = u64::from_le_bytes(b[..8].try_into().unwrap());
                    (0..16).for_each(|p| bytes[p][3] = (a >> (4 * p) & 15) as u8 * 17);
                }
                Kind::Bc3 => {
                    bc1(&b[8..], &mut bytes, true, false);
                    let v = bc4(b, false);
                    (0..16).for_each(|p| bytes[p][3] = (v[p] * 255. + 0.5) as u8);
                }
                Kind::Bc4 { sides, signed } => {
                    for s in 0..sides {
                        let v = bc4(&b[8 * s..], signed);
                        (0..16).for_each(|p| words[p][s] = half(v[p]));
                    }
                }
                Kind::Bc6 { signed } => bc6(b, &mut words, signed),
                Kind::Bc7 => bc7(b, &mut bytes),
                Kind::Etc { alpha } => {
                    etc(&b[size - 8..], &mut bytes, alpha == 1);
                    if alpha == 8 {
                        let v = eac(b, |base, by, m| (base as i32 + m * by).clamp(0, 255));
                        (0..16).for_each(|p| bytes[p][3] = v[p] as u8);
                    }
                }
                Kind::Eac { sides, signed } => {
                    for s in 0..sides {
                        let v = eac(&b[8 * s..], |base, by, m| {
                            let m = if by == 0 { m } else { 8 * m * by };
                            if signed { ((base as i8).max(-127) as i32 * 8 + m).clamp(-1023, 1023) } else { (base as i32 * 8 + 4 + m).clamp(0, 2047) }
                        });
                        (0..16).for_each(|p| words[p][s] = half(v[p] as f32 / if signed { 1023. } else { 2047. }));
                    }
                }
                Kind::Astc { srgb } => astc(u128::from_le_bytes(b.try_into().unwrap()), bw, bh, &mut bytes, srgb),
            }
            for y in 0..bh.min(h - j * bh) {
                for x in 0..bw.min(w - i * bw) {
                    let (p, o) = (y * bw + x, ((z * h + j * bh + y) * w + i * bw + x) * step);
                    // every line of blocks has rows of its own
                    let q = (to + o) as *mut u8;
                    if step == 4 && !matches!(kind, Kind::Bc4 { .. } | Kind::Eac { .. }) {
                        unsafe { std::ptr::copy_nonoverlapping(bytes[p].as_ptr(), q, 4) };
                    } else {
                        unsafe { std::ptr::copy_nonoverlapping(words[p].as_ptr() as *const u8, q, step) };
                    }
                }
            }
        }
    });
    Ok(())
}

/* ------------------------------------------------------------------------------------------------------------------ S3TC and RGTC */

fn bc1(b: &[u8], out: &mut [[u8; 4]; 144], four: bool, clear: bool) {
    let (p, q) = (u16::from_le_bytes([b[0], b[1]]), u16::from_le_bytes([b[2], b[3]]));
    let full = |v: u16| {
        let (r, g, b) = ((v >> 11) as u32, (v >> 5 & 63) as u32, (v & 31) as u32);
        [r << 3 | r >> 2, g << 2 | g >> 4, b << 3 | b >> 2]
    };
    let (s, t) = (full(p), full(q));
    let mix = |a: u32, b: u32, n: u32| std::array::from_fn::<u8, 4, _>(|i| if i == 3 { 255 } else { ((a * s[i] + b * t[i]) / n) as u8 });
    let four = four || p > q;
    let all = [mix(1, 0, 1), mix(0, 1, 1), if four { mix(2, 1, 3) } else { mix(1, 1, 2) }, if four { mix(1, 2, 3) } else { [0, 0, 0, if clear { 0 } else { 255 }] }];
    let bits = u32::from_le_bytes(b[4..8].try_into().unwrap());
    (0..16).for_each(|p| out[p] = all[(bits >> (2 * p) & 3) as usize]);
}
fn bc4(b: &[u8], signed: bool) -> [f32; 16] {
    let of = |v: u8| if signed { (v as i8).max(-127) as f32 / 127. } else { v as f32 / 255. };
    let (s, t) = (of(b[0]), of(b[1]));
    let more = if signed { b[0] as i8 > b[1] as i8 } else { b[0] > b[1] };
    let all: [f32; 8] = std::array::from_fn(|i| match i {
        0 => s,
        1 => t,
        _ if more => ((8 - i) as f32 * s + (i - 1) as f32 * t) / 7.,
        6 => -(signed as i32 as f32),
        7 => 1.,
        _ => ((6 - i) as f32 * s + (i - 1) as f32 * t) / 5.,
    });
    let bits = u64::from_le_bytes(b[..8].try_into().unwrap()) >> 16;
    std::array::from_fn(|p| all[(bits >> (3 * p) & 7) as usize])
}

/* -------------------------------------------------------------------------------------------------------------------------- BPTC */

/// Which of two or of three groups a pixel belongs to: one bit, or two, for each.
const TWO: [u16; 64] = [
    0xcccc, 0x8888, 0xeeee, 0xecc8, 0xc880, 0xfeec, 0xfec8, 0xec80, 0xc800, 0xffec, 0xfe80, 0xe800, 0xffe8, 0xff00, 0xfff0, 0xf000, 0xf710, 0x008e, 0x7100, 0x08ce,
    0x008c, 0x7310, 0x3100, 0x8cce, 0x088c, 0x3110, 0x6666, 0x366c, 0x17e8, 0x0ff0, 0x718e, 0x399c, 0xaaaa, 0xf0f0, 0x5a5a, 0x33cc, 0x3c3c, 0x55aa, 0x9696, 0xa55a,
    0x73ce, 0x13c8, 0x324c, 0x3bdc, 0x6996, 0xc33c, 0x9966, 0x0660, 0x0272, 0x04e4, 0x4e40, 0x2720, 0xc936, 0x936c, 0x39c6, 0x639c, 0x9336, 0x9cc6, 0x817e, 0xe718,
    0xccf0, 0x0fcc, 0x7744, 0xee22,
];
const THREE: [u32; 64] = [
    0xaa685050, 0x6a5a5040, 0x5a5a4200, 0x5450a0a8, 0xa5a50000, 0xa0a05050, 0x5555a0a0, 0x5a5a5050, 0xaa550000, 0xaa555500, 0xaaaa5500, 0x90909090, 0x94949494,
    0xa4a4a4a4, 0xa9a59450, 0x2a0a4250, 0xa5945040, 0x0a425054, 0xa5a5a500, 0x55a0a0a0, 0xa8a85454, 0x6a6a4040, 0xa4a45000, 0x1a1a0500, 0x0050a4a4, 0xaaa59090,
    0x14696914, 0x69691400, 0xa08585a0, 0xaa821414, 0x50a4a450, 0x6a5a0200, 0xa9a58000, 0x5090a0a8, 0xa8a09050, 0x24242424, 0x00aa5500, 0x24924924, 0x24499224,
    0x50a50a50, 0x500aa550, 0xaaaa4444, 0x66660000, 0xa5a0a5a0, 0x50a050a0, 0x69286928, 0x44aaaa44, 0x66666600, 0xaa444444, 0x54a854a8, 0x95809580, 0x96969600,
    0xa85454a8, 0x80959580, 0xaa141414, 0x96960000, 0xaaaa1414, 0xa05050a0, 0xa0a5a5a0, 0x96000000, 0x40804080, 0xa9a8a9a8, 0xaaaaaa44, 0x2a4a5254,
];
/// The pixel of the second and the third group whose number is one bit shorter.
const SHORT2: [u8; 64] = [
    15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 2, 8, 2, 2, 8, 8, 15, 2, 8, 2, 2, 8, 8, 2, 2, 15, 15, 6, 8, 2, 8, 15, 15, 2, 8, 2, 2, 2, 15, 15,
    6, 6, 2, 6, 8, 15, 15, 2, 2, 15, 15, 15, 15, 15, 2, 2, 15,
];
const SHORT3: [[u8; 64]; 2] = [
    [
        3, 3, 15, 15, 8, 3, 15, 15, 8, 8, 6, 6, 6, 5, 3, 3, 3, 3, 8, 15, 3, 3, 6, 10, 5, 8, 8, 6, 8, 5, 15, 15, 8, 15, 3, 5, 6, 10, 8, 15, 15, 3, 15, 5, 15, 15, 15, 15,
        3, 15, 5, 5, 5, 8, 5, 10, 5, 10, 8, 13, 15, 12, 3, 3,
    ],
    [
        15, 8, 8, 3, 15, 15, 3, 8, 15, 15, 15, 15, 15, 15, 15, 8, 15, 8, 15, 3, 15, 8, 15, 8, 3, 15, 6, 10, 15, 15, 10, 8, 15, 3, 15, 10, 10, 8, 9, 10, 6, 15, 8, 15, 3,
        6, 6, 8, 15, 3, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 3, 15, 15, 8,
    ],
];
const WAY: [&[u32]; 5] = [&[], &[], &[0, 21, 43, 64], &[0, 9, 18, 27, 37, 46, 55, 64], &[0, 4, 9, 13, 17, 21, 26, 30, 34, 38, 43, 47, 51, 55, 60, 64]];

struct Bits(u128);
impl Bits {
    fn take(&mut self, n: u32) -> u32 {
        let v = (self.0 & ((1u128 << n) - 1)) as u32;
        self.0 >>= n;
        v
    }
}
fn bc7(b: &[u8], out: &mut [[u8; 4]; 144]) {
    // groups, bits for the shape, the rotation, the choice of numbers, a colour, an alpha, a last bit for each end or each group, two kinds of numbers
    const MODES: [[u32; 10]; 8] = [
        [3, 4, 0, 0, 4, 0, 1, 0, 3, 0],
        [2, 6, 0, 0, 6, 0, 0, 1, 3, 0],
        [3, 6, 0, 0, 5, 0, 0, 0, 2, 0],
        [2, 6, 0, 0, 7, 0, 1, 0, 2, 0],
        [1, 0, 2, 1, 5, 6, 0, 0, 2, 3],
        [1, 0, 2, 0, 7, 8, 0, 0, 2, 2],
        [1, 0, 0, 0, 7, 7, 1, 0, 4, 0],
        [2, 6, 0, 0, 5, 5, 1, 0, 2, 0],
    ];
    let mode = b[0].trailing_zeros() as usize;
    if mode > 7 {
        return;
    }
    let [groups, shape, turn, pick, color, alpha, ends, both, first, second] = MODES[mode];
    let mut s = Bits(u128::from_le_bytes(b.try_into().unwrap()) >> (mode + 1));
    let (shape, turn, pick) = (s.take(shape) as usize, s.take(turn) as usize, s.take(pick));
    let n = 2 * groups as usize;
    let mut e = [[0u32; 4]; 6];
    for c in 0..4 {
        for q in e.iter_mut().take(n) {
            q[c] = s.take(if c == 3 { alpha } else { color });
        }
    }
    let last = ends + both;
    if last > 0 {
        let p: [u32; 6] = std::array::from_fn(|i| if i < if ends > 0 { n } else { n / 2 } { s.take(1) } else { 0 });
        for (i, q) in e.iter_mut().enumerate().take(n) {
            q.iter_mut().for_each(|v| *v = *v << 1 | p[if ends > 0 { i } else { i / 2 }]);
        }
    }
    for q in e.iter_mut().take(n) {
        for (c, v) in q.iter_mut().enumerate() {
            let bits = if c == 3 { alpha } else { color } + last;
            *v = if c == 3 && alpha == 0 { 255 } else { *v << (8 - bits) | *v << (8 - bits) >> bits };
        }
    }
    let group = |p: usize| match groups {
        1 => 0,
        2 => (TWO[shape] >> p & 1) as usize,
        _ => (THREE[shape] >> (2 * p) & 3) as usize,
    };
    let short = |p: usize| p == 0 || (groups == 2 && p == SHORT2[shape] as usize) || (groups == 3 && (p == SHORT3[0][shape] as usize || p == SHORT3[1][shape] as usize));
    let one: [u32; 16] = std::array::from_fn(|p| s.take(first - short(p) as u32));
    let two: [u32; 16] = if second > 0 { std::array::from_fn(|p| s.take(second - (p == 0) as u32)) } else { one };
    for p in 0..16 {
        let g = 2 * group(p);
        let (a, b) = (WAY[first as usize][one[p] as usize], WAY[if second > 0 { second } else { first } as usize][two[p] as usize]);
        let (wc, wa) = if pick > 0 { (b, a) } else { (a, b) };
        let mut v: [u8; 4] = std::array::from_fn(|c| {
            let w = if c == 3 { wa } else { wc };
            (((64 - w) * e[g][c] + w * e[g + 1][c] + 32) >> 6) as u8
        });
        if turn > 0 {
            v.swap(3, turn - 1);
        }
        out[p] = v;
    }
}

/// How the numbers of the ends lie in a block, for every mode: colour, which end, the bit that it begins at; `+n` bits, or `~n` from above.
const PLACES: [&str; 14] = [
    "g24 b24 b34 r00+10 g00+10 b00+10 r10+5 g34 g20+4 g10+5 b30 g30+4 b10+5 b31 b20+4 r20+5 b32 r30+5 b33",
    "g25 g34 g35 r00+7 b30 b31 b24 g00+7 b25 b32 g24 b00+7 b33 b35 b34 r10+6 g20+4 g10+6 g30+4 b10+6 b20+4 r20+6 r30+6",
    "r00+10 g00+10 b00+10 r10+5 r0a g20+4 g10+4 g0a b30 g30+4 b10+4 b0a b31 b20+4 r20+5 b32 r30+5 b33",
    "r00+10 g00+10 b00+10 r10+4 r0a g34 g20+4 g10+5 g0a g30+4 b10+4 b0a b31 b20+4 r20+4 b30 b32 r30+4 g24 b33",
    "r00+10 g00+10 b00+10 r10+4 r0a b24 g20+4 g10+4 g0a b30 g30+4 b10+5 b0a b20+4 r20+4 b31 b32 r30+4 b34 b33",
    "r00+9 b24 g00+9 g24 b00+9 b34 r10+5 g34 g20+4 g10+5 b30 g30+4 b10+5 b31 b20+4 r20+5 b32 r30+5 b33",
    "r00+8 g34 b24 g00+8 b32 g24 b00+8 b33 b34 r10+6 g20+4 g10+5 b30 g30+4 b10+5 b31 b20+4 r20+6 r30+6",
    "r00+8 b30 b24 g00+8 g25 g24 b00+8 g35 b34 r10+5 g34 g20+4 g10+6 g30+4 b10+5 b31 b20+4 r20+5 b32 r30+5 b33",
    "r00+8 b31 b24 g00+8 b25 g24 b00+8 b35 b34 r10+5 g34 g20+4 g10+5 b30 g30+4 b10+6 b20+4 r20+5 b32 r30+5 b33",
    "r00+6 g34 b30 b31 b24 g00+6 g25 b25 b32 g24 b00+6 g35 b33 b35 b34 r10+6 g20+4 g10+6 g30+4 b10+6 b20+4 r20+6 r30+6",
    "r00+10 g00+10 b00+10 r10+10 g10+10 b10+10",
    "r00+10 g00+10 b00+10 r10+9 r0a g10+9 g0a b10+9 b0a",
    "r00+10 g00+10 b00+10 r10+8 r0a~2 g10+8 g0a~2 b10+8 b0a~2",
    "r00+10 g00+10 b00+10 r10+4 r0a~6 g10+4 g0a~6 b10+4 b0a~6",
];
fn bc6(b: &[u8], out: &mut [[u16; 4]; 16], signed: bool) {
    const WIDE: [u32; 14] = [10, 7, 11, 11, 11, 9, 8, 8, 8, 6, 10, 11, 12, 16];
    const STEP: [[u32; 3]; 14] =
        [[5, 5, 5], [6, 6, 6], [5, 4, 4], [4, 5, 4], [4, 4, 5], [5, 5, 5], [6, 5, 5], [5, 6, 5], [5, 5, 6], [6, 6, 6], [10, 10, 10], [9, 9, 9], [8, 8, 8], [4, 4, 4]];
    out.iter_mut().for_each(|p| *p = [0, 0, 0, 0x3c00]);
    let mut s = Bits(u128::from_le_bytes(b.try_into().unwrap()));
    let low = s.take(2);
    let mode = match low {
        0 | 1 => low as usize,
        2 => 2 + s.take(3) as usize,
        _ => match s.take(3) as usize {
            m @ 0..=3 => 10 + m,
            _ => return,
        },
    };
    let mut e = [[0i32; 3]; 4];
    for t in PLACES[mode].split(' ') {
        let t = t.as_bytes();
        let (c, k, at) = (b"rgb".iter().position(|q| *q == t[0]).unwrap(), (t[1] - b'0') as usize, (t[2] as char).to_digit(16).unwrap());
        let n = t.get(4..).map_or(1, |q| q.iter().fold(0, |n, d| 10 * n + (d - b'0') as u32));
        let v = s.take(n);
        e[k][c] |= ((if t.get(3) == Some(&b'~') { v.reverse_bits() >> (32 - n) } else { v }) << at) as i32;
    }
    let (two, wide) = (mode < 10, WIDE[mode]);
    let shape = if two { s.take(5) as usize } else { 0 };
    let below = |v: i32, bits: u32| v << (32 - bits) >> (32 - bits);
    let n = if two { 4 } else { 2 };
    for c in 0..3 {
        if signed {
            e[0][c] = below(e[0][c], wide);
        }
        for k in 1..n {
            if mode != 9 && mode != 10 {
                let v = (below(e[k][c], STEP[mode][c]) + e[0][c]) & ((1i64 << wide) - 1) as i32;
                e[k][c] = if signed { below(v, wide) } else { v };
            } else if signed {
                e[k][c] = below(e[k][c], wide);
            }
        }
    }
    let full = |v: i32| -> i32 {
        if !signed {
            return if wide >= 15 || v == 0 {
                v
            } else if v == (1 << wide) - 1 {
                0xffff
            } else {
                ((v << 16) + 0x8000) >> wide
            };
        }
        if wide >= 16 || v == 0 {
            return v;
        }
        let a = if v.abs() >= (1 << (wide - 1)) - 1 { 0x7fff } else { ((v.abs() << 15) + 0x4000) >> (wide - 1) };
        if v < 0 { -a } else { a }
    };
    let bits = if two { 3 } else { 4 };
    for (p, q) in out.iter_mut().enumerate() {
        let g = if two { 2 * (TWO[shape] >> p & 1) as usize } else { 0 };
        let w = WAY[bits as usize][s.take(bits - (p == 0 || (two && p == SHORT2[shape] as usize)) as u32) as usize] as i32;
        for c in 0..3 {
            let v = (full(e[g][c]) * (64 - w) + full(e[g + 1][c]) * w + 32) >> 6;
            q[c] = if !signed {
                (v * 31 >> 6) as u16
            } else if v < 0 {
                ((-v * 31) >> 5) as u16 | 0x8000
            } else {
                (v * 31 >> 5) as u16
            };
        }
    }
}

/* --------------------------------------------------------------------------------------------------------------------------- ETC */

fn etc(b: &[u8], out: &mut [[u8; 4]; 144], clear: bool) {
    const STEPS: [[i32; 2]; 8] = [[2, 8], [5, 17], [9, 29], [13, 42], [18, 60], [24, 80], [33, 106], [47, 183]];
    const FAR: [i32; 8] = [3, 6, 11, 16, 23, 32, 41, 64];
    let v: [i32; 8] = std::array::from_fn(|i| b[i] as i32);
    let (high, low) = (v[4] << 8 | v[5], v[6] << 8 | v[7]);
    // pixels are counted downwards
    let number = |x: usize, y: usize| ((high >> (4 * x + y) & 1) << 1 | (low >> (4 * x + y) & 1)) as usize;
    let (single, solid) = (v[3] & 2 == 0 && !clear, !clear || v[3] & 2 != 0);
    let byte = |c: [i32; 3], d: i32| [(c[0] + d).clamp(0, 255) as u8, (c[1] + d).clamp(0, 255) as u8, (c[2] + d).clamp(0, 255) as u8, 255];
    let base: [i32; 3] = std::array::from_fn(|c| v[c] >> 3);
    let next: [i32; 3] = std::array::from_fn(|c| base[c] + ((v[c] & 7) << 29 >> 29));
    let beyond = |c: usize| !single && !(0..32).contains(&next[c]);
    if beyond(0) || beyond(1) {
        // four colours for the whole block
        let of = |c: [i32; 3]| c.map(|q| 17 * q);
        let all = if beyond(0) {
            let (s, t, d) =
                (of([(v[0] >> 3 & 3) << 2 | v[0] & 3, v[1] >> 4, v[1] & 15]), of([v[2] >> 4, v[2] & 15, v[3] >> 4]), FAR[((v[3] >> 2 & 3) << 1 | v[3] & 1) as usize]);
            [byte(s, 0), byte(t, d), byte(t, 0), byte(t, -d)]
        } else {
            let s = [v[0] >> 3 & 15, (v[0] & 7) << 1 | v[1] >> 4 & 1, v[1] & 8 | (v[1] & 3) << 1 | v[2] >> 7];
            let t = [v[2] >> 3 & 15, (v[2] & 7) << 1 | v[3] >> 7, v[3] >> 3 & 15];
            let d = FAR[(v[3] & 4 | (v[3] & 1) << 1 | (s >= t) as i32) as usize];
            [byte(of(s), d), byte(of(s), -d), byte(of(t), d), byte(of(t), -d)]
        };
        for p in 0..16 {
            let n = number(p % 4, p / 4);
            out[p] = if n == 2 && !solid { [0; 4] } else { all[n] };
        }
    } else if beyond(2) {
        // a slope
        let six = |q: i32| q << 2 | q >> 4;
        let seven = |q: i32| q << 1 | q >> 6;
        let o = [six(v[0] >> 1 & 63), seven((v[0] & 1) << 6 | v[1] >> 1 & 63), six((v[1] & 1) << 5 | v[2] & 0x18 | (v[2] & 3) << 1 | v[3] >> 7)];
        let h = [six((v[3] & 0x7c) >> 1 | v[3] & 1), seven(v[4] >> 1), six((v[4] & 1) << 5 | v[5] >> 3)];
        let d = [six((v[5] & 7) << 3 | v[6] >> 5), seven((v[6] & 31) << 2 | v[7] >> 6), six(v[7] & 63)];
        for p in 0..16 {
            let (x, y) = (p as i32 % 4, p as i32 / 4);
            out[p] = byte(std::array::from_fn(|c| (x * (h[c] - o[c]) + y * (d[c] - o[c]) + 4 * o[c] + 2) >> 2), 0);
        }
    } else {
        let five = |q: i32| q << 3 | q >> 2;
        let ends: [[i32; 3]; 2] =
            if single { [std::array::from_fn(|c| 17 * (v[c] >> 4)), std::array::from_fn(|c| 17 * (v[c] & 15))] } else { [base.map(five), next.map(five)] };
        for p in 0..16 {
            let (x, y) = (p % 4, p / 4);
            let half = (if v[3] & 1 == 0 { x } else { y }) / 2;
            let (s, n) = (STEPS[(if half == 0 { v[3] >> 5 } else { v[3] >> 2 & 7 }) as usize], number(x, y));
            out[p] = if n == 2 && !solid { [0; 4] } else { byte(ends[half], if n == 0 && !solid { 0 } else { if n > 1 { -s[n & 1] } else { s[n & 1] } }) };
        }
    }
}
fn eac(b: &[u8], of: impl Fn(u8, i32, i32) -> i32) -> [i32; 16] {
    const STEPS: [[i32; 8]; 16] = [
        [-3, -6, -9, -15, 2, 5, 8, 14],
        [-3, -7, -10, -13, 2, 6, 9, 12],
        [-2, -5, -8, -13, 1, 4, 7, 12],
        [-2, -4, -6, -13, 1, 3, 5, 12],
        [-3, -6, -8, -12, 2, 5, 7, 11],
        [-3, -7, -9, -11, 2, 6, 8, 10],
        [-4, -7, -8, -11, 3, 6, 7, 10],
        [-3, -5, -8, -11, 2, 4, 7, 10],
        [-2, -6, -8, -10, 1, 5, 7, 9],
        [-2, -5, -8, -10, 1, 4, 7, 9],
        [-2, -4, -8, -10, 1, 3, 7, 9],
        [-2, -5, -7, -10, 1, 4, 6, 9],
        [-3, -4, -7, -10, 2, 3, 6, 9],
        [-1, -2, -3, -10, 0, 1, 2, 9],
        [-4, -6, -8, -9, 3, 5, 7, 8],
        [-3, -5, -7, -9, 2, 4, 6, 8],
    ];
    let bits = u64::from_be_bytes(b[..8].try_into().unwrap());
    std::array::from_fn(|p| {
        let i = p % 4 * 4 + p / 4;
        of(b[0], (b[1] >> 4) as i32, STEPS[(b[1] & 15) as usize][(bits >> (45 - 3 * i) & 7) as usize])
    })
}

/* -------------------------------------------------------------------------------------------------------------------------- ASTC */

/// Kinds of numbers: bits, and whether a trit (3) or a quint (5) goes before them. They hold 2, 3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 32, 40, 48, 64,
/// 80, 96, 128, 160, 192 and 256 values.
const NUMBERS: [(u32, u32); 21] = [
    (1, 1),
    (0, 3),
    (2, 1),
    (0, 5),
    (1, 3),
    (3, 1),
    (1, 5),
    (2, 3),
    (4, 1),
    (2, 5),
    (3, 3),
    (5, 1),
    (3, 5),
    (4, 3),
    (6, 1),
    (4, 5),
    (5, 3),
    (7, 1),
    (5, 5),
    (6, 3),
    (8, 1),
];
fn length(n: u32, (bits, more): (u32, u32)) -> u32 {
    n * bits
        + if more == 3 {
            (8 * n).div_ceil(5)
        } else if more == 5 {
            (7 * n).div_ceil(3)
        } else {
            0
        }
}
/// `n` numbers, one after the other: [bits, trit or quint].
fn numbers(mut s: Bits, n: usize, (bits, more): (u32, u32), out: &mut [[u32; 2]]) {
    if more == 1 {
        return out.iter_mut().take(n).for_each(|q| *q = [s.take(bits), 0]);
    }
    let (each, parts): (usize, &[u32]) = if more == 3 { (5, &[2, 2, 1, 2, 1]) } else { (3, &[3, 2, 2]) };
    for group in out[..n].chunks_mut(each) {
        let (mut t, mut at) = (0, 0);
        for (q, k) in group.iter_mut().zip(parts) {
            q[0] = s.take(bits);
            t |= s.take(*k) << at;
            at += k;
        }
        let v = if more == 3 {
            let (c, t3, t4) = if t >> 2 & 7 == 7 {
                ((t >> 5 & 7) << 2 | t & 3, 2, 2)
            } else if t >> 5 & 3 == 3 {
                (t & 31, t >> 7 & 1, 2)
            } else {
                (t & 31, t >> 5 & 3, t >> 7 & 1)
            };
            let (t0, t1, t2) = if c & 3 == 3 {
                ((c >> 3 & 1) << 1 | (c >> 2 & 1 & !(c >> 3) & 1), c >> 4 & 1, 2)
            } else if c >> 2 & 3 == 3 {
                (c & 3, 2, 2)
            } else {
                ((c >> 1 & 1) << 1 | (c & 1 & !(c >> 1) & 1), c >> 2 & 3, c >> 4 & 1)
            };
            [t0, t1, t2, t3, t4]
        } else if t >> 1 & 3 == 3 && t >> 5 & 3 == 0 {
            let q = t & 1;
            [4, 4, q << 2 | (t >> 4 & 1 & (1 - q)) << 1 | (t >> 3 & 1 & (1 - q)), 0, 0]
        } else {
            let (q2, c) = if t >> 1 & 3 == 3 { (4, (t >> 3 & 3) << 3 | (!(t >> 5) & 3) << 1 | t & 1) } else { (t >> 5 & 3, t & 31) };
            if c & 7 == 5 { [c >> 3 & 3, 4, q2, 0, 0] } else { [c & 7, c >> 3 & 3, q2, 0, 0] }
        };
        group.iter_mut().zip(v).for_each(|(q, v)| q[1] = v);
    }
}
/// A number of a colour as 0 to 255.
fn color([m, d]: [u32; 2], (bits, more): (u32, u32)) -> i32 {
    if more == 1 {
        let mut v = m << (8 - bits);
        let mut k = bits;
        while k < 8 {
            v |= v >> k;
            k *= 2;
        }
        return v as i32;
    }
    let (a, q) = (if m & 1 > 0 { 0x1ff } else { 0 }, m >> 1);
    let b = |i: u32| q >> i & 1;
    let (step, more) = match (more, bits) {
        (3, 1) => (204, 0),
        (3, 2) => (93, b(0) * 0b100010110),
        (3, 3) => (44, q * 0b10000101),
        (3, 4) => (22, q * 0b1000001),
        (3, 5) => (11, q << 5 | q >> 2),
        (3, _) => (5, q << 4 | q >> 4),
        (_, 1) => (113, 0),
        (_, 2) => (54, b(0) * 0b100001100),
        (_, 3) => (26, q << 7 | q << 1 | q >> 1),
        (_, 4) => (13, q << 6 | q >> 1),
        (_, _) => (6, q << 5 | q >> 3),
    };
    let t = (d * step + more) ^ a;
    (a & 0x80 | t >> 2) as i32
}
/// A number of a pixel as 0 to 64.
fn weight([m, d]: [u32; 2], (bits, more): (u32, u32)) -> u32 {
    let v = match (more, bits) {
        (1, _) => {
            let mut v = m << (6 - bits);
            let mut k = bits;
            while k < 6 {
                v |= v >> k;
                k *= 2;
            }
            v
        }
        (3, 0) => [0, 32, 63][d as usize],
        (5, 0) => [0, 16, 32, 47, 63][d as usize],
        _ => {
            let (a, q) = (if m & 1 > 0 { 0x7f } else { 0 }, m >> 1);
            let (step, b) = match (more, bits) {
                (3, 1) => (50, 0),
                (3, 2) => (23, q * 0b1000101),
                (3, _) => (11, q << 5 | q),
                (_, 1) => (28, 0),
                (_, _) => (13, q * 0b1000010),
            };
            a & 0x20 | ((d * step + b) ^ a) >> 2
        }
    };
    v + (v > 32) as u32
}
/// Which of `n` groups a pixel belongs to.
fn group(seed: u32, x: u32, y: u32, n: u32, small: bool) -> usize {
    let (x, y) = if small { (2 * x, 2 * y) } else { (x, y) };
    let seed = seed + (n - 1) * 1024;
    let mut p = seed;
    p ^= p >> 15;
    p = p.wrapping_sub(p << 17);
    p = p.wrapping_add(p << 7);
    p = p.wrapping_add(p << 4);
    p ^= p >> 5;
    p = p.wrapping_add(p << 16);
    p ^= p >> 7;
    p ^= p >> 3;
    p ^= p << 6;
    p ^= p >> 17;
    let (four, last) = (if seed & 2 > 0 { 4 } else { 5 }, if n == 3 { 6 } else { 5 });
    let (s, t) = if seed & 1 > 0 { (four, last) } else { (last, four) };
    let of = |at: u32, by: u32| {
        let v = p >> at & 15;
        v * v >> by
    };
    let all = [
        of(0, s) * x + of(4, t) * y + (p >> 14),
        of(8, s) * x + of(12, t) * y + (p >> 10),
        of(16, s) * x + of(20, t) * y + (p >> 6),
        of(24, s) * x + of(28, t) * y + (p >> 2),
    ];
    let (a, b, c, d) = (all[0] & 63, all[1] & 63, if n < 3 { 0 } else { all[2] & 63 }, if n < 4 { 0 } else { all[3] & 63 });
    if a >= b && a >= c && a >= d {
        0
    } else if b >= c && b >= d {
        1
    } else if c >= d {
        2
    } else {
        3
    }
}
/// The two colours that a group's numbers stand for, or None for the kinds with a high range.
fn ends(mode: u32, v: &[i32]) -> Option<[[i32; 4]; 2]> {
    let shift = |a: i32, b: i32| {
        let d = a >> 1 & 63;
        (if d & 32 > 0 { d - 64 } else { d }, b >> 1 | a & 128)
    };
    let blue = |c: [i32; 4]| [(c[0] + c[2]) >> 1, (c[1] + c[2]) >> 1, c[2], c[3]];
    let fit = |c: [i32; 4]| c.map(|q| q.clamp(0, 255));
    Some(match mode {
        0 => [[v[0], v[0], v[0], 255], [v[1], v[1], v[1], 255]],
        1 => {
            let l = v[0] >> 2 | v[1] & 0xc0;
            let m = (l + (v[1] & 63)).min(255);
            [[l, l, l, 255], [m, m, m, 255]]
        }
        4 => [[v[0], v[0], v[0], v[2]], [v[1], v[1], v[1], v[3]]],
        5 => {
            let ((d, l), (e, a)) = (shift(v[1], v[0]), shift(v[3], v[2]));
            [[l, l, l, a], fit([l + d, l + d, l + d, a + e])]
        }
        6 | 10 => {
            let (a, b) = if mode == 6 { (255, 255) } else { (v[4], v[5]) };
            [[v[0] * v[3] >> 8, v[1] * v[3] >> 8, v[2] * v[3] >> 8, a], [v[0], v[1], v[2], b]]
        }
        8 | 12 => {
            let (a, b) = if mode == 8 { (255, 255) } else { (v[6], v[7]) };
            let (s, t) = ([v[0], v[2], v[4], a], [v[1], v[3], v[5], b]);
            if t[0] + t[1] + t[2] >= s[0] + s[1] + s[2] { [s, t] } else { [blue(t), blue(s)] }
        }
        9 | 13 => {
            let q: [(i32, i32); 4] = std::array::from_fn(|i| if i == 3 && mode == 9 { (0, 255) } else { shift(v[2 * i + 1], v[2 * i]) });
            let (s, t) = (q.map(|q| q.1), q.map(|q| q.0 + q.1));
            if q[0].0 + q[1].0 + q[2].0 >= 0 { [fit(s), fit(t)] } else { [fit(blue(t)), fit(blue(s))] }
        }
        _ => return None,
    })
}
fn astc(b: u128, bw: usize, bh: usize, out: &mut [[u8; 4]; 144], srgb: bool) {
    // what makes no sense is drawn in a colour that nobody misses
    if read(b, bw, bh, out, srgb).is_none() {
        out.iter_mut().for_each(|p| *p = [255, 0, 255, 255]);
    }
}
fn read(b: u128, bw: usize, bh: usize, out: &mut [[u8; 4]; 144], srgb: bool) -> Option<()> {
    let at = |from: u32, n: u32| (b >> from & ((1u128 << n) - 1)) as u32;
    let n = bw * bh;
    if at(0, 9) == 0x1fc {
        let (s0, s1, t0, t1) = (at(12, 13), at(25, 13), at(38, 13), at(51, 13));
        if at(9, 1) == 1 || at(10, 2) != 3 || ([s0, s1, t0, t1] != [8191; 4] && (s0 >= s1 || t0 >= t1)) {
            return None;
        }
        let c: [u8; 4] = std::array::from_fn(|i| {
            let v = at(64 + 16 * i as u32, 16);
            if srgb { (v >> 8) as u8 } else { byte(v) }
        });
        out[..n].iter_mut().for_each(|p| *p = c);
        return Some(());
    }
    // the grid of weights
    let (a, r0) = (at(5, 2) as usize, at(4, 1));
    let (w, h, r, two, fine) = if at(0, 2) != 0 {
        let q = at(7, 2) as usize;
        let (w, h) = match at(2, 2) {
            0 => (q + 4, a + 2),
            1 => (q + 8, a + 2),
            2 => (a + 2, q + 8),
            _ if q < 2 => (a + 2, q + 6),
            _ => (q, a + 2),
        };
        (w, h, r0 | at(0, 2) << 1, at(10, 1) == 1, at(9, 1))
    } else {
        let r = r0 | at(2, 2) << 1;
        match at(7, 2) {
            _ if at(2, 2) == 0 => return None,
            0 => (12, a + 2, r, at(10, 1) == 1, at(9, 1)),
            1 => (a + 2, 12, r, at(10, 1) == 1, at(9, 1)),
            2 => (a + 6, at(9, 2) as usize + 6, r, false, 0),
            _ if a == 0 => (6, 10, r, at(10, 1) == 1, at(9, 1)),
            _ if a == 1 => (10, 6, r, at(10, 1) == 1, at(9, 1)),
            _ => return None,
        }
    };
    if r < 2 || w > bw || h > bh {
        return None;
    }
    let (planes, by) = (1 + two as usize, NUMBERS[(r - 2 + 6 * fine) as usize]);
    let many = w * h * planes;
    let used = length(many as u32, by);
    let groups = at(11, 2) + 1;
    if many > 64 || !(24..=96).contains(&used) || (two && groups == 4) {
        return None;
    }
    let mut raw = [[0u32; 2]; 64];
    numbers(Bits(b.reverse_bits()), many, by, &mut raw);
    // the ends of the colours; what they need besides lies right below the weights
    let mut top = 128 - used;
    let mut modes = [at(13, 4); 4];
    let mut from = 17;
    if groups > 1 {
        from = 29;
        let m = at(23, 6);
        if m & 3 == 0 {
            modes = [m >> 2; 4];
        } else {
            let extra = 3 * groups - 4;
            top -= extra;
            let m = m | at(top, extra) << 6;
            modes = std::array::from_fn(|i| if (i as u32) < groups { ((m & 3) - 1 + (m >> (2 + i) & 1)) * 4 + (m >> (2 + groups + 2 * i as u32) & 3) } else { 0 });
        }
    }
    let side = if two {
        top -= 2;
        at(top, 2) as usize
    } else {
        9
    };
    let count: u32 = modes[..groups as usize].iter().map(|m| 2 * (m / 4 + 1)).sum();
    if count > 18 || top < from {
        return None;
    }
    let kind = (4..21).rev().map(|i| NUMBERS[i]).find(|k| length(count, *k) <= top - from)?;
    let mut parts = [[0u32; 2]; 18];
    numbers(Bits(b >> from & ((1u128 << length(count, kind)) - 1)), count as usize, kind, &mut parts);
    let mut all = [None; 4];
    let mut k = 0;
    for g in 0..groups as usize {
        let n = 2 * (modes[g] as usize / 4 + 1);
        let own: [i32; 8] = std::array::from_fn(|i| if i < n { color(parts[k + i], kind) } else { 0 });
        all[g] = ends(modes[g], &own);
        k += n;
    }
    let own: [u32; 64] = std::array::from_fn(|i| if i < many { weight(raw[i], by) } else { 0 });
    let (ds, dt) = ((1024 + bw / 2) / (bw - 1), (1024 + bh / 2) / (bh - 1));
    for y in 0..bh {
        for x in 0..bw {
            let (gs, gt) = ((ds * x * (w - 1) + 32) >> 6, (dt * y * (h - 1) + 32) >> 6);
            let (js, fs, jt, ft) = (gs >> 4, (gs & 15) as u32, gt >> 4, (gt & 15) as u32);
            let w11 = (fs * ft + 8) >> 4;
            let (w10, w01, w00) = (ft - w11, fs - w11, 16 + w11 - fs - ft);
            let of = |plane: usize| {
                let p = |i: usize, j: usize| if i < w && j < h { own[(j * w + i) * planes + plane] } else { 0 };
                (p(js, jt) * w00 + p(js + 1, jt) * w01 + p(js, jt + 1) * w10 + p(js + 1, jt + 1) * w11 + 8) >> 4
            };
            let (one, other) = (of(0), if two { of(1) } else { 0 });
            let g = if groups > 1 { group(at(13, 10), x as u32, y as u32, groups, n < 31) } else { 0 };
            let Some(pair) = all[g] else {
                out[y * bw + x] = [255, 0, 255, 255];
                continue;
            };
            out[y * bw + x] = std::array::from_fn(|c| {
                let (e, f, w) = (pair[0][c] as u32, pair[1][c] as u32, if c == side { other } else { one });
                let full = |v: u32| v << 8 | if srgb { 0x80 } else { v };
                let v = (full(e) * (64 - w) + full(f) * w + 32) >> 6;
                if srgb { (v >> 8) as u8 } else { byte(v) }
            });
        }
    }
    Some(())
}
/// Sixteen bits as eight.
fn byte(v: u32) -> u8 {
    ((v * 255 + 32767) / 65535) as u8
}
