//! The lists of core/gl.mjs on a graphics card, by way of EGL and OpenGL ES 3: of the system, or of the ANGLE that lies beside every Chrome (it turns
//! them into Direct3D, Metal or Vulkan).
use crate::{Args, Fault, half1, meet, os, pixel, unpack};
use std::collections::HashMap;
use std::ffi::{CStr, CString, c_char, c_void};
use std::hash::{Hash, Hasher};
use std::sync::{Arc, Mutex, OnceLock};

type P = *mut c_void;
macro_rules! table { ($what:ident $($name:ident($($t:ty),*) $(-> $r:ty)?;)*) => { #[allow(non_snake_case)] struct $what { $($name: unsafe extern "system" fn($($t),*) $(-> $r)?,)* }
impl $what { fn load(find: &dyn Fn(&str) -> usize) -> Result<$what, String> { Ok($what { $($name: match find(stringify!($name)) { 0 => return Err(format!("there is no {}", stringify!($name))), f => unsafe { std::mem::transmute::<usize, unsafe extern "system" fn($($t),*) $(-> $r)?>(f) } },)* }) } } } }
table! { Egl
    eglGetProcAddress(*const c_char) -> P; eglQueryString(P, i32) -> *const c_char; eglGetDisplay(P) -> P; eglInitialize(P, *mut i32, *mut i32) -> u32; eglTerminate(P) -> u32; eglBindAPI(u32) -> u32; eglGetError() -> i32;
    eglChooseConfig(P, *const i32, *mut P, i32, *mut i32) -> u32; eglCreateContext(P, P, P, *const i32) -> P; eglDestroyContext(P, P) -> u32; eglCreatePbufferSurface(P, P, *const i32) -> P; eglMakeCurrent(P, P, P, P) -> u32;
}
table! { Gl
    glGetError() -> u32; glGetString(u32) -> *const c_char; glGetIntegerv(u32, *mut i32); glEnable(u32); glDisable(u32); glPixelStorei(u32, i32); glFinish();
    glGenTextures(i32, *mut u32); glDeleteTextures(i32, *const u32); glBindTexture(u32, u32); glActiveTexture(u32); glTexParameteri(u32, u32, i32); glGenerateMipmap(u32);
    glTexStorage2D(u32, i32, u32, i32, i32); glTexStorage3D(u32, i32, u32, i32, i32, i32); glTexSubImage2D(u32, i32, i32, i32, i32, i32, u32, u32, *const u8); glTexSubImage3D(u32, i32, i32, i32, i32, i32, i32, i32, u32, u32, *const u8);
    glCopyTexSubImage2D(u32, i32, i32, i32, i32, i32, i32, i32); glCopyTexSubImage3D(u32, i32, i32, i32, i32, i32, i32, i32, i32);
    glGenSamplers(i32, *mut u32); glBindSampler(u32, u32); glSamplerParameteri(u32, u32, i32); glSamplerParameterf(u32, u32, f32);
    glGenRenderbuffers(i32, *mut u32); glDeleteRenderbuffers(i32, *const u32); glBindRenderbuffer(u32, u32); glRenderbufferStorageMultisample(u32, i32, u32, i32, i32); glGetInternalformativ(u32, u32, u32, i32, *mut i32);
    glGenFramebuffers(i32, *mut u32); glDeleteFramebuffers(i32, *const u32); glBindFramebuffer(u32, u32); glFramebufferTexture2D(u32, u32, u32, u32, i32); glFramebufferTextureLayer(u32, u32, u32, i32, i32); glFramebufferRenderbuffer(u32, u32, u32, u32);
    glCheckFramebufferStatus(u32) -> u32; glDrawBuffers(i32, *const u32); glReadBuffer(u32); glBlitFramebuffer(i32, i32, i32, i32, i32, i32, i32, i32, u32, u32); glReadPixels(i32, i32, i32, i32, u32, u32, *mut u8);
    glGenBuffers(i32, *mut u32); glDeleteBuffers(i32, *const u32); glBindBuffer(u32, u32); glBufferData(u32, isize, *const u8, u32); glBufferSubData(u32, isize, isize, *const u8); glCopyBufferSubData(u32, u32, isize, isize, isize);
    glMapBufferRange(u32, isize, isize, u32) -> *mut u8; glUnmapBuffer(u32) -> u8; glBindBufferBase(u32, u32, u32);
    glCreateShader(u32) -> u32; glShaderSource(u32, i32, *const *const c_char, *const i32); glCompileShader(u32); glGetShaderiv(u32, u32, *mut i32); glGetShaderInfoLog(u32, i32, *mut i32, *mut c_char); glDeleteShader(u32);
    glCreateProgram() -> u32; glAttachShader(u32, u32); glBindAttribLocation(u32, u32, *const c_char); glLinkProgram(u32); glGetProgramiv(u32, u32, *mut i32); glGetProgramInfoLog(u32, i32, *mut i32, *mut c_char); glDeleteProgram(u32); glUseProgram(u32);
    glProgramParameteri(u32, u32, i32); glGetProgramBinary(u32, i32, *mut i32, *mut u32, *mut u8); glProgramBinary(u32, u32, *const u8, i32);
    glGetUniformLocation(u32, *const c_char) -> i32; glGetUniformBlockIndex(u32, *const c_char) -> u32; glUniformBlockBinding(u32, u32, u32); glUniform1i(i32, i32);
    glUniform1fv(i32, i32, *const f32); glUniform2fv(i32, i32, *const f32); glUniform3fv(i32, i32, *const f32); glUniform4fv(i32, i32, *const f32); glUniform1iv(i32, i32, *const i32); glUniform2iv(i32, i32, *const i32); glUniform3iv(i32, i32, *const i32); glUniform4iv(i32, i32, *const i32);
    glUniform1uiv(i32, i32, *const u32); glUniform2uiv(i32, i32, *const u32); glUniform3uiv(i32, i32, *const u32); glUniform4uiv(i32, i32, *const u32);
    glUniformMatrix2fv(i32, i32, u8, *const f32); glUniformMatrix3fv(i32, i32, u8, *const f32); glUniformMatrix4fv(i32, i32, u8, *const f32); glUniformMatrix2x3fv(i32, i32, u8, *const f32); glUniformMatrix3x2fv(i32, i32, u8, *const f32);
    glUniformMatrix2x4fv(i32, i32, u8, *const f32); glUniformMatrix4x2fv(i32, i32, u8, *const f32); glUniformMatrix3x4fv(i32, i32, u8, *const f32); glUniformMatrix4x3fv(i32, i32, u8, *const f32);
    glEnableVertexAttribArray(u32); glDisableVertexAttribArray(u32); glVertexAttribPointer(u32, i32, u32, u8, i32, usize); glVertexAttribIPointer(u32, i32, u32, i32, usize); glVertexAttribDivisor(u32, u32); glVertexAttrib4fv(u32, *const f32); glVertexAttribI4iv(u32, *const i32);
    glClear(u32); glClearColor(f32, f32, f32, f32); glClearDepthf(f32); glClearStencil(i32); glClearBufferfv(u32, i32, *const f32); glClearBufferiv(u32, i32, *const i32); glClearBufferuiv(u32, i32, *const u32);
    glViewport(i32, i32, i32, i32); glScissor(i32, i32, i32, i32); glDepthRangef(f32, f32); glDepthFunc(u32); glDepthMask(u8); glColorMask(u8, u8, u8, u8); glCullFace(u32); glFrontFace(u32); glPolygonOffset(f32, f32);
    glBlendEquationSeparate(u32, u32); glBlendFuncSeparate(u32, u32, u32, u32); glBlendColor(f32, f32, f32, f32); glStencilFuncSeparate(u32, u32, i32, u32); glStencilOpSeparate(u32, u32, u32, u32); glStencilMaskSeparate(u32, u32); glStencilMask(u32);
    glDrawArraysInstanced(u32, i32, i32, i32); glDrawElementsInstanced(u32, i32, u32, usize, i32);
}

/* ------------------------------------------------------------------------------------------------------------------- finding one */

struct Found {
    egl: Egl,
    gl: Gl,
    display: usize,
    config: usize,
    robust: bool,
    bare: bool,
    name: String,
    /// Where programs that a card has made are kept.
    keep: String,
}
static FOUND: OnceLock<Result<Found, String>> = OnceLock::new();
thread_local!(static NOW: std::cell::Cell<usize> = const { std::cell::Cell::new(0) });

unsafe fn words(p: *const c_char) -> String {
    if p.is_null() { String::new() } else { unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned() }
}
/// Whether a renderer is a program and no graphics card.
fn soft(name: &str) -> bool {
    let n = name.to_lowercase();
    ["swiftshader", "llvmpipe", "softpipe", "basic render", "warp", "software"].iter().any(|s| n.contains(s))
}
/// The way to the system's graphics that a library knows: the first with a card.
fn look(path: &str, keep: &str) -> Result<Found, String> {
    let lib = os::open(path)?;
    let egl = Egl::load(&|n| os::find(lib, n))?;
    unsafe {
        let get = |n: &str| (egl.eglGetProcAddress)(CString::new(n).unwrap().as_ptr()) as usize;
        let can = words((egl.eglQueryString)(std::ptr::null_mut(), 0x3055));
        let special = get("eglGetPlatformDisplayEXT");
        let mut ways: Vec<P> = Vec::new();
        if special != 0 {
            let show: unsafe extern "system" fn(u32, P, *const i32) -> P = std::mem::transmute(special);
            if can.contains("EGL_ANGLE_platform_angle") {
                // Direct3D 11, Metal, Vulkan without a window, OpenGL
                let kinds: &[&[i32]] = if cfg!(windows) {
                    &[&[0x3203, 0x3208, 0x3209, 0x320a, 0x3038], &[0x3203, 0x3208, 0x3038]]
                } else if cfg!(target_os = "macos") {
                    &[&[0x3203, 0x3489, 0x3038], &[0x3203, 0x320d, 0x3038]]
                } else if allowed() {
                    &[&[0x3203, 0x3450, 0x348f, 0x31dd, 0x3209, 0x3487, 0x3038], &[0x3203, 0x3450, 0x3209, 0x3487, 0x3038]]
                } else {
                    &[&[0x3203, 0x3450, 0x348f, 0x31dd, 0x3038], &[0x3203, 0x3450, 0x3038], &[0x3203, 0x320e, 0x348f, 0x31dd, 0x3038]]
                };
                ways.extend(kinds.iter().map(|k| show(0x3202, std::ptr::null_mut(), k.as_ptr())));
            } else {
                let devices = get("eglQueryDevicesEXT");
                if devices != 0 && can.contains("EGL_EXT_platform_device") {
                    let ask: unsafe extern "system" fn(i32, *mut P, *mut i32) -> u32 = std::mem::transmute(devices);
                    let (mut all, mut n) = ([std::ptr::null_mut(); 8], 0);
                    ask(8, all.as_mut_ptr(), &mut n);
                    ways.extend(all.iter().take(n.max(0) as usize).map(|d| show(0x313f, *d, std::ptr::null())));
                }
                if can.contains("EGL_MESA_platform_surfaceless") {
                    ways.push(show(0x31dd, std::ptr::null_mut(), std::ptr::null()));
                }
            }
        }
        if ways.is_empty() {
            ways.push((egl.eglGetDisplay)(std::ptr::null_mut()));
        }
        let mut why = format!("{path}: no display");
        for d in ways {
            let (mut a, mut b) = (0, 0);
            if d.is_null() || (egl.eglInitialize)(d, &mut a, &mut b) == 0 {
                continue;
            }
            let has = words((egl.eglQueryString)(d, 0x3055));
            let mut f = Found {
                egl: Egl::load(&|n| os::find(lib, n))?,
                gl: Gl::load(&|n| match get(n) {
                    0 => os::find(lib, n),
                    f => f,
                })?,
                display: d as usize,
                config: 0,
                robust: has.contains("EGL_EXT_create_context_robustness"),
                bare: has.contains("EGL_KHR_surfaceless_context"),
                name: String::new(),
                keep: keep.into(),
            };
            let mut n = 0;
            let mut c = std::ptr::null_mut();
            (egl.eglBindAPI)(0x30a0);
            if (egl.eglChooseConfig)(d, [0x3033, 1, 0x3040, 0x40, 0x3024, 8, 0x3023, 8, 0x3022, 8, 0x3038].as_ptr(), &mut c, 1, &mut n) == 0 || n == 0 {
                why = format!("{path}: no way to draw without a window");
                continue;
            }
            f.config = c as usize;
            match f.context() {
                Err(e) => why = e,
                Ok((context, surface)) => {
                    f.name = words((f.gl.glGetString)(0x1f01));
                    (egl.eglMakeCurrent)(d, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
                    (egl.eglDestroyContext)(d, context as P);
                    let _ = surface;
                    if soft(&f.name) && !allowed() {
                        why = format!("{} is no graphics card", f.name);
                        continue;
                    }
                    return Ok(f);
                }
            }
        }
        Err(why)
    }
}
/// For tests on a machine without a card: a program may stand for one.
fn allowed() -> bool {
    std::env::var("CPU_RENDERER_SOFT_CARD").is_ok_and(|v| !v.is_empty() && v != "0")
}
/// The name of the card. `paths`: libraries that may lead to it, the likely ones first; `keep`: a folder for what it makes of shaders.
pub fn find(paths: &[String], keep: &str) -> Result<String, String> {
    let f = FOUND.get_or_init(|| {
        let mut why = Vec::new();
        for p in paths {
            match look(p, keep) {
                Ok(f) => return Ok(f),
                Err(e) => why.push(e),
            }
        }
        Err(if why.is_empty() { "nothing that leads to a graphics card".into() } else { why.join("; ") })
    });
    f.as_ref().map(|f| f.name.clone()).map_err(|e| e.clone())
}
impl Found {
    /// A context, and it is the current one of this thread.
    fn context(&self) -> Result<(usize, usize), String> {
        unsafe {
            let (d, c) = (self.display as P, self.config as P);
            let strong = [0x3098, 3, 0x30bf, 1, 0x3038];
            let mut x = std::ptr::null_mut();
            if self.robust {
                x = (self.egl.eglCreateContext)(d, c, std::ptr::null_mut(), strong.as_ptr());
            }
            if x.is_null() {
                x = (self.egl.eglCreateContext)(d, c, std::ptr::null_mut(), [0x3098, 3, 0x3038].as_ptr());
            }
            if x.is_null() {
                return Err(format!("OpenGL ES 3 is not there (0x{:x})", (self.egl.eglGetError)()));
            }
            let s = if self.bare { std::ptr::null_mut() } else { (self.egl.eglCreatePbufferSurface)(d, c, [0x3057, 1, 0x3056, 1, 0x3038].as_ptr()) };
            if (self.egl.eglMakeCurrent)(d, s, s, x) == 0 {
                return Err(format!("a context cannot be used (0x{:x})", (self.egl.eglGetError)()));
            }
            Ok((x as usize, s as usize))
        }
    }
}

/* ---------------------------------------------------------------------------------------------------------------------- pictures */

#[derive(Clone)]
struct Pic {
    id: u32,
    /// A renderbuffer, which no shader reads.
    shut: bool,
    dim: i32,
    inner: u32,
    w: i32,
    h: i32,
    levels: i32,
    samples: i32,
    /// The levels that may be read, as they are set now.
    range: [i32; 2],
}
impl Pic {
    fn target(&self) -> u32 {
        [0x0de1, 0x8513, 0x806f, 0x8c1a][self.dim as usize & 3]
    }
    fn size(&self, l: i32) -> (i32, i32) {
        ((self.w >> l).max(1), (self.h >> l).max(1))
    }
    /// 1 depth, 2 stencil, 0 colours
    fn sort(&self) -> i32 {
        match self.inner {
            0x81a5 | 0x81a6 | 0x8cac => 1,
            0x88f0 | 0x8cad => 3,
            _ => 0,
        }
    }
}
/// The pixels that a picture takes without a doubt: format and type.
fn natural(inner: u32) -> (u32, u32) {
    match inner {
        0x8051 | 0x8d62 | 0x8c41 => (0x1907, 0x1401),
        0x8229 => (0x1903, 0x1401),
        0x822b => (0x8227, 0x1401),
        0x881a => (0x1908, 0x140b),
        0x8059 => (0x1908, 0x8368),
        0x881b | 0x8c3a | 0x8c3d => (0x1907, 0x140b),
        0x822d => (0x1903, 0x140b),
        0x822f => (0x8227, 0x140b),
        0x8f94 => (0x1903, 0x1400),
        0x8f95 => (0x8227, 0x1400),
        0x8f96 => (0x1907, 0x1400),
        0x8f97 => (0x1908, 0x1400),
        0x822e => (0x1903, 0x1406),
        0x8230 => (0x8227, 0x1406),
        0x8815 => (0x1907, 0x1406),
        0x8814 => (0x1908, 0x1406),
        0x81a5 => (0x1902, 0x1403),
        0x81a6 => (0x1902, 0x1405),
        0x8cac => (0x1902, 0x1406),
        0x88f0 => (0x84f9, 0x84fa),
        0x8cad => (0x84f9, 0x8dad),
        0x8231..=0x8236 => (0x8d94, 0x1400 + inner - 0x8231),
        0x8237..=0x823c => (0x8228, 0x1400 + inner - 0x8237),
        0x906f => (0x8d99, 0x8368),
        0x8d70..=0x8d8f => {
            let kind = match inner {
                0x8d70 | 0x8d71 => 0x1405,
                0x8d76 | 0x8d77 => 0x1403,
                0x8d7c | 0x8d7d => 0x1401,
                0x8d82 | 0x8d83 => 0x1404,
                0x8d88 | 0x8d89 => 0x1402,
                _ => 0x1400,
            };
            (if matches!(inner, 0x8d70 | 0x8d76 | 0x8d7c | 0x8d82 | 0x8d88 | 0x8d8e) { 0x8d99 } else { 0x8d98 }, kind)
        }
        _ => (0x1908, 0x1401),
    }
}
/// The first channels of one pixel as `kind`.
fn pack(out: &mut Vec<u8>, c: [f32; 4], n: usize, kind: u32, whole: bool) {
    if kind == 0x8368 {
        let v = if whole {
            c.map(f32::to_bits)
        } else {
            [
                (c[0].clamp(0.0, 1.0) * 1023.0 + 0.5) as u32,
                (c[1].clamp(0.0, 1.0) * 1023.0 + 0.5) as u32,
                (c[2].clamp(0.0, 1.0) * 1023.0 + 0.5) as u32,
                (c[3].clamp(0.0, 1.0) * 3.0 + 0.5) as u32,
            ]
        };
        return out.extend((v[0] | v[1] << 10 | v[2] << 20 | v[3] << 30).to_ne_bytes());
    }
    for v in &c[..n] {
        match kind {
            0x1400 | 0x1401 if whole => out.push(v.to_bits() as u8),
            0x1402 | 0x1403 if whole => out.extend((v.to_bits() as u16).to_ne_bytes()),
            0x1401 => out.push((v.clamp(0.0, 1.0) * 255.0 + 0.5) as u8),
            0x1400 => out.push((v.clamp(-1.0, 1.0) * 127.0).round() as i8 as u8),
            0x1403 => out.extend(((v.clamp(0.0, 1.0) * 65535.0 + 0.5) as u16).to_ne_bytes()),
            0x1405 if !whole => out.extend(((v.clamp(0.0, 1.0) as f64 * u32::MAX as f64) as u32).to_ne_bytes()),
            0x140b => out.extend(half1(*v).to_ne_bytes()),
            _ => out.extend(v.to_ne_bytes()),
        }
    }
}

/* ----------------------------------------------------------------------------------------------------------------------- programs */

struct Uniform {
    at: i32,
    kind: String,
    from: usize,
    count: usize,
    n: usize,
}
struct Block {
    buffer: u32,
    data: Vec<i32>,
    parts: Vec<[usize; 3]>,
}
struct Program {
    id: u32,
    uniforms: Vec<Uniform>,
    blocks: Vec<Block>,
    sent: Vec<i32>,
}
/// Programs that a card has made already, in this run or an earlier one.
static MADE: Mutex<Option<HashMap<u64, Arc<Vec<u8>>>>> = Mutex::new(None);

/* ------------------------------------------------------------------------------------------------------------------- the context */

#[derive(Clone, Default)]
struct Target {
    id: u32,
    key: Vec<i32>,
    w: i32,
    h: i32,
    samples: i32,
}
pub struct Card {
    f: &'static Found,
    context: usize,
    surface: usize,
    pics: HashMap<i32, Pic>,
    buffers: HashMap<i32, (u32, usize)>,
    programs: HashMap<i32, Program>,
    targets: HashMap<Vec<i32>, Target>,
    samplers: HashMap<[u32; 10], u32>,
    draw: Target,
    read: Target,
    /// Which locations a buffer feeds, which switches are on, the picture and the way it is looked at of every place.
    fed: u32,
    on: HashMap<u32, bool>,
    bound: Vec<(u32, u32, u32)>,
    blank: [u32; 4],
    /// Pictures that take what several samples were, by kind and size.
    plain: HashMap<[i32; 3], i32>,
    next: i32,
}
impl Card {
    pub fn new() -> Result<Card, String> {
        let f = FOUND.get().ok_or("no graphics card has been looked for")?.as_ref().map_err(|e| e.clone())?;
        let (context, surface) = f.context()?;
        NOW.set(context);
        let mut c = Card {
            f,
            context,
            surface,
            pics: HashMap::new(),
            buffers: HashMap::new(),
            programs: HashMap::new(),
            targets: HashMap::new(),
            samplers: HashMap::new(),
            draw: Target::default(),
            read: Target::default(),
            fed: 0,
            on: HashMap::new(),
            bound: vec![(0, 0, 0); 32],
            blank: [0; 4],
            plain: HashMap::new(),
            next: -100,
        };
        let g = &f.gl;
        unsafe {
            (g.glEnable)(0x8d69);
            (g.glDisable)(0x0bd0);
            (g.glPixelStorei)(0x0d05, 1);
            // nothing is bound: black
            (g.glGenTextures)(4, c.blank.as_mut_ptr());
            (g.glPixelStorei)(0x0cf5, 1);
            for (d, t) in [0x0de1u32, 0x8513, 0x806f, 0x8c1a].into_iter().enumerate() {
                (g.glBindTexture)(t, c.blank[d]);
                let black = [0u8, 0, 0, 255];
                if d < 2 {
                    (g.glTexStorage2D)(t, 1, 0x8058, 1, 1);
                    for i in 0..if d == 1 { 6 } else { 1 } {
                        (g.glTexSubImage2D)(if d == 1 { 0x8515 + i } else { t }, 0, 0, 0, 1, 1, 0x1908, 0x1401, black.as_ptr());
                    }
                } else {
                    (g.glTexStorage3D)(t, 1, 0x8058, 1, 1, 1);
                    (g.glTexSubImage3D)(t, 0, 0, 0, 0, 1, 1, 1, 0x1908, 0x1401, black.as_ptr());
                }
                (g.glTexParameteri)(t, 0x2801, 0x2600);
            }
        }
        c.check("a new context")?;
        Ok(c)
    }
    fn g(&self) -> &'static Gl {
        &self.f.gl
    }
    fn wake(&self) -> Fault {
        if NOW.get() != self.context {
            if unsafe { (self.f.egl.eglMakeCurrent)(self.f.display as P, self.surface as P, self.surface as P, self.context as P) } == 0 {
                return Err("the graphics card is lost".into());
            }
            NOW.set(self.context);
        }
        Ok(())
    }
    fn check(&self, what: &str) -> Fault {
        match unsafe { (self.g().glGetError)() } {
            0 => Ok(()),
            0x0507 => Err("the graphics card is lost".into()),
            0x0505 => Err("the graphics card has too little memory".into()),
            e => Err(format!("the graphics card does not take {what} (0x{e:x})")),
        }
    }
    fn switch(&mut self, what: u32, on: bool) {
        if self.on.insert(what, on) != Some(on) {
            unsafe { if on { (self.g().glEnable)(what) } else { (self.g().glDisable)(what) } }
        }
    }
    fn clip(&mut self, on: bool, b: [i32; 4]) {
        self.switch(0x0c11, on);
        if on {
            unsafe { (self.g().glScissor)(b[0], b[1], b[2].max(0), b[3].max(0)) };
        }
    }
    fn pic(&self, id: i32) -> Result<&Pic, String> {
        self.pics.get(&id).ok_or_else(|| "a picture without a size".to_string())
    }
    fn make(&mut self, id: i32, dim: i32, inner: u32, size: [i32; 3], levels: i32, samples: i32, shut: bool) -> Fault {
        self.free(id);
        let g = self.g();
        let shut = shut || samples > 0;
        let mut p = Pic { id: 0, shut, dim, inner, w: size[0], h: size[1], levels, samples, range: [0, levels - 1] };
        unsafe {
            if shut {
                let mut most = 0;
                (g.glGetInternalformativ)(0x8d41, inner, 0x80a9, 1, &mut most);
                p.samples = samples.min(most);
                (g.glGenRenderbuffers)(1, &mut p.id);
                (g.glBindRenderbuffer)(0x8d41, p.id);
                (g.glRenderbufferStorageMultisample)(0x8d41, p.samples, inner, p.w, p.h);
            } else {
                let t = p.target();
                (g.glGenTextures)(1, &mut p.id);
                self.hold(t, p.id);
                if dim < 2 {
                    (g.glTexStorage2D)(t, levels, inner, p.w, p.h)
                } else {
                    (g.glTexStorage3D)(t, levels, inner, p.w, p.h, size[2])
                }
                (g.glTexParameteri)(t, 0x813d, levels - 1);
            }
        }
        self.pics.insert(id, p);
        self.check(&format!("a picture of the kind 0x{inner:x} with {}x{}", size[0], size[1]))
    }
    /// Binds a picture to change it.
    fn hold(&mut self, target: u32, id: u32) {
        unsafe {
            (self.g().glActiveTexture)(0x84c0);
            (self.g().glBindTexture)(target, id);
        }
        self.bound[0] = (0, 0, 0);
    }
    fn free(&mut self, id: i32) {
        let Some(p) = self.pics.remove(&id) else { return };
        let g = self.g();
        self.targets.retain(|k, t| {
            let here = k.chunks(3).any(|c| c[0] == id);
            if here {
                unsafe { (g.glDeleteFramebuffers)(1, &t.id) };
            }
            !here
        });
        for t in [&mut self.draw, &mut self.read] {
            if t.key.chunks(3).any(|c| c[0] == id) {
                *t = Target::default();
            }
        }
        for b in &mut self.bound {
            if b.1 == p.id && !p.shut {
                *b = (0, 0, 0);
            }
        }
        unsafe { if p.shut { (g.glDeleteRenderbuffers)(1, &p.id) } else { (g.glDeleteTextures)(1, &p.id) } }
    }
    /// What is drawn on or read from: [picture, level, layer] of every colour, of the depth and of the stencil.
    fn target(&mut self, key: Vec<i32>) -> Result<Target, String> {
        if let Some(t) = self.targets.get(&key) {
            return Ok(t.clone());
        }
        let g = self.g();
        let mut t = Target { key: key.clone(), w: 1, h: 1, ..Target::default() };
        unsafe {
            (g.glGenFramebuffers)(1, &mut t.id);
            (g.glBindFramebuffer)(0x8d40, t.id);
        }
        let n = key.len() / 3 - 2;
        let (depth, stencil) = (key[3 * n], key[3 * n + 3]);
        let mut to = Vec::new();
        let mut first = true;
        for (i, k) in key.chunks(3).enumerate() {
            to.push(if i < n && k[0] != -1 { 0x8ce0 + i as u32 } else { 0 });
            if k[0] == -1 {
                continue;
            }
            let p = self.pic(k[0])?.clone();
            let place = match i {
                _ if i < n => 0x8ce0 + i as u32,
                _ if i == n && depth == stencil && p.sort() == 3 => 0x821a,
                _ if i == n => 0x8d00,
                _ if p.sort() != 3 || depth == stencil => continue,
                _ => 0x8d20,
            };
            unsafe {
                if p.shut {
                    (g.glFramebufferRenderbuffer)(0x8d40, place, 0x8d41, p.id);
                } else if p.dim < 2 {
                    (g.glFramebufferTexture2D)(0x8d40, place, if p.dim == 1 { 0x8515 + k[2] as u32 } else { 0x0de1 }, p.id, k[1]);
                } else {
                    (g.glFramebufferTextureLayer)(0x8d40, place, p.id, k[1], k[2]);
                }
            }
            if first {
                (t.w, t.h) = p.size(k[1]);
                t.samples = p.samples;
                first = false;
            }
        }
        to.truncate(n);
        let ok = unsafe {
            (g.glDrawBuffers)(n as i32, to.as_ptr());
            (g.glReadBuffer)(to.first().copied().unwrap_or(0));
            (g.glCheckFramebufferStatus)(0x8d40)
        };
        // the bindings of before
        unsafe {
            (g.glBindFramebuffer)(0x8ca9, self.draw.id);
            (g.glBindFramebuffer)(0x8ca8, self.read.id);
        }
        if ok != 0x8cd5 && !first {
            return Err(format!("the graphics card cannot draw on pictures of these kinds (0x{ok:x})"));
        }
        self.targets.insert(key, t.clone());
        Ok(t)
    }
    /// What is read from, with one sample for each pixel.
    fn plain(&mut self) -> Result<Target, String> {
        let r = self.read.clone();
        if r.samples == 0 {
            return Ok(r);
        }
        let n = r.key.len() / 3 - 2;
        let from = r.key.iter().step_by(3).take(n + 1).find(|i| **i != -1).copied().ok_or("nothing to read")?;
        let (inner, sort) = (self.pic(from)?.inner, self.pic(from)?.sort());
        let id = match self.plain.get(&[inner as i32, r.w, r.h]) {
            Some(i) => *i,
            None => {
                self.next -= 1;
                let id = self.next;
                self.make(id, 0, inner, [r.w, r.h, 1], 1, 0, false)?;
                self.plain.insert([inner as i32, r.w, r.h], id);
                id
            }
        };
        let none = [-1, 0, 0];
        let t = self.target(if sort == 0 { [[id, 0, 0], none, none].concat() } else { [none, [id, 0, 0], if sort == 3 { [id, 0, 0] } else { none }].concat() })?;
        self.clip(false, [0; 4]);
        let g = self.g();
        unsafe {
            (g.glColorMask)(1, 1, 1, 1);
            (g.glDepthMask)(1);
            (g.glBindFramebuffer)(0x8ca9, t.id);
            (g.glBlitFramebuffer)(0, 0, r.w, r.h, 0, 0, r.w, r.h, if sort == 0 { 0x4000 } else { 0x100 }, 0x2600);
            (g.glBindFramebuffer)(0x8ca9, self.draw.id);
        }
        Ok(t)
    }

    pub fn run(&mut self, list: &[i32], blobs: &[&[u8]]) -> Fault {
        self.wake()?;
        let g = self.g();
        let mut at = 0;
        while at + 1 < list.len() {
            let (op, n) = (list[at], list[at + 1] as usize);
            let mut a = Args { list: &list[at + 2..at + 2 + n], at: 0 };
            at += n + 2;
            let blob = |i: i32| if i < 0 { None } else { Some(blobs[i as usize]) };
            match op {
                1 => {
                    let (id, dim, inner, size, levels, samples, shut) = (a.i(), a.i(), a.e(), [a.i(), a.i(), a.i()], a.i(), a.i(), a.b());
                    self.make(id, dim, inner, size, levels, samples, shut)?;
                }
                2 => self.upload(&mut a, blobs)?,
                3 => {
                    let id = a.i();
                    let p = self.pic(id)?.clone();
                    self.hold(p.target(), p.id);
                    self.range(id, [0, p.levels - 1]);
                    unsafe { (g.glGenerateMipmap)(p.target()) };
                }
                4 => {
                    let (id, size, usage, b) = (a.i(), a.u(), a.e(), a.i());
                    self.drop(id);
                    let mut q = 0;
                    let d = blob(b);
                    let size = d.map_or(size, |d| d.len());
                    unsafe {
                        (g.glGenBuffers)(1, &mut q);
                        (g.glBindBuffer)(0x8f37, q);
                        // what is not given is zero
                        let empty = if d.is_none() { vec![0u8; size] } else { Vec::new() };
                        (g.glBufferData)(0x8f37, size as isize, d.unwrap_or(&empty).as_ptr(), if usage == 0 { 0x88e4 } else { usage });
                    }
                    self.buffers.insert(id, (q, size));
                }
                5 => {
                    let (id, to) = (a.i(), a.u());
                    let d = blob(a.i()).unwrap_or(&[]);
                    let (q, size) = *self.buffers.get(&id).ok_or("a buffer without a size")?;
                    if to + d.len() > size {
                        return Err("a buffer is too small".into());
                    }
                    unsafe {
                        (g.glBindBuffer)(0x8f37, q);
                        (g.glBufferSubData)(0x8f37, to as isize, d.len() as isize, d.as_ptr());
                    }
                }
                6 => self.free(a.i()),
                7 => self.drop(a.i()),
                8 => self.program(&mut a, blobs)?,
                9 => {
                    let (read, n) = (a.b(), a.u());
                    let key = a.list[a.at..a.at + 3 * (n + 2)].to_vec();
                    let t = self.target(key)?;
                    unsafe { (g.glBindFramebuffer)(if read { 0x8ca8 } else { 0x8ca9 }, t.id) };
                    if read { self.read = t } else { self.draw = t }
                }
                10 => {
                    let mask = a.e();
                    let cut = a.b();
                    let clip = a.four();
                    self.clip(cut, clip);
                    let c = a.e();
                    unsafe {
                        (g.glColorMask)(c as u8 & 1, c as u8 >> 1 & 1, c as u8 >> 2 & 1, c as u8 >> 3 & 1);
                        (g.glClearColor)(a.f(), a.f(), a.f(), a.f());
                        (g.glDepthMask)(a.b() as u8);
                        (g.glClearDepthf)(a.f());
                        (g.glStencilMask)(a.e());
                        (g.glClearStencil)(a.i());
                        (g.glClear)(mask);
                    }
                }
                11 => {
                    let (kind, i) = (a.i(), a.i());
                    let v = [a.f(), a.f(), a.f(), a.f()];
                    let cut = a.b();
                    let clip = a.four();
                    self.clip(cut, clip);
                    let (c, depth, write) = (a.e() as u8, a.b(), a.e());
                    let whole = v.map(|v| v.to_bits() as i32);
                    // whole numbers without a sign are cleared with a call of their own
                    let plus = kind == 1
                        && self
                            .draw
                            .key
                            .get(3 * i as usize)
                            .and_then(|q| self.pics.get(q))
                            .is_some_and(|p| matches!(natural(p.inner).1, 0x1401 | 0x1403 | 0x1405 | 0x8368));
                    unsafe {
                        (g.glColorMask)(c & 1, c >> 1 & 1, c >> 2 & 1, c >> 3 & 1);
                        (g.glDepthMask)(depth as u8);
                        (g.glStencilMask)(write);
                        match kind {
                            0 => (g.glClearBufferfv)(0x1800, i, v.as_ptr()),
                            1 if plus => (g.glClearBufferuiv)(0x1800, i, whole.as_ptr() as *const u32),
                            1 => (g.glClearBufferiv)(0x1800, i, whole.as_ptr()),
                            2 => (g.glClearBufferfv)(0x1801, 0, v.as_ptr()),
                            _ => (g.glClearBufferiv)(0x1802, 0, whole.as_ptr()),
                        }
                    }
                }
                12 => {
                    let (s, d) = (a.four(), a.four());
                    let (mask, filter) = (a.e(), a.e());
                    let cut = a.b();
                    let clip = a.four();
                    // several samples are mixed into a picture of the same size only
                    let inner = |c: &Card, t: &Target| t.key.first().and_then(|i| c.pics.get(i)).map(|p| p.inner);
                    let turn = self.read.samples > 0 && (s != d || (mask & 0x4000 != 0 && inner(self, &self.read) != inner(self, &self.draw)));
                    let from = if turn { self.plain()?.id } else { self.read.id };
                    self.clip(cut, clip);
                    unsafe {
                        (g.glColorMask)(1, 1, 1, 1);
                        (g.glDepthMask)(1);
                        (g.glStencilMask)(255);
                        (g.glBindFramebuffer)(0x8ca8, from);
                        (g.glBlitFramebuffer)(s[0], s[1], s[2], s[3], d[0], d[1], d[2], d[3], mask, filter);
                        (g.glBindFramebuffer)(0x8ca8, self.read.id);
                    }
                }
                13 => {
                    let id = a.i();
                    let p = self.pic(id)?.clone();
                    let (level, layer, x, y) = (a.i(), a.i(), a.i(), a.i());
                    let (fx, fy, w, h) = (a.i(), a.i(), a.i(), a.i());
                    let from = self.plain()?.id;
                    unsafe { (g.glBindFramebuffer)(0x8ca8, from) };
                    if p.sort() > 0 {
                        let (none, own) = ([-1, 0, 0], [id, level, layer]);
                        let t = self.target([none, own, if p.sort() == 3 { own } else { none }].concat())?;
                        self.clip(false, [0; 4]);
                        unsafe {
                            (g.glDepthMask)(1);
                            (g.glStencilMask)(255);
                            (g.glBindFramebuffer)(0x8ca8, from);
                            (g.glBindFramebuffer)(0x8ca9, t.id);
                            (g.glBlitFramebuffer)(fx, fy, fx + w, fy + h, x, y, x + w, y + h, if p.sort() == 3 { 0x500 } else { 0x100 }, 0x2600);
                            (g.glBindFramebuffer)(0x8ca9, self.draw.id);
                        }
                    } else {
                        self.hold(p.target(), p.id);
                        unsafe {
                            if p.dim < 2 {
                                (g.glCopyTexSubImage2D)(if p.dim == 1 { 0x8515 + layer as u32 } else { 0x0de1 }, level, x, y, fx, fy, w, h)
                            } else {
                                (g.glCopyTexSubImage3D)(p.target(), level, x, y, layer, fx, fy, w, h)
                            }
                        }
                    }
                    unsafe { (g.glBindFramebuffer)(0x8ca8, self.read.id) };
                }
                14 => {}
                15 => self.record(&mut a)?,
                16 => {
                    let (id, to) = (a.i(), a.u());
                    let (x, y, w, h, format, kind) = (a.u(), a.u(), a.u(), a.u(), a.e(), a.e());
                    let mut out = vec![0; w * h * pixel(format, kind).1];
                    self.pixels([x, y, w, h], format, kind, 1, &mut out)?;
                    let (q, size) = *self.buffers.get(&id).ok_or("a buffer without a size")?;
                    let n = out.len().min(size.saturating_sub(to));
                    unsafe {
                        (g.glBindBuffer)(0x8f37, q);
                        (g.glBufferSubData)(0x8f37, to as isize, n as isize, out.as_ptr());
                    }
                }
                17 => {
                    let (f, t) = (a.i(), a.i());
                    let (from, to, n) = (a.u(), a.u(), a.u());
                    let (f, t) = (self.buffers.get(&f).ok_or("a buffer without a size")?.0, self.buffers.get(&t).ok_or("a buffer without a size")?.0);
                    unsafe {
                        (g.glBindBuffer)(0x8f36, f);
                        (g.glBindBuffer)(0x8f37, t);
                        (g.glCopyBufferSubData)(0x8f36, 0x8f37, from as isize, to as isize, n as isize);
                    }
                }
                _ => return Err(format!("command {op}")),
            }
            if watched() {
                self.check(&format!("command {op} {:?}", a.list.iter().take(12).collect::<Vec<_>>()))?;
            }
        }
        self.check("this scene")
    }
    fn drop(&mut self, id: i32) {
        if let Some((q, _)) = self.buffers.remove(&id) {
            unsafe { (self.g().glDeleteBuffers)(1, &q) };
        }
    }
    /// Which levels a shader may read; the picture is bound.
    fn range(&mut self, id: i32, to: [i32; 2]) {
        let g = self.g();
        if let Some(p) = self.pics.get_mut(&id)
            && p.range != to
        {
            p.range = to;
            unsafe {
                (g.glTexParameteri)(p.target(), 0x813c, to[0]);
                (g.glTexParameteri)(p.target(), 0x813d, to[1]);
            }
        }
    }
    fn upload(&mut self, a: &mut Args, blobs: &[&[u8]]) -> Fault {
        let g = self.g();
        let p = self.pic(a.i())?.clone();
        let level = a.i();
        let at = [a.i(), a.i(), a.i()];
        let (w, h, d) = (a.u(), a.u(), a.u());
        let (mut format, mut kind, row, high) = (a.e(), a.e(), a.u(), a.u());
        let skip = [a.u(), a.u(), a.u()];
        let (align, flip, times, one, b) = (a.u().max(1), a.b(), a.b(), a.i(), a.i());
        let times = times && (one == 1 || format == 0x1908);
        if one > 0 {
            (format, kind) = (0x1908, 0x1401);
        }
        let data = if b < 0 { &[][..] } else { blobs[b as usize] };
        if w == 0 || h == 0 || d == 0 {
            return Ok(());
        }
        let step = pixel(format, kind).1;
        let line = (if row > 0 { row } else { w } * step).next_multiple_of(align);
        let layer = line * if high > 0 { high } else { h };
        let first = skip[2] * layer + skip[1] * line + skip[0] * step;
        if data.len() < first + (d - 1) * layer + (h - 1) * line + w * step {
            return Err("a picture has fewer pixels than its size says".into());
        }
        let to = natural(p.inner);
        let whole = matches!(to.0, 0x8d94 | 0x8228 | 0x8d98 | 0x8d99);
        let mut own = Vec::new();
        let (mut from, mut stride, mut far) = (&data[first..], line, layer);
        if times || format != to.0 {
            // in another order, or with colours that are multiplied
            let n = pixel(to.0, to.1).0;
            own.reserve(w * h * d * pixel(to.0, to.1).1);
            for z in 0..d {
                for y in 0..h {
                    let from = &data[first + z * layer + if flip { h - 1 - y } else { y } * line..];
                    for x in 0..w {
                        let mut c = unsafe { unpack(from.as_ptr().add(x * step), format, kind, whole) };
                        if times {
                            for i in 0..3 {
                                c[i] *= c[3];
                            }
                        }
                        pack(&mut own, c, n, to.1, whole);
                    }
                }
            }
            (format, kind) = to;
            stride = w * pixel(format, kind).1;
            (from, far) = (&own, stride * h);
        } else if flip {
            own.reserve(w * h * d * step);
            for z in 0..d {
                for y in (0..h).rev() {
                    let o = first + z * layer + y * line;
                    own.extend_from_slice(&data[o..o + w * step]);
                }
            }
            stride = w * step;
            (from, far) = (&own, stride * h);
        }
        if kind == 0x8d61 {
            kind = 0x140b;
        }
        let step = pixel(format, kind).1;
        // rows that do not end at a pixel are told by their alignment
        let near = [1usize, 2, 4, 8].into_iter().find(|n| (stride / step * step).next_multiple_of(*n) == stride).unwrap_or(1);
        self.hold(p.target(), p.id);
        unsafe {
            (g.glPixelStorei)(0x0cf5, near as i32);
            (g.glPixelStorei)(0x0cf2, (stride / step) as i32);
            (g.glPixelStorei)(0x806e, (far / stride) as i32);
            let (w, h) = (w as i32, h as i32);
            match p.dim {
                0 => (g.glTexSubImage2D)(0x0de1, level, at[0], at[1], w, h, format, kind, from.as_ptr()),
                1 => {
                    for i in 0..d {
                        (g.glTexSubImage2D)(0x8515 + at[2] as u32 + i as u32, level, at[0], at[1], w, h, format, kind, from[i * far..].as_ptr());
                    }
                }
                _ => (g.glTexSubImage3D)(p.target(), level, at[0], at[1], at[2], w, h, d as i32, format, kind, from.as_ptr()),
            }
        }
        Ok(())
    }
    fn program(&mut self, a: &mut Args, blobs: &[&[u8]]) -> Fault {
        let g = self.g();
        let id = a.i();
        let text = |i: i32| if i < 0 { String::new() } else { String::from_utf8_lossy(blobs[i as usize]).into_owned() };
        let (v, f, names) = (text(a.i()), text(a.i()), text(a.i()));
        let total = a.u() + a.u();
        let names: Vec<Vec<&str>> = names.lines().map(|l| l.split(' ').collect()).collect();
        let num = |s: &str| s.parse::<usize>().unwrap_or(0);
        let c = |s: &str| CString::new(s).unwrap_or_default();
        let mut hash = std::collections::hash_map::DefaultHasher::new();
        (&v, &f, &self.f.name, unsafe { words((g.glGetString)(0x1f02)) }).hash(&mut hash);
        names.iter().filter(|n| n[0] == "a").for_each(|n| n.hash(&mut hash));
        let key = hash.finish();
        let file = std::path::Path::new(&self.f.keep).join(format!("{key:016x}.card"));
        let ready = MADE
            .lock()
            .unwrap()
            .get_or_insert_default()
            .get(&key)
            .cloned()
            .or_else(|| if self.f.keep.is_empty() { None } else { std::fs::read(&file).ok().map(Arc::new) });
        let p = unsafe { (g.glCreateProgram)() };
        let linked = || unsafe {
            let mut ok = 0;
            (g.glGetProgramiv)(p, 0x8b82, &mut ok);
            ok != 0
        };
        let mut done = false;
        if let Some(b) = ready.filter(|b| b.len() > 4) {
            unsafe { (g.glProgramBinary)(p, u32::from_ne_bytes([b[0], b[1], b[2], b[3]]), b[4..].as_ptr(), b.len() as i32 - 4) };
            done = linked();
            unsafe { while (g.glGetError)() != 0 {} }
        }
        if !done {
            let log = |i: u32, get: unsafe extern "system" fn(u32, i32, *mut i32, *mut c_char)| unsafe {
                let mut b = vec![0u8; 2000];
                get(i, 2000, std::ptr::null_mut(), b.as_mut_ptr() as *mut c_char);
                words(b.as_ptr() as *const c_char).lines().take(3).collect::<Vec<_>>().join(" ")
            };
            unsafe {
                let mut both = Vec::new();
                for (kind, text) in [(0x8b31, &v), (0x8b30, &f)] {
                    let s = (g.glCreateShader)(kind);
                    let t = c(text);
                    (g.glShaderSource)(s, 1, [t.as_ptr()].as_ptr(), std::ptr::null());
                    (g.glCompileShader)(s);
                    (g.glAttachShader)(p, s);
                    both.push(s);
                }
                for n in names.iter().filter(|n| n[0] == "a") {
                    (g.glBindAttribLocation)(p, num(n[2]) as u32, c(n[1]).as_ptr());
                }
                (g.glProgramParameteri)(p, 0x8257, 1);
                (g.glLinkProgram)(p);
                if !linked() {
                    for s in both {
                        let mut ok = 0;
                        (g.glGetShaderiv)(s, 0x8b81, &mut ok);
                        if ok == 0 {
                            return Err(format!("the graphics card does not take a shader ({})", log(s, g.glGetShaderInfoLog)));
                        }
                    }
                    return Err(format!("the graphics card does not take a program ({})", log(p, g.glGetProgramInfoLog)));
                }
                for s in both {
                    (g.glDeleteShader)(s);
                }
                let mut n = 0;
                (g.glGetProgramiv)(p, 0x8741, &mut n);
                if n > 0 {
                    let mut b = vec![0u8; n as usize + 4];
                    let mut format = 0;
                    (g.glGetProgramBinary)(p, n, &mut n, &mut format, b[4..].as_mut_ptr());
                    if (g.glGetError)() == 0 {
                        b[..4].copy_from_slice(&format.to_ne_bytes());
                        b.truncate(n as usize + 4);
                        if !self.f.keep.is_empty() {
                            let part = file.with_extension(format!("{}.{:?}", std::process::id(), std::thread::current().id()).replace(['(', ')'], ""));
                            let _ = std::fs::create_dir_all(&self.f.keep).and_then(|_| std::fs::write(&part, &b)).and_then(|_| std::fs::rename(&part, &file));
                        }
                        MADE.lock().unwrap().get_or_insert_default().insert(key, Arc::new(b));
                    }
                }
            }
        }
        let mut q = Program { id: p, uniforms: Vec::new(), blocks: Vec::new(), sent: Vec::new() };
        unsafe {
            (g.glUseProgram)(p);
            for n in &names {
                let place = || (g.glGetUniformLocation)(p, c(n[1]).as_ptr());
                match n[0] {
                    "u" if place() >= 0 => q.uniforms.push(Uniform { at: place(), kind: n[2].into(), from: num(n[3]), count: num(n[4]), n: num(n[5]) }),
                    "s" => (g.glUniform1i)(place(), num(n[2]) as i32),
                    "b" => {
                        let i = (g.glGetUniformBlockIndex)(p, c(n[1]).as_ptr());
                        if i != u32::MAX {
                            let mut b = Block {
                                buffer: 0,
                                data: vec![0; num(n[2]) / 4],
                                parts: n[3..].iter().map(|s| s.split(',').map(num).collect::<Vec<_>>()).filter(|s| s.len() == 3).map(|s| [s[0], s[1], s[2]]).collect(),
                            };
                            (g.glUniformBlockBinding)(p, i, q.blocks.len() as u32);
                            (g.glGenBuffers)(1, &mut b.buffer);
                            (g.glBindBuffer)(0x8a11, b.buffer);
                            (g.glBufferData)(0x8a11, num(n[2]) as isize, b.data.as_ptr() as *const u8, 0x88e8);
                            q.blocks.push(b);
                        }
                    }
                    _ => {}
                }
            }
        }
        q.sent = vec![0; total.max(1)];
        if let Some(o) = self.programs.insert(id, q) {
            unsafe { (g.glDeleteProgram)(o.id) };
        }
        self.check("a program")
    }
    fn record(&mut self, a: &mut Args) -> Fault {
        let g = self.g();
        let (mode, first, count, kind, index, times) = (a.e(), a.u(), a.i(), a.e(), a.i(), a.i());
        let program = a.i();
        let view = a.four();
        let range = [a.f(), a.f()];
        let cut = a.b();
        let scissor = a.four();
        let flags = a.e();
        let bit = |b: u32| flags >> b & 1 == 1;
        self.clip(cut, scissor);
        for (b, what) in [(0, 0x0be2), (1, 0x0b44), (2, 0x0b71), (4, 0x8037), (5, 0x809e), (6, 0x0b90), (15, 0x8c89)] {
            self.switch(what, bit(b));
        }
        unsafe {
            (g.glViewport)(view[0], view[1], view[2], view[3]);
            (g.glDepthRangef)(range[0], range[1]);
            (g.glColorMask)(bit(8) as u8, bit(9) as u8, bit(10) as u8, bit(11) as u8);
            (g.glDepthMask)(bit(3) as u8);
            (g.glFrontFace)(if bit(12) { 0x0900 } else { 0x0901 });
            (g.glCullFace)([0x0405, 0x0404, 0x0405, 0x0408][(flags >> 13 & 3) as usize]);
            (g.glDepthFunc)(a.e());
            (g.glBlendEquationSeparate)(a.e(), a.e());
            (g.glBlendFuncSeparate)(a.e(), a.e(), a.e(), a.e());
            (g.glBlendColor)(a.f(), a.f(), a.f(), a.f());
            (g.glPolygonOffset)(a.f(), a.f());
            for face in [0x0404, 0x0405] {
                (g.glStencilFuncSeparate)(face, a.e(), a.i(), a.e());
                (g.glStencilMaskSeparate)(face, a.e());
                (g.glStencilOpSeparate)(face, a.e(), a.e(), a.e());
            }
        }
        let (np, nt, nw) = (a.u(), a.u(), a.u());
        let mut fed = 0u32;
        for _ in 0..np {
            let (at, _, _, b, kind, size, norm, stride, off, divisor, whole) = (a.e(), a.i(), a.i(), a.i(), a.e(), a.i(), a.b(), a.i(), a.u(), a.e(), a.b());
            let fixed = [a.f(), a.f(), a.f(), a.f()];
            unsafe {
                if let Some((q, _)) = self.buffers.get(&b) {
                    fed |= 1 << at;
                    (g.glBindBuffer)(0x8892, *q);
                    if whole {
                        (g.glVertexAttribIPointer)(at, size, kind, stride, off)
                    } else {
                        (g.glVertexAttribPointer)(at, size, kind, norm as u8, stride, off)
                    }
                    (g.glVertexAttribDivisor)(at, divisor);
                } else if whole {
                    (g.glVertexAttribI4iv)(at, fixed.map(|v| v.to_bits() as i32).as_ptr());
                } else {
                    (g.glVertexAttrib4fv)(at, fixed.as_ptr());
                }
            }
        }
        for i in 0..32 {
            if (fed ^ self.fed) >> i & 1 == 1 {
                unsafe { if fed >> i & 1 == 1 { (g.glEnableVertexAttribArray)(i) } else { (g.glDisableVertexAttribArray)(i) } }
            }
        }
        self.fed = fed;
        for unit in 0..nt {
            self.texture(a, unit)?;
        }
        let words = &a.list[a.at..a.at + nw];
        let p = self.programs.get_mut(&program).ok_or("a program that was not linked")?;
        unsafe {
            (g.glUseProgram)(p.id);
            for u in &p.uniforms {
                let part = u.from..(u.from + u.count * u.n).min(words.len());
                if p.sent.get(part.clone()) == Some(&words[part.clone()]) {
                    continue;
                }
                let (at, n, w) = (u.at, u.count as i32, words[part].as_ptr());
                let (f, t) = (w as *const f32, w as *const u32);
                match u.kind.as_str() {
                    "float" => (g.glUniform1fv)(at, n, f),
                    "vec2" => (g.glUniform2fv)(at, n, f),
                    "vec3" => (g.glUniform3fv)(at, n, f),
                    "vec4" => (g.glUniform4fv)(at, n, f),
                    "int" | "bool" => (g.glUniform1iv)(at, n, w),
                    "ivec2" | "bvec2" => (g.glUniform2iv)(at, n, w),
                    "ivec3" | "bvec3" => (g.glUniform3iv)(at, n, w),
                    "ivec4" | "bvec4" => (g.glUniform4iv)(at, n, w),
                    "uint" => (g.glUniform1uiv)(at, n, t),
                    "uvec2" => (g.glUniform2uiv)(at, n, t),
                    "uvec3" => (g.glUniform3uiv)(at, n, t),
                    "uvec4" => (g.glUniform4uiv)(at, n, t),
                    "mat2" | "mat2x2" => (g.glUniformMatrix2fv)(at, n, 0, f),
                    "mat3" | "mat3x3" => (g.glUniformMatrix3fv)(at, n, 0, f),
                    "mat4" | "mat4x4" => (g.glUniformMatrix4fv)(at, n, 0, f),
                    "mat2x3" => (g.glUniformMatrix2x3fv)(at, n, 0, f),
                    "mat3x2" => (g.glUniformMatrix3x2fv)(at, n, 0, f),
                    "mat2x4" => (g.glUniformMatrix2x4fv)(at, n, 0, f),
                    "mat4x2" => (g.glUniformMatrix4x2fv)(at, n, 0, f),
                    "mat3x4" => (g.glUniformMatrix3x4fv)(at, n, 0, f),
                    "mat4x3" => (g.glUniformMatrix4x3fv)(at, n, 0, f),
                    k => return Err(format!("numbers of the kind {k}")),
                }
            }
            for (i, b) in p.blocks.iter_mut().enumerate() {
                let mut new = false;
                for [from, to, n] in &b.parts {
                    for k in 0..*n {
                        if let (Some(w), Some(d)) = (words.get(to + k), b.data.get_mut(from + k)) {
                            new |= d != w;
                            *d = *w;
                        }
                    }
                }
                (g.glBindBufferBase)(0x8a11, i as u32, b.buffer);
                if new {
                    (g.glBufferData)(0x8a11, 4 * b.data.len() as isize, b.data.as_ptr() as *const u8, 0x88e8);
                }
            }
            let n = words.len().min(p.sent.len());
            p.sent[..n].copy_from_slice(&words[..n]);
            if count <= 0 || times <= 0 {
                return Ok(());
            }
            if kind != 0 {
                (g.glBindBuffer)(0x8893, self.buffers.get(&index).ok_or("no list of vertices")?.0);
                (g.glDrawElementsInstanced)(mode, count, kind, first, times);
            } else {
                (g.glDrawArraysInstanced)(mode, first as i32, count, times);
            }
        }
        Ok(())
    }
    /// The picture of one place of a shader, with the way it is looked at.
    fn texture(&mut self, a: &mut Args, unit: usize) -> Fault {
        let g = self.g();
        let id = a.i();
        let how: [u32; 10] = [a.e(), a.e(), a.e(), a.e(), a.e(), a.e(), a.e(), a.e(), a.e(), 0];
        let (first, last, aniso) = (a.i(), a.i(), a.f());
        let how = {
            let mut h = how;
            h[9] = aniso.max(1.0).to_bits();
            h
        };
        if unit >= self.bound.len() {
            return Err("too many pictures in one shader".into());
        }
        let (target, tex, sampler) = match self.pics.get(&id) {
            Some(p) if !p.shut => {
                let s = match self.samplers.get(&how) {
                    Some(s) => *s,
                    None => {
                        let mut s = 0;
                        unsafe {
                            (g.glGenSamplers)(1, &mut s);
                            for (k, v) in [0x2802, 0x2803, 0x8072, 0x2801, 0x2800, 0x884c, 0x884d].into_iter().zip(how) {
                                if v != 0 {
                                    (g.glSamplerParameteri)(s, k, v as i32);
                                }
                            }
                            (g.glSamplerParameterf)(s, 0x813a, f32::from_bits(how[7]));
                            (g.glSamplerParameterf)(s, 0x813b, f32::from_bits(how[8]));
                            if aniso > 1.0 {
                                (g.glSamplerParameterf)(s, 0x84fe, aniso);
                                // a card without it is no reason to stop
                                while (g.glGetError)() != 0 {}
                            }
                        }
                        self.samplers.insert(how, s);
                        s
                    }
                };
                (p.target(), p.id, s)
            }
            _ => {
                let d = if id < 0 { how[0] as usize & 3 } else { 0 };
                ([0x0de1, 0x8513, 0x806f, 0x8c1a][d], self.blank[d], 0)
            }
        };
        let to = self.pics.get(&id).map(|p| [first.min(p.levels - 1), last.clamp(first.min(p.levels - 1), p.levels - 1)]);
        let turn = self.pics.get(&id).is_some_and(|p| Some(p.range) != to);
        if self.bound[unit] != (target, tex, sampler) || turn {
            unsafe {
                (g.glActiveTexture)(0x84c0 + unit as u32);
                (g.glBindTexture)(target, tex);
                (g.glBindSampler)(unit as u32, sampler);
            }
            self.bound[unit] = (target, tex, sampler);
            if let Some(to) = to {
                self.range(id, to);
            }
        }
        Ok(())
    }
    pub fn pixels(&mut self, [x, y, w, h]: [usize; 4], format: u32, kind: u32, align: usize, out: &mut [u8]) -> Fault {
        self.wake()?;
        let g = self.g();
        let (n, step) = pixel(format, kind);
        let row = (w * step).next_multiple_of(align.max(1));
        if out.len() < row * h.saturating_sub(1) + w * step {
            return Err("readPixels(): the array is too small".into());
        }
        let t = self.plain()?;
        unsafe {
            (g.glBindFramebuffer)(0x8ca8, t.id);
            if matches!(kind, 0x1406 | 0x140b | 0x8d61) {
                // four full numbers are what every card gives
                let mut all = vec![0f32; 4 * w * h];
                (g.glReadPixels)(x as i32, y as i32, w as i32, h as i32, 0x1908, 0x1406, all.as_mut_ptr() as *mut u8);
                for (i, c) in all.chunks_exact(4).enumerate() {
                    let at = i / w * row + i % w * step;
                    for (q, v) in c.iter().enumerate().take(n) {
                        if kind == 0x1406 {
                            out[at + 4 * q..at + 4 * q + 4].copy_from_slice(&v.to_ne_bytes())
                        } else {
                            out[at + 2 * q..at + 2 * q + 2].copy_from_slice(&half1(*v).to_ne_bytes())
                        }
                    }
                }
            } else {
                (g.glPixelStorei)(0x0d05, align.max(1) as i32);
                (g.glReadPixels)(x as i32, y as i32, w as i32, h as i32, format, kind, out.as_mut_ptr());
                (g.glPixelStorei)(0x0d05, 1);
            }
            (g.glBindFramebuffer)(0x8ca8, self.read.id);
        }
        self.check("readPixels()")
    }
    /// What the canvas shows, from the top.
    pub fn show(&mut self, id: i32, out: &mut [u8]) -> Fault {
        self.wake()?;
        let p = self.pic(id)?.clone();
        let (w, h) = (p.w as usize, p.h as usize);
        if out.len() < w * h * 4 {
            return Err("the picture does not fit".into());
        }
        let none = [-1, 0, 0];
        let before = std::mem::replace(&mut self.read, Target::default());
        self.read = self.target([[id, 0, 0], none, none].concat())?;
        unsafe { (self.g().glBindFramebuffer)(0x8ca8, self.read.id) };
        let r = self.pixels([0, 0, w, h], 0x1908, 0x1401, 1, out);
        self.read = before;
        unsafe { (self.g().glBindFramebuffer)(0x8ca8, self.read.id) };
        r?;
        let (top, low) = out[..w * h * 4].split_at_mut(h / 2 * w * 4);
        for (a, b) in top.chunks_exact_mut(w * 4).zip(low.chunks_exact_mut(w * 4).rev()) {
            a.swap_with_slice(b);
        }
        Ok(())
    }
    pub fn peek(&mut self, id: i32, at: usize, out: &mut [u8]) -> Fault {
        self.wake()?;
        let g = self.g();
        let (q, size) = *self.buffers.get(&id).ok_or("a buffer without a size")?;
        let n = out.len().min(size.saturating_sub(at));
        if n == 0 {
            return Ok(());
        }
        unsafe {
            (g.glBindBuffer)(0x8f36, q);
            let p = (g.glMapBufferRange)(0x8f36, at as isize, n as isize, 1);
            if p.is_null() {
                return Err("a buffer cannot be read".into());
            }
            std::ptr::copy_nonoverlapping(p, out.as_mut_ptr(), n);
            (g.glUnmapBuffer)(0x8f36);
        }
        Ok(())
    }
}
impl Drop for Card {
    fn drop(&mut self) {
        unsafe {
            let e = &self.f.egl;
            if NOW.get() == self.context {
                (e.eglMakeCurrent)(self.f.display as P, std::ptr::null_mut(), std::ptr::null_mut(), std::ptr::null_mut());
                NOW.set(0);
            }
            (e.eglDestroyContext)(self.f.display as P, self.context as P);
        }
    }
}
/// Whether every command is looked at by itself, to find the one that fails.
fn watched() -> bool {
    static ON: OnceLock<bool> = OnceLock::new();
    *ON.get_or_init(|| std::env::var("CPU_RENDERER_WATCH_CARD").is_ok())
}
