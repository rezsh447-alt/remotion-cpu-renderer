//! What shaders are made of: eight numbers at a time, functions on them, and pictures to read from. The shaders that core/glsl.mjs writes
//! and the drawing in gl.rs are both built on this. Whole numbers and yes/no (all bits set or none) are kept in the same eight places.
#![allow(clippy::missing_safety_doc, clippy::excessive_precision, clippy::many_single_char_names, clippy::too_many_arguments, unused_unsafe)]

pub const LANES: usize = 8;

/* ------------------------------------------------------------------------------------------------------------------ eight at a time */

#[cfg(all(target_arch = "x86_64", target_feature = "avx2", target_feature = "fma", not(plain)))]
mod eight {
    use core::arch::x86_64::*;
    #[derive(Clone, Copy)]
    #[repr(transparent)]
    pub struct F(pub __m256);
    macro_rules! ops { ($($name:ident($($a:ident),*) = $e:expr;)*) => { $(#[inline(always)] pub fn $name($($a: F),*) -> F { unsafe { F($e) } })* } }
    macro_rules! ints { ($($name:ident($($a:ident),*) = $e:expr;)*) => { $(#[inline(always)] pub fn $name($($a: F),*) -> F { unsafe { $(let $a = _mm256_castps_si256($a.0);)* F(_mm256_castsi256_ps($e)) } })* } }
    ops! {
        add(a, b) = _mm256_add_ps(a.0, b.0); sub(a, b) = _mm256_sub_ps(a.0, b.0); mul(a, b) = _mm256_mul_ps(a.0, b.0); div(a, b) = _mm256_div_ps(a.0, b.0);
        fma(a, b, c) = _mm256_fmadd_ps(a.0, b.0, c.0); fms(a, b, c) = _mm256_fmsub_ps(a.0, b.0, c.0); fnma(a, b, c) = _mm256_fnmadd_ps(a.0, b.0, c.0);
        min(a, b) = _mm256_min_ps(a.0, b.0); max(a, b) = _mm256_max_ps(a.0, b.0); sqrt(a) = _mm256_sqrt_ps(a.0);
        floor(a) = _mm256_floor_ps(a.0); ceil(a) = _mm256_ceil_ps(a.0); trunc(a) = _mm256_round_ps::<0x0b>(a.0); round(a) = _mm256_round_ps::<0x08>(a.0);
        and(a, b) = _mm256_and_ps(a.0, b.0); or(a, b) = _mm256_or_ps(a.0, b.0); xor(a, b) = _mm256_xor_ps(a.0, b.0); andn(a, b) = _mm256_andnot_ps(a.0, b.0);
        lt(a, b) = _mm256_cmp_ps::<_CMP_LT_OQ>(a.0, b.0); le(a, b) = _mm256_cmp_ps::<_CMP_LE_OQ>(a.0, b.0); eq(a, b) = _mm256_cmp_ps::<_CMP_EQ_OQ>(a.0, b.0); ne(a, b) = _mm256_cmp_ps::<_CMP_NEQ_UQ>(a.0, b.0);
        sel(m, a, b) = _mm256_blendv_ps(b.0, a.0, m.0);
        itof(a) = _mm256_cvtepi32_ps(_mm256_castps_si256(a.0)); ftoi(a) = _mm256_castsi256_ps(_mm256_cvttps_epi32(a.0));
        q0(a) = _mm256_permute_ps::<0x00>(a.0); q1(a) = _mm256_permute_ps::<0x55>(a.0); q2(a) = _mm256_permute_ps::<0xaa>(a.0);
        ddx(a) = _mm256_sub_ps(_mm256_permute_ps::<0xf5>(a.0), _mm256_permute_ps::<0xa0>(a.0)); ddy(a) = _mm256_sub_ps(_mm256_permute_ps::<0xee>(a.0), _mm256_permute_ps::<0x44>(a.0));
    }
    ints! {
        iadd(a, b) = _mm256_add_epi32(a, b); isub(a, b) = _mm256_sub_epi32(a, b); imul(a, b) = _mm256_mullo_epi32(a, b); imin(a, b) = _mm256_min_epi32(a, b); imax(a, b) = _mm256_max_epi32(a, b);
        umin(a, b) = _mm256_min_epu32(a, b); umax(a, b) = _mm256_max_epu32(a, b); ieq(a, b) = _mm256_cmpeq_epi32(a, b); ilt(a, b) = _mm256_cmpgt_epi32(b, a);
        shl(a, b) = _mm256_sllv_epi32(a, b); shr(a, b) = _mm256_srav_epi32(a, b); ushr(a, b) = _mm256_srlv_epi32(a, b);
    }
    #[inline(always)] pub fn k(a: f32) -> F { unsafe { F(_mm256_set1_ps(a)) } }
    #[inline(always)] pub fn ki(a: i32) -> F { unsafe { F(_mm256_castsi256_ps(_mm256_set1_epi32(a))) } }
    /// one bit for each of the eight
    #[inline(always)] pub fn bits(m: F) -> u32 { unsafe { _mm256_movemask_ps(m.0) as u32 } }
    #[inline(always)] pub fn of(a: [f32; 8]) -> F { unsafe { F(_mm256_loadu_ps(a.as_ptr())) } }
    #[inline(always)] pub fn arr(a: F) -> [f32; 8] { unsafe { core::mem::transmute(a) } }
    #[inline(always)] pub unsafe fn load(p: *const f32) -> F { unsafe { F(_mm256_loadu_ps(p)) } }
    #[inline(always)] pub unsafe fn store(p: *mut f32, a: F) { unsafe { _mm256_storeu_ps(p, a.0) } }
    /// four for the first half, four for the second
    #[inline(always)] pub fn two(a: f32, b: f32) -> F { unsafe { F(_mm256_insertf128_ps::<1>(_mm256_set1_ps(a), _mm_set1_ps(b))) } }
    #[inline(always)] pub unsafe fn load2(a: *const f32, b: *const f32) -> F { unsafe { F(_mm256_insertf128_ps::<1>(_mm256_castps128_ps256(_mm_loadu_ps(a)), _mm_loadu_ps(b))) } }
    #[inline(always)] pub unsafe fn store2(a: *mut f32, b: *mut f32, v: F) { unsafe { _mm_storeu_ps(a, _mm256_castps256_ps128(v.0)); _mm_storeu_ps(b, _mm256_extractf128_ps::<1>(v.0)) } }
    /// the words at `at` (counted in words)
    #[inline(always)] pub unsafe fn gather(p: *const u8, at: F) -> F { unsafe { F(_mm256_i32gather_ps::<4>(p as *const f32, _mm256_castps_si256(at.0))) } }
    /// the words at `at` (counted in pairs of words)
    #[inline(always)] pub unsafe fn gather8(p: *const u8, at: F) -> F { unsafe { F(_mm256_i32gather_ps::<8>(p as *const f32, _mm256_castps_si256(at.0))) } }
    macro_rules! by { ($($name:ident = $f:ident;)*) => { $(#[inline(always)] pub fn $name<const N: i32>(a: F) -> F { unsafe { F(_mm256_castsi256_ps($f::<N>(_mm256_castps_si256(a.0)))) } })* } }
    by! { shli = _mm256_slli_epi32; ushri = _mm256_srli_epi32; shri = _mm256_srai_epi32; }
}

#[cfg(not(all(target_arch = "x86_64", target_feature = "avx2", target_feature = "fma", not(plain))))]
mod eight {
    use core::array::from_fn;
    #[derive(Clone, Copy)]
    #[repr(C, align(32))]
    pub struct F(pub [f32; 8]);
    const fn yes(b: bool) -> f32 { f32::from_bits(if b { !0 } else { 0 }) }
    macro_rules! ops { ($($name:ident($($a:ident),*) = $e:expr;)*) => { $(#[inline(always)] pub fn $name($($a: F),*) -> F { F(from_fn(|n| { $(let $a = $a.0[n];)* $e })) })* } }
    macro_rules! ints { ($($name:ident($($a:ident),*) = $e:expr;)*) => { $(#[inline(always)] pub fn $name($($a: F),*) -> F { F(from_fn(|n| { $(let $a = $a.0[n].to_bits() as i32;)* f32::from_bits($e as u32) })) })* } }
    ops! {
        add(a, b) = a + b; sub(a, b) = a - b; mul(a, b) = a * b; div(a, b) = a / b; fma(a, b, c) = a * b + c; fms(a, b, c) = a * b - c; fnma(a, b, c) = c - a * b;
        min(a, b) = if a < b { a } else { b }; max(a, b) = if a > b { a } else { b }; sqrt(a) = a.sqrt(); floor(a) = a.floor(); ceil(a) = a.ceil(); trunc(a) = a.trunc(); round(a) = a.round_ties_even();
        lt(a, b) = yes(a < b); le(a, b) = yes(a <= b); eq(a, b) = yes(a == b); ne(a, b) = yes(a != b); itof(a) = a.to_bits() as i32 as f32;
        ftoi(a) = f32::from_bits(if (-2147483648.0..2147483648.0).contains(&a) { a as i32 as u32 } else { 0x8000_0000 });
    }
    ints! {
        and(a, b) = a & b; or(a, b) = a | b; xor(a, b) = a ^ b; andn(a, b) = !a & b; sel(m, a, b) = if m < 0 { a } else { b };
        iadd(a, b) = a.wrapping_add(b); isub(a, b) = a.wrapping_sub(b); imul(a, b) = a.wrapping_mul(b); imin(a, b) = a.min(b); imax(a, b) = a.max(b);
        umin(a, b) = (a as u32).min(b as u32); umax(a, b) = (a as u32).max(b as u32); ieq(a, b) = if a == b { !0 } else { 0i32 }; ilt(a, b) = if a < b { !0 } else { 0i32 };
        shl(a, b) = (a as u32).wrapping_shl(b as u32); shr(a, b) = a.wrapping_shr(b as u32); ushr(a, b) = (a as u32).wrapping_shr(b as u32);
    }
    #[inline(always)] pub fn k(a: f32) -> F { F([a; 8]) }
    #[inline(always)] pub fn ki(a: i32) -> F { F([f32::from_bits(a as u32); 8]) }
    #[inline(always)] pub fn bits(m: F) -> u32 { m.0.iter().enumerate().fold(0, |s, (n, a)| s | (a.to_bits() >> 31) << n) }
    #[inline(always)] pub fn of(a: [f32; 8]) -> F { F(a) }
    #[inline(always)] pub fn arr(a: F) -> [f32; 8] { a.0 }
    #[inline(always)] pub unsafe fn load(p: *const f32) -> F { F(from_fn(|n| unsafe { p.add(n).read_unaligned() })) }
    #[inline(always)] pub unsafe fn store(p: *mut f32, a: F) { for n in 0..8 { unsafe { p.add(n).write_unaligned(a.0[n]) } } }
    #[inline(always)] pub fn two(a: f32, b: f32) -> F { F([a, a, a, a, b, b, b, b]) }
    #[inline(always)] pub unsafe fn load2(a: *const f32, b: *const f32) -> F { F(from_fn(|n| unsafe { if n < 4 { a.add(n).read_unaligned() } else { b.add(n - 4).read_unaligned() } })) }
    #[inline(always)] pub unsafe fn store2(a: *mut f32, b: *mut f32, v: F) { for n in 0..4 { unsafe { a.add(n).write_unaligned(v.0[n]); b.add(n).write_unaligned(v.0[n + 4]) } } }
    #[inline(always)] pub unsafe fn gather(p: *const u8, at: F) -> F { F(from_fn(|n| unsafe { (p as *const f32).offset(at.0[n].to_bits() as i32 as isize).read_unaligned() })) }
    #[inline(always)] pub unsafe fn gather8(p: *const u8, at: F) -> F { F(from_fn(|n| unsafe { (p as *const f32).offset(2 * at.0[n].to_bits() as i32 as isize).read_unaligned() })) }
    #[inline(always)] pub fn q0(a: F) -> F { F(from_fn(|n| a.0[n & 4])) }
    #[inline(always)] pub fn q1(a: F) -> F { F(from_fn(|n| a.0[n & 4 | 1])) }
    #[inline(always)] pub fn q2(a: F) -> F { F(from_fn(|n| a.0[n & 4 | 2])) }
    #[inline(always)] pub fn ddx(a: F) -> F { F(from_fn(|n| a.0[n | 1] - a.0[n & 6])) }
    #[inline(always)] pub fn ddy(a: F) -> F { F(from_fn(|n| a.0[n | 2] - a.0[n & 5])) }
    #[inline(always)] pub fn shli<const N: i32>(a: F) -> F { F(from_fn(|n| f32::from_bits(a.0[n].to_bits() << N))) }
    #[inline(always)] pub fn ushri<const N: i32>(a: F) -> F { F(from_fn(|n| f32::from_bits(a.0[n].to_bits() >> N))) }
    #[inline(always)] pub fn shri<const N: i32>(a: F) -> F { F(from_fn(|n| f32::from_bits((a.0[n].to_bits() as i32 >> N) as u32))) }
}
pub use eight::*;

#[inline(always)] pub fn zero() -> F { k(0.0) }
#[inline(always)] pub fn full() -> F { ki(-1) }
#[inline(always)] pub fn gt(a: F, b: F) -> F { lt(b, a) }
#[inline(always)] pub fn ge(a: F, b: F) -> F { le(b, a) }
#[inline(always)] pub fn any(m: F) -> bool { bits(m) != 0 }
#[inline(always)] pub fn not(a: F) -> F { xor(a, full()) }
#[inline(always)] pub fn neg(a: F) -> F { xor(a, k(-0.0)) }
#[inline(always)] pub fn abs(a: F) -> F { andn(k(-0.0), a) }
#[inline(always)] pub fn igt(a: F, b: F) -> F { ilt(b, a) }
#[inline(always)] pub fn ige(a: F, b: F) -> F { not(ilt(a, b)) }
#[inline(always)] pub fn ile(a: F, b: F) -> F { not(ilt(b, a)) }
#[inline(always)] pub fn ine(a: F, b: F) -> F { not(ieq(a, b)) }
#[inline(always)] pub fn ult(a: F, b: F) -> F { ilt(xor(a, k(-0.0)), xor(b, k(-0.0))) }
#[inline(always)] pub fn ugt(a: F, b: F) -> F { ult(b, a) }
#[inline(always)] pub fn uge(a: F, b: F) -> F { not(ult(a, b)) }
#[inline(always)] pub fn ule(a: F, b: F) -> F { not(ult(b, a)) }
#[inline(always)] pub fn ineg(a: F) -> F { isub(zero(), a) }
#[inline(always)] pub fn iabs(a: F) -> F { imax(a, ineg(a)) }
#[inline(always)] pub fn isign(a: F) -> F { isub(ilt(a, zero()), igt(a, zero())) }
#[inline(always)] pub fn sign(a: F) -> F { or(and(k(1.0), gt(a, zero())), and(k(-1.0), lt(a, zero()))) }
#[inline(always)] pub fn fract(a: F) -> F { sub(a, floor(a)) }
#[inline(always)] pub fn utof(a: F) -> F { fma(itof(ushri::<16>(a)), k(65536.0), itof(and(a, ki(0xffff)))) }
#[inline(always)] pub fn ftou(a: F) -> F { let big = ge(a, k(2147483648.0)); xor(ftoi(sub(a, and(big, k(2147483648.0)))), and(big, ki(i32::MIN))) }
#[inline(always)] pub fn clamp(a: F, lo: F, hi: F) -> F { min(max(a, lo), hi) }
#[inline(always)] pub fn rcp(a: F) -> F { div(k(1.0), a) }
#[inline(always)] pub fn rsqrt(a: F) -> F { div(k(1.0), sqrt(a)) }
fn each(a: F, b: F, f: impl Fn(i32, i32) -> i32) -> F { let (a, b) = (arr(a), arr(b)); of(core::array::from_fn(|n| f32::from_bits(f(a[n].to_bits() as i32, b[n].to_bits() as i32) as u32))) }
pub fn idiv(a: F, b: F) -> F { each(a, b, |a, b| if b == 0 { 0 } else { a.wrapping_div(b) }) }
pub fn imod(a: F, b: F) -> F { each(a, b, |a, b| if b == 0 { 0 } else { a.wrapping_rem(b) }) }
pub fn udiv(a: F, b: F) -> F { each(a, b, |a, b| (a as u32).checked_div(b as u32).unwrap_or(0) as i32) }
pub fn umod(a: F, b: F) -> F { each(a, b, |a, b| (a as u32).checked_rem(b as u32).unwrap_or(0) as i32) }

/* ----------------------------------------------------------------------------------------------------------------------- functions */

#[inline(always)] fn poly<const N: usize>(x: F, c: [f32; N]) -> F { let mut r = k(c[0]); for q in &c[1..] { r = fma(r, x, k(*q)); } r }
/// 2^i for whole numbers from -126 to 127
#[inline(always)] fn power(i: F) -> F { shli::<23>(iadd(ftoi(i), ki(127))) }
#[inline(always)] pub fn exp2(x: F) -> F {
    let small = lt(x, k(-126.0)); let x = clamp(x, k(-126.0), k(127.999)); let i = floor(x); let f = sub(x, i);
    andn(small, mul(power(i), poly(f, [2.1702255e-4, 1.2439688e-3, 9.6788410e-3, 5.5483342e-2, 2.4022984e-1, 6.9314698e-1, 1.0])))
}
#[inline(always)] pub fn exp(x: F) -> F {
    let small = lt(x, k(-87.3)); let x = clamp(x, k(-87.3), k(88.7)); let n = round(mul(x, k(core::f32::consts::LOG2_E))); let r = fnma(n, k(-2.12194440e-4), fnma(n, k(0.693359375), x));
    andn(small, mul(power(n), poly(r, [1.9875691500e-4, 1.3981999507e-3, 8.3334519073e-3, 4.1665795894e-2, 1.6666665459e-1, 5.0000001201e-1, 1.0, 1.0])))
}
/// the exponent, and the natural logarithm of what is left
#[inline(always)] fn log_(x: F) -> (F, F) {
    let e = isub(ushri::<23>(x), ki(127)); let m = or(and(x, ki(0x007f_ffff)), k(1.0)); let big = gt(m, k(core::f32::consts::SQRT_2));
    let (m, e) = (sel(big, mul(m, k(0.5)), m), add(itof(e), and(big, k(1.0)))); let z = sub(m, k(1.0)); let q = mul(z, z);
    let p = poly(z, [7.0376836292e-2, -1.1514610310e-1, 1.1676998740e-1, -1.2420140846e-1, 1.4249322787e-1, -1.6668057665e-1, 2.0000714765e-1, -2.4999993993e-1, 3.3333331174e-1]);
    (e, fma(mul(p, z), q, fma(k(-0.5), q, z)))
}
#[inline(always)] fn edge(x: F, r: F) -> F { sel(gt(x, zero()), sel(eq(x, k(f32::INFINITY)), x, r), sel(eq(x, zero()), k(f32::NEG_INFINITY), k(f32::NAN))) }
#[inline(always)] pub fn log2(x: F) -> F { let (e, l) = log_(x); edge(x, fma(l, k(core::f32::consts::LOG2_E), e)) }
#[inline(always)] pub fn log(x: F) -> F { let (e, l) = log_(x); edge(x, fma(e, k(core::f32::consts::LN_2), l)) }
#[inline(always)] pub fn pow(x: F, y: F) -> F { exp2(mul(y, log2(x))) }
/// sine and cosine of a + `turn` quarters
#[inline(always)] fn wave(a: F, turn: i32) -> F {
    let q = round(mul(a, k(core::f32::consts::FRAC_2_PI))); let r = fnma(q, k(1.2154201e-10), fnma(q, k(6.0771005e-11 + 7.5497894159e-8), fnma(q, k(1.5707962513), a))); let z = mul(r, r); let n = iadd(ftoi(q), ki(turn));
    let s = fma(mul(poly(z, [-1.9515295891e-4, 8.3321608736e-3, -1.6666654611e-1]), z), r, r); let c = fma(mul(z, z), poly(z, [2.443315711809948e-5, -1.388731625493765e-3, 4.166664568298827e-2]), fma(z, k(-0.5), k(1.0)));
    xor(sel(shli::<31>(n), c, s), and(shli::<30>(n), k(-0.0)))
}
#[inline(always)] pub fn sin(a: F) -> F { wave(a, 0) }
#[inline(always)] pub fn cos(a: F) -> F { wave(a, 1) }
#[inline(always)] pub fn tan(a: F) -> F { div(sin(a), cos(a)) }
/// for 0 <= x <= 1
#[inline(always)] fn arc(x: F) -> F {
    let far = gt(x, k(0.4142135624)); let t = sel(far, div(sub(x, k(1.0)), add(x, k(1.0))), x); let z = mul(t, t);
    let r = fma(mul(poly(z, [8.05374449538e-2, -1.38776856032e-1, 1.99777106478e-1, -3.33329491539e-1]), z), t, t); add(r, and(far, k(core::f32::consts::FRAC_PI_4)))
}
pub fn atan2(y: F, x: F) -> F {
    let (ax, ay) = (abs(x), abs(y)); let big = max(ax, ay); let r = and(gt(big, zero()), arc(div(min(ax, ay), big))); let r = sel(gt(ay, ax), sub(k(core::f32::consts::FRAC_PI_2), r), r);
    or(sel(lt(x, zero()), sub(k(core::f32::consts::PI), r), r), and(y, k(-0.0)))
}
pub fn atan(x: F) -> F { let a = abs(x); let far = gt(a, k(1.0)); let r = arc(sel(far, rcp(a), a)); or(sel(far, sub(k(core::f32::consts::FRAC_PI_2), r), r), and(x, k(-0.0))) }
#[inline(always)] fn asin_(a: F) -> (F, F) {
    let far = gt(a, k(0.5)); let z = sel(far, mul(k(0.5), sub(k(1.0), a)), mul(a, a)); let s = sel(far, sqrt(z), a);
    (far, fma(mul(poly(z, [4.2163199048e-2, 2.4181311049e-2, 4.5470025998e-2, 7.4953002686e-2, 1.6666752422e-1]), z), s, s))
}
pub fn asin(x: F) -> F { let (far, r) = asin_(abs(x)); or(sel(far, fnma(k(2.0), r, k(core::f32::consts::FRAC_PI_2)), r), and(x, k(-0.0))) }
pub fn acos(x: F) -> F { let (far, r) = asin_(abs(x)); let low = lt(x, zero()); let t = mul(k(2.0), r); sel(far, sel(low, sub(k(core::f32::consts::PI), t), t), sel(low, add(k(core::f32::consts::FRAC_PI_2), r), sub(k(core::f32::consts::FRAC_PI_2), r))) }
#[inline(always)] pub fn sinh(x: F) -> F { let e = exp(x); let far = mul(k(0.5), sub(e, rcp(e))); let z = mul(x, x); sel(lt(abs(x), k(0.5)), mul(x, poly(z, [1.984127e-4, 8.3333333e-3, 0.16666667, 1.0])), far) }
#[inline(always)] pub fn cosh(x: F) -> F { let e = exp(x); mul(k(0.5), add(e, rcp(e))) }
#[inline(always)] pub fn tanh(x: F) -> F { let x = clamp(x, k(-9.0), k(9.0)); div(sinh(x), cosh(x)) }
#[inline(always)] pub fn asinh(x: F) -> F { let a = abs(x); or(log(add(a, sqrt(fma(a, a, k(1.0))))), and(x, k(-0.0))) }
#[inline(always)] pub fn acosh(x: F) -> F { log(add(x, sqrt(fms(x, x, k(1.0))))) }
#[inline(always)] pub fn atanh(x: F) -> F { mul(k(0.5), log(div(add(k(1.0), x), sub(k(1.0), x)))) }
/// half precision, in the low 16 bits, to full
#[inline(always)] pub fn half(h: F) -> F { or(mul(shli::<13>(and(h, ki(0x7fff))), k(f32::from_bits(0x7780_0000))), shli::<16>(and(h, ki(0x8000)))) }
/// full precision to half, in the low 16 bits
#[inline(always)] pub fn unhalf(a: F) -> F {
    let s = and(ushri::<16>(a), ki(0x8000)); let a = min(abs(a), k(65536.0)); let small = lt(a, k(6.1035156e-5)); // below that the steps are even
    let n = isub(ushri::<13>(iadd(a, iadd(ki(0xfff), and(ushri::<13>(a), ki(1))))), ki(112 << 10));
    or(s, sel(small, ftoi(round(mul(a, k(16777216.0)))), n))
}
/// sRGB to light and back
#[inline(always)] pub fn light(c: F) -> F { sel(le(c, k(0.04045)), mul(c, k(1.0 / 12.92)), poly(c, [-0.0861528108, 0.319014706, -0.536389545, 0.769493729, 0.498682752, 0.034447836, 0.000873158407])) }
#[inline(always)] pub fn unlight(c: F) -> F { let c = clamp(c, zero(), k(1.0)); sel(le(c, k(0.0031308)), mul(c, k(12.92)), fms(k(1.055), pow(c, k(1.0 / 2.4)), k(0.055))) }

/* ------------------------------------------------------------------------------------------------------------------------ pictures */

/// How the texels are kept: four bytes, four bytes of sRGB, four halves, four full numbers, a single full number, four whole numbers.
pub const BYTES: i32 = 0;
pub const SRGB: i32 = 1;
pub const HALVES: i32 = 2;
pub const FULLS: i32 = 3;
pub const ONE: i32 = 4;
pub const WHOLE: i32 = 5;
pub const FLAT: i32 = 0;
pub const CUBE: i32 = 1;
pub const SOLID: i32 = 2;
pub const STACK: i32 = 3;

/// A picture as a shader sees it. All its levels lie behind each other, `off` tells where each begins (in texels); in a level the faces or
/// layers follow each other.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Tex {
    pub data: *const u8, pub kind: i32, pub dim: i32, pub w: i32, pub h: i32, pub d: i32, pub levels: i32,
    /// 0 again and again, 1 the edge goes on, 2 mirrored
    pub wrap: [i32; 3],
    /// 0 the nearest texel, 1 between texels; `mip`: 0 none, 1 the nearest level, 2 between two
    pub mag: i32, pub min: i32, pub mip: i32,
    /// 0, or how a depth is compared: 1 never, 2 <, 3 =, 4 <=, 5 >, 6 !=, 7 >=, 8 always
    pub cmp: i32,
    pub aniso: f32, pub lod: [f32; 2], pub off: [i32; 16], pub samples: i32,
    /** how many texels further everything is looked at */ pub shift: [i32; 3],
}
/// Memory that a shader reads and writes by itself: words, and how many of them.
#[repr(C)]
#[derive(Clone, Copy)]
pub struct Buf { pub p: *mut u32, pub n: u32 }
/// What a shader gets: its numbers, what comes in for the eight points, and its pictures.
#[repr(C)]
pub struct Env { pub u: *const f32, pub i: *const F, pub t: *const Tex, pub b: *const Buf }

pub type C4 = [F; 4];
#[inline(always)] pub unsafe fn un(e: &Env, n: usize) -> F { unsafe { k(*e.u.add(n)) } }
#[inline(always)] pub unsafe fn inn(e: &Env, n: usize) -> F { unsafe { *e.i.add(n) } }
#[inline(always)] pub unsafe fn tx(e: &Env, n: i32) -> &Tex { unsafe { &*e.t.offset(n as isize) } }

#[inline(always)]
unsafe fn texel<const K: i32>(t: &Tex, at: F) -> C4 {
    unsafe {
        match K {
            BYTES | SRGB => {
                let p = gather(t.data, at); let s = k(1.0 / 255.0); let f = |p: F| mul(itof(p), s); let b = ki(255);
                let c = [f(and(p, b)), f(and(ushri::<8>(p), b)), f(and(ushri::<16>(p), b)), f(ushri::<24>(p))];
                if K == SRGB { [light(c[0]), light(c[1]), light(c[2]), c[3]] } else { c }
            }
            HALVES => { let (a, b) = (gather8(t.data, at), gather8(t.data.add(4), at)); [half(a), half(ushri::<16>(a)), half(b), half(ushri::<16>(b))] }
            ONE => [gather(t.data, at), zero(), zero(), k(1.0)],
            _ => { let i = iadd(at, at); [gather8(t.data, i), gather8(t.data.add(4), i), gather8(t.data.add(8), i), gather8(t.data.add(12), i)] }
        }
    }
}
/// A coordinate as the two texels around it and how far the point is on the way from one to the other.
#[inline(always)]
fn around(how: i32, u: F, n: F) -> (F, F, F) {
    let (size, last) = (itof(n), isub(n, ki(1)));
    let x = match how { 0 => sub(mul(fract(u), size), k(0.5)), 1 => sub(clamp(mul(u, size), k(0.5), sub(size, k(0.5))), k(0.5)), _ => { let v = abs(fnma(k(2.0), round(mul(u, k(0.5))), u)); sub(clamp(mul(v, size), k(0.5), sub(size, k(0.5))), k(0.5)) } };
    let f = floor(x); let a = ftoi(f); let b = iadd(a, ki(1)); let r = sub(x, f);
    if how == 0 { (sel(a, last, imin(imax(a, zero()), last)), and(ilt(b, n), imax(b, zero())), r) } else { (imin(imax(a, zero()), last), imin(imax(b, zero()), last), r) }
}
#[inline(always)]
fn near(how: i32, u: F, n: F) -> F {
    let size = itof(n); let x = match how { 0 => mul(fract(u), size), 1 => mul(u, size), _ => mul(abs(fnma(k(2.0), round(mul(u, k(0.5))), u)), size) };
    imin(imax(ftoi(floor(x)), zero()), isub(n, ki(1)))
}
#[inline(always)] fn mix(a: F, b: F, t: F) -> F { fma(sub(b, a), t, a) }
#[inline(always)] fn mixed<const N: usize>(a: [F; N], b: [F; N], t: F) -> [F; N] { core::array::from_fn(|n| mix(a[n], b[n], t)) }
#[inline(always)] fn picked<const N: usize>(m: F, a: [F; N], b: [F; N]) -> [F; N] { core::array::from_fn(|n| sel(m, a[n], b[n])) }

/// The face that a direction meets, and the place on it.
#[inline(always)]
fn face(x: F, y: F, z: F) -> (F, F, F, F) {
    let (ax, ay, az) = (abs(x), abs(y), abs(z)); let isx = and(ge(ax, ay), ge(ax, az)); let isy = andn(isx, ge(ay, az)); let ma = sel(isx, ax, sel(isy, ay, az));
    let low = |a: F| ushri::<31>(a); let side = |a: F, b: F| xor(a, and(b, k(-0.0)));
    let f = sel(isx, low(x), sel(isy, iadd(low(y), ki(2)), iadd(low(z), ki(4))));
    let sc = sel(isx, side(neg(z), x), sel(isy, x, side(x, z))); let tc = sel(isy, side(z, y), neg(y)); (f, sc, tc, ma)
}
/// A texel beyond the edge of a face lies on the face next to it.
#[cold]
fn over(f: F, x: F, y: F, n: F) -> (F, F, F) {
    let (mut f, mut x, mut y, n) = (arr(f), arr(x), arr(y), arr(n));
    for i in 0..8 {
        let (g, a, b, m) = (f[i].to_bits() as i32, x[i].to_bits() as i32, y[i].to_bits() as i32, n[i].to_bits() as i32);
        if a >= 0 && b >= 0 && a < m && b < m { continue; }
        let (s, t) = ((2 * a + 1) as f32 / m as f32 - 1.0, (2 * b + 1) as f32 / m as f32 - 1.0);
        let d = match g { 0 => [1.0, -t, -s], 1 => [-1.0, -t, s], 2 => [s, 1.0, t], 3 => [s, -1.0, -t], 4 => [s, -t, 1.0], _ => [-s, -t, -1.0] };
        let (g, s, t, l) = face(k(d[0]), k(d[1]), k(d[2])); let at = |q: F| (((arr(q)[0] / arr(l)[0] + 1.0) * 0.5 * m as f32) as i32).clamp(0, m - 1);
        (f[i], x[i], y[i]) = (arr(g)[0], f32::from_bits(at(s) as u32), f32::from_bits(at(t) as u32));
    }
    (of(f), of(x), of(y))
}
/// A place some texels further, in a picture of a size.
#[cold]
fn moved(p: [F; 3], by: [i32; 3], n: [F; 3], solid: bool) -> [F; 3] { core::array::from_fn(|i| if i < 2 || solid { add(p[i], div(k(by[i] as f32), itof(n[i]))) } else { p[i] }) }
/// A picture that is looked at some texels further.
pub fn further(t: &Tex, by: [i32; 3]) -> Tex { Tex { shift: by, ..*t } }
/// What `get` gives for the texels around a point of level `l`, mixed. `z`: the layer or the face, or for a solid the third coordinate.
#[inline(always)]
unsafe fn flat<const D: i32, const N: usize>(t: &Tex, p: [F; 3], l: F, linear: bool, get: &impl Fn(F) -> [F; N]) -> [F; N] {
    unsafe {
        let one = ki(1); let (w, h, off) = (imax(ushr(ki(t.w), l), one), imax(ushr(ki(t.h), l), one), gather(t.off.as_ptr() as *const u8, l)); let area = imul(w, h);
        let p = if t.shift == [0; 3] { p } else { moved(p, t.shift, [w, h, if D == SOLID { imax(ushr(ki(t.d), l), one) } else { one }], D == SOLID) };
        if D == CUBE {
            let at = |f: F, x: F, y: F| get(iadd(off, iadd(imul(f, area), iadd(imul(y, w), x)))); let size = itof(w); let (x, y) = (mul(p[0], size), mul(p[1], size));
            if !linear { let last = isub(w, one); return at(p[2], imin(imax(ftoi(x), zero()), last), imin(imax(ftoi(y), zero()), last)); }
            let (x, y) = (clamp(sub(x, k(0.5)), k(-0.5), sub(size, k(0.5))), clamp(sub(y, k(0.5)), k(-0.5), sub(size, k(0.5)))); let (fx, fy) = (floor(x), floor(y));
            let (x0, y0) = (ftoi(fx), ftoi(fy)); let (x1, y1) = (iadd(x0, one), iadd(y0, one)); let out = any(or(or(x0, y0), or(ige(x1, w), ige(y1, w))));
            let at = |x: F, y: F| if out { let (f, x, y) = over(p[2], x, y, w); at(f, x, y) } else { at(p[2], x, y) };
            let (tx, ty) = (sub(x, fx), sub(y, fy)); return mixed(mixed(at(x0, y0), at(x1, y0), tx), mixed(at(x0, y1), at(x1, y1), tx), ty);
        }
        let layer = |from: F| if linear {
            let (x0, x1, tx) = around(t.wrap[0], p[0], w); let (y0, y1, ty) = around(t.wrap[1], p[1], h); let (a, b) = (iadd(from, imul(y0, w)), iadd(from, imul(y1, w)));
            mixed(mixed(get(iadd(a, x0)), get(iadd(a, x1)), tx), mixed(get(iadd(b, x0)), get(iadd(b, x1)), tx), ty)
        } else { get(iadd(from, iadd(imul(near(t.wrap[1], p[1], h), w), near(t.wrap[0], p[0], w)))) };
        if D == SOLID {
            let d = imax(ushr(ki(t.d), l), one); if !linear { return layer(iadd(off, imul(near(t.wrap[2], p[2], d), area))); }
            let (z0, z1, tz) = around(t.wrap[2], p[2], d); return mixed(layer(iadd(off, imul(z0, area))), layer(iadd(off, imul(z1, area))), tz);
        }
        layer(if D == STACK { iadd(off, imul(p[2], area)) } else { off })
    }
}
/// The same with the levels that belong to `lod`.
#[inline(always)]
unsafe fn deep<const D: i32, const N: usize>(t: &Tex, p: [F; 3], lod: F, get: &impl Fn(F) -> [F; N]) -> [F; N] {
    unsafe {
        let lod = clamp(lod, k(t.lod[0]), k(t.lod[1])); let near = le(lod, zero()); let all = bits(near); let (min, mag) = (t.min == 1, t.mag == 1);
        if all == 255 || (t.mip == 0 && min == mag) { return flat::<D, N>(t, p, zero(), mag, get); }
        let far = if t.mip == 0 { flat::<D, N>(t, p, zero(), min, get) } else {
            let l = clamp(lod, zero(), k((t.levels - 1) as f32));
            if t.mip == 1 { flat::<D, N>(t, p, ftoi(floor(add(l, k(0.5)))), min, get) } else {
                let a = floor(l); let r = sub(l, a); let one = flat::<D, N>(t, p, ftoi(a), min, get);
                if any(gt(r, zero())) { mixed(one, flat::<D, N>(t, p, imin(iadd(ftoi(a), ki(1)), ki(t.levels - 1)), min, get), r) } else { one }
            }
        };
        if all == 0 || min == mag { far } else { picked(near, flat::<D, N>(t, p, zero(), mag, get), far) }
    }
}
#[inline(always)] fn longest(a: [F; 3], b: [F; 3]) -> F { let l = |a: [F; 3]| fma(a[0], a[0], fma(a[1], a[1], mul(a[2], a[2]))); mul(k(0.5), log2(max(l(a), l(b)))) }
/// The place in a picture: a direction becomes a face, a layer a whole number.
#[inline(always)]
fn place(t: &Tex, p: [F; 3]) -> [F; 3] {
    match t.dim {
        CUBE => { let (f, s, c, m) = face(p[0], p[1], p[2]); let h = div(k(0.5), m); [fma(s, h, k(0.5)), fma(c, h, k(0.5)), f] }
        STACK => [p[0], p[1], imin(imax(ftoi(round(p[2])), zero()), ki(t.d - 1))],
        _ => p,
    }
}
/// How much smaller than the picture it is seen, as a level, from the way the place changes to the next point.
#[inline(always)]
fn seen(t: &Tex, p: [F; 3], dx: [F; 3], dy: [F; 3]) -> F {
    if t.levels < 2 && t.mag == t.min { return zero(); }
    let (w, h) = (k(t.w as f32), k(t.h as f32));
    if t.dim == CUBE {
        // on the face that this point meets
        let (f, s, c, m) = face(p[0], p[1], p[2]); let r = rcp(m); let (s, c) = (mul(s, r), mul(c, r)); let (isx, isy) = (ilt(f, ki(2)), and(igt(f, ki(1)), ilt(f, ki(4)))); let low = shli::<31>(f);
        let on = |d: [F; 3]| { let ds = sel(isx, xor(neg(d[2]), low), sel(isy, d[0], xor(d[0], low))); let dc = sel(isy, xor(d[2], low), neg(d[1])); let dm = xor(sel(isx, d[0], sel(isy, d[1], d[2])), low); let g = mul(mul(r, k(0.5)), w); [mul(fnma(s, dm, ds), g), mul(fnma(c, dm, dc), g), zero()] };
        return longest(on(dx), on(dy));
    }
    let d = if t.dim == SOLID { k(t.d as f32) } else { zero() }; let on = |q: [F; 3]| [mul(q[0], w), mul(q[1], h), mul(q[2], d)]; longest(on(dx), on(dy))
}
#[inline(always)]
unsafe fn dims<const N: usize>(t: &Tex, p: [F; 3], lod: F, get: impl Fn(F) -> [F; N]) -> [F; N] {
    unsafe { match t.dim { CUBE => deep::<CUBE, N>(t, p, lod, &get), SOLID => deep::<SOLID, N>(t, p, lod, &get), STACK => deep::<STACK, N>(t, p, lod, &get), _ => deep::<FLAT, N>(t, p, lod, &get) } }
}
#[inline(always)]
unsafe fn kinds(t: &Tex, p: [F; 3], lod: F) -> C4 {
    unsafe {
        match t.kind {
            BYTES => dims(t, p, lod, |a| texel::<BYTES>(t, a)), SRGB => dims(t, p, lod, |a| texel::<SRGB>(t, a)), HALVES => dims(t, p, lod, |a| texel::<HALVES>(t, a)),
            FULLS => dims(t, p, lod, |a| texel::<FULLS>(t, a)), ONE => dims(t, p, lod, |a| texel::<ONE>(t, a)), _ => dims(t, p, zero(), |a| texel::<WHOLE>(t, a)),
        }
    }
}
/// Slanted surfaces: several looks along the longer side of what a point covers.
#[inline(never)]
unsafe fn slanted(t: &Tex, p: [F; 3], dx: [F; 3], dy: [F; 3], bias: F) -> C4 {
    unsafe {
        let (w, h) = (k(t.w as f32), k(t.h as f32)); let l = |d: [F; 3]| { let (a, b) = (mul(d[0], w), mul(d[1], h)); sqrt(fma(a, a, mul(b, b))) }; let (a, b) = (l(dx), l(dy)); let m = gt(a, b);
        let (big, small) = (max(a, b), max(min(a, b), k(1e-6))); let n = clamp(ceil(sub(div(big, small), k(0.01))), k(1.0), k(t.aniso)); let lod = add(log2(div(big, n)), bias);
        let (u, v) = (sel(m, dx[0], dy[0]), sel(m, dx[1], dy[1])); let step = rcp(n); let most = arr(n).iter().fold(1.0f32, |a, b| a.max(*b)) as i32; let mut sum = [zero(); 4];
        for i in 0..most {
            let on = lt(k(i as f32), n); let s = fma(add(k(i as f32), k(0.5)), step, k(-0.5)); let c = kinds(t, [fma(u, s, p[0]), fma(v, s, p[1]), p[2]], lod);
            sum = core::array::from_fn(|q| fma(and(on, step), c[q], sum[q]));
        }
        sum
    }
}
#[inline(always)] fn steps(p: &[F; 3]) -> ([F; 3], [F; 3]) { let q = |f: fn(F) -> F| [f(p[0]), f(p[1]), f(p[2])]; (q(ddx), q(ddy)) }
/// texture() in a fragment shader: the level comes from the neighbours
#[inline(never)] pub unsafe fn tex(t: &Tex, p: &[F; 3], bias: F) -> C4 { let (dx, dy) = steps(p); unsafe { texg(t, p, &dx, &dy, bias) } }
#[inline(never)] pub unsafe fn texl(t: &Tex, p: &[F; 3], lod: F) -> C4 { unsafe { kinds(t, place(t, *p), lod) } }
#[inline(never)] pub unsafe fn texg(t: &Tex, p: &[F; 3], dx: &[F; 3], dy: &[F; 3], bias: F) -> C4 {
    unsafe { if t.aniso > 1.0 && t.mip == 2 && (t.dim == FLAT || t.dim == STACK) { return slanted(t, place(t, *p), *dx, *dy, bias); } kinds(t, place(t, *p), add(seen(t, *p, *dx, *dy), bias)) }
}
/// The share of the texels around that `r` passes.
#[inline(never)]
pub unsafe fn texc(t: &Tex, p: &[F; 3], r: F, lod: F) -> F {
    unsafe {
        let r = clamp(r, zero(), k(1.0)); let of = |d: F| [and(k(1.0), match t.cmp { 1 => zero(), 2 => lt(r, d), 3 => eq(r, d), 4 => le(r, d), 5 => gt(r, d), 6 => ne(r, d), 7 => ge(r, d), 8 => full(), _ => return [d] })];
        if t.kind == ONE { dims(t, place(t, *p), lod, |a| of(gather(t.data, a)))[0] } else { dims(t, place(t, *p), lod, |a| of(texel::<FULLS>(t, a)[0]))[0] }
    }
}
/// texelFetch(): by whole numbers
#[inline(never)]
pub unsafe fn texf(t: &Tex, x: F, y: F, z: F, lod: F) -> C4 {
    unsafe {
        let l = imin(imax(lod, zero()), ki(t.levels - 1)); let one = ki(1); let (w, h) = (imax(ushr(ki(t.w), l), one), imax(ushr(ki(t.h), l), one)); let inside = |a: F, n: F| imin(imax(a, zero()), isub(n, one));
        let z = if t.dim == FLAT { zero() } else { inside(z, if t.dim == SOLID { imax(ushr(ki(t.d), l), one) } else { ki(t.d) }) };
        let at = iadd(gather(t.off.as_ptr() as *const u8, l), iadd(imul(z, imul(w, h)), iadd(imul(inside(y, h), w), inside(x, w))));
        match t.kind { BYTES => texel::<BYTES>(t, at), SRGB => texel::<SRGB>(t, at), HALVES => texel::<HALVES>(t, at), ONE => texel::<ONE>(t, at), _ => texel::<FULLS>(t, at) }
    }
}
/// textureSize()
#[inline(always)]
pub fn texs(t: &Tex, l: F) -> [F; 3] { let q = |n: i32| imax(ushr(ki(n), l), ki(1)); [q(t.w), q(t.h), if t.dim == SOLID { q(t.d) } else { ki(t.d) }] }

/* ----------------------------------------------------------------------------------------------- places that a shader works out itself */

/// One of `n` groups of `step` numbers; a place outside becomes the nearest inside.
#[inline(always)]
pub unsafe fn at(p: *const f32, wide: bool, i: F, k_: i32) -> F {
    unsafe {
        // the same place for all eight, as a rule
        if bits(ieq(i, q0(i))) == 255 && arr(i)[0].to_bits() == arr(i)[4].to_bits() { let n = arr(i)[0].to_bits() as i32 + k_; return if wide { *(p as *const F).offset(n as isize) } else { k(*p.offset(n as isize)) }; }
        if !wide { return gather(p as *const u8, iadd(i, ki(k_))); }
        gather(p as *const u8, iadd(shli::<3>(iadd(i, ki(k_))), of(core::array::from_fn(|n| f32::from_bits(n as u32)))))
    }
}
#[inline(always)] pub fn index(i: F, n: i32, step: i32) -> F { imul(imin(imax(i, zero()), ki(n - 1)), ki(step)) }
/// Writes one number to a place of its own for each of the eight.
#[inline(always)]
pub unsafe fn put(p: *mut F, i: F, k_: i32, m: F, v: F) { let (i, v, m) = (arr(i), arr(v), bits(m)); for n in 0..8 { if m >> n & 1 == 1 { unsafe { *(p.offset((i[n].to_bits() as i32 + k_) as isize) as *mut f32).add(n) = v[n]; } } } }

/* ------------------------------------------------------------------------------------------------------------------------ WebGPU */

/// A word of buffer `s` that is the same for all eight; beyond its end is nothing.
#[inline(always)] pub unsafe fn bu(e: &Env, s: usize, i: i32) -> F { unsafe { let b = &*e.b.add(s); if (i as u32) < b.n { ki(*b.p.add(i as usize) as i32) } else { zero() } } }
/// A word for each of the eight.
#[inline(always)] pub unsafe fn bg(e: &Env, s: usize, i: F) -> F { unsafe { let b = &*e.b.add(s); if b.n == 0 { return zero(); } gather(b.p as *const u8, umin(i, ki(b.n as i32 - 1))) } }
#[inline(always)] pub unsafe fn bs(e: &Env, s: usize, i: F, m: F, v: F) { unsafe { let b = &*e.b.add(s); let (i, v, m) = (arr(i), arr(v), bits(m)); for n in 0..8 { let w = i[n].to_bits(); if m >> n & 1 == 1 && w < b.n { *b.p.add(w as usize) = v[n].to_bits(); } } } }
/// How many elements of `step` words there are from word `from` on.
#[inline(always)] pub unsafe fn bl(e: &Env, s: usize, from: i32, step: i32) -> i32 { unsafe { ((*e.b.add(s)).n as i32 - from).max(0) / step } }
/// Atomic functions, one of the eight after the other: + - & | ^ min max, the same for signed numbers, a new value, one that is only read.
#[inline(always)]
pub unsafe fn ba<const OP: u32>(e: &Env, s: usize, i: F, m: F, v: F) -> F {
    use core::sync::atomic::{AtomicI32, AtomicU32, Ordering::SeqCst};
    unsafe {
        let b = &*e.b.add(s); let (i, v, m) = (arr(i), arr(v), bits(m)); let mut out = [0f32; 8];
        for n in 0..8 {
            let (w, v) = (i[n].to_bits(), v[n].to_bits()); if m >> n & 1 == 0 || w >= b.n { continue; }
            let (a, z) = (AtomicU32::from_ptr(b.p.add(w as usize)), AtomicI32::from_ptr(b.p.add(w as usize) as *mut i32));
            out[n] = f32::from_bits(match OP {
                0 => a.fetch_add(v, SeqCst), 1 => a.fetch_sub(v, SeqCst), 2 => a.fetch_and(v, SeqCst), 3 => a.fetch_or(v, SeqCst), 4 => a.fetch_xor(v, SeqCst), 5 => a.fetch_min(v, SeqCst), 6 => a.fetch_max(v, SeqCst),
                7 => z.fetch_min(v as i32, SeqCst) as u32, 8 => z.fetch_max(v as i32, SeqCst) as u32, 9 => a.swap(v, SeqCst), _ => a.load(SeqCst),
            });
        }
        of(out)
    }
}
/// atomicCompareExchangeWeak(): what was there, and who has changed it
#[inline(always)]
pub unsafe fn bx(e: &Env, s: usize, i: F, m: F, old: F, new: F) -> [F; 2] {
    use core::sync::atomic::{AtomicU32, Ordering::SeqCst};
    unsafe {
        let b = &*e.b.add(s); let (i, old, new, m) = (arr(i), arr(old), arr(new), bits(m)); let (mut was, mut did) = ([0f32; 8], [0f32; 8]);
        for n in 0..8 {
            let w = i[n].to_bits(); if m >> n & 1 == 0 || w >= b.n { continue; }
            let r = AtomicU32::from_ptr(b.p.add(w as usize)).compare_exchange(old[n].to_bits(), new[n].to_bits(), SeqCst, SeqCst);
            (was[n], did[n]) = (f32::from_bits(r.unwrap_or_else(|v| v)), f32::from_bits(if r.is_ok() { !0 } else { 0 }));
        }
        [of(was), of(did)]
    }
}
/// Where all of a workgroup wait for each other.
pub struct Pause(bool);
pub fn pause() -> Pause { Pause(false) }
impl core::future::Future for Pause {
    type Output = ();
    fn poll(mut self: core::pin::Pin<&mut Self>, _: &mut core::task::Context) -> core::task::Poll<()> { if self.0 { core::task::Poll::Ready(()) } else { self.0 = true; core::task::Poll::Pending } }
}
/// Goes on with all of them in turn until each has come to its end.
pub fn together<T: core::future::Future<Output = ()>>(mut all: Vec<core::pin::Pin<Box<T>>>) { let mut c = core::task::Context::from_waker(core::task::Waker::noop()); while !all.is_empty() { all.retain_mut(|f| f.as_mut().poll(&mut c).is_pending()); } }

/// textureGather(): number `c` of the four texels around
#[inline(never)]
pub unsafe fn texq(t: &Tex, p: &[F; 3], c: usize) -> C4 {
    unsafe {
        let p = place(t, *p); let p = if t.shift == [0; 3] { p } else { moved(p, t.shift, [ki(t.w), ki(t.h), ki(1)], false) };
        // at the edge both sides become the last texel
        let two = |how: i32, u: F, n: F| if how != 1 { let (a, b, _) = around(how, u, n); (a, b) } else { let a = ftoi(floor(sub(mul(u, itof(n)), k(0.5)))); let of = |a: F| imin(imax(a, zero()), isub(n, ki(1))); (of(a), of(iadd(a, ki(1)))) };
        let (x0, x1) = two(t.wrap[0], p[0], ki(t.w)); let (y0, y1) = two(t.wrap[1], p[1], ki(t.h)); let get = |x: F, y: F| texf(t, x, y, p[2], zero())[c];
        [get(x0, y1), get(x1, y1), get(x1, y0), get(x0, y0)]
    }
}
/// textureGatherCompare()
#[inline(never)]
pub unsafe fn texp(t: &Tex, p: &[F; 3], r: F) -> C4 {
    unsafe { texq(t, p, 0).map(|d| and(k(1.0), match t.cmp { 1 => zero(), 2 => lt(r, d), 3 => eq(r, d), 4 => le(r, d), 5 => gt(r, d), 6 => ne(r, d), 7 => ge(r, d), _ => full() })) }
}
/// One sample of a picture with several
#[inline(never)]
pub unsafe fn texm(t: &Tex, x: F, y: F, s: F) -> C4 {
    unsafe {
        let one = ki(1); let inside = |a: F, n: i32| arr(imin(imax(a, zero()), isub(ki(n), one))); let (x, y, s) = (inside(x, t.w), inside(y, t.h), inside(s, t.samples)); let wide = (t.w as usize).div_ceil(32);
        let at = of(core::array::from_fn(|i| {
            let (x, y, s) = (x[i].to_bits() as usize, y[i].to_bits() as usize, s[i].to_bits() as usize); let (px, py) = (x % 32, y % 32);
            f32::from_bits((((y / 32 * wide + x / 32) * t.samples as usize + s) * 1024 + (py / 2 * 8 + px / 4) * 8 + px % 4 / 2 * 4 + py % 2 * 2 + px % 2) as u32)
        }));
        match t.kind { BYTES => texel::<BYTES>(t, at), SRGB => texel::<SRGB>(t, at), HALVES => texel::<HALVES>(t, at), ONE => texel::<ONE>(t, at), _ => texel::<FULLS>(t, at) }
    }
}
/// textureStore()
#[inline(never)]
pub unsafe fn texw(t: &Tex, x: F, y: F, z: F, m: F, v: &C4) {
    unsafe {
        let m = bits(and(m, and(and(ult(x, ki(t.w)), ult(y, ki(t.h))), ult(z, ki(t.d))))); let at = arr(iadd(ki(t.off[0]), iadd(imul(iadd(imul(z, ki(t.h)), y), ki(t.w)), x))); let p = t.data as *mut u8;
        let small = |c: F| ftoi(fma(clamp(c, zero(), k(1.0)), k(255.0), k(0.5)));
        match t.kind {
            BYTES | SRGB => { let c = v.map(small); let c = arr(or(or(c[0], shli::<8>(c[1])), or(shli::<16>(c[2]), shli::<24>(c[3])))); for n in 0..8 { if m >> n & 1 == 1 { *(p as *mut f32).add(at[n].to_bits() as usize) = c[n]; } } }
            HALVES => { let c = v.map(|c| arr(unhalf(c))); for n in 0..8 { if m >> n & 1 == 1 { let q = (p as *mut u16).add(4 * at[n].to_bits() as usize); for i in 0..4 { *q.add(i) = c[i][n].to_bits() as u16; } } } }
            ONE => { let c = arr(v[0]); for n in 0..8 { if m >> n & 1 == 1 { *(p as *mut f32).add(at[n].to_bits() as usize) = c[n]; } } }
            _ => { let c = v.map(arr); for n in 0..8 { if m >> n & 1 == 1 { let q = (p as *mut f32).add(4 * at[n].to_bits() as usize); for i in 0..4 { *q.add(i) = c[i][n]; } } } }
        }
    }
}
/// Numbers as whole ones, as WGSL has it: what is too large becomes the largest.
#[inline(always)] pub fn toi(a: F) -> F { ftoi(clamp(a, k(-2147483648.0), k(2147483520.0))) }
#[inline(always)] pub fn tou(a: F) -> F { ftou(clamp(a, zero(), k(4294967040.0))) }
#[inline(always)] pub fn sdiv(a: F, b: F) -> F { each(a, b, |a, b| if b == 0 { a } else { a.wrapping_div(b) }) }
#[inline(always)] pub fn wdiv(a: F, b: F) -> F { each(a, b, |a, b| (a as u32).checked_div(b as u32).unwrap_or(a as u32) as i32) }
macro_rules! word { ($($name:ident = $f:expr;)*) => { $(pub fn $name(a: F) -> F { of(arr(a).map(|v| { let f: fn(u32) -> u32 = $f; f32::from_bits(f(v.to_bits())) })) })* } }
word! { ones = |v| v.count_ones(); lead = |v| v.leading_zeros(); trail = |v| v.trailing_zeros(); turned = |v| v.reverse_bits(); low = |v| if v == 0 { !0 } else { v.trailing_zeros() }; high = |v| if v == 0 { !0 } else { 31 - v.leading_zeros() }; shigh = |v| { let v = if (v as i32) < 0 { !v } else { v }; if v == 0 { !0 } else { 31 - v.leading_zeros() } }; }
/// frexp(): a number as a fraction from 0.5 to 1 and a power of two
pub fn frexp(a: F) -> [F; 2] { let one = |v: f32| { if v == 0.0 || !v.is_finite() { return (v, 0); } let (v, e) = if v.abs() < f32::MIN_POSITIVE { (v * 16777216.0, -24) } else { (v, 0) }; let b = v.to_bits(); (f32::from_bits(b & 0x807f_ffff | 0x3f00_0000), (b >> 23 & 255) as i32 - 126 + e) }; let a = arr(a).map(one); [of(a.map(|v| v.0)), of(a.map(|v| f32::from_bits(v.1 as u32)))] }
pub fn ldexp(a: F, e: F) -> F { let e = imin(imax(e, ki(-252)), ki(254)); let h = shri::<1>(e); mul(mul(a, shli::<23>(iadd(h, ki(127)))), shli::<23>(iadd(isub(e, h), ki(127)))) }
