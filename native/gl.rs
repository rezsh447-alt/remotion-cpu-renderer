//! Draws the lists that core/gl.mjs writes, inside the Node process: a small OpenGL on the processor. Shaders come as libraries that rustc has made of
//! what core/glsl.mjs wrote. Triangles are sorted into tiles of 32 x 32 points; every tile is drawn by one core from beginning to end. What
//! hides other things for sure is only noted down (which triangle, how deep) and gets its colour at the end, once for each point.
//! With a graphics card the same lists go to card.rs.
#![allow(clippy::missing_safety_doc, clippy::too_many_arguments, clippy::type_complexity)]

use shade::*;
use std::alloc::{Layout, alloc_zeroed, dealloc};
use std::cell::RefCell;
use std::collections::{HashMap, HashSet};
use std::ffi::{CString, c_char, c_void};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicUsize, Ordering::SeqCst};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

mod blocks;
mod card;
#[path = "worker.rs"]
#[allow(dead_code)]
mod worker;

pub type Fault = Result<(), String>;

/* ------------------------------------------------------------------------------------------------------------------------- the crew */

struct Job {
    f: *const (dyn Fn(usize) + Sync),
    n: usize,
    next: AtomicUsize,
    left: AtomicUsize,
    bad: AtomicBool,
}
unsafe impl Send for Job {}
unsafe impl Sync for Job {}
struct Crew {
    jobs: Mutex<Vec<Arc<Job>>>,
    wake: Condvar,
    over: Condvar,
    count: usize,
}
impl Job {
    fn work(&self, crew: &Crew) {
        loop {
            let i = self.next.fetch_add(1, SeqCst);
            if i >= self.n {
                return;
            }
            let f = unsafe { &*self.f };
            if std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| f(i))).is_err() {
                self.bad.store(true, SeqCst);
            }
            if self.left.fetch_sub(1, SeqCst) == 1 {
                let _g = crew.jobs.lock().unwrap();
                crew.over.notify_all();
            }
        }
    }
}
fn the_crew() -> &'static Crew {
    static CREW: OnceLock<&'static Crew> = OnceLock::new();
    CREW.get_or_init(|| {
        let count =
            std::env::var("CPU_RENDERER_CORES").ok().and_then(|v| v.parse().ok()).unwrap_or_else(|| std::thread::available_parallelism().map_or(4, |n| n.get())).max(1);
        let crew: &'static Crew = Box::leak(Box::new(Crew { jobs: Mutex::new(Vec::new()), wake: Condvar::new(), over: Condvar::new(), count }));
        for _ in 1..count {
            std::thread::spawn(move || {
                loop {
                    let job = {
                        let mut g = crew.jobs.lock().unwrap();
                        loop {
                            if let Some(j) = g.iter().find(|j| j.next.load(SeqCst) < j.n) {
                                break j.clone();
                            }
                            g = crew.wake.wait(g).unwrap();
                        }
                    };
                    job.work(crew);
                }
            });
        }
        crew
    })
}
/// Does `f` for 0..n on all cores.
fn crew(n: usize, f: &(dyn Fn(usize) + Sync)) {
    if n == 0 {
        return;
    }
    if n == 1 {
        return f(0);
    }
    let c = the_crew();
    let f: *const (dyn Fn(usize) + Sync) = unsafe { std::mem::transmute(f as *const (dyn Fn(usize) + Sync)) };
    let job = Arc::new(Job { f, n, next: AtomicUsize::new(0), left: AtomicUsize::new(n), bad: AtomicBool::new(false) });
    c.jobs.lock().unwrap().push(job.clone());
    c.wake.notify_all();
    job.work(c);
    let mut g = c.jobs.lock().unwrap();
    while job.left.load(SeqCst) > 0 {
        g = c.over.wait(g).unwrap();
    }
    g.retain(|j| !Arc::ptr_eq(j, &job));
    drop(g);
    if job.bad.load(SeqCst) {
        panic!("a part of the drawing failed");
    }
}
/// A pointer that several cores may use, each for a part of its own.
#[derive(Clone, Copy)]
struct Raw<T>(*mut T);
unsafe impl<T> Send for Raw<T> {}
unsafe impl<T> Sync for Raw<T> {}
impl<T> Raw<T> {
    #[inline(always)]
    unsafe fn at(self, n: usize) -> *mut T {
        unsafe { self.0.add(n) }
    }
}

/* ------------------------------------------------------------------------------------------------------------------------ libraries */

#[cfg(unix)]
mod os {
    use super::*;
    #[cfg_attr(target_os = "linux", link(name = "dl"))]
    unsafe extern "C" {
        fn dlopen(p: *const c_char, how: i32) -> *mut c_void;
        fn dlsym(h: *mut c_void, n: *const c_char) -> *mut c_void;
        fn dlerror() -> *const c_char;
    }
    pub fn open(path: &str) -> Result<usize, String> {
        let p = CString::new(path).unwrap();
        let h = unsafe { dlopen(p.as_ptr(), 2) };
        if h.is_null() { Err(unsafe { std::ffi::CStr::from_ptr(dlerror()) }.to_string_lossy().into_owned()) } else { Ok(h as usize) }
    }
    pub fn find(h: usize, name: &str) -> usize {
        let n = CString::new(name).unwrap();
        unsafe { dlsym(h as *mut c_void, n.as_ptr()) as usize }
    }
    /// The program that has loaded us.
    pub fn host() -> usize {
        if cfg!(target_os = "macos") { -2isize as usize } else { 0 }
    }
}
#[cfg(windows)]
mod os {
    use super::*;
    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn LoadLibraryExW(p: *const u16, h: usize, how: u32) -> usize;
        fn GetProcAddress(h: usize, n: *const c_char) -> *mut c_void;
        fn GetModuleHandleW(p: *const u16) -> usize;
    }
    pub fn open(path: &str) -> Result<usize, String> {
        let p: Vec<u16> = path.encode_utf16().chain([0]).collect(); // 8: what it needs lies beside it
        let h = unsafe { LoadLibraryExW(p.as_ptr(), 0, if path.contains(['/', '\\']) { 8 } else { 0 }) };
        if h == 0 { Err(std::io::Error::last_os_error().to_string()) } else { Ok(h) }
    }
    pub fn find(h: usize, name: &str) -> usize {
        let n = CString::new(name).unwrap();
        unsafe { GetProcAddress(h, n.as_ptr()) as usize }
    }
    pub fn host() -> usize {
        unsafe { GetModuleHandleW(std::ptr::null()) }
    }
}
type Shader = unsafe extern "C" fn(*const Env, *mut F);
/// A shader: it is made by rustc if it is not there yet, while the drawing goes on.
struct Lib {
    made: Mutex<Option<Result<usize, String>>>,
    done: Condvar,
}
static LIBS: Mutex<Vec<(String, Arc<Lib>)>> = Mutex::new(Vec::new());
fn lib(path: String, make: Vec<String>, text: String) -> usize {
    let mut all = LIBS.lock().unwrap();
    if let Some(i) = all.iter().position(|l| l.0 == path) {
        return i;
    }
    let l = Arc::new(Lib { made: Mutex::new(None), done: Condvar::new() });
    all.push((path.clone(), l.clone()));
    let load = move |p: &str| {
        os::open(p).and_then(|h| match os::find(h, "run") {
            0 => Err("no shader in it".to_string()),
            f => Ok(f),
        })
    };
    if make.is_empty() {
        *l.made.lock().unwrap() = Some(load(&path));
        return all.len() - 1;
    }
    std::thread::spawn(move || {
        // no more of them at once than there are cores
        static FREE: (Mutex<i32>, Condvar) = (Mutex::new(0), Condvar::new());
        {
            let mut n = FREE.0.lock().unwrap();
            while *n >= the_crew().count as i32 {
                n = FREE.1.wait(n).unwrap();
            }
            *n += 1;
        }
        let r = compile(&path, &make, &text).and_then(|_| load(&path));
        *FREE.0.lock().unwrap() -= 1;
        FREE.1.notify_one();
        *l.made.lock().unwrap() = Some(r);
        l.done.notify_all();
    });
    all.len() - 1
}
/// Calls the compiler with what `make` says; it reads the shader from us and writes into a folder of its own, where it may leave other files too.
fn compile(path: &str, make: &[String], text: &str) -> Result<(), String> {
    use std::io::Write;
    let dir = format!("{path}.{}.part", std::process::id());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let part = format!("{dir}/shader");
    let mut c = std::process::Command::new(&make[0]);
    c.args(&make[1..]).args(["-o", &part, "-"]).stdin(std::process::Stdio::piped()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::piped());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000); // no window
    let r = c.spawn().map_err(|e| e.to_string()).and_then(|mut p| {
        let _ = p.stdin.take().unwrap().write_all(text.as_bytes());
        let o = p.wait_with_output().map_err(|e| e.to_string())?;
        if !o.status.success() {
            return Err(String::from_utf8_lossy(&o.stderr).chars().take(1500).collect());
        }
        // another process may have been first
        std::fs::rename(&part, path).or_else(|e| if std::path::Path::new(path).exists() { Ok(()) } else { Err(e) }).map_err(|e| e.to_string())
    });
    let _ = std::fs::remove_dir_all(&dir);
    r
}
static WAITED: AtomicU32 = AtomicU32::new(0);
fn ready(i: usize) -> Result<Shader, String> {
    let l = LIBS.lock().unwrap()[i].1.clone();
    let mut g = l.made.lock().unwrap();
    let t = std::time::Instant::now();
    while g.is_none() {
        g = l.done.wait(g).unwrap();
    }
    WAITED.fetch_add(t.elapsed().as_millis() as u32, SeqCst);
    g.as_ref().unwrap().clone().map(|f| unsafe { std::mem::transmute::<usize, Shader>(f) }).map_err(|e| format!("a shader could not be made: {e}"))
}

/* ------------------------------------------------------------------------------------------------------------------------- pictures */

struct Mem {
    p: *mut u8,
    layout: Layout,
}
unsafe impl Send for Mem {}
unsafe impl Sync for Mem {}
impl Mem {
    fn new(n: usize) -> Mem {
        let layout = Layout::from_size_align(n.max(64) + 64, 64).unwrap();
        let p = unsafe { alloc_zeroed(layout) };
        if p.is_null() {
            panic!("not enough memory for a picture of {} MB", n >> 20);
        }
        Mem { p, layout }
    }
}
impl Drop for Mem {
    fn drop(&mut self) {
        // the memory of another picture is not given back
        if self.layout.size() > 0 {
            unsafe { dealloc(self.p, self.layout) }
        }
    }
}

const T: usize = 32;
/// The points of a tile, eight and eight: two squares of 2 x 2 beside each other, so that neighbours can be compared.
const BLOCKS: usize = T * T / 8;
const LANE: [(usize, usize); 8] = [(0, 0), (1, 0), (0, 1), (1, 1), (2, 0), (3, 0), (2, 1), (3, 1)];

pub struct Image {
    mem: Mem,
    dim: i32,
    w: usize,
    h: usize,
    d: usize,
    levels: usize,
    samples: usize,
    kind: i32,
    /** the channels it has, one bit for each */
    has: u32,
    off: [i32; 16],
    /** the stencil, as long as there is one */
    marks: Option<Mem>,
    /** whose pixels these are, when they are not its own */
    _of: Option<Arc<Image>>,
}
/// A picture as shaders see it, for all cores.
struct Seen(Tex);
unsafe impl Send for Seen {}
unsafe impl Sync for Seen {}
/// How a picture is kept, and which channels it has.
fn kept(inner: u32) -> Result<(i32, u32), String> {
    Ok(match inner {
        0x8058 | 0x8056 | 0x8057 => (BYTES, 15),
        0x8051 | 0x8d62 => (BYTES, 7),
        0x8229 => (BYTES, 1),
        0x822b => (BYTES, 3),
        0x8c43 => (SRGB, 15),
        0x8c41 => (SRGB, 7),
        0x881a | 0x8059 => (HALVES, 15),
        0x881b | 0x8c3a | 0x8c3d => (HALVES, 7),
        0x822d => (HALVES, 1),
        0x822f => (HALVES, 3),
        0x8f94 => (HALVES, 1),
        0x8f95 => (HALVES, 3),
        0x8f96 => (HALVES, 7),
        0x8f97 => (HALVES, 15),
        0x822e | 0x81a5 | 0x81a6 | 0x8cac | 0x88f0 | 0x8cad => (ONE, 1),
        0x8230 => (FULLS, 3),
        0x8815 => (FULLS, 7),
        0x8814 => (FULLS, 15),
        0x8231..=0x8236 => (WHOLE, 1),
        0x8237..=0x823c => (WHOLE, 3),
        0x8d70..=0x8d8e => (WHOLE, if matches!(inner, 0x8d70 | 0x8d76 | 0x8d7c | 0x8d82 | 0x8d88 | 0x8d8e) { 15 } else { 7 }),
        0x906f => (WHOLE, 15),
        _ => return Err(format!("pictures of the kind 0x{inner:x} are not known")),
    })
}
fn wide(kind: i32) -> usize {
    match kind {
        HALVES => 8,
        FULLS | WHOLE => 16,
        _ => 4,
    }
}
impl Image {
    fn new(dim: i32, inner: u32, w: usize, h: usize, d: usize, levels: usize, samples: usize) -> Result<Image, String> {
        let (kind, has) = kept(inner)?;
        let mut off = [0i32; 16];
        let mut n = 0usize;
        let layers = if dim == CUBE { 6 } else { d };
        for (l, o) in off.iter_mut().enumerate().take(levels.min(16)) {
            *o = n as i32;
            n += (w >> l).max(1) * (h >> l).max(1) * if dim == SOLID { (d >> l).max(1) } else { layers };
        }
        let area = if samples > 0 { w.div_ceil(T) * h.div_ceil(T) * T * T * samples } else { n };
        let marks = matches!(inner, 0x88f0 | 0x8cad).then(|| Mem::new(area));
        let i = Image { mem: Mem::new(area * wide(kind)), dim, w, h, d: layers, levels: levels.min(16), samples, kind, has, off, marks, _of: None };
        // channels that are not there are 0, the last one 1
        if has & 8 == 0 && kind != ONE {
            let mut one = [0u8; 16];
            unsafe { raw(one.as_mut_ptr(), kind, [0.0, 0.0, 0.0, if kind == WHOLE { f32::from_bits(1) } else { 1.0 }]) };
            let s = wide(kind);
            for q in 0..area {
                unsafe { std::ptr::copy_nonoverlapping(one.as_ptr(), i.mem.p.add(q * s), s) }
            }
        }
        Ok(i)
    }
    fn size(&self, l: usize) -> (usize, usize, usize) {
        ((self.w >> l).max(1), (self.h >> l).max(1), if self.dim == SOLID { (self.d >> l).max(1) } else { self.d })
    }
    /// A texel of a picture without samples.
    fn at(&self, l: usize, x: usize, y: usize, z: usize) -> *mut u8 {
        let (w, h, d) = self.size(l);
        unsafe { self.mem.p.add((self.off[l] as usize + (z.min(d - 1) * h + y.min(h - 1)) * w + x.min(w - 1)) * wide(self.kind)) }
    }
    /// The numbers of a point; `s`: one of its samples.
    unsafe fn get(&self, l: usize, x: usize, y: usize, z: usize, s: usize) -> [f32; 4] {
        unsafe {
            if self.samples == 0 {
                return numbers(self.at(l, x, y, z), self.kind);
            }
            let (t, p) = spot(self.w, x, y);
            numbers(self.mem.p.add(((t * self.samples + s) * T * T + p) * wide(self.kind)), self.kind)
        }
    }
    fn mark(&self, x: usize, y: usize, s: usize) -> Option<*mut u8> {
        let m = self.marks.as_ref()?;
        Some(unsafe {
            m.p.add(if self.samples == 0 {
                y * self.w + x
            } else {
                let (t, p) = spot(self.w, x, y);
                (t * self.samples + s) * T * T + p
            })
        })
    }
}
/// The tile of a point, and its place in the tile.
fn spot(w: usize, x: usize, y: usize) -> (usize, usize) {
    let (tx, ty, px, py) = (x / T, y / T, x % T, y % T);
    (ty * w.div_ceil(T) + tx, (py / 2 * (T / 4) + px / 4) * 8 + (px % 4 / 2) * 4 + (py % 2) * 2 + px % 2)
}
fn half1(a: f32) -> u16 {
    arr(unhalf(k(a)))[0].to_bits() as u16
}
fn full1(a: u16) -> f32 {
    arr(half(ki(a as i32)))[0]
}
fn light1(a: f32) -> f32 {
    if a <= 0.04045 { a / 12.92 } else { ((a + 0.055) / 1.055).powf(2.4) }
}
fn dark1(a: f32) -> f32 {
    let a = a.clamp(0.0, 1.0);
    if a <= 0.0031308 { a * 12.92 } else { 1.055 * a.powf(1.0 / 2.4) - 0.055 }
}
/// The numbers that a texel means.
unsafe fn numbers(p: *const u8, kind: i32) -> [f32; 4] {
    unsafe {
        match kind {
            BYTES | SRGB => {
                let c: [f32; 4] = std::array::from_fn(|i| *p.add(i) as f32 / 255.0);
                if kind == SRGB { [light1(c[0]), light1(c[1]), light1(c[2]), c[3]] } else { c }
            }
            HALVES => std::array::from_fn(|i| full1((p as *const u16).add(i).read_unaligned())),
            ONE => [(p as *const f32).read_unaligned(), 0.0, 0.0, 1.0],
            _ => (p as *const [f32; 4]).read_unaligned(),
        }
    }
}
/// Numbers as they are kept; those of sRGB pictures are taken as they are.
unsafe fn raw(p: *mut u8, kind: i32, c: [f32; 4]) {
    unsafe {
        match kind {
            BYTES | SRGB => {
                for (i, c) in c.iter().enumerate() {
                    *p.add(i) = (c.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
                }
            }
            HALVES => {
                for (i, c) in c.iter().enumerate() {
                    (p as *mut u16).add(i).write_unaligned(half1(*c));
                }
            }
            ONE => (p as *mut f32).write_unaligned(c[0]),
            _ => (p as *mut [f32; 4]).write_unaligned(c),
        }
    }
}
unsafe fn set(p: *mut u8, kind: i32, c: [f32; 4]) {
    unsafe { raw(p, kind, if kind == SRGB { [dark1(c[0]), dark1(c[1]), dark1(c[2]), c[3]] } else { c }) }
}
/// Channels that a picture does not have stay as they were.
fn only(has: u32, c: [f32; 4], whole: bool) -> [f32; 4] {
    std::array::from_fn(|i| {
        if has >> i & 1 == 1 {
            c[i]
        } else if i == 3 {
            if whole { f32::from_bits(1) } else { 1.0 }
        } else {
            0.0
        }
    })
}

/// Pixels on their way into a picture, as pixelStorei() describes them.
struct Parcel<'a> {
    level: usize,
    x: usize,
    y: usize,
    z: usize,
    w: usize,
    h: usize,
    d: usize,
    format: u32,
    kind: u32,
    row: usize,
    high: usize,
    skip: [usize; 3],
    align: usize,
    flip: bool,
    times: bool,
    element: bool,
    data: &'a [u8],
}
/// How many numbers a format has, and how many bytes a pixel takes.
fn pixel(format: u32, kind: u32) -> (usize, usize) {
    let n = match format {
        0x1903 | 0x8d94 | 0x1902 | 0x1909 | 0x1906 => 1,
        0x8227 | 0x8228 | 0x190a | 0x84f9 => 2,
        0x1907 | 0x8d98 => 3,
        _ => 4,
    };
    (
        n,
        match kind {
            0x1400 | 0x1401 => n,
            0x1402 | 0x1403 | 0x140b | 0x8d61 => 2 * n,
            0x8033 | 0x8034 | 0x8363 => 2,
            0x8368 | 0x8c3b | 0x8c3e | 0x84fa => 4,
            0x8dad => 8,
            _ => 4 * n,
        },
    )
}
/// One pixel as numbers; whole numbers stay as they are when the picture is one of whole numbers.
unsafe fn unpack(p: *const u8, format: u32, kind: u32, whole: bool) -> [f32; 4] {
    unsafe {
        let n = pixel(format, kind).0;
        let short = || (p as *const u16).read_unaligned() as u32;
        let word = || (p as *const u32).read_unaligned();
        if format == 0x80e1 {
            let c = unpack(p, 0x1908, kind, whole);
            return [c[2], c[1], c[0], c[3]];
        }
        let part = |v: u32, at: u32, bits: u32| (v >> at & ((1 << bits) - 1)) as f32 / ((1u32 << bits) - 1) as f32;
        let small = |v: u32, bits: u32| {
            let e = v >> bits;
            let m = (v & ((1 << bits) - 1)) as f32 / (1u32 << bits) as f32;
            if e == 0 { m * 2f32.powi(-14) } else { (1.0 + m) * 2f32.powi(e as i32 - 15) }
        };
        match kind {
            0x8033 => {
                let v = short();
                return [part(v, 12, 4), part(v, 8, 4), part(v, 4, 4), part(v, 0, 4)];
            }
            0x8034 => {
                let v = short();
                return [part(v, 11, 5), part(v, 6, 5), part(v, 1, 5), part(v, 0, 1)];
            }
            0x8363 => {
                let v = short();
                return [part(v, 11, 5), part(v, 5, 6), part(v, 0, 5), 1.0];
            }
            0x8368 => {
                let v = word();
                return if whole {
                    [v & 1023, v >> 10 & 1023, v >> 20 & 1023, v >> 30].map(f32::from_bits)
                } else {
                    [part(v, 0, 10), part(v, 10, 10), part(v, 20, 10), part(v, 30, 2)]
                };
            }
            0x8c3b => {
                let v = word();
                return [small(v & 2047, 6), small(v >> 11 & 2047, 6), small(v >> 22, 5), 1.0];
            }
            0x8c3e => {
                let v = word();
                let s = 2f32.powi((v >> 27) as i32 - 24);
                return [(v & 511) as f32 * s, (v >> 9 & 511) as f32 * s, (v >> 18 & 511) as f32 * s, 1.0];
            }
            0x84fa => {
                let v = word();
                return [(v >> 8) as f32 / 16777215.0, f32::from_bits(v & 255), 0.0, 1.0];
            }
            0x8dad => return [(p as *const f32).read_unaligned(), f32::from_bits((p.add(4) as *const u32).read_unaligned() & 255), 0.0, 1.0],
            _ => {}
        }
        let one = |i: usize| -> f32 {
            match kind {
                0x1401 => {
                    let v = *p.add(i);
                    if whole { f32::from_bits(v as u32) } else { v as f32 / 255.0 }
                }
                0x1400 => {
                    let v = *(p as *const i8).add(i);
                    if whole { f32::from_bits(v as i32 as u32) } else { (v as f32 / 127.0).max(-1.0) }
                }
                0x1403 => {
                    let v = (p as *const u16).add(i).read_unaligned();
                    if whole { f32::from_bits(v as u32) } else { v as f32 / 65535.0 }
                }
                0x1402 => {
                    let v = (p as *const i16).add(i).read_unaligned();
                    if whole { f32::from_bits(v as i32 as u32) } else { (v as f32 / 32767.0).max(-1.0) }
                }
                0x1405 if !whole => (p as *const u32).add(i).read_unaligned() as f32 / u32::MAX as f32,
                0x140b | 0x8d61 => full1((p as *const u16).add(i).read_unaligned()),
                _ => (p as *const f32).add(i).read_unaligned(),
            }
        };
        match format {
            0x1909 => {
                let l = one(0);
                [l, l, l, 1.0]
            }
            0x190a => {
                let l = one(0);
                [l, l, l, one(1)]
            }
            0x1906 => [0.0, 0.0, 0.0, one(0)],
            _ => std::array::from_fn(|i| {
                if i < n {
                    one(i)
                } else if i == 3 {
                    if whole { f32::from_bits(1) } else { 1.0 }
                } else {
                    0.0
                }
            }),
        }
    }
}
impl Image {
    fn take(&self, q: &Parcel) -> Fault {
        let (format, kind) = if q.element { (0x1908, 0x1401) } else { (q.format, q.kind) };
        let (_, step) = pixel(format, kind);
        let (w, h, _) = self.size(q.level);
        let s = wide(self.kind);
        let row = (if q.row > 0 { q.row } else { q.w } * step).next_multiple_of(q.align.max(1));
        let layer = row * if q.high > 0 { q.high } else { q.h };
        let first = q.skip[2] * layer + q.skip[1] * row + q.skip[0] * step;
        if q.data.len() < first + (q.d - 1) * layer + (q.h - 1) * row + q.w * step {
            return Err("a picture has fewer pixels than its size says".into());
        }
        if q.x + q.w > w || q.y + q.h > h || q.level >= self.levels {
            return Err("pixels do not fit into their picture".into());
        }
        let same = !q.times
            && matches!(
                (self.kind, format, kind),
                (BYTES | SRGB, 0x1908, 0x1401) | (HALVES, 0x1908, 0x140b | 0x8d61) | (FULLS, 0x1908, 0x1406) | (ONE, 0x1903 | 0x1902, 0x1406)
            )
            && (self.has == 15 || self.kind == ONE);
        let rows = q.d * q.h;
        let group = 16usize.max(rows / 256);
        crew(rows.div_ceil(group), &|g| {
            for r in g * group..(g * group + group).min(rows) {
                let (z, y) = (r / q.h, r % q.h);
                let from = first + z * layer + if q.flip { q.h - 1 - y } else { y } * row;
                let from = &q.data[from..from + q.w * step];
                let to = self.at(q.level, q.x, q.y + y, q.z + z);
                if same {
                    unsafe { std::ptr::copy_nonoverlapping(from.as_ptr(), to, q.w * s) };
                    continue;
                }
                for x in 0..q.w {
                    unsafe {
                        let mut c = unpack(from.as_ptr().add(x * step), format, kind, self.kind == WHOLE);
                        if q.times {
                            for i in 0..3 {
                                c[i] *= c[3];
                            }
                        }
                        if let (0x84f9, Some(m)) = (format, self.mark(q.x + x, q.y + y, 0)) {
                            *m = c[1].to_bits() as u8;
                        }
                        raw(to.add(x * s), self.kind, only(self.has, c, self.kind == WHOLE));
                    }
                }
            }
        });
        Ok(())
    }
    /// The picture as a shader sees it.
    fn seen(&self) -> Tex {
        Tex {
            data: self.mem.p,
            kind: self.kind,
            dim: self.dim,
            w: self.w as i32,
            h: self.h as i32,
            d: self.d as i32,
            levels: self.levels as i32,
            wrap: [1; 3],
            mag: 1,
            min: 1,
            mip: 0,
            cmp: 0,
            aniso: 1.0,
            lod: [-1000.0, 1000.0],
            off: self.off,
            samples: self.samples as i32,
            shift: [0; 3],
        }
    }
    /// Every level from the one before it.
    fn mips(&self) {
        let mut t = self.seen();
        t.mip = 1;
        if t.dim == CUBE {
            t.dim = STACK;
        }
        let t = Seen(t);
        let s = wide(self.kind);
        for l in 1..self.levels {
            let (w, h, d) = self.size(l);
            let rows = d * h;
            let group = (4096 / w).max(1);
            let t = &t;
            crew(rows.div_ceil(group), &|g| {
                for r in g * group..(g * group + group).min(rows) {
                    let (z, y) = (r / h, r % h);
                    let v = k((y as f32 + 0.5) / h as f32);
                    let p2 = if self.dim == SOLID { k((z as f32 + 0.5) / d as f32) } else { k(z as f32) };
                    let to = self.at(l, 0, y, z);
                    for x in (0..w).step_by(8) {
                        unsafe {
                            let u = div(add(k(x as f32), of([0.5, 1.5, 2.5, 3.5, 4.5, 5.5, 6.5, 7.5])), k(w as f32));
                            let t: &Seen = t;
                            let c = texl(&t.0, &[u, v, p2], k(l as f32 - 1.0));
                            let c = c.map(arr);
                            for i in 0..8.min(w - x) {
                                set(to.add((x + i) * s), self.kind, std::array::from_fn(|q| c[q][i]));
                            }
                        }
                    }
                }
            });
        }
    }
}

/* ------------------------------------------------------------------------------------------------------------------- what is drawn */

struct Program {
    v: usize,
    f: usize,
    kills: bool,
    depth: bool,
    colors: Vec<(usize, bool)>,
    /** where what the second shader reads lies in what the first one writes, and whether it is the same all over */
    map: Vec<(i32, bool)>,
    units: [usize; 2],
    words: [usize; 2],
}
#[derive(Clone, Copy, PartialEq)]
struct Side {
    func: u32,
    r: u8,
    mask: u8,
    write: u8,
    fail: u32,
    zfail: u32,
    zpass: u32,
}
#[derive(Clone, Copy)]
struct Blend {
    eq: [u32; 2],
    how: [u32; 4],
    tint: [f32; 4],
}
#[derive(Clone)]
struct Pin {
    leaf: usize,
    n: usize,
    data: Option<Arc<Vec<u8>>>,
    kind: u32,
    size: usize,
    norm: bool,
    stride: usize,
    at: usize,
    divisor: usize,
    whole: bool,
    fixed: [f32; 4],
}
/// Where a triangle lies: its edges in 1/16 of a point, and how depth and everything else change over it.
struct Tri {
    a: [i32; 3],
    b: [i32; 3],
    c: [i64; 3],
    lo: [i16; 2],
    hi: [i16; 2],
    x: f32,
    y: f32,
    l1: [f32; 2],
    l2: [f32; 2],
    z: [f64; 3],
    w: [f32; 3],
    v: [u32; 3],
    own: u32,
    front: bool,
    dot: [f32; 3],
}
/// Some of the triangles of a draw, sorted by tiles: those of a tile are refs[starts[t]..starts[t + 1]].
#[derive(Default)]
struct Chunk {
    vars: Vec<f32>,
    tris: Vec<Tri>,
    tiles: [usize; 4],
    starts: Vec<u32>,
    refs: Vec<u32>,
}
struct Draw {
    program: Arc<Program>,
    fs: Option<Shader>,
    mode: u32,
    first: usize,
    count: usize,
    index: Option<(Arc<Vec<u8>>, u32)>,
    times: usize,
    pins: Vec<Pin>,
    words: Vec<u32>,
    tex: Vec<Tex>,
    /** what WebGPU has more */
    more: More,
    /** the pictures of `tex`, so that they stay until it is drawn */
    _keep: Vec<Arc<Image>>,
    view: [i32; 4],
    range: [f32; 2],
    clip: [i32; 4],
    flags: u32,
    depth_func: u32,
    blend: Option<Blend>,
    offset: [f32; 2],
    sides: [Side; 2],
    colors: u32,
    /** its colour can wait: nothing behind it is seen */
    solid: bool,
    /** nothing but depth */
    dark: bool,
    /** only the shader knows whether a point is there */
    late: bool,
    chunks: Vec<Cell>,
    per: usize,
}
unsafe impl Send for Draw {}
unsafe impl Sync for Draw {}
/// A place that one core fills and all others read later.
#[derive(Default)]
struct Cell(std::cell::UnsafeCell<Chunk>);
impl Draw {
    fn has(&self, bit: u32) -> bool {
        self.flags >> bit & 1 == 1
    }
}
/// What a draw of WebGPU says besides: a number for all vertices, the first copy, memory that the shaders read and write, how pictures are looked at
/// ([dim, layer, layers, sRGB or not]), and how each colour is mixed.
#[derive(Default)]
struct More {
    base: u32,
    copy: usize,
    /** how many of `bufs` are for the first shader */
    first: usize,
    bufs: Vec<Buf>,
    _keep: Vec<Arc<Vec<u8>>>,
    writes: bool,
    views: Vec<[i32; 4]>,
    mix: Vec<(Option<Blend>, u32)>,
}
unsafe impl Send for More {}
unsafe impl Sync for More {}
enum Op {
    Clear { mask: u32, clip: Option<[i32; 4]>, colors: u32, rgba: [f32; 4], depth: Option<f32>, write: u8, stencil: u8 },
    Wipe { color: usize, value: [f32; 4], colors: u32, clip: Option<[i32; 4]> },
    Draw(Box<Draw>),
}
#[derive(Clone)]
struct Spot {
    image: Arc<Image>,
    level: usize,
    layer: usize,
}
#[derive(Clone, Default)]
struct Target {
    colors: Vec<Option<Spot>>,
    depth: Option<Spot>,
    stencil: Option<Spot>,
    w: usize,
    h: usize,
    samples: usize,
}
#[derive(Default)]
struct Pass {
    ops: Vec<Op>,
    uses: HashSet<usize>,
    tris: usize,
    forget: u32,
}

#[derive(Default)]
struct Soft {
    images: HashMap<i32, Arc<Image>>,
    buffers: HashMap<i32, Arc<Vec<u8>>>,
    programs: HashMap<i32, Arc<Program>>,
    draw: Target,
    read: Target,
    pass: Pass,
    blank: Vec<Arc<Image>>,
    more: Option<More>,
}

pub struct Args<'a> {
    pub list: &'a [i32],
    pub at: usize,
}
impl Args<'_> {
    pub fn i(&mut self) -> i32 {
        self.at += 1;
        self.list[self.at - 1]
    }
    pub fn u(&mut self) -> usize {
        self.i().max(0) as usize
    }
    pub fn e(&mut self) -> u32 {
        self.i() as u32
    }
    pub fn f(&mut self) -> f32 {
        f32::from_bits(self.i() as u32)
    }
    pub fn b(&mut self) -> bool {
        self.i() != 0
    }
    pub fn four(&mut self) -> [i32; 4] {
        [self.i(), self.i(), self.i(), self.i()]
    }
}
fn meet(a: [i32; 4], b: [i32; 4]) -> [i32; 4] {
    let (x, y) = (a[0].max(b[0]), a[1].max(b[1]));
    [x, y, (a[0] + a[2]).min(b[0] + b[2]) - x, (a[1] + a[3]).min(b[1] + b[3]) - y]
}

impl Soft {
    fn run(&mut self, list: &[i32], blobs: &[&[u8]]) -> Fault {
        let mut at = 0;
        while at + 1 < list.len() {
            let (op, n) = (list[at], list[at + 1] as usize);
            let mut a = Args { list: &list[at + 2..at + 2 + n], at: 0 };
            at += n + 2;
            let blob = |i: i32| if i < 0 { None } else { Some(blobs[i as usize]) };
            match op {
                1 => {
                    let (id, dim, inner) = (a.i(), a.i(), a.e());
                    let (w, h, d, levels, samples) = (a.u(), a.u(), a.u(), a.u(), a.u());
                    let i = Image::new(dim, inner, w, h, d, levels, samples)?;
                    self.images.insert(id, Arc::new(i));
                }
                2 => {
                    let i = self.image(a.i())?;
                    if self.used(&i) {
                        self.finish(None)?;
                    }
                    let (level, x, y, z, w, h, d) = (a.u(), a.u(), a.u(), a.u(), a.u(), a.u(), a.u());
                    let (format, kind, row, high) = (a.e(), a.e(), a.u(), a.u());
                    let skip = [a.u(), a.u(), a.u()];
                    let align = a.u();
                    let (flip, times) = (a.b(), a.b());
                    let one = a.i();
                    i.take(&Parcel {
                        level,
                        x,
                        y,
                        z,
                        w,
                        h,
                        d,
                        format,
                        kind,
                        row,
                        high,
                        skip,
                        align,
                        flip,
                        times: times && (one == 1 || format == 0x1908),
                        element: one > 0,
                        data: blob(a.i()).unwrap_or(&[]),
                    })?;
                }
                3 => {
                    let i = self.image(a.i())?;
                    if self.used(&i) {
                        self.finish(None)?;
                    }
                    i.mips();
                }
                4 => {
                    let (id, size, _, b) = (a.i(), a.u(), a.i(), a.i());
                    self.buffers.insert(id, Arc::new(blob(b).map_or_else(|| vec![0; size], |d| d.to_vec())));
                }
                5 => {
                    let (id, to) = (a.i(), a.u());
                    let d = blob(a.i()).unwrap_or(&[]);
                    let b = Arc::make_mut(self.buffers.get_mut(&id).ok_or("a buffer without a size")?);
                    if to + d.len() > b.len() {
                        return Err("a buffer is too small".into());
                    }
                    b[to..to + d.len()].copy_from_slice(d);
                }
                6 => {
                    self.images.remove(&a.i());
                }
                7 => {
                    self.buffers.remove(&a.i());
                }
                8 => self.program(&mut a),
                9 => {
                    let read = a.b();
                    if !read {
                        self.finish(None)?;
                    }
                    let t = self.target(&mut a)?;
                    if read { self.read = t } else { self.draw = t }
                }
                10 => {
                    let mask = a.u() as u32;
                    let cut = a.b();
                    let clip = a.four();
                    let clip = cut.then(|| meet(clip, [0, 0, self.draw.w as i32, self.draw.h as i32]));
                    let colors = a.e();
                    let rgba = [a.f(), a.f(), a.f(), a.f()];
                    let (dm, depth, write, stencil) = (a.b(), a.f(), a.i() as u8, a.i() as u8);
                    self.pass.ops.push(Op::Clear {
                        mask,
                        clip,
                        colors: if mask & 0x4000 != 0 { colors } else { 0 },
                        rgba,
                        depth: (mask & 0x100 != 0 && dm).then_some(depth),
                        write: if mask & 0x400 != 0 { write } else { 0 },
                        stencil,
                    });
                }
                11 => {
                    let (kind, i) = (a.i(), a.u());
                    let v = [a.f(), a.f(), a.f(), a.f()];
                    let cut = a.b();
                    let clip = a.four();
                    let clip = cut.then(|| meet(clip, [0, 0, self.draw.w as i32, self.draw.h as i32]));
                    let (colors, dm, write) = (a.e(), a.b(), a.i() as u8);
                    self.pass.ops.push(match kind {
                        0 | 1 => Op::Wipe { color: i, value: v, colors, clip },
                        2 => Op::Clear { mask: 0x100, clip, colors: 0, rgba: [0.0; 4], depth: dm.then_some(v[0]), write: 0, stencil: 0 },
                        _ => Op::Clear { mask: 0x400, clip, colors: 0, rgba: [0.0; 4], depth: None, write, stencil: v[0].to_bits() as u8 },
                    });
                }
                12 => {
                    let (s, d) = (a.four(), a.four());
                    let (mask, filter) = (a.e(), a.e());
                    let cut = a.b();
                    let clip = a.four();
                    self.finish(None)?;
                    let whole = [0, 0, self.draw.w as i32, self.draw.h as i32];
                    let clip = if cut { meet(clip, whole) } else { whole };
                    let (read, draw) = (self.read.clone(), self.draw.clone());
                    if mask & 0x4000 != 0
                        && let Some(Some(f)) = read.colors.first()
                    {
                        for t in draw.colors.iter().flatten() {
                            blit(f, t, s, d, clip, filter == 0x2601);
                        }
                    }
                    if mask & 0x100 != 0
                        && let (Some(f), Some(t)) = (&read.depth, &draw.depth)
                    {
                        blit(f, t, s, d, clip, false);
                    }
                    if mask & 0x400 != 0
                        && let (Some(f), Some(t)) = (&read.stencil, &draw.stencil)
                    {
                        for y in clip[1]..clip[1] + clip[3] {
                            for x in clip[0]..clip[0] + clip[2] {
                                if let (Some(p), Some(q)) = (f.image.mark(x as usize, y as usize, 0), t.image.mark(x as usize, y as usize, 0)) {
                                    unsafe { *q = *p }
                                }
                            }
                        }
                    }
                }
                13 => {
                    let i = self.image(a.i())?;
                    self.finish(None)?;
                    let (level, layer, x, y) = (a.u(), a.u(), a.i(), a.i());
                    let (fx, fy, w, h) = (a.i(), a.i(), a.i(), a.i());
                    let Some(Some(f)) = self.read.colors.first().cloned().map(|c| c.or(self.read.depth.clone())) else { continue };
                    let f = if i.kind == ONE && f.image.kind != ONE { self.read.depth.clone().unwrap_or(f) } else { f };
                    let (iw, ih, _) = i.size(level);
                    blit(&f, &Spot { image: i, level, layer }, [fx, fy, fx + w, fy + h], [x, y, x + w, y + h], [0, 0, iw as i32, ih as i32], false);
                }
                14 => {
                    let read = a.b();
                    let bits = a.e();
                    if !read {
                        self.pass.forget |= bits;
                    }
                }
                15 => self.record(&mut a)?,
                16 => {
                    self.finish(None)?;
                    let (id, to) = (a.i(), a.u());
                    let (x, y, w, h, format, kind) = (a.u(), a.u(), a.u(), a.u(), a.e(), a.e());
                    let mut out = vec![0; w * h * pixel(format, kind).1];
                    self.pixels(x, y, w, h, format, kind, 1, &mut out)?;
                    let b = Arc::make_mut(self.buffers.get_mut(&id).ok_or("a buffer without a size")?);
                    let n = out.len().min(b.len().saturating_sub(to));
                    b[to..to + n].copy_from_slice(&out[..n]);
                }
                17 => {
                    let (f, t) = (a.i(), a.i());
                    let (from, to, n) = (a.u(), a.u(), a.u());
                    let d = self.buffers.get(&f).ok_or("a buffer without a size")?[from..from + n].to_vec();
                    Arc::make_mut(self.buffers.get_mut(&t).ok_or("a buffer without a size")?)[to..to + n].copy_from_slice(&d);
                }
                18 => {
                    let (base, copy, first, stores) = (a.e(), a.u(), a.u(), a.b());
                    let (bufs, keep, writes) = self.memory(&mut a)?;
                    let n = a.u();
                    let views = (0..n).map(|_| a.four()).collect();
                    let n = a.u();
                    let mix = (0..n)
                        .map(|_| {
                            let (on, b) = (a.b(), Blend { eq: [a.e(), a.e()], how: [a.e(), a.e(), a.e(), a.e()], tint: [a.f(), a.f(), a.f(), a.f()] });
                            (on.then_some(b), a.e())
                        })
                        .collect();
                    self.more = Some(More { base, copy, first, bufs, _keep: keep, writes: writes || stores, views, mix });
                }
                19 => self.compute(&mut a)?,
                // from a picture into memory
                20 => {
                    self.finish(None)?;
                    let i = self.image(a.i())?;
                    let (level, x, y, z, w, h, d) = (a.u(), a.u(), a.u(), a.u(), a.u(), a.u(), a.u());
                    let (format, kind, id, off, row, high) = (a.e(), a.e(), a.i(), a.u(), a.u(), a.u());
                    let b = Arc::make_mut(self.buffers.get_mut(&id).ok_or("a buffer without a size")?);
                    for l in 0..d {
                        let from = off + l * row * high;
                        if from > b.len() {
                            return Err("a buffer is too small".into());
                        }
                        give(&Spot { image: i.clone(), level, layer: z + l }, [x, y, w, h], format, kind, row, &mut b[from..])?;
                    }
                }
                // from a picture into another
                21 => {
                    self.finish(None)?;
                    let (f, fl, fx, fy, fz) = (self.image(a.i())?, a.u(), a.u(), a.u(), a.u());
                    let (t, tl, tx, ty, tz) = (self.image(a.i())?, a.u(), a.u(), a.u(), a.u());
                    let (w, h, d) = (a.u(), a.u(), a.u());
                    let s = wide(f.kind);
                    if s != wide(t.kind) || f.samples != t.samples {
                        return Err("a picture is copied into one of another kind".into());
                    }
                    if f.samples > 0 {
                        let n = f.w.div_ceil(T) * f.h.div_ceil(T) * T * T * f.samples;
                        unsafe { std::ptr::copy_nonoverlapping(f.mem.p, t.mem.p, n * s) };
                        if let (Some(p), Some(q)) = (&f.marks, &t.marks) {
                            unsafe { std::ptr::copy_nonoverlapping(p.p, q.p, n) };
                        }
                        continue;
                    }
                    crew(d * h, &|r| {
                        let (z, y) = (r / h, r % h);
                        unsafe {
                            std::ptr::copy(f.at(fl, fx, fy + y, fz + z), t.at(tl, tx, ty + y, tz + z), w * s);
                            if let (Some(p), Some(q)) = (f.mark(fx, fy + y, 0), t.mark(tx, ty + y, 0)) {
                                std::ptr::copy(p, q, w);
                            }
                        }
                    });
                }
                // from memory into a picture
                22 => {
                    let i = self.image(a.i())?;
                    if self.used(&i) {
                        self.finish(None)?;
                    }
                    let (level, x, y, z, w, h, d) = (a.u(), a.u(), a.u(), a.u(), a.u(), a.u(), a.u());
                    let (format, kind, id, off, row, high) = (a.e(), a.e(), a.i(), a.u(), a.u(), a.u());
                    let b = self.buffers.get(&id).ok_or("a buffer without a size")?;
                    let row = row / pixel(format, kind).1;
                    i.take(&Parcel {
                        level,
                        x,
                        y,
                        z,
                        w,
                        h,
                        d,
                        format,
                        kind,
                        row,
                        high,
                        skip: [0; 3],
                        align: 1,
                        flip: false,
                        times: false,
                        element: false,
                        data: b.get(off..).unwrap_or(&[]),
                    })?;
                }
                // the same pixels under another number, seen as colours of a screen or as they are
                23 => {
                    let (id, i, inner) = (a.i(), self.image(a.i())?, a.e());
                    let (kind, has) = kept(inner)?;
                    if wide(kind) != wide(i.kind) {
                        return Err("a picture is seen as one of another kind".into());
                    }
                    let mem = Mem { p: i.mem.p, layout: Layout::new::<()>() };
                    self.images.insert(
                        id,
                        Arc::new(Image {
                            mem,
                            dim: i.dim,
                            w: i.w,
                            h: i.h,
                            d: i.d,
                            levels: i.levels,
                            samples: i.samples,
                            kind,
                            has,
                            off: i.off,
                            marks: None,
                            _of: Some(i),
                        }),
                    );
                }
                _ => return Err(format!("command {op}")),
            }
        }
        Ok(())
    }
    /// The memory that shaders use, as it stands in the list: which buffer, where it begins, how much of it, and whether they write.
    fn memory(&mut self, a: &mut Args) -> Result<(Vec<Buf>, Vec<Arc<Vec<u8>>>, bool), String> {
        let n = a.u();
        let all: Vec<(i32, usize, usize, bool)> = (0..n).map(|_| (a.i(), a.u(), a.u(), a.b())).collect();
        // what still has to be drawn keeps what it was given
        for q in &all {
            if q.3 {
                Arc::make_mut(self.buffers.get_mut(&q.0).ok_or("a buffer without a size")?);
            }
        }
        let mut keep: Vec<Arc<Vec<u8>>> = Vec::new();
        let mut bufs = Vec::new();
        for (id, off, size, write) in &all {
            let b = self.buffers.get(id).ok_or("a buffer without a size")?;
            let n = (*size).min(b.len().saturating_sub(*off)) / 4;
            bufs.push(Buf { p: unsafe { b.as_ptr().add((*off).min(b.len())) } as *mut u32, n: n as u32 });
            if !write {
                keep.push(b.clone());
            }
        }
        Ok((bufs, keep, all.iter().any(|q| q.3)))
    }
    /// A compute shader for all of its groups. Where they do not talk to each other, one after the other goes into the eight places.
    fn compute(&mut self, a: &mut Args) -> Fault {
        self.finish(None)?;
        let f = ready(a.u())?;
        let (n, s) = ([a.u(), a.u(), a.u()], [a.u(), a.u(), a.u()]);
        let (apart, room) = (a.b(), a.u());
        let (mut bufs, keep, _) = self.memory(a)?;
        let nt = a.u();
        let views: Vec<[i32; 4]> = (0..nt).map(|_| a.four()).collect();
        let mut hold = Vec::new();
        let mut tex: Vec<Tex> = Vec::new();
        for v in views {
            let t = self.texture(a, &mut hold);
            tex.push(turn(t, v));
        }
        self.pass.uses.clear();
        drop(keep);
        let (size, groups) = (s[0] * s[1] * s[2], n[0] * n[1] * n[2]);
        let word = |v: usize| f32::from_bits(v as u32);
        // what the eight get: their place among all, in the group, its number, whether they are there, the group, how many groups
        let fill = |input: &mut [F; 14], from: usize, all: usize| {
            let mut c = [[0f32; 8]; 14];
            for l in 0..8 {
                let i = from + l;
                let (g, q) = (i / size, i % size);
                let (g, q) = if i < all { (g, q) } else { (from / size, from % size) };
                let w = [g % n[0], g / n[0] % n[1], g / n[0] / n[1]];
                let p = [q % s[0], q / s[0] % s[1], q / s[0] / s[1]];
                for k in 0..3 {
                    (c[k][l], c[3 + k][l], c[8 + k][l], c[11 + k][l]) = (word(w[k] * s[k] + p[k]), word(p[k]), word(w[k]), word(n[k]));
                }
                (c[6][l], c[7][l]) = (word(q), if i < all { f32::from_bits(!0) } else { 0.0 });
            }
            *input = c.map(of);
        };
        let (tp, bp) = (Raw(tex.as_mut_ptr()), Raw(bufs.as_mut_ptr()));
        if apart {
            let total = size * groups;
            crew(total.div_ceil(512), &|c| {
                let mut input = [zero(); 14];
                for from in (c * 512..(c * 512 + 512).min(total)).step_by(8) {
                    fill(&mut input, from, total);
                    let env = Env { u: std::ptr::null(), i: input.as_ptr(), t: unsafe { tp.at(0) }, b: unsafe { bp.at(0) } };
                    unsafe { f(std::hint::black_box(&env), std::ptr::without_provenance_mut(1)) };
                }
            });
            return Ok(());
        }
        let (count, each) = (bufs.len(), size.div_ceil(8));
        let part = (256 / size).max(1);
        crew(groups.div_ceil(part), &|c| {
            let mut input = vec![[zero(); 14]; each];
            let mut own = vec![0u32; room];
            let mut bufs: Vec<Buf> = (0..count).map(|i| unsafe { *bp.at(i) }).collect();
            bufs.push(Buf { p: own.as_mut_ptr(), n: room as u32 });
            for g in c * part..(c * part + part).min(groups) {
                own.fill(0);
                for (i, q) in input.iter_mut().enumerate() {
                    fill(q, g * size + 8 * i, g * size + size);
                }
                let envs: Vec<Env> = input.iter().map(|q| Env { u: std::ptr::null(), i: q.as_ptr(), t: unsafe { tp.at(0) }, b: bufs.as_ptr() }).collect();
                unsafe { f(std::hint::black_box(envs.as_ptr()), std::ptr::without_provenance_mut(each)) };
            }
        });
        Ok(())
    }
    fn image(&self, id: i32) -> Result<Arc<Image>, String> {
        self.images.get(&id).cloned().ok_or_else(|| "a picture without a size".to_string())
    }
    fn used(&self, i: &Arc<Image>) -> bool {
        self.pass.uses.contains(&(i.mem.p as usize))
            || (!self.pass.ops.is_empty() && self.draw.colors.iter().flatten().chain(&self.draw.depth).any(|s| s.image.mem.p == i.mem.p))
    }
    fn target(&self, a: &mut Args) -> Result<Target, String> {
        let n = a.u();
        let mut one = || -> Result<Option<Spot>, String> {
            let (id, level, layer) = (a.i(), a.u(), a.u());
            if id < 0 {
                return Ok(None);
            }
            Ok(Some(Spot { image: self.image(id)?, level, layer }))
        };
        let colors = (0..n).map(|_| one()).collect::<Result<Vec<_>, _>>()?;
        let (depth, stencil) = (one()?, one()?);
        let first = colors.iter().flatten().chain(&depth).chain(&stencil).next().cloned();
        let (w, h, samples) = first.map_or((1, 1, 0), |s| {
            let (w, h, _) = s.image.size(s.level);
            (w, h, s.image.samples)
        });
        Ok(Target { colors, depth, stencil: stencil.filter(|s| s.image.marks.is_some()), w, h, samples })
    }
    fn program(&mut self, a: &mut Args) {
        let id = a.i();
        let (v, f, _) = (a.u(), a.u(), a.i());
        let words = [a.u(), a.u()];
        let units = [a.u(), a.u()];
        let (kills, depth, _, _) = (a.b(), a.b(), a.b(), a.u());
        let n = a.u();
        let colors = (0..n).map(|_| (a.u(), a.b())).collect();
        let n = a.u();
        let map = (0..n).map(|_| (a.i(), a.b())).collect();
        self.programs.insert(id, Arc::new(Program { v, f, kills, depth, colors, map, units, words }));
    }
    /// A picture as it stands in the list of a draw, with the way it is looked at.
    fn texture(&mut self, a: &mut Args, keep: &mut Vec<Arc<Image>>) -> Tex {
        let id = a.i();
        let wrap = [a.e(), a.e(), a.e()];
        let (min, mag, cmp, func) = (a.e(), a.e(), a.e(), a.e());
        let lod = [a.f(), a.f()];
        let (first, last, aniso) = (a.u(), a.i(), a.f());
        let i = match self.images.get(&id) {
            Some(i) => i.clone(),
            // nothing is bound: black
            None => {
                if self.blank.is_empty() {
                    self.blank = [FLAT, CUBE, SOLID, STACK]
                        .map(|d| {
                            let i = Image::new(d, 0x8058, 1, 1, 1, 1, 0).unwrap();
                            for z in 0..i.d {
                                unsafe { raw(i.at(0, 0, 0, z), BYTES, [0.0, 0.0, 0.0, 1.0]) }
                            }
                            Arc::new(i)
                        })
                        .to_vec();
                }
                let i = self.blank[if id < 0 { wrap[0] as usize & 3 } else { 0 }].clone();
                let t = i.seen();
                keep.push(i);
                return t;
            }
        };
        self.pass.uses.insert(i.mem.p as usize);
        let mut t = i.seen();
        let how = |w: u32| match w {
            0x2901 => 0,
            0x8370 => 2,
            _ => 1,
        };
        t.wrap = wrap.map(how);
        t.mag = (mag == 0x2601) as i32;
        t.min = matches!(min, 0x2601 | 0x2701 | 0x2703) as i32;
        t.mip = match min {
            0x2700 | 0x2701 => 1,
            0x2702 | 0x2703 => 2,
            _ => 0,
        };
        t.lod = lod;
        t.aniso = aniso;
        t.cmp = if cmp == 0x884e { (func - 0x200 + 1) as i32 } else { 0 };
        let first = first.min(i.levels - 1);
        if first > 0 {
            t.off.copy_within(first.., 0);
            (t.w, t.h) = ((t.w >> first).max(1), (t.h >> first).max(1));
            if t.dim == SOLID {
                t.d = (t.d >> first).max(1);
            }
        }
        t.levels = (last.max(first as i32) - first as i32 + 1).min((i.levels - first) as i32);
        keep.push(i);
        t
    }
    fn record(&mut self, a: &mut Args) -> Fault {
        let (mode, first, count, kind, index, times) = (a.e(), a.u(), a.u(), a.e(), a.i(), a.u());
        let program = self.programs.get(&a.i()).ok_or("a program that was not linked")?.clone();
        let view = a.four();
        let range = [a.f(), a.f()];
        let cut = a.b();
        let scissor = a.four();
        let flags = a.e();
        let depth_func = a.e();
        let blend = Blend { eq: [a.e(), a.e()], how: [a.e(), a.e(), a.e(), a.e()], tint: [a.f(), a.f(), a.f(), a.f()] };
        let offset = [a.f(), a.f()];
        let mut side = || Side { func: a.e(), r: a.i().clamp(0, 255) as u8, mask: a.i() as u8, write: a.i() as u8, fail: a.e(), zfail: a.e(), zpass: a.e() };
        let sides = [side(), side()];
        let (np, nt, nw) = (a.u(), a.u(), a.u());
        let pins = (0..np)
            .map(|_| {
                let (_, leaf, n, b, kind, size, norm, stride, at, divisor, whole) = (a.i(), a.u(), a.u(), a.i(), a.e(), a.u(), a.b(), a.u(), a.u(), a.u(), a.b());
                Pin { leaf, n, data: self.buffers.get(&b).cloned(), kind, size, norm, stride, at, divisor, whole, fixed: [a.f(), a.f(), a.f(), a.f()] }
            })
            .collect();
        let mut keep = Vec::new();
        let more = self.more.take().unwrap_or_default();
        let tex = (0..nt)
            .map(|i| {
                let t = self.texture(a, &mut keep);
                more.views.get(i).map_or(t, |v| turn(t, *v))
            })
            .collect();
        let words = a.list[a.at..a.at + nw].iter().map(|w| *w as u32).collect();
        let t = &self.draw;
        let mut clip = meet(view, [0, 0, t.w as i32, t.h as i32]);
        if cut {
            clip = meet(clip, scissor);
        }
        if clip[2] <= 0 || clip[3] <= 0 || flags >> 15 & 1 == 1 {
            return Ok(());
        }
        let bit = |b: u32| flags >> b & 1 == 1;
        let colors = flags >> 8 & 15;
        let paints = colors != 0 && program.colors.iter().any(|c| matches!(t.colors.get(c.0), Some(Some(_))));
        let late = program.kills || program.depth || more.writes || (bit(5) && t.samples > 0);
        let index = if kind != 0 { Some((self.buffers.get(&index).ok_or("no list of vertices")?.clone(), kind)) } else { None };
        let blend = bit(0).then_some(blend);
        let solid = paints && !late && blend.is_none() && colors == 15 && more.mix.iter().all(|m| m.0.is_none() && m.1 == 15);
        let writes = more.writes;
        let prims = match mode {
            4 => count / 3,
            5 | 6 => count.saturating_sub(2),
            1 => count / 2,
            3 => count.saturating_sub(1),
            _ => count,
        };
        if prims == 0 {
            return Ok(());
        }
        self.pass.tris += prims * times;
        self.pass.ops.push(Op::Draw(Box::new(Draw {
            program,
            fs: None,
            mode,
            first,
            count,
            index,
            times,
            pins,
            words,
            tex,
            more,
            _keep: keep,
            view,
            range,
            clip,
            flags,
            depth_func,
            blend,
            offset,
            sides,
            colors,
            solid,
            dark: !paints && !late,
            late,
            chunks: Vec::new(),
            per: 0,
        })));
        // many triangles are drawn in portions, so that they need not all be there at once
        if writes || self.pass.tris > 6_000_000 {
            let f = std::mem::take(&mut self.pass.forget);
            self.finish(None)?;
            self.pass.forget = f;
        }
        Ok(())
    }

    /// Draws what has gathered for the target. `out`: the finished picture of the first colour goes there, from the top, and nothing is kept.
    fn finish(&mut self, out: Option<&mut [u8]>) -> Fault {
        let mut pass = std::mem::take(&mut self.pass);
        let t = &self.draw;
        if pass.ops.is_empty() && out.is_none() {
            return Ok(());
        }
        // what a full clear covers need not be drawn before it
        if let Some(i) = pass.ops.iter().rposition(|o| matches!(o, Op::Clear { mask, clip: None, colors: 15, depth, .. } if mask & 0x4000 != 0 && (depth.is_some() || t.depth.is_none()) && (t.stencil.is_none() || mask & 0x400 != 0)) && t.colors.iter().flatten().count() < 9) { pass.ops.drain(..i); }
        let mut shaders = HashMap::new();
        for o in &mut pass.ops {
            if let Op::Draw(d) = o {
                let p = &d.program;
                let mut get = |i: usize| -> Result<Shader, String> {
                    if let Some(f) = shaders.get(&i) {
                        return Ok(*f);
                    }
                    let f = ready(i)?;
                    shaders.insert(i, f);
                    Ok(f)
                };
                get(p.v)?;
                if !d.dark {
                    d.fs = Some(get(p.f)?);
                }
                d.plan();
            }
        }
        let mut work = Vec::new();
        for (i, o) in pass.ops.iter().enumerate() {
            if let Op::Draw(d) = o {
                work.extend((0..d.chunks.len()).map(|c| (i, c)));
            }
        }
        let grid = (t.w.div_ceil(T), t.h.div_ceil(T));
        let ops = &pass.ops;
        crew(work.len(), &|n| {
            if let Op::Draw(d) = &ops[work[n].0] {
                let c = d.shape(shaders[&d.program.v], work[n].1, t, grid);
                unsafe { *d.chunks[work[n].1].0.get() = c }
            }
        });
        for o in &mut pass.ops {
            if let Op::Draw(d) = o {
                d.chunks.retain_mut(|c| !c.0.get_mut().refs.is_empty());
            }
        }
        pass.ops.retain(|o| !matches!(o, Op::Draw(d) if d.chunks.is_empty()));
        let ops: Vec<Step> = pass
            .ops
            .iter()
            .map(|o| match o {
                Op::Draw(d) => Step { op: o, chunks: d.chunks.iter().map(|c| unsafe { &*c.0.get() }).collect() },
                _ => Step { op: o, chunks: Vec::new() },
            })
            .collect();
        // what is cleared at once need not be read
        let first = pass.ops.first();
        let fresh = (
            matches!(first, Some(Op::Clear { clip: None, colors: 15, .. })),
            matches!(first, Some(Op::Clear { clip: None, depth: Some(_), .. })),
            matches!(first, Some(Op::Clear { clip: None, write: 255, .. })),
        );
        let out = out.map(|o| Raw(o.as_mut_ptr()));
        let job = Paint { t, ops, fresh, forget: pass.forget, out };
        crew(grid.0 * grid.1, &|n| TILE.with(|s| job.tile(&mut s.borrow_mut(), n % grid.0, n / grid.0)));
        Ok(())
    }
    fn pixels(&mut self, x: usize, y: usize, w: usize, h: usize, format: u32, kind: u32, align: usize, out: &mut [u8]) -> Fault {
        self.finish(None)?;
        let Some(s) = self.read.colors.first().cloned().flatten().or(self.read.depth.clone()) else { return Ok(()) };
        let row = (w * pixel(format, kind).1).next_multiple_of(align.max(1));
        give(&s, [x, y, w, h], format, kind, row, out)
    }
    /// What the canvas shows, from the top. `how`: 0 for a picture from below, 1 for one from the top, 2 for one from the top without transparency
    fn show(&mut self, id: i32, out: &mut [u8], how: usize) -> Fault {
        let i = self.image(id)?;
        if out.len() < i.w * i.h * 4 {
            return Err("the picture does not fit".into());
        }
        if how == 0 && !self.pass.ops.is_empty() && matches!(self.draw.colors.first(), Some(Some(s)) if Arc::ptr_eq(&s.image, &i)) {
            return self.finish(Some(out));
        }
        self.finish(None)?;
        let to = Raw(out.as_mut_ptr());
        crew(i.h, &|y| {
            for x in 0..i.w {
                unsafe {
                    let mut c = [0.0f32; 4];
                    let n = i.samples.max(1);
                    for s in 0..n {
                        let q = i.get(0, x, y, 0, s);
                        for (a, b) in c.iter_mut().zip(q) {
                            *a += b / n as f32;
                        }
                    }
                    if how == 2 {
                        c[3] = 1.0;
                    }
                    raw(to.at((if how == 0 { i.h - 1 - y } else { y } * i.w + x) * 4), BYTES, c);
                }
            }
        });
        Ok(())
    }
}
/// Pixels of a picture as somebody wants them.
fn give(s: &Spot, [x, y, w, h]: [usize; 4], format: u32, kind: u32, row: usize, out: &mut [u8]) -> Fault {
    let (n, step) = pixel(format, kind);
    if h == 0 || w == 0 {
        return Ok(());
    }
    if out.len() < row * (h - 1) + w * step {
        return Err("the pixels do not fit into what is there for them".into());
    }
    if step
        != n * match kind {
            0x1400 | 0x1401 => 1,
            0x1402 | 0x1403 | 0x140b | 0x8d61 => 2,
            _ => 4,
        }
    {
        return Err(format!("pixels of the kind 0x{kind:x} cannot be written"));
    }
    let (iw, ih, _) = s.image.size(s.level);
    let to = Raw(out.as_mut_ptr());
    crew(h, &|r| {
        for i in 0..w {
            if x + i >= iw || y + r >= ih {
                continue;
            }
            unsafe {
                let mut c = s.image.get(s.level, x + i, y + r, s.layer, 0);
                if s.image.kind == SRGB {
                    c = [dark1(c[0]), dark1(c[1]), dark1(c[2]), c[3]];
                }
                if format == 0x80e1 {
                    c.swap(0, 2);
                }
                let to = to.at(r * row + i * step);
                for (q, c) in c.iter().enumerate().take(n) {
                    match kind {
                        0x1401 => *to.add(q) = if s.image.kind == WHOLE { c.to_bits() as u8 } else { (c.clamp(0.0, 1.0) * 255.0 + 0.5) as u8 },
                        0x1400 => *to.add(q) = if s.image.kind == WHOLE { c.to_bits() as u8 } else { (c.clamp(-1.0, 1.0) * 127.0).round() as i8 as u8 },
                        0x1402 | 0x1403 => {
                            (to as *mut u16).add(q).write_unaligned(if s.image.kind == WHOLE { c.to_bits() as u16 } else { (c.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16 })
                        }
                        0x140b | 0x8d61 => (to as *mut u16).add(q).write_unaligned(half1(*c)),
                        _ => (to as *mut f32).add(q).write_unaligned(*c),
                    }
                }
            }
        }
    });
    Ok(())
}
/// A picture as a view of WebGPU shows it.
fn turn(mut t: Tex, v: [i32; 4]) -> Tex {
    let [dim, layer, layers, srgb] = v;
    if layer > 0 {
        for l in 0..t.levels as usize {
            t.off[l] += layer * (t.w >> l).max(1) * (t.h >> l).max(1);
        }
    }
    if t.dim != SOLID {
        (t.dim, t.d) = (dim, layers);
    }
    if t.kind == BYTES || t.kind == SRGB {
        t.kind = if srgb != 0 { SRGB } else { BYTES };
    }
    t
}
/// Copies a part of a picture to a part of another; samples are mixed.
fn blit(f: &Spot, t: &Spot, s: [i32; 4], d: [i32; 4], clip: [i32; 4], smooth: bool) {
    let (a, b) = (&f.image, &t.image);
    let (fw, fh, _) = a.size(f.level);
    let (x0, x1, y0, y1) = (d[0].min(d[2]).max(clip[0]), d[0].max(d[2]).min(clip[0] + clip[2]), d[1].min(d[3]).max(clip[1]), d[1].max(d[3]).min(clip[1] + clip[3]));
    if x1 <= x0 || y1 <= y0 || b.samples > 0 {
        return;
    }
    let same = s[2] - s[0] == d[2] - d[0] && s[3] - s[1] == d[3] - d[1];
    let (sx, sy) = ((s[2] - s[0]) as f32 / (d[2] - d[0]) as f32, (s[3] - s[1]) as f32 / (d[3] - d[1]) as f32);
    let step = wide(b.kind);
    let copy = same && a.kind == b.kind && a.samples == 0 && b.has == a.has;
    let n = a.samples.max(1);
    let point = |x: i32, y: i32| -> [f32; 4] {
        let (x, y) = (x.clamp(0, fw as i32 - 1) as usize, y.clamp(0, fh as i32 - 1) as usize);
        let mut c = [0.0f32; 4];
        if b.kind == WHOLE || b.kind == ONE {
            return unsafe { a.get(f.level, x, y, f.layer, 0) };
        }
        for i in 0..n {
            let q = unsafe { a.get(f.level, x, y, f.layer, i) };
            for (c, q) in c.iter_mut().zip(q) {
                *c += q / n as f32;
            }
        }
        c
    };
    crew((y1 - y0) as usize, &|r| {
        let y = y0 + r as i32;
        let to = b.at(t.level, x0 as usize, y as usize, t.layer);
        if copy {
            let (fx, fy) = (s[0] + x0 - d[0], s[1] + y - d[1]);
            if fx >= 0 && fy >= 0 && fx + x1 - x0 <= fw as i32 && fy < fh as i32 {
                unsafe { std::ptr::copy(a.at(f.level, fx as usize, fy as usize, f.layer), to, (x1 - x0) as usize * step) };
                return;
            }
        }
        for x in x0..x1 {
            let c = if same {
                point(s[0] + x - d[0], s[1] + y - d[1])
            } else {
                let (u, v) = (s[0] as f32 + (x as f32 + 0.5 - d[0] as f32) * sx, s[1] as f32 + (y as f32 + 0.5 - d[1] as f32) * sy);
                if !smooth {
                    point(u.floor() as i32, v.floor() as i32)
                } else {
                    let (u, v) = (u - 0.5, v - 0.5);
                    let (x, y, p, q) = (u.floor() as i32, v.floor() as i32, u - u.floor(), v - v.floor());
                    let c = [point(x, y), point(x + 1, y), point(x, y + 1), point(x + 1, y + 1)];
                    std::array::from_fn(|i| (c[0][i] * (1.0 - p) + c[1][i] * p) * (1.0 - q) + (c[2][i] * (1.0 - p) + c[3][i] * p) * q)
                }
            };
            unsafe { set(to.add((x - x0) as usize * step), b.kind, only(b.has, c, b.kind == WHOLE)) };
        }
    });
}

/* ------------------------------------------------------------------------------------------------------------ vertices and triangles */

/// The eight numbers of a leaf for the vertices (or copies) `i`.
unsafe fn fetch(p: &Pin, c: usize, i: F) -> F {
    unsafe {
        let Some(d) = &p.data else { return k(p.fixed[c]) };
        if c >= p.size {
            return if c == 3 { if p.whole { ki(1) } else { k(1.0) } } else { zero() };
        }
        let one = match p.kind {
            0x1400 | 0x1401 => 1,
            0x1402 | 0x1403 | 0x140b => 2,
            _ => 4,
        };
        let packed = matches!(p.kind, 0x8368 | 0x8d9f);
        let len = if packed { 4 } else { one * p.size };
        let stride = if p.stride > 0 { p.stride } else { len };
        if d.len() < p.at + len {
            return zero();
        }
        let last = ki(((d.len() - p.at - len) / stride) as i32);
        let i = umin(i, last);
        let base = d.as_ptr().add(p.at);
        if one == 4 && !packed && stride % 4 == 0 && d.len() < 1 << 31 {
            let v = gather(base, iadd(imul(i, ki(stride as i32 / 4)), ki(c as i32)));
            return match p.kind {
                0x1406 => v,
                _ if p.whole => v,
                0x1404 => itof(v),
                _ => utof(v),
            };
        }
        let i = arr(i);
        of(std::array::from_fn(|n| {
            let q = base.add(i[n].to_bits() as usize * stride);
            if packed {
                let v = (q as *const u32).read_unaligned();
                let (at, bits) = if c < 3 { (10 * c as u32, 10) } else { (30, 2) };
                return if p.kind == 0x8368 {
                    let v = v >> at & ((1 << bits) - 1);
                    if p.norm { v as f32 / ((1 << bits) - 1) as f32 } else { v as f32 }
                } else {
                    let v = (v << (32 - bits - at)) as i32 >> (32 - bits);
                    if p.norm { (v as f32 / ((1 << (bits - 1)) - 1) as f32).max(-1.0) } else { v as f32 }
                };
            }
            let (v, max) = match p.kind {
                0x1400 => (*(q as *const i8).add(c) as i32, 127.0),
                0x1401 => (*q.add(c) as i32, 255.0),
                0x1402 => ((q as *const i16).add(c).read_unaligned() as i32, 32767.0),
                0x1403 => ((q as *const u16).add(c).read_unaligned() as i32, 65535.0),
                0x140b => return full1((q as *const u16).add(c).read_unaligned()),
                0x1406 => return (q as *const f32).add(c).read_unaligned(),
                _ => ((q as *const i32).add(c).read_unaligned(), 2147483647.0),
            };
            if p.whole {
                f32::from_bits(v as u32)
            } else if p.norm {
                (v as f32 / max).max(-1.0)
            } else {
                v as f32
            }
        }))
    }
}
/// A corner on the screen: x and y in points, depth, 1 / w.
type Corner = [f64; 4];
struct Shaper<'a> {
    d: &'a Draw,
    out: Chunk,
    pos: Vec<[f32; 4]>,
    size: Vec<f32>,
    n: usize,
    unit: f64,
    bins: Vec<(u32, u32)>,
    grid: (usize, usize),
    guard: [f32; 2],
    single: bool,
}
impl Draw {
    fn plan(&mut self) {
        let each = match self.mode {
            4 => self.count / 3,
            5 | 6 => self.count - 2,
            1 => self.count / 2,
            3 => self.count - 1,
            _ => self.count,
        };
        // a chunk is some copies of something small, or a part of something large
        self.per = if each <= 2048 { (2048 / each).max(1) } else { 0 };
        let n = if self.per > 0 { self.times.div_ceil(self.per) } else { self.times * each.div_ceil(2048) };
        self.chunks = (0..n).map(|_| Cell::default()).collect();
    }
    fn vertex(&self, i: usize) -> u32 {
        let v = match &self.index {
            None => (self.first + i) as u32,
            Some((b, kind)) => {
                let p = self.first;
                match kind {
                    0x1401 => b.get(p + i).map_or(0, |v| *v as u32),
                    0x1403 => b.get(p + 2 * i..p + 2 * i + 2).map_or(0, |v| u16::from_le_bytes([v[0], v[1]]) as u32),
                    _ => b.get(p + 4 * i..p + 4 * i + 4).map_or(0, |v| u32::from_le_bytes([v[0], v[1], v[2], v[3]])),
                }
            }
        };
        v.wrapping_add(self.more.base)
    }
    fn shape(&self, vs: Shader, c: usize, t: &Target, grid: (usize, usize)) -> Chunk {
        let each = match self.mode {
            4 => self.count / 3,
            5 | 6 => self.count - 2,
            1 => self.count / 2,
            3 => self.count - 1,
            _ => self.count,
        };
        let (copies, prims) = if self.per > 0 {
            (c * self.per..(c * self.per + self.per).min(self.times), 0..each)
        } else {
            let n = each.div_ceil(2048);
            let p = c % n * 2048;
            (c / n..c / n + 1, p..(p + 2048).min(each))
        };
        // the corners of the triangles, by the vertices that they need
        let per = match self.mode {
            4..=6 => 3,
            1..=3 => 2,
            _ => 1,
        };
        let mut corners: Vec<u32> = Vec::with_capacity(prims.len() * per);
        for p in prims {
            match self.mode {
                4 => corners.extend([3 * p, 3 * p + 1, 3 * p + 2].map(|i| self.vertex(i))),
                // the corner that gives what is not mixed has to stay where it is
                5 => corners.extend(
                    if p % 2 == 0 {
                        [p, p + 1, p + 2]
                    } else if self.has(16) {
                        [p, p + 2, p + 1]
                    } else {
                        [p + 1, p, p + 2]
                    }
                    .map(|i| self.vertex(i)),
                ),
                6 => corners.extend([p + 1, p + 2, 0].map(|i| self.vertex(i))),
                1 => corners.extend([2 * p, 2 * p + 1].map(|i| self.vertex(i))),
                2 => corners.extend([p, (p + 1) % self.count].map(|i| self.vertex(i))),
                3 => corners.extend([p, p + 1].map(|i| self.vertex(i))),
                _ => corners.push(self.vertex(p)),
            }
        }
        let (lo, hi) = corners.iter().fold((u32::MAX, 0), |(a, b), v| (a.min(*v), b.max(*v)));
        let mut list: Vec<u32> = Vec::new();
        let range = (hi - lo) as usize + 1;
        if range <= corners.len() * 8 + 64 {
            let mut seen = vec![u32::MAX; range];
            for v in &mut corners {
                let s = &mut seen[(*v - lo) as usize];
                if *s == u32::MAX {
                    *s = list.len() as u32;
                    list.push(*v);
                }
                *v = *s;
            }
        } else {
            let mut seen: HashMap<u32, u32> = HashMap::with_capacity(corners.len());
            for v in &mut corners {
                let n = list.len() as u32;
                let s = *seen.entry(*v).or_insert_with(|| {
                    list.push(*v);
                    n
                });
                *v = s;
            }
        }
        let n = self.program.map.len();
        let total = list.len() * copies.len();
        let big = self.view[2].max(self.view[3]) > 4096;
        let mut s = Shaper {
            d: self,
            out: Chunk { vars: vec![0.0; total * n], ..Default::default() },
            pos: vec![[0.0; 4]; total],
            size: if self.mode == 0 { vec![1.0; total] } else { Vec::new() },
            n,
            unit: if big { 64.0 } else { 256.0 },
            bins: Vec::new(),
            grid,
            guard: [1.0 + 2048.0 / self.view[2] as f32, 1.0 + 2048.0 / self.view[3] as f32],
            single: t.samples == 0,
        };
        let mut input = [zero(); 66];
        let mut output = [zero(); 160];
        let env = Env { u: self.words.as_ptr() as *const f32, i: input.as_ptr(), t: self.tex.as_ptr(), b: self.more.bufs.as_ptr() };
        let first = copies.start + self.more.copy;
        for at in (0..total).step_by(8) {
            unsafe {
                let id: [usize; 8] = std::array::from_fn(|i| (at + i).min(total - 1));
                let v = of(id.map(|i| f32::from_bits(list[i % list.len()])));
                let copy = id.map(|i| (first + i / list.len()) as u32);
                let c = of(copy.map(f32::from_bits));
                input[0] = v;
                input[1] = c;
                for p in &self.pins {
                    let i = if p.divisor == 0 {
                        v
                    } else if p.divisor == 1 {
                        c
                    } else {
                        of(copy.map(|c| f32::from_bits(c / p.divisor as u32)))
                    };
                    for q in 0..p.n {
                        input[2 + p.leaf + q] = fetch(p, q, i);
                    }
                }
                let e = std::hint::black_box(&env);
                vs(e, output.as_mut_ptr());
                let o = output.as_ptr() as *const f32;
                let m = 8.min(total - at);
                for i in 0..m {
                    s.pos[at + i] = std::array::from_fn(|q| *o.add(q * 8 + i));
                    if self.has(17) {
                        s.pos[at + i][1] = -s.pos[at + i][1];
                    }
                    if self.mode == 0 {
                        s.size[at + i] = *o.add(32 + i);
                    }
                }
                for (q, (from, _)) in self.program.map.iter().enumerate() {
                    if *from >= 0 {
                        for i in 0..m {
                            *s.out.vars.get_unchecked_mut((at + i) * n + q) = *o.add(*from as usize * 8 + i);
                        }
                    }
                }
            }
        }
        for copy in 0..copies.len() {
            let base = (copy * list.len()) as u32;
            for c in corners.chunks_exact(per) {
                match per {
                    3 => s.triangle([c[0] + base, c[1] + base, c[2] + base]),
                    2 => s.line([c[0] + base, c[1] + base]),
                    _ => s.dot(c[0] + base),
                }
            }
        }
        s.sort()
    }
}
/// How far a corner is inside each of the borders.
fn inside(p: [f32; 4], g: [f32; 2], zero: bool) -> [f32; 7] {
    [p[3] - 1e-7, if zero { p[2] } else { p[2] + p[3] }, p[3] - p[2], g[0] * p[3] + p[0], g[0] * p[3] - p[0], g[1] * p[3] + p[1], g[1] * p[3] - p[1]]
}
impl Shaper<'_> {
    fn corner(&self, v: u32) -> Corner {
        let p = self.pos[v as usize].map(|c| c as f64);
        let (d, w) = (self.d, 1.0 / p[3]);
        let r = d.range.map(|c| c as f64);
        [
            (p[0] * w * 0.5 + 0.5) * d.view[2] as f64 + d.view[0] as f64,
            (p[1] * w * 0.5 + 0.5) * d.view[3] as f64 + d.view[1] as f64,
            r[0] + if d.has(16) { p[2] * w } else { p[2] * w * 0.5 + 0.5 } * (r[1] - r[0]),
            w,
        ]
    }
    /// A new vertex between two others.
    fn between(&mut self, a: u32, b: u32, t: f32) -> u32 {
        let (p, q) = (self.pos[a as usize], self.pos[b as usize]);
        self.pos.push(std::array::from_fn(|i| p[i] + (q[i] - p[i]) * t));
        let n = self.n;
        for i in 0..n {
            let (x, y) = (self.out.vars[a as usize * n + i], self.out.vars[b as usize * n + i]);
            self.out.vars.push(if self.d.program.map[i].1 { x } else { x + (y - x) * t });
        }
        self.pos.len() as u32 - 1
    }
    fn triangle(&mut self, v: [u32; 3]) {
        let p = v.map(|i| self.pos[i as usize]);
        let mut out = [0u32; 3];
        // the corner that gives what is not mixed: the last one, for WebGPU the first
        let own = v[if self.d.has(16) { 0 } else { 2 }];
        if p.iter().flatten().any(|c| !c.is_finite()) {
            return;
        }
        for (o, p) in out.iter_mut().zip(&p) {
            let (x, y, z, w) = (p[0], p[1], p[2], p[3]);
            let near = if self.d.has(16) { 0.0 } else { -w };
            *o = (x < -w) as u32 | ((x > w) as u32) << 1 | ((y < -w) as u32) << 2 | ((y > w) as u32) << 3 | ((z < near) as u32) << 4 | ((z > w) as u32) << 5;
        }
        if out[0] & out[1] & out[2] != 0 {
            return;
        }
        let near = |p: [f32; 4]| inside(p, self.guard, self.d.has(16)).iter().any(|d| *d < 0.0);
        if !p.iter().any(|p| near(*p)) {
            let c = v.map(|i| self.corner(i));
            return self.set(c, v, own, None);
        }
        let mut poly = v.to_vec();
        for plane in 0..7 {
            let d: Vec<f32> = poly.iter().map(|i| inside(self.pos[*i as usize], self.guard, self.d.has(16))[plane]).collect();
            if d.iter().all(|d| *d >= 0.0) {
                continue;
            }
            let old = std::mem::take(&mut poly);
            for i in 0..old.len() {
                let j = (i + 1) % old.len();
                if d[i] >= 0.0 {
                    poly.push(old[i]);
                }
                if (d[i] >= 0.0) != (d[j] >= 0.0) {
                    let (a, b, x, y) = if d[i] >= 0.0 { (old[i], old[j], d[i], d[j]) } else { (old[j], old[i], d[j], d[i]) };
                    let n = self.between(a, b, x / (x - y));
                    poly.push(n);
                }
            }
            if poly.len() < 3 {
                return;
            }
        }
        for i in 1..poly.len() - 1 {
            let t = [poly[0], poly[i], poly[i + 1]];
            let c = t.map(|i| self.corner(i));
            self.set(c, t, own, None);
        }
    }
    fn line(&mut self, v: [u32; 2]) {
        let own = v[if self.d.has(16) { 0 } else { 1 }];
        let mut v = v;
        for plane in 0..7 {
            let d = v.map(|i| inside(self.pos[i as usize], self.guard, self.d.has(16))[plane]);
            if d[0] < 0.0 && d[1] < 0.0 || d.iter().any(|d| d.is_nan()) {
                return;
            }
            if d[0] < 0.0 {
                v[0] = self.between(v[1], v[0], d[1] / (d[1] - d[0]));
            } else if d[1] < 0.0 {
                v[1] = self.between(v[0], v[1], d[0] / (d[0] - d[1]));
            }
        }
        let (a, b) = (self.corner(v[0]), self.corner(v[1]));
        let (dx, dy) = (b[0] - a[0], b[1] - a[1]);
        let l = dx.hypot(dy);
        if l < 1e-9 {
            return;
        }
        let (nx, ny) = (-dy / l * 0.5, dx / l * 0.5);
        let side = |c: Corner, s: f64| [c[0] + nx * s, c[1] + ny * s, c[2], c[3]];
        self.set([side(a, -1.0), side(b, -1.0), side(b, 1.0)], [v[0], v[1], v[1]], own, None);
        self.set([side(a, -1.0), side(b, 1.0), side(a, 1.0)], [v[0], v[1], v[0]], own, None);
    }
    fn dot(&mut self, v: u32) {
        let p = self.pos[v as usize];
        if p[3] <= 0.0 || p[2] > p[3] || p[2] < if self.d.has(16) { 0.0 } else { -p[3] } || !p.iter().all(|c| c.is_finite()) {
            return;
        }
        let c = self.corner(v);
        let s = self.size[v as usize].clamp(0.0, 1024.0) as f64;
        if s <= 0.0 || (c[0] - self.d.view[0] as f64).abs() > 40000.0 || (c[1] - self.d.view[1] as f64).abs() > 40000.0 {
            return;
        }
        let at = |x: f64, y: f64| [c[0] + x * s, c[1] + y * s, c[2], c[3]];
        let d = Some([(c[0] - s / 2.0) as f32, (c[1] + s / 2.0) as f32, 1.0 / s as f32]);
        let (a, b, e, f) = (at(-0.5, -0.5), at(0.5, -0.5), at(0.5, 0.5), at(-0.5, 0.5));
        self.set([a, b, e], [v; 3], v, d);
        self.set([a, e, f], [v; 3], v, d);
    }
    fn set(&mut self, c: [Corner; 3], v: [u32; 3], own: u32, dot: Option<[f32; 3]>) {
        let (d, u) = (self.d, self.unit);
        let x = c.map(|c| (c[0] * u).round() as i64);
        let y = c.map(|c| (c[1] * u).round() as i64);
        let area = (x[1] - x[0]) * (y[2] - y[0]) - (x[2] - x[0]) * (y[1] - y[0]);
        if area == 0 {
            return;
        }
        let flat = d.mode < 4;
        let front = flat || (area > 0) != d.has(12);
        if !flat && d.has(1) && d.flags >> 13 & if front { 1 } else { 2 } != 0 {
            return;
        }
        // points
        let (lx, ly, hx, hy) = (*x.iter().min().unwrap(), *y.iter().min().unwrap(), *x.iter().max().unwrap(), *y.iter().max().unwrap());
        let s = u as i64;
        let lo = [lx.div_euclid(s).max(d.clip[0] as i64), ly.div_euclid(s).max(d.clip[1] as i64)];
        let hi = [(hx - 1).div_euclid(s).min((d.clip[0] + d.clip[2] - 1) as i64), (hy - 1).div_euclid(s).min((d.clip[1] + d.clip[3] - 1) as i64)];
        if lo[0] > hi[0] || lo[1] > hi[1] {
            return;
        }
        // smaller than a point and between the places that are looked at
        if self.single && lo == hi {
            let h = s / 2;
            if lx > lo[0] * s + h || hx < lo[0] * s + h || ly > lo[1] * s + h || hy < lo[1] * s + h {
                return;
            }
        }
        let step = s / 16;
        let order = if area > 0 { [(1, 2), (2, 0), (0, 1)] } else { [(2, 1), (0, 2), (1, 0)] };
        let (mut a, mut b, mut e) = ([0i32; 3], [0i32; 3], [0i64; 3]);
        for (i, (p, q)) in order.into_iter().enumerate() {
            let (ea, eb) = (y[p] - y[q], x[q] - x[p]);
            let mine = ea > 0 || (ea == 0 && eb < 0);
            (a[i], b[i], e[i]) = (ea as i32, eb as i32, (-(ea * x[p] + eb * y[p]) - !mine as i64).div_euclid(step));
        }
        let p = |i: usize| (x[i] as f64 / u, y[i] as f64 / u);
        let ((x0, y0), (x1, y1), (x2, y2)) = (p(0), p(1), p(2));
        let r = u * u / area as f64;
        let (l1, l2) = ([(y2 - y0) * r, (x0 - x2) * r], [(y0 - y1) * r, (x1 - x0) * r]);
        let (z1, z2) = (c[1][2] - c[0][2], c[2][2] - c[0][2]);
        let (zx, zy) = (l1[0] * z1 + l2[0] * z2, l1[1] * z1 + l2[1] * z2);
        let mut z = c[0][2];
        if d.has(4) && !flat {
            z += d.offset[0] as f64 * zx.abs().max(zy.abs()) + d.offset[1] as f64 / 16777216.0;
        }
        let n = self.out.tris.len() as u32;
        let f = |l: [f64; 2]| [l[0] as f32, l[1] as f32];
        let (tx, ty) = (lo[0] as usize / T..=hi[0] as usize / T, lo[1] as usize / T..=hi[1] as usize / T);
        let many = tx.clone().count() * ty.clone().count() > 3;
        let before = self.bins.len();
        for j in ty {
            for i in tx.clone() {
                if many
                    && (0..3)
                        .any(|k| e[k] + a[k] as i64 * (i * T * 16) as i64 + b[k] as i64 * (j * T * 16) as i64 + a[k].max(0) as i64 * 511 + b[k].max(0) as i64 * 511 < 0)
                {
                    continue;
                }
                self.bins.push(((j * self.grid.0 + i) as u32, n));
            }
        }
        if self.bins.len() == before {
            return;
        }
        self.out.tris.push(Tri {
            a,
            b,
            c: e,
            lo: lo.map(|c| c as i16),
            hi: hi.map(|c| c as i16),
            x: x0 as f32,
            y: y0 as f32,
            l1: f(l1),
            l2: f(l2),
            z: [z, zx, zy],
            w: [c[0][3] as f32, c[1][3] as f32, c[2][3] as f32],
            v,
            own,
            front,
            dot: dot.unwrap_or([0.0; 3]),
        });
    }
    /// Sorts the triangles by tiles.
    fn sort(mut self) -> Chunk {
        let g = self.grid.0;
        let mut c = self.out;
        if self.bins.is_empty() {
            return Chunk::default();
        }
        let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0, 0);
        for (t, _) in &self.bins {
            let (x, y) = (*t as usize % g, *t as usize / g);
            (x0, y0, x1, y1) = (x0.min(x), y0.min(y), x1.max(x), y1.max(y));
        }
        let w = x1 - x0 + 1;
        c.tiles = [x0, y0, w, y1 - y0 + 1];
        let mut starts = vec![0u32; w * (y1 - y0 + 1) + 1];
        for (t, _) in &mut self.bins {
            let (x, y) = (*t as usize % g, *t as usize / g);
            *t = ((y - y0) * w + x - x0) as u32;
            starts[*t as usize + 1] += 1;
        }
        for i in 1..starts.len() {
            starts[i] += starts[i - 1];
        }
        let mut next = starts.clone();
        c.refs = vec![0; self.bins.len()];
        for (t, n) in &self.bins {
            let p = &mut next[*t as usize];
            c.refs[*p as usize] = *n;
            *p += 1;
        }
        c.starts = starts;
        c
    }
}

/* ---------------------------------------------------------------------------------------------------------------------------- tiles */

const SAMPLES: usize = 4;
/// Where a point is looked at, in 1/16: the places of every graphics card.
const PLACES: [(i32, i32); 4] = [(6, 2), (14, 6), (2, 10), (10, 14)];
type Plane = [[F; BLOCKS]; SAMPLES];
struct Item {
    step: u32,
    chunk: u32,
    tri: u32,
    square: u32,
    cover: u32,
}
/// The tile that a core works on.
struct Tile {
    depth: Box<Plane>,
    ids: Box<Plane>,
    marks: Box<[[u8; T * T]; SAMPLES]>,
    colors: Vec<Box<[Plane; 4]>>,
    noted: Vec<(u32, u32, u32)>,
    items: Vec<Item>,
    waits: Vec<Item>,
    clip: Box<[F; BLOCKS]>,
}
fn plane<X>() -> Box<X> {
    unsafe {
        let l = Layout::new::<X>();
        Box::from_raw(alloc_zeroed(l) as *mut X)
    }
}
thread_local! { static TILE: RefCell<Tile> = RefCell::new(Tile { depth: plane(), ids: plane(), marks: plane(), colors: Vec::new(), noted: Vec::new(), items: Vec::new(), waits: Vec::new(), clip: plane() }); }
struct Step<'a> {
    op: &'a Op,
    chunks: Vec<&'a Chunk>,
}
struct Paint<'a> {
    t: &'a Target,
    ops: Vec<Step<'a>>,
    fresh: (bool, bool, bool),
    forget: u32,
    out: Option<Raw<u8>>,
}

#[inline(always)]
fn mask8(b: u32) -> F {
    let q = of([1u32, 2, 4, 8, 16, 32, 64, 128].map(f32::from_bits));
    ieq(and(ki(b as i32), q), q)
}
#[inline(always)]
fn passes(func: u32, a: F, b: F) -> F {
    match func {
        0x201 => lt(a, b),
        0x203 => le(a, b),
        0x207 => full(),
        0x202 => eq(a, b),
        0x204 => gt(a, b),
        0x205 => ne(a, b),
        0x206 => ge(a, b),
        _ => zero(),
    }
}
#[inline(always)]
fn bytes(c: [F; 4]) -> F {
    let q = |c: F| ftoi(fma(clamp(c, zero(), k(1.0)), k(255.0), k(0.5)));
    or(or(q(c[0]), shli::<8>(q(c[1]))), or(shli::<16>(q(c[2])), shli::<24>(q(c[3]))))
}
#[inline(always)]
fn floats(p: F) -> [F; 4] {
    let s = k(1.0 / 255.0);
    let f = |p: F| mul(itof(p), s);
    let b = ki(255);
    [f(and(p, b)), f(and(ushri::<8>(p), b)), f(and(ushri::<16>(p), b)), f(ushri::<24>(p))]
}
fn factor(f: u32, s: &[F; 4], d: &[F; 4], t: &[f32; 4], i: usize) -> F {
    let one = k(1.0);
    let inv = |a: F| sub(one, a);
    match f {
        0 => zero(),
        1 => one,
        0x300 => s[i],
        0x301 => inv(s[i]),
        0x302 => s[3],
        0x303 => inv(s[3]),
        0x304 => d[3],
        0x305 => inv(d[3]),
        0x306 => d[i],
        0x307 => inv(d[i]),
        0x308 => {
            if i == 3 {
                one
            } else {
                min(s[3], inv(d[3]))
            }
        }
        0x8001 => k(t[i]),
        0x8002 => k(1.0 - t[i]),
        0x8003 => k(t[3]),
        _ => k(1.0 - t[3]),
    }
}
fn mixed(b: &Blend, s: &[F; 4], d: &[F; 4]) -> [F; 4] {
    if b.eq == [0x8006; 2] && b.how == [0x302, 0x303, 1, 0x303] {
        let (a, r) = (s[3], sub(k(1.0), s[3]));
        return [fma(s[0], a, mul(d[0], r)), fma(s[1], a, mul(d[1], r)), fma(s[2], a, mul(d[2], r)), fma(d[3], r, s[3])];
    }
    std::array::from_fn(|i| {
        let q = (i == 3) as usize;
        if b.eq[q] == 0x8007 {
            return min(s[i], d[i]);
        }
        if b.eq[q] == 0x8008 {
            return max(s[i], d[i]);
        }
        let (x, y) = (mul(s[i], factor(b.how[2 * q], s, d, &b.tint, i)), mul(d[i], factor(b.how[2 * q + 1], s, d, &b.tint, i)));
        match b.eq[q] {
            0x800a => sub(x, y),
            0x800b => sub(y, x),
            _ => add(x, y),
        }
    })
}

impl Paint<'_> {
    fn tile(&self, q: &mut Tile, tx: usize, ty: usize) {
        let n = self.t.samples.max(1);
        while q.colors.len() < self.t.colors.len() {
            q.colors.push(plane());
        }
        q.noted.clear();
        q.noted.push((0, 0, 0));
        q.items.clear();
        q.waits.clear();
        for s in 0..n {
            q.ids[s] = [zero(); BLOCKS];
        }
        unsafe {
            for (i, c) in self.t.colors.iter().enumerate() {
                if let (Some(c), false) = (c, self.fresh.0) {
                    swap(c, &mut q.colors[i], tx, ty, false);
                }
            }
            if let (Some(d), false) = (&self.t.depth, self.fresh.1) {
                swap_one(d, &mut q.depth, tx, ty, false);
            }
            if let (Some(s), false) = (&self.t.stencil, self.fresh.2) {
                swap_marks(s, &mut q.marks, tx, ty, false);
            }
        }
        let here = [(tx * T) as i32, (ty * T) as i32, T as i32, T as i32];
        let (mut noted, mut deep, mut marked) = (false, false, false);
        for (i, step) in self.ops.iter().enumerate() {
            match step.op {
                Op::Clear { clip, colors, rgba, depth, write, stencil, .. } => {
                    let part = clip.map(|c| meet(c, here));
                    if matches!(part, Some(p) if p[2] <= 0 || p[3] <= 0) {
                        continue;
                    }
                    let all = part.is_none_or(|p| p == here);
                    if *colors != 0 {
                        if all && *colors == 15 {
                            if noted {
                                for s in 0..n {
                                    q.ids[s] = [zero(); BLOCKS];
                                }
                                q.noted.truncate(1);
                            }
                        } else if noted {
                            self.settle(q, tx, ty);
                        }
                        noted = noted && !(all && *colors == 15);
                    }
                    if !all {
                        cut(&mut q.clip, part.unwrap(), here);
                    }
                    if *colors != 0 {
                        for (i, c) in self.t.colors.iter().enumerate() {
                            if let Some(c) = c {
                                fill(&mut q.colors[i], c, *rgba, *colors, if all { None } else { Some(&q.clip) }, n);
                            }
                        }
                    }
                    if let Some(z) = depth {
                        deep = true;
                        for s in 0..n {
                            for b in 0..BLOCKS {
                                q.depth[s][b] = if all { k(*z) } else { sel(q.clip[b], k(*z), q.depth[s][b]) };
                            }
                        }
                    }
                    if *write != 0 && self.t.stencil.is_some() {
                        marked = true;
                        for s in 0..n {
                            for p in 0..T * T {
                                if all || bits(q.clip[p / 8]) >> (p % 8) & 1 == 1 {
                                    q.marks[s][p] = q.marks[s][p] & !write | stencil & write;
                                }
                            }
                        }
                    }
                }
                Op::Wipe { color, value, colors, clip } => {
                    let part = clip.map(|c| meet(c, here));
                    if matches!(part, Some(p) if p[2] <= 0 || p[3] <= 0) {
                        continue;
                    }
                    if noted {
                        self.settle(q, tx, ty);
                        noted = false;
                    }
                    if let Some(p) = part {
                        cut(&mut q.clip, p, here);
                    }
                    if let Some(Some(c)) = self.t.colors.get(*color) {
                        fill(&mut q.colors[*color], c, *value, *colors, part.is_some().then_some(&q.clip), n);
                    }
                }
                Op::Draw(d) => {
                    let part = meet(d.clip, here);
                    if part[2] <= 0 || part[3] <= 0 {
                        continue;
                    }
                    let all = part == here;
                    let mut ready = false;
                    for (ci, c) in step.chunks.iter().enumerate() {
                        let [x, y, w, h] = c.tiles;
                        if tx < x || ty < y || tx >= x + w || ty >= y + h {
                            continue;
                        }
                        let t = (ty - y) * w + tx - x;
                        let refs = &c.refs[c.starts[t] as usize..c.starts[t + 1] as usize];
                        if refs.is_empty() {
                            continue;
                        }
                        if !ready {
                            ready = true;
                            if !all {
                                cut(&mut q.clip, part, here);
                            }
                            if noted && !d.solid && !d.dark {
                                self.settle(q, tx, ty);
                                noted = false;
                            }
                            if d.solid {
                                noted = true;
                            }
                            if d.has(2) && d.has(3) {
                                deep = true;
                            }
                            if d.has(6) {
                                marked = true;
                            }
                        }
                        for r in refs {
                            if n == 1 {
                                self.cover::<1>(q, d, i, ci, *r, &c.tris[*r as usize], tx, ty, all);
                            } else {
                                self.cover::<4>(q, d, i, ci, *r, &c.tris[*r as usize], tx, ty, all);
                            }
                        }
                    }
                    if !q.waits.is_empty() {
                        let w = std::mem::take(&mut q.waits);
                        self.shade(q, d, i, &w, tx, ty);
                        q.waits = w;
                        q.waits.clear();
                    }
                }
            }
        }
        if noted {
            self.settle(q, tx, ty);
        }
        unsafe {
            if let Some(out) = self.out {
                return self.give(q, tx, ty, out);
            }
            for (i, c) in self.t.colors.iter().enumerate() {
                if let (Some(c), 0) = (c, self.forget >> i & 1) {
                    swap(c, &mut q.colors[i], tx, ty, true);
                }
            }
            if let (Some(d), true, 0) = (&self.t.depth, deep, self.forget & 256) {
                swap_one(d, &mut q.depth, tx, ty, true);
            }
            if let (Some(s), true, 0) = (&self.t.stencil, marked, self.forget & 512) {
                swap_marks(s, &mut q.marks, tx, ty, true);
            }
        }
    }
    /// The finished points of a tile, for the canvas.
    unsafe fn give(&self, q: &Tile, tx: usize, ty: usize, out: Raw<u8>) {
        if !matches!(self.t.colors.first(), Some(Some(_))) {
            return;
        }
        let (w, h, n) = (self.t.w, self.t.h, self.t.samples.max(1));
        let p = &q.colors[0][0];
        for b in 0..BLOCKS {
            let (x, y) = (tx * T + b % (T / 4) * 4, ty * T + b / (T / 4) * 2);
            if x >= w || y >= h {
                continue;
            }
            let v = if n == 1 || (1..n).all(|s| bits(ieq(p[0][b], p[s][b])) == 255) {
                p[0][b]
            } else {
                let odd = ki(0x00ff_00ff);
                let (mut lo, mut hi) = (ki(0x0002_0002), ki(0x0002_0002));
                for p in p.iter().take(4) {
                    lo = iadd(lo, and(p[b], odd));
                    hi = iadd(hi, and(ushri::<8>(p[b]), odd));
                }
                or(and(ushri::<2>(lo), odd), shli::<8>(and(ushri::<2>(hi), odd)))
            };
            let v = arr(v);
            for (i, (dx, dy)) in LANE.iter().enumerate() {
                if x + dx < w && y + dy < h {
                    unsafe { (out.at(((h - 1 - y - dy) * w + x + dx) * 4) as *mut u32).write_unaligned(v[i].to_bits()) }
                }
            }
        }
    }
    /// Which points a triangle covers, and what comes of it.
    #[inline(always)]
    fn cover<const S: usize>(&self, q: &mut Tile, d: &Draw, step: usize, chunk: usize, n: u32, t: &Tri, tx: usize, ty: usize, all: bool) {
        let (ox, oy) = ((tx * T) as i32, (ty * T) as i32);
        let (x0, x1) = ((t.lo[0] as i32 - ox).max(0) >> 2, (t.hi[0] as i32 - ox).min(T as i32 - 1) >> 2);
        let (y0, y1) = ((t.lo[1] as i32 - oy).max(0) >> 1, (t.hi[1] as i32 - oy).min(T as i32 - 1) >> 1);
        let mut edges = [(0i32, 0i32, 0i32); 3];
        let mut offs = [[zero(); S]; 3];
        let mut count = 0;
        let lane = |f: &dyn Fn(i32, i32) -> i32| of(LANE.map(|(x, y)| f32::from_bits(f(x as i32, y as i32) as u32)));
        for i in 0..3 {
            let (a, b) = (t.a[i], t.b[i]);
            let c = t.c[i] + a as i64 * (ox * 16) as i64 + b as i64 * (oy * 16) as i64;
            if c + a.max(0) as i64 * 511 + (b.max(0) as i64) * 511 < 0 {
                return;
            }
            if c + a.min(0) as i64 * 511 + (b.min(0) as i64) * 511 >= 0 {
                continue;
            }
            edges[count] = (a, b, c as i32);
            let base = lane(&|x, y| a.wrapping_mul(16 * x).wrapping_add(b.wrapping_mul(16 * y)));
            for (s, o) in offs[count].iter_mut().enumerate() {
                let (px, py) = if S == 1 { (8, 8) } else { PLACES[s] };
                *o = iadd(base, ki(a.wrapping_mul(px).wrapping_add(b.wrapping_mul(py))));
            }
            count += 1;
        }
        let (zx, zy) = (t.z[1], t.z[2]);
        let z0 = t.z[0] + (ox as f64 - t.x as f64) * zx + (oy as f64 - t.y as f64) * zy;
        let zs: [F; S] = std::array::from_fn(|s| {
            let (px, py) = if S == 1 { (8, 8) } else { PLACES[s] };
            of(LANE.map(|(x, y)| ((x as f64 + px as f64 / 16.0) * zx + (y as f64 + py as f64 / 16.0) * zy) as f32))
        });
        let (test, write, marks) = (d.has(2) && self.t.depth.is_some(), d.has(2) && d.has(3) && !d.late, d.has(6) && self.t.stencil.is_some());
        let func = d.depth_func;
        let id = if d.solid {
            q.noted.push((step as u32, chunk as u32, n));
            ki(q.noted.len() as i32 - 1)
        } else {
            zero()
        };
        let later = !d.solid && !d.dark;
        for by in y0..=y1 {
            for bx in x0..=x1 {
                let b = (by * (T as i32 / 4) + bx) as usize;
                let mut e = [zero(); 3];
                for i in 0..count {
                    let (a, bb, c) = edges[i];
                    e[i] = ki(c.wrapping_add(a.wrapping_mul(64 * bx)).wrapping_add(bb.wrapping_mul(32 * by)));
                }
                let zb = k((z0 + (bx * 4) as f64 * zx + (by * 2) as f64 * zy) as f32);
                let mut cover = [0u32; S];
                for s in 0..S {
                    let mut m = if count == 0 {
                        full()
                    } else {
                        let mut o = iadd(e[0], offs[0][s]);
                        if count > 1 {
                            o = or(o, iadd(e[1], offs[1][s]));
                        }
                        if count > 2 {
                            o = or(o, iadd(e[2], offs[2][s]));
                        }
                        not(shri::<31>(o))
                    };
                    if !all {
                        m = and(m, q.clip[b]);
                    }
                    if !any(m) {
                        continue;
                    }
                    let z = add(zb, zs[s]);
                    if marks {
                        let pass = if test { passes(func, z, q.depth[s][b]) } else { full() };
                        if d.late {
                            m = and(m, pass);
                        } else {
                            m = stencil(&d.sides[!t.front as usize], &mut q.marks[s][b * 8..b * 8 + 8], m, pass);
                        }
                        if !any(m) {
                            continue;
                        }
                    } else if test {
                        m = and(m, passes(func, z, q.depth[s][b]));
                        if !any(m) {
                            continue;
                        }
                    }
                    if write {
                        q.depth[s][b] = sel(m, z, q.depth[s][b]);
                    }
                    if d.solid {
                        q.ids[s][b] = sel(m, id, q.ids[s][b]);
                    }
                    if later {
                        cover[s] = bits(m);
                    }
                }
                if later {
                    for h in 0..2 {
                        let mut c = 0;
                        for (s, m) in cover.iter().enumerate() {
                            c |= (m >> (4 * h) & 15) << (4 * s);
                        }
                        if c != 0 {
                            q.waits.push(Item { step: step as u32, chunk: chunk as u32, tri: n, square: (b * 2 + h) as u32, cover: c });
                            if q.waits.len() == 64 {
                                let w = std::mem::take(&mut q.waits);
                                self.shade(q, d, step, &w, tx, ty);
                                q.waits = w;
                                q.waits.clear();
                            }
                        }
                    }
                }
            }
        }
    }
    /// Gives the points their colour that were only noted down.
    fn settle(&self, q: &mut Tile, tx: usize, ty: usize) {
        let n = self.t.samples.max(1);
        let mut items = std::mem::take(&mut q.items);
        items.clear();
        for b in 0..BLOCKS {
            let first = q.ids[0][b];
            if (0..n).all(|s| bits(ieq(q.ids[s][b], zero())) == 255) {
                continue;
            }
            let one = arr(first)[0].to_bits();
            let cover = if n == 1 { 15 } else { 0xffff };
            if one != 0 && (0..n).all(|s| bits(ieq(q.ids[s][b], ki(one as i32))) == 255) {
                let (step, chunk, tri) = q.noted[one as usize];
                for h in 0..2 {
                    items.push(Item { step, chunk, tri, square: (b * 2 + h) as u32, cover });
                }
                continue;
            }
            let ids: [[f32; 8]; 4] = std::array::from_fn(|s| if s < n { arr(q.ids[s][b]) } else { [0.0; 8] });
            for h in 0..2 {
                let mut left = 0u32;
                for (s, i) in ids.iter().enumerate().take(n) {
                    for l in 0..4 {
                        if i[h * 4 + l].to_bits() != 0 {
                            left |= 1 << (4 * s + l);
                        }
                    }
                }
                while left != 0 {
                    let f = left.trailing_zeros() as usize;
                    let id = ids[f / 4][h * 4 + f % 4].to_bits();
                    let mut c = 0;
                    for (s, i) in ids.iter().enumerate().take(n) {
                        for l in 0..4 {
                            if i[h * 4 + l].to_bits() == id {
                                c |= 1 << (4 * s + l);
                            }
                        }
                    }
                    left &= !c;
                    let (step, chunk, tri) = q.noted[id as usize];
                    items.push(Item { step, chunk, tri, square: (b * 2 + h) as u32, cover: c });
                }
            }
        }
        items.sort_by_key(|i| i.step);
        let mut at = 0;
        while at < items.len() {
            let step = items[at].step;
            let end = at + items[at..].iter().take_while(|i| i.step == step).count();
            if let Op::Draw(d) = self.ops[step as usize].op {
                self.shade(q, d, step as usize, &items[at..end], tx, ty);
            }
            at = end;
        }
        q.items = items;
        for s in 0..n {
            q.ids[s] = [zero(); BLOCKS];
        }
        q.noted.truncate(1);
    }
    /// Asks the shader for the colours of some squares, two at a time, and puts them where they belong.
    fn shade(&self, q: &mut Tile, d: &Draw, step: usize, items: &[Item], tx: usize, ty: usize) {
        let chunks = &self.ops[step].chunks;
        let p = &*d.program;
        let nv = p.map.len();
        let fs = d.fs.unwrap();
        let mut input = [zero(); 136];
        let mut output = [zero(); 36];
        let samples = self.t.samples.max(1);
        let two_ = |i: &[Item]| i.len() == 2;
        let env = Env {
            u: unsafe { (d.words.as_ptr() as *const f32).add(p.words[0]) },
            i: input.as_ptr(),
            t: unsafe { d.tex.as_ptr().add(p.units[0]) },
            b: unsafe { d.more.bufs.as_ptr().add(d.more.first) },
        };
        for pair in items.chunks(2) {
            let (i, j) = (&pair[0], &pair[pair.len() - 1]);
            let (ci, cj) = (chunks[i.chunk as usize], chunks[j.chunk as usize]);
            let (a, b) = (&ci.tris[i.tri as usize], &cj.tris[j.tri as usize]);
            let both = |x: f32, y: f32| two(x, y);
            let corner = |i: &Item| {
                let (b, h) = (i.square as usize / 2, i.square as usize % 2);
                ((tx * T + b % (T / 4) * 4 + h * 2) as f32, (ty * T + b / (T / 4) * 2) as f32)
            };
            let ((xi, yi), (xj, yj)) = (corner(i), corner(j));
            let x = add(both(xi, xj), of([0.5, 1.5, 0.5, 1.5, 0.5, 1.5, 0.5, 1.5]));
            let y = add(both(yi, yj), of([0.5, 0.5, 1.5, 1.5, 0.5, 0.5, 1.5, 1.5]));
            let (dx, dy) = (sub(x, both(a.x, b.x)), sub(y, both(a.y, b.y)));
            let l1 = fma(dx, both(a.l1[0], b.l1[0]), mul(dy, both(a.l1[1], b.l1[1])));
            let l2 = fma(dx, both(a.l2[0], b.l2[0]), mul(dy, both(a.l2[1], b.l2[1])));
            let (w0, w1, w2) = (both(a.w[0], b.w[0]), both(a.w[1], b.w[1]), both(a.w[2], b.w[2]));
            let iw = fma(l1, sub(w1, w0), fma(l2, sub(w2, w0), w0));
            let w = rcp(iw);
            let (b1, b2) = (mul(mul(l1, w1), w), mul(mul(l2, w2), w));
            input[0] = x;
            input[1] = y;
            input[2] = fma(dx, both(a.z[1] as f32, b.z[1] as f32), fma(dy, both(a.z[2] as f32, b.z[2] as f32), both(a.z[0] as f32, b.z[0] as f32)));
            input[3] = iw;
            let yes = |b: bool| f32::from_bits(if b { !0 } else { 0 });
            input[4] = both(yes(a.front), yes(b.front));
            if d.mode == 0 {
                input[5] = mul(sub(x, both(a.dot[0], b.dot[0])), both(a.dot[2], b.dot[2]));
                input[6] = mul(sub(both(a.dot[1], b.dot[1]), y), both(a.dot[2], b.dot[2]));
            }
            input[7] = both(yes(true), yes(two_(pair)));
            unsafe {
                let (vi, vj) = (ci.vars.as_ptr(), cj.vars.as_ptr());
                let at = |t: &Tri, n: usize| t.v[n] as usize * nv;
                let (i0, i1, i2, j0, j1, j2, io, jo) = (
                    vi.add(at(a, 0)),
                    vi.add(at(a, 1)),
                    vi.add(at(a, 2)),
                    vj.add(at(b, 0)),
                    vj.add(at(b, 1)),
                    vj.add(at(b, 2)),
                    vi.add(a.own as usize * nv),
                    vj.add(b.own as usize * nv),
                );
                for (n, (_, same)) in p.map.iter().enumerate() {
                    input[8 + n] = if *same {
                        both(*io.add(n), *jo.add(n))
                    } else {
                        let v0 = both(*i0.add(n), *j0.add(n));
                        fma(sub(both(*i1.add(n), *j1.add(n)), v0), b1, fma(sub(both(*i2.add(n), *j2.add(n)), v0), b2, v0))
                    };
                }
                fs(std::hint::black_box(&env), output.as_mut_ptr());
            }
            let alive = bits(output[0]);
            if two_(pair) && i.square == j.square {
                self.put(q, d, &output, [i, j], [i.cover, 0], alive, [a, b], samples, tx, ty);
                self.put(q, d, &output, [i, j], [0, j.cover], alive, [a, b], samples, tx, ty);
            } else {
                self.put(q, d, &output, [i, j], [i.cover, if two_(pair) { j.cover } else { 0 }], alive, [a, b], samples, tx, ty);
            }
        }
    }
    #[inline(always)]
    fn put(&self, q: &mut Tile, d: &Draw, o: &[F; 36], items: [&Item; 2], cover: [u32; 2], alive: u32, t: [&Tri; 2], samples: usize, tx: usize, ty: usize) {
        let p = &*d.program;
        let (si, sj) = (items[0].square as usize * 4, items[1].square as usize * 4);
        let alpha = (d.has(5) && samples > 1).then_some(o[5]);
        let whole = (d.blend, d.colors);
        for s in 0..samples {
            let m = (cover[0] >> (4 * s) & 15 | (cover[1] >> (4 * s) & 15) << 4) & alive;
            if m == 0 {
                continue;
            }
            let mut m = mask8(m);
            if let Some(a) = alpha {
                m = and(m, gt(a, k((s as f32 + 0.5) / samples as f32)));
            }
            if d.late && (d.has(2) || d.has(6)) {
                let plane = q.depth[s].as_mut_ptr() as *mut f32;
                let z = if p.depth {
                    clamp(o[1], zero(), k(1.0))
                } else {
                    let (px, py) = if samples == 1 { (8, 8) } else { PLACES[s] };
                    let of1 = |t: &Tri, square: usize| -> [f32; 4] {
                        let (b, h) = (square / 8, square / 4 % 2);
                        std::array::from_fn(|l| {
                            let (x, y) = (tx * T + b % (T / 4) * 4 + h * 2 + l % 2, ty * T + b / (T / 4) * 2 + l / 2);
                            (t.z[0] + (x as f64 + px as f64 / 16.0 - t.x as f64) * t.z[1] + (y as f64 + py as f64 / 16.0 - t.y as f64) * t.z[2]) as f32
                        })
                    };
                    let (a, b) = (of1(t[0], si), of1(t[1], sj));
                    of(std::array::from_fn(|i| if i < 4 { a[i] } else { b[i - 4] }))
                };
                unsafe {
                    let there = load2(plane.add(si), plane.add(sj));
                    let pass = if d.has(2) && self.t.depth.is_some() { passes(d.depth_func, z, there) } else { full() };
                    if d.has(6) && self.t.stencil.is_some() {
                        let mut now = [0u8; 8];
                        let b = bits(m);
                        for l in 0..4 {
                            now[l] = q.marks[s][si + l];
                            now[l + 4] = q.marks[s][sj + l];
                        }
                        m = stencil(&d.sides[!t[0].front as usize], &mut now, m, pass);
                        for l in 0..4 {
                            if b >> l & 1 == 1 {
                                q.marks[s][si + l] = now[l];
                            }
                            if b >> (l + 4) & 1 == 1 {
                                q.marks[s][sj + l] = now[l + 4];
                            }
                        }
                    } else {
                        m = and(m, pass);
                    }
                    if d.has(3) && d.has(2) {
                        let v = sel(m, z, there);
                        if bits(m) & 15 != 0 {
                            store2(plane.add(si), [0f32; 4].as_mut_ptr(), v);
                        }
                        if bits(m) >> 4 != 0 {
                            store2([0f32; 4].as_mut_ptr(), plane.add(sj), v);
                        }
                    }
                }
            }
            let on = bits(m);
            if on == 0 {
                continue;
            }
            for (n, (place, _)) in p.colors.iter().enumerate() {
                let Some(Some(c)) = self.t.colors.get(*place) else { continue };
                let src: [F; 4] = std::array::from_fn(|i| o[2 + 4 * n + i]);
                let (blend, wanted) = d.more.mix.get(*place).unwrap_or(&whole);
                let has = wanted & c.image.has;
                let kind = c.image.kind;
                if has == 0 {
                    continue;
                }
                let planes = &mut q.colors[*place];
                unsafe {
                    if kind == BYTES || kind == SRGB {
                        let plane = planes[0][s].as_mut_ptr() as *mut f32;
                        let (pi, pj) = (plane.add(si), plane.add(sj));
                        let there = load2(pi, pj);
                        let lit = |c: [F; 4]| if kind == SRGB { [unlight(c[0]), unlight(c[1]), unlight(c[2]), c[3]] } else { c };
                        let v = match blend {
                            None => bytes(lit(src)),
                            Some(b) => {
                                let mut t = floats(there);
                                if kind == SRGB {
                                    t = [light(t[0]), light(t[1]), light(t[2]), t[3]];
                                }
                                bytes(lit(mixed(b, &src.map(|c| clamp(c, zero(), k(1.0))), &t)))
                            }
                        };
                        let keep = if has == 15 { full() } else { ki((0..4).fold(0u32, |a, i| a | if has >> i & 1 == 1 { 255 << (8 * i) } else { 0 }) as i32) };
                        let v = sel(m, or(and(v, keep), andn(keep, there)), there);
                        if on & 15 != 0 {
                            store2(pi, [0f32; 4].as_mut_ptr(), v);
                        }
                        if on >> 4 != 0 {
                            store2([0f32; 4].as_mut_ptr(), pj, v);
                        }
                    } else {
                        let at = |i: usize| planes[i][s].as_ptr() as *mut f32;
                        let there: [F; 4] = std::array::from_fn(|i| load2(at(i).add(si), at(i).add(sj)));
                        let v = match blend {
                            Some(b) if kind != WHOLE => mixed(b, &src, &there),
                            _ => src,
                        };
                        for i in 0..4 {
                            if has >> i & 1 == 0 {
                                continue;
                            }
                            let v = sel(m, v[i], there[i]);
                            if on & 15 != 0 {
                                store2(at(i).add(si), [0f32; 4].as_mut_ptr(), v);
                            }
                            if on >> 4 != 0 {
                                store2([0f32; 4].as_mut_ptr(), at(i).add(sj), v);
                            }
                        }
                    }
                }
            }
        }
    }
}
fn stencil(s: &Side, marks: &mut [u8], m: F, depth: F) -> F {
    let (on, z) = (bits(m), bits(depth));
    let mut out = 0;
    for l in 0..8 {
        if on >> l & 1 == 0 {
            continue;
        }
        let old = marks[l];
        let (a, b) = (s.r & s.mask, old & s.mask);
        let pass = match s.func {
            0x200 => false,
            0x201 => a < b,
            0x202 => a == b,
            0x203 => a <= b,
            0x204 => a > b,
            0x205 => a != b,
            0x206 => a >= b,
            _ => true,
        };
        let good = pass && z >> l & 1 == 1;
        if good {
            out |= 1 << l;
        }
        let new = match if !pass {
            s.fail
        } else if good {
            s.zpass
        } else {
            s.zfail
        } {
            0 => 0,
            0x1e01 => s.r,
            0x1e02 => old.saturating_add(1),
            0x8507 => old.wrapping_add(1),
            0x1e03 => old.saturating_sub(1),
            0x8508 => old.wrapping_sub(1),
            0x150a => !old,
            _ => old,
        };
        marks[l] = old & !s.write | new & s.write;
    }
    mask8(out)
}
/// The points of a tile that lie in a rectangle.
fn cut(clip: &mut [F; BLOCKS], p: [i32; 4], here: [i32; 4]) {
    let (x0, y0) = (p[0] - here[0], p[1] - here[1]);
    let (x1, y1) = (x0 + p[2], y0 + p[3]);
    for (b, c) in clip.iter_mut().enumerate() {
        let (x, y) = ((b % (T / 4) * 4) as i32, (b / (T / 4) * 2) as i32);
        *c = of(LANE.map(|(dx, dy)| {
            let (x, y) = (x + dx as i32, y + dy as i32);
            f32::from_bits(if x >= x0 && x < x1 && y >= y0 && y < y1 { !0 } else { 0 })
        }));
    }
}
fn fill(planes: &mut [Plane; 4], c: &Spot, v: [f32; 4], colors: u32, clip: Option<&[F; BLOCKS]>, n: usize) {
    let kind = c.image.kind;
    let has = colors & c.image.has;
    if kind == BYTES || kind == SRGB {
        let mut b = [0u8; 4];
        unsafe { set(b.as_mut_ptr(), kind, only(c.image.has, v, false)) };
        let v = ki(i32::from_le_bytes(b));
        let keep = (0..4).fold(0u32, |a, i| a | if has >> i & 1 == 1 || c.image.has >> i & 1 == 0 { 255 << (8 * i) } else { 0 });
        for p in planes[0].iter_mut().take(n) {
            for (i, p) in p.iter_mut().enumerate() {
                let v = if keep == !0 { v } else { or(and(v, ki(keep as i32)), andn(ki(keep as i32), *p)) };
                *p = match clip {
                    Some(m) => sel(m[i], v, *p),
                    None => v,
                };
            }
        }
        return;
    }
    let v = only(c.image.has, v, kind == WHOLE);
    for (i, planes) in planes.iter_mut().enumerate() {
        if has >> i & 1 == 0 && c.image.has >> i & 1 == 1 {
            continue;
        }
        for p in planes.iter_mut().take(n) {
            for (b, p) in p.iter_mut().enumerate() {
                *p = match clip {
                    Some(m) => sel(m[b], k(v[i]), *p),
                    None => k(v[i]),
                };
            }
        }
    }
}
/// Four bytes for each point between a picture and a tile. `out`: from the tile.
unsafe fn swap_one(s: &Spot, plane: &mut Plane, tx: usize, ty: usize, out: bool) {
    unsafe {
        let i = &s.image;
        if i.samples > 0 {
            let p = i.mem.p.add((ty * i.w.div_ceil(T) + tx) * i.samples * T * T * 4);
            for (n, q) in plane.iter_mut().enumerate().take(i.samples) {
                let (p, q) = (p.add(n * T * T * 4), q.as_mut_ptr() as *mut u8);
                if out { std::ptr::copy_nonoverlapping(q, p, T * T * 4) } else { std::ptr::copy_nonoverlapping(p, q, T * T * 4) }
            }
            return;
        }
        let (w, h, _) = i.size(s.level);
        let base = i.at(s.level, 0, 0, s.layer) as *mut u32;
        let q = plane[0].as_mut_ptr() as *mut u32;
        for b in 0..BLOCKS {
            let (x, y) = (tx * T + b % (T / 4) * 4, ty * T + b / (T / 4) * 2);
            if x >= w || y >= h {
                continue;
            }
            let q = q.add(b * 8);
            if x + 4 <= w && y + 2 <= h {
                let (r, s) = (base.add(y * w + x) as *mut u64, base.add((y + 1) * w + x) as *mut u64);
                let q = q as *mut u64;
                if out {
                    r.write_unaligned(*q);
                    s.write_unaligned(*q.add(1));
                    r.add(1).write_unaligned(*q.add(2));
                    s.add(1).write_unaligned(*q.add(3));
                } else {
                    *q = r.read_unaligned();
                    *q.add(1) = s.read_unaligned();
                    *q.add(2) = r.add(1).read_unaligned();
                    *q.add(3) = s.add(1).read_unaligned();
                }
                continue;
            }
            for (l, (dx, dy)) in LANE.iter().enumerate() {
                if x + dx < w && y + dy < h {
                    let p = base.add((y + dy) * w + x + dx);
                    if out { *p = *q.add(l) } else { *q.add(l) = *p }
                }
            }
        }
    }
}
unsafe fn swap_marks(s: &Spot, marks: &mut [[u8; T * T]; SAMPLES], tx: usize, ty: usize, out: bool) {
    let i = &s.image;
    for (n, m) in marks.iter_mut().enumerate().take(i.samples.max(1)) {
        for (p, m) in m.iter_mut().enumerate() {
            let (dx, dy) = LANE[p % 8];
            let (x, y) = (tx * T + p / 8 % (T / 4) * 4 + dx, ty * T + p / 8 / (T / 4) * 2 + dy);
            if i.samples == 0 && (x >= i.w || y >= i.h) {
                continue;
            }
            if let Some(q) = i.mark(x, y, n) {
                unsafe { if out { *q = *m } else { *m = *q } }
            }
        }
    }
}
unsafe fn swap(s: &Spot, planes: &mut [Plane; 4], tx: usize, ty: usize, out: bool) {
    unsafe {
        let i = &s.image;
        let kind = i.kind;
        if wide(kind) == 4 {
            return swap_one(s, &mut planes[0], tx, ty, out);
        }
        let (w, h, _) = i.size(s.level);
        let step = wide(kind);
        let count = i.samples.max(1);
        let base = if i.samples > 0 { i.mem.p.add((ty * i.w.div_ceil(T) + tx) * count * T * T * step) } else { i.at(s.level, 0, 0, s.layer) };
        for n in 0..count {
            for b in 0..BLOCKS {
                let (x, y) = (tx * T + b % (T / 4) * 4, ty * T + b / (T / 4) * 2);
                if x >= w || y >= h {
                    continue;
                }
                let mut at = [std::ptr::null_mut::<u8>(); 8];
                let mut some = 0u32;
                for (l, (dx, dy)) in LANE.iter().enumerate() {
                    if i.samples > 0 {
                        at[l] = base.add(((n * T * T) + b * 8 + l) * step);
                        some |= 1 << l;
                    } else if x + dx < w && y + dy < h {
                        at[l] = base.add(((y + dy) * w + x + dx) * step);
                        some |= 1 << l;
                    }
                }
                if out {
                    if kind == HALVES {
                        let c: [[f32; 8]; 4] = std::array::from_fn(|c| arr(unhalf(planes[c][n][b])));
                        for l in 0..8 {
                            if some >> l & 1 == 1 {
                                (at[l] as *mut [u16; 4]).write_unaligned(std::array::from_fn(|q| c[q][l].to_bits() as u16));
                            }
                        }
                    } else {
                        let c: [[f32; 8]; 4] = std::array::from_fn(|c| arr(planes[c][n][b]));
                        for l in 0..8 {
                            if some >> l & 1 == 1 {
                                (at[l] as *mut [f32; 4]).write_unaligned(std::array::from_fn(|q| c[q][l]));
                            }
                        }
                    }
                } else {
                    let mut c = [[0f32; 8]; 4];
                    for l in 0..8 {
                        if some >> l & 1 == 0 {
                            continue;
                        }
                        if kind == HALVES {
                            let v = (at[l] as *const [u16; 4]).read_unaligned();
                            for q in 0..4 {
                                c[q][l] = f32::from_bits(v[q] as u32);
                            }
                        } else {
                            let v = (at[l] as *const [f32; 4]).read_unaligned();
                            for q in 0..4 {
                                c[q][l] = v[q];
                            }
                        }
                    }
                    for (q, c) in c.iter().enumerate() {
                        planes[q][n][b] = if kind == HALVES { half(of(*c)) } else { of(*c) };
                    }
                }
            }
        }
    }
}

/* ----------------------------------------------------------------------------------------------------------------------------- Node */

type V = *mut c_void;
macro_rules! node { ($($name:ident: fn($($t:ty),*);)*) => { struct Node { $($name: unsafe extern "C" fn($($t),*) -> i32,)* } static NODE: OnceLock<Node> = OnceLock::new();
    fn node() -> &'static Node { NODE.get_or_init(|| { let h = os::host(); Node { $($name: unsafe { std::mem::transmute::<usize, unsafe extern "C" fn($($t),*) -> i32>(match os::find(h, concat!("napi_", stringify!($name))) { 0 => panic!("this Node has no napi_{}", stringify!($name)), f => f }) },)* } }) } } }
node! {
    create_function: fn(V, *const c_char, usize, unsafe extern "C" fn(V, V) -> V, V, *mut V); set_named_property: fn(V, V, *const c_char, V); get_cb_info: fn(V, V, *mut usize, *mut V, *mut V, *mut V); get_typedarray_info: fn(V, V, *mut i32, *mut usize, *mut V, *mut V, *mut usize);
    get_value_double: fn(V, V, *mut f64); create_double: fn(V, f64, *mut V); create_string_utf8: fn(V, *const c_char, usize, *mut V); get_value_string_utf8: fn(V, V, *mut c_char, usize, *mut usize); throw_error: fn(V, *const c_char, *const c_char); get_element: fn(V, V, u32, *mut V); get_array_length: fn(V, V, *mut u32); get_undefined: fn(V, *mut V);
}
enum Context {
    Soft(Box<Soft>),
    Card(Box<card::Card>),
}
static CONTEXTS: Mutex<Vec<Option<Arc<Mutex<Context>>>>> = Mutex::new(Vec::new());
const CALLS: [&str; 12] = ["blocks", "open", "run", "show", "read", "peek", "shut", "lib", "card", "paint", "waited", "cores"];
unsafe extern "C" fn call(env: V, info: V) -> V {
    unsafe {
        let n = node();
        let mut args = [std::ptr::null_mut(); 12];
        let (mut count, mut which) = (12usize, std::ptr::null_mut());
        (n.get_cb_info)(env, info, &mut count, args.as_mut_ptr(), std::ptr::null_mut(), &mut which);
        let r = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| act(env, which as usize, &args)))
            .unwrap_or_else(|e| Err(e.downcast_ref::<String>().cloned().or(e.downcast_ref::<&str>().map(|s| s.to_string())).unwrap_or("it failed".into())));
        match r {
            Ok(v) => v,
            Err(e) => {
                let e = CString::new(e.replace('\0', "")).unwrap();
                (n.throw_error)(env, std::ptr::null(), e.as_ptr());
                std::ptr::null_mut()
            }
        }
    }
}
unsafe fn act(env: V, which: usize, args: &[V; 12]) -> Result<V, String> {
    unsafe {
        let n = node();
        let num = |i: usize| {
            let mut d = 0.0;
            (n.get_value_double)(env, args[i], &mut d);
            d
        };
        let give = |d: f64| {
            let mut v = std::ptr::null_mut();
            (n.create_double)(env, d, &mut v);
            v
        };
        let data = |v: V| -> &mut [u8] {
            let (mut kind, mut len, mut p) = (0, 0usize, std::ptr::null_mut());
            if (n.get_typedarray_info)(env, v, &mut kind, &mut len, &mut p, std::ptr::null_mut(), std::ptr::null_mut()) != 0 || len == 0 {
                return &mut [];
            }
            std::slice::from_raw_parts_mut(p as *mut u8, len * [1, 1, 1, 2, 2, 4, 4, 4, 8, 8, 8][kind as usize])
        };
        let text = |v: V| {
            let mut len = 0;
            (n.get_value_string_utf8)(env, v, std::ptr::null_mut(), 0, &mut len);
            let mut b = vec![0u8; len + 1];
            (n.get_value_string_utf8)(env, v, b.as_mut_ptr() as *mut c_char, len + 1, &mut len);
            b.truncate(len);
            String::from_utf8_lossy(&b).into_owned()
        };
        let list = |v: V| {
            let mut len = 0;
            (n.get_array_length)(env, v, &mut len);
            (0..len)
                .map(|i| {
                    let mut e = std::ptr::null_mut();
                    (n.get_element)(env, v, i, &mut e);
                    e
                })
                .collect::<Vec<_>>()
        };
        let mut none = std::ptr::null_mut();
        (n.get_undefined)(env, &mut none);
        let mine = |i: usize| CONTEXTS.lock().unwrap().get(num(i) as usize).cloned().flatten().ok_or("a context that is gone".to_string());
        Ok(match CALLS[which] {
            "open" => {
                let c = if num(0) != 0.0 { Context::Card(Box::new(card::Card::new()?)) } else { Context::Soft(Default::default()) };
                let mut all = CONTEXTS.lock().unwrap();
                all.push(Some(Arc::new(Mutex::new(c))));
                give(all.len() as f64 - 1.0)
            }
            "run" => {
                let c = mine(0)?;
                let l = data(args[1]);
                let l = std::slice::from_raw_parts(l.as_ptr() as *const i32, l.len() / 4);
                let blobs: Vec<&[u8]> = list(args[2]).into_iter().map(|v| &*data(v)).collect();
                let mut c = c.lock().unwrap_or_else(|e| e.into_inner());
                match &mut *c {
                    Context::Soft(s) => s.run(l, &blobs)?,
                    Context::Card(s) => s.run(l, &blobs)?,
                }
                none
            }
            "show" => {
                let c = mine(0)?;
                let mut c = c.lock().unwrap_or_else(|e| e.into_inner());
                match &mut *c {
                    Context::Soft(s) => s.show(num(1) as i32, data(args[2]), num(3).max(0.0) as usize)?,
                    Context::Card(s) => s.show(num(1) as i32, data(args[2]))?,
                }
                none
            }
            "read" => {
                let c = mine(0)?;
                let q: Vec<usize> = (1..=7).map(|i| num(i).max(0.0) as usize).collect();
                let mut c = c.lock().unwrap_or_else(|e| e.into_inner());
                let (f, t, a) = (q[4] as u32, q[5] as u32, q[6]);
                match &mut *c {
                    Context::Soft(s) => s.pixels(q[0], q[1], q[2], q[3], f, t, a, data(args[8]))?,
                    Context::Card(s) => s.pixels([q[0], q[1], q[2], q[3]], f, t, a, data(args[8]))?,
                }
                none
            }
            "peek" => {
                let c = mine(0)?;
                let mut c = c.lock().unwrap_or_else(|e| e.into_inner());
                let (id, at, to) = (num(1) as i32, num(2) as usize, data(args[3]));
                match &mut *c {
                    Context::Soft(s) => {
                        let b = s.buffers.get(&id).ok_or("a buffer without a size")?;
                        let m = to.len().min(b.len().saturating_sub(at));
                        to[..m].copy_from_slice(&b[at..at + m]);
                    }
                    Context::Card(s) => s.peek(id, at, to)?,
                }
                none
            }
            "shut" => {
                let c = CONTEXTS.lock().unwrap().get_mut(num(0) as usize).and_then(Option::take);
                drop(c);
                none
            }
            "lib" => give(lib(text(args[0]), list(args[1]).into_iter().map(text).collect(), text(args[2])) as f64),
            // the name of the graphics card, if one can be used
            "card" => {
                let s = card::find(&list(args[0]).into_iter().map(text).collect::<Vec<_>>(), &text(args[1]))?;
                let mut v = std::ptr::null_mut();
                (n.create_string_utf8)(env, s.as_ptr() as *const c_char, s.len(), &mut v);
                v
            }
            // a compressed texture: its format, width, height and depth, its blocks, and room for the pixels
            "blocks" => {
                blocks::decode(num(0) as u32, num(1) as usize, num(2) as usize, num(3) as usize, data(args[4]), data(args[5]), half1, crew)?;
                none
            }
            // a canvas: what is to be drawn, its data, and room for the picture
            "paint" => {
                worker::paint(&text(args[0]), data(args[1]), data(args[2]), crew)?;
                none
            }
            "waited" => give(WAITED.load(SeqCst) as f64),
            _ => give(the_crew().count as f64),
        })
    }
}
#[unsafe(no_mangle)]
pub unsafe extern "C" fn napi_register_module_v1(env: V, exports: V) -> V {
    std::panic::set_hook(Box::new(|_| {}));
    let n = node();
    for (i, name) in CALLS.iter().enumerate() {
        let c = CString::new(*name).unwrap();
        let mut f = std::ptr::null_mut();
        unsafe {
            (n.create_function)(env, c.as_ptr(), name.len(), call, i as V, &mut f);
            (n.set_named_property)(env, exports, c.as_ptr(), f);
        }
    }
    exports
}
#[unsafe(no_mangle)]
pub extern "C" fn node_api_module_get_api_version_v1() -> i32 {
    8
}
