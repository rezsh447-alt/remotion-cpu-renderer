/** WebGL 2 without a graphics card or a browser: keeps what a page has set, and writes what it wants drawn into a list. native/gl.rs goes through
 *  the list: on the processor, with the shaders of glsl.mjs, or on a graphics card. */
import {shader} from './glsl.mjs';

const NAMES = `
TIMEOUT_IGNORED -1 POINTS 0 ZERO 0 NO_ERROR 0 NONE 0 LINES 1 ONE 1 SYNC_FLUSH_COMMANDS_BIT 1 LINE_LOOP 2 LINE_STRIP 3 TRIANGLES 4 TRIANGLE_STRIP 5
TRIANGLE_FAN 6 DEPTH_BUFFER_BIT 100 NEVER 200 LESS 201 EQUAL 202 LEQUAL 203 GREATER 204 NOTEQUAL 205 GEQUAL 206 ALWAYS 207 SRC_COLOR 300
ONE_MINUS_SRC_COLOR 301 SRC_ALPHA 302 ONE_MINUS_SRC_ALPHA 303 DST_ALPHA 304 ONE_MINUS_DST_ALPHA 305 DST_COLOR 306 ONE_MINUS_DST_COLOR 307
SRC_ALPHA_SATURATE 308 STENCIL_BUFFER_BIT 400 FRONT 404 BACK 405 FRONT_AND_BACK 408 INVALID_ENUM 500 INVALID_VALUE 501 INVALID_OPERATION 502
OUT_OF_MEMORY 505 INVALID_FRAMEBUFFER_OPERATION 506 CW 900 CCW 901 LINE_WIDTH b21 CULL_FACE b44 CULL_FACE_MODE b45 FRONT_FACE b46 DEPTH_RANGE b70
DEPTH_TEST b71 DEPTH_WRITEMASK b72 DEPTH_CLEAR_VALUE b73 DEPTH_FUNC b74 STENCIL_TEST b90 STENCIL_CLEAR_VALUE b91 STENCIL_FUNC b92
STENCIL_VALUE_MASK b93 STENCIL_FAIL b94 STENCIL_PASS_DEPTH_FAIL b95 STENCIL_PASS_DEPTH_PASS b96 STENCIL_REF b97 STENCIL_WRITEMASK b98 VIEWPORT ba2
DITHER bd0 BLEND be2 READ_BUFFER c02 SCISSOR_BOX c10 SCISSOR_TEST c11 COLOR_CLEAR_VALUE c22 COLOR_WRITEMASK c23 UNPACK_ROW_LENGTH cf2
UNPACK_SKIP_ROWS cf3 UNPACK_SKIP_PIXELS cf4 UNPACK_ALIGNMENT cf5 PACK_ROW_LENGTH d02 PACK_SKIP_ROWS d03 PACK_SKIP_PIXELS d04 PACK_ALIGNMENT d05
MAX_TEXTURE_SIZE d33 MAX_VIEWPORT_DIMS d3a SUBPIXEL_BITS d50 RED_BITS d52 GREEN_BITS d53 BLUE_BITS d54 ALPHA_BITS d55 DEPTH_BITS d56 STENCIL_BITS d57
TEXTURE_2D de1 DONT_CARE 1100 FASTEST 1101 NICEST 1102 BYTE 1400 UNSIGNED_BYTE 1401 SHORT 1402 UNSIGNED_SHORT 1403 INT 1404 UNSIGNED_INT 1405
FLOAT 1406 HALF_FLOAT 140b INVERT 150a TEXTURE 1702 COLOR 1800 DEPTH 1801 STENCIL 1802 DEPTH_COMPONENT 1902 RED 1903 ALPHA 1906 RGB 1907 RGBA 1908
LUMINANCE 1909 LUMINANCE_ALPHA 190a KEEP 1e00 REPLACE 1e01 INCR 1e02 DECR 1e03 VENDOR 1f00 RENDERER 1f01 VERSION 1f02 NEAREST 2600 LINEAR 2601
NEAREST_MIPMAP_NEAREST 2700 LINEAR_MIPMAP_NEAREST 2701 NEAREST_MIPMAP_LINEAR 2702 LINEAR_MIPMAP_LINEAR 2703 TEXTURE_MAG_FILTER 2800
TEXTURE_MIN_FILTER 2801 TEXTURE_WRAP_S 2802 TEXTURE_WRAP_T 2803 REPEAT 2901 POLYGON_OFFSET_UNITS 2a00 COLOR_BUFFER_BIT 4000 CONSTANT_COLOR 8001
ONE_MINUS_CONSTANT_COLOR 8002 CONSTANT_ALPHA 8003 ONE_MINUS_CONSTANT_ALPHA 8004 BLEND_COLOR 8005 FUNC_ADD 8006 MIN 8007 MAX 8008 BLEND_EQUATION 8009
BLEND_EQUATION_RGB 8009 FUNC_SUBTRACT 800a FUNC_REVERSE_SUBTRACT 800b UNSIGNED_SHORT_4_4_4_4 8033 UNSIGNED_SHORT_5_5_5_1 8034 POLYGON_OFFSET_FILL 8037
POLYGON_OFFSET_FACTOR 8038 RGB8 8051 RGBA4 8056 RGB5_A1 8057 RGBA8 8058 RGB10_A2 8059 TEXTURE_BINDING_2D 8069 TEXTURE_BINDING_3D 806a
UNPACK_SKIP_IMAGES 806d UNPACK_IMAGE_HEIGHT 806e TEXTURE_3D 806f TEXTURE_WRAP_R 8072 MAX_3D_TEXTURE_SIZE 8073 SAMPLE_ALPHA_TO_COVERAGE 809e
SAMPLE_COVERAGE 80a0 SAMPLE_BUFFERS 80a8 SAMPLES 80a9 SAMPLE_COVERAGE_VALUE 80aa SAMPLE_COVERAGE_INVERT 80ab BLEND_DST_RGB 80c8 BLEND_SRC_RGB 80c9
BLEND_DST_ALPHA 80ca BLEND_SRC_ALPHA 80cb MAX_ELEMENTS_VERTICES 80e8 MAX_ELEMENTS_INDICES 80e9 CLAMP_TO_EDGE 812f TEXTURE_MIN_LOD 813a
TEXTURE_MAX_LOD 813b TEXTURE_BASE_LEVEL 813c TEXTURE_MAX_LEVEL 813d GENERATE_MIPMAP_HINT 8192 DEPTH_COMPONENT16 81a5 DEPTH_COMPONENT24 81a6
FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING 8210 FRAMEBUFFER_ATTACHMENT_COMPONENT_TYPE 8211 FRAMEBUFFER_ATTACHMENT_RED_SIZE 8212
FRAMEBUFFER_ATTACHMENT_GREEN_SIZE 8213 FRAMEBUFFER_ATTACHMENT_BLUE_SIZE 8214 FRAMEBUFFER_ATTACHMENT_ALPHA_SIZE 8215
FRAMEBUFFER_ATTACHMENT_DEPTH_SIZE 8216 FRAMEBUFFER_ATTACHMENT_STENCIL_SIZE 8217 FRAMEBUFFER_DEFAULT 8218 DEPTH_STENCIL_ATTACHMENT 821a RG 8227
RG_INTEGER 8228 R8 8229 RG8 822b R16F 822d R32F 822e RG16F 822f RG32F 8230 R8I 8231 R8UI 8232 R16I 8233 R16UI 8234 R32I 8235 R32UI 8236 RG8I 8237
RG8UI 8238 RG16I 8239 RG16UI 823a RG32I 823b RG32UI 823c TEXTURE_IMMUTABLE_LEVELS 82df UNSIGNED_SHORT_5_6_5 8363 UNSIGNED_INT_2_10_10_10_REV 8368
MIRRORED_REPEAT 8370 ALIASED_POINT_SIZE_RANGE 846d ALIASED_LINE_WIDTH_RANGE 846e TEXTURE0 84c0 TEXTURE1 84c1 TEXTURE2 84c2 TEXTURE3 84c3 TEXTURE4 84c4
TEXTURE5 84c5 TEXTURE6 84c6 TEXTURE7 84c7 TEXTURE8 84c8 TEXTURE9 84c9 TEXTURE10 84ca TEXTURE11 84cb TEXTURE12 84cc TEXTURE13 84cd TEXTURE14 84ce
TEXTURE15 84cf TEXTURE16 84d0 TEXTURE17 84d1 TEXTURE18 84d2 TEXTURE19 84d3 TEXTURE20 84d4 TEXTURE21 84d5 TEXTURE22 84d6 TEXTURE23 84d7 TEXTURE24 84d8
TEXTURE25 84d9 TEXTURE26 84da TEXTURE27 84db TEXTURE28 84dc TEXTURE29 84dd TEXTURE30 84de TEXTURE31 84df ACTIVE_TEXTURE 84e0
MAX_RENDERBUFFER_SIZE 84e8 DEPTH_STENCIL 84f9 UNSIGNED_INT_24_8 84fa MAX_TEXTURE_LOD_BIAS 84fd INCR_WRAP 8507 DECR_WRAP 8508 TEXTURE_CUBE_MAP 8513
TEXTURE_BINDING_CUBE_MAP 8514 TEXTURE_CUBE_MAP_POSITIVE_X 8515 TEXTURE_CUBE_MAP_NEGATIVE_X 8516 TEXTURE_CUBE_MAP_POSITIVE_Y 8517
TEXTURE_CUBE_MAP_NEGATIVE_Y 8518 TEXTURE_CUBE_MAP_POSITIVE_Z 8519 TEXTURE_CUBE_MAP_NEGATIVE_Z 851a MAX_CUBE_MAP_TEXTURE_SIZE 851c
VERTEX_ARRAY_BINDING 85b5 VERTEX_ATTRIB_ARRAY_ENABLED 8622 VERTEX_ATTRIB_ARRAY_SIZE 8623 VERTEX_ATTRIB_ARRAY_STRIDE 8624 VERTEX_ATTRIB_ARRAY_TYPE 8625
CURRENT_VERTEX_ATTRIB 8626 VERTEX_ATTRIB_ARRAY_POINTER 8645 COMPRESSED_TEXTURE_FORMATS 86a3 BUFFER_SIZE 8764 BUFFER_USAGE 8765 STENCIL_BACK_FUNC 8800
STENCIL_BACK_FAIL 8801 STENCIL_BACK_PASS_DEPTH_FAIL 8802 STENCIL_BACK_PASS_DEPTH_PASS 8803 RGBA32F 8814 RGB32F 8815 RGBA16F 881a RGB16F 881b
MAX_DRAW_BUFFERS 8824 DRAW_BUFFER0 8825 DRAW_BUFFER1 8826 DRAW_BUFFER2 8827 DRAW_BUFFER3 8828 DRAW_BUFFER4 8829 DRAW_BUFFER5 882a DRAW_BUFFER6 882b
DRAW_BUFFER7 882c DRAW_BUFFER8 882d DRAW_BUFFER9 882e DRAW_BUFFER10 882f DRAW_BUFFER11 8830 DRAW_BUFFER12 8831 DRAW_BUFFER13 8832 DRAW_BUFFER14 8833
DRAW_BUFFER15 8834 BLEND_EQUATION_ALPHA 883d TEXTURE_COMPARE_MODE 884c TEXTURE_COMPARE_FUNC 884d COMPARE_REF_TO_TEXTURE 884e CURRENT_QUERY 8865
QUERY_RESULT 8866 QUERY_RESULT_AVAILABLE 8867 MAX_VERTEX_ATTRIBS 8869 VERTEX_ATTRIB_ARRAY_NORMALIZED 886a MAX_TEXTURE_IMAGE_UNITS 8872
ARRAY_BUFFER 8892 ELEMENT_ARRAY_BUFFER 8893 ARRAY_BUFFER_BINDING 8894 ELEMENT_ARRAY_BUFFER_BINDING 8895 VERTEX_ATTRIB_ARRAY_BUFFER_BINDING 889f
STREAM_DRAW 88e0 STREAM_READ 88e1 STREAM_COPY 88e2 STATIC_DRAW 88e4 STATIC_READ 88e5 STATIC_COPY 88e6 DYNAMIC_DRAW 88e8 DYNAMIC_READ 88e9
DYNAMIC_COPY 88ea PIXEL_PACK_BUFFER 88eb PIXEL_UNPACK_BUFFER 88ec PIXEL_PACK_BUFFER_BINDING 88ed PIXEL_UNPACK_BUFFER_BINDING 88ef
DEPTH24_STENCIL8 88f0 VERTEX_ATTRIB_ARRAY_INTEGER 88fd VERTEX_ATTRIB_ARRAY_DIVISOR 88fe MAX_ARRAY_TEXTURE_LAYERS 88ff MIN_PROGRAM_TEXEL_OFFSET 8904
MAX_PROGRAM_TEXEL_OFFSET 8905 SAMPLER_BINDING 8919 UNIFORM_BUFFER 8a11 UNIFORM_BUFFER_BINDING 8a28 UNIFORM_BUFFER_START 8a29 UNIFORM_BUFFER_SIZE 8a2a
MAX_VERTEX_UNIFORM_BLOCKS 8a2b MAX_FRAGMENT_UNIFORM_BLOCKS 8a2d MAX_COMBINED_UNIFORM_BLOCKS 8a2e MAX_UNIFORM_BUFFER_BINDINGS 8a2f
MAX_UNIFORM_BLOCK_SIZE 8a30 MAX_COMBINED_VERTEX_UNIFORM_COMPONENTS 8a31 MAX_COMBINED_FRAGMENT_UNIFORM_COMPONENTS 8a33
UNIFORM_BUFFER_OFFSET_ALIGNMENT 8a34 ACTIVE_UNIFORM_BLOCKS 8a36 UNIFORM_TYPE 8a37 UNIFORM_SIZE 8a38 UNIFORM_BLOCK_INDEX 8a3a UNIFORM_OFFSET 8a3b
UNIFORM_ARRAY_STRIDE 8a3c UNIFORM_MATRIX_STRIDE 8a3d UNIFORM_IS_ROW_MAJOR 8a3e UNIFORM_BLOCK_BINDING 8a3f UNIFORM_BLOCK_DATA_SIZE 8a40
UNIFORM_BLOCK_ACTIVE_UNIFORMS 8a42 UNIFORM_BLOCK_ACTIVE_UNIFORM_INDICES 8a43 UNIFORM_BLOCK_REFERENCED_BY_VERTEX_SHADER 8a44
UNIFORM_BLOCK_REFERENCED_BY_FRAGMENT_SHADER 8a46 FRAGMENT_SHADER 8b30 VERTEX_SHADER 8b31 MAX_FRAGMENT_UNIFORM_COMPONENTS 8b49
MAX_VERTEX_UNIFORM_COMPONENTS 8b4a MAX_VARYING_COMPONENTS 8b4b MAX_VERTEX_TEXTURE_IMAGE_UNITS 8b4c MAX_COMBINED_TEXTURE_IMAGE_UNITS 8b4d
SHADER_TYPE 8b4f FLOAT_VEC2 8b50 FLOAT_VEC3 8b51 FLOAT_VEC4 8b52 INT_VEC2 8b53 INT_VEC3 8b54 INT_VEC4 8b55 BOOL 8b56 BOOL_VEC2 8b57 BOOL_VEC3 8b58
BOOL_VEC4 8b59 FLOAT_MAT2 8b5a FLOAT_MAT3 8b5b FLOAT_MAT4 8b5c SAMPLER_2D 8b5e SAMPLER_3D 8b5f SAMPLER_CUBE 8b60 SAMPLER_2D_SHADOW 8b62
DELETE_STATUS 8b80 COMPILE_STATUS 8b81 LINK_STATUS 8b82 VALIDATE_STATUS 8b83 ATTACHED_SHADERS 8b85 ACTIVE_UNIFORMS 8b86 ACTIVE_ATTRIBUTES 8b89
FRAGMENT_SHADER_DERIVATIVE_HINT 8b8b SHADING_LANGUAGE_VERSION 8b8c CURRENT_PROGRAM 8b8d IMPLEMENTATION_COLOR_READ_TYPE 8b9a
IMPLEMENTATION_COLOR_READ_FORMAT 8b9b UNSIGNED_NORMALIZED 8c17 TEXTURE_2D_ARRAY 8c1a TEXTURE_BINDING_2D_ARRAY 8c1d ANY_SAMPLES_PASSED 8c2f
R11F_G11F_B10F 8c3a UNSIGNED_INT_10F_11F_11F_REV 8c3b RGB9_E5 8c3d UNSIGNED_INT_5_9_9_9_REV 8c3e SRGB 8c40 SRGB8 8c41 SRGB8_ALPHA8 8c43
TRANSFORM_FEEDBACK_BUFFER_MODE 8c7f MAX_TRANSFORM_FEEDBACK_SEPARATE_COMPONENTS 8c80 TRANSFORM_FEEDBACK_VARYINGS 8c83
TRANSFORM_FEEDBACK_BUFFER_START 8c84 TRANSFORM_FEEDBACK_BUFFER_SIZE 8c85 TRANSFORM_FEEDBACK_PRIMITIVES_WRITTEN 8c88 RASTERIZER_DISCARD 8c89
MAX_TRANSFORM_FEEDBACK_INTERLEAVED_COMPONENTS 8c8a MAX_TRANSFORM_FEEDBACK_SEPARATE_ATTRIBS 8c8b INTERLEAVED_ATTRIBS 8c8c SEPARATE_ATTRIBS 8c8d
TRANSFORM_FEEDBACK_BUFFER 8c8e TRANSFORM_FEEDBACK_BUFFER_BINDING 8c8f STENCIL_BACK_REF 8ca3 STENCIL_BACK_VALUE_MASK 8ca4 STENCIL_BACK_WRITEMASK 8ca5
FRAMEBUFFER_BINDING 8ca6 DRAW_FRAMEBUFFER_BINDING 8ca6 RENDERBUFFER_BINDING 8ca7 READ_FRAMEBUFFER 8ca8 DRAW_FRAMEBUFFER 8ca9
READ_FRAMEBUFFER_BINDING 8caa RENDERBUFFER_SAMPLES 8cab DEPTH_COMPONENT32F 8cac DEPTH32F_STENCIL8 8cad FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE 8cd0
FRAMEBUFFER_ATTACHMENT_OBJECT_NAME 8cd1 FRAMEBUFFER_ATTACHMENT_TEXTURE_LEVEL 8cd2 FRAMEBUFFER_ATTACHMENT_TEXTURE_CUBE_MAP_FACE 8cd3
FRAMEBUFFER_ATTACHMENT_TEXTURE_LAYER 8cd4 FRAMEBUFFER_COMPLETE 8cd5 FRAMEBUFFER_INCOMPLETE_ATTACHMENT 8cd6
FRAMEBUFFER_INCOMPLETE_MISSING_ATTACHMENT 8cd7 FRAMEBUFFER_INCOMPLETE_DIMENSIONS 8cd9 FRAMEBUFFER_UNSUPPORTED 8cdd MAX_COLOR_ATTACHMENTS 8cdf
COLOR_ATTACHMENT0 8ce0 COLOR_ATTACHMENT1 8ce1 COLOR_ATTACHMENT2 8ce2 COLOR_ATTACHMENT3 8ce3 COLOR_ATTACHMENT4 8ce4 COLOR_ATTACHMENT5 8ce5
COLOR_ATTACHMENT6 8ce6 COLOR_ATTACHMENT7 8ce7 COLOR_ATTACHMENT8 8ce8 COLOR_ATTACHMENT9 8ce9 COLOR_ATTACHMENT10 8cea COLOR_ATTACHMENT11 8ceb
COLOR_ATTACHMENT12 8cec COLOR_ATTACHMENT13 8ced COLOR_ATTACHMENT14 8cee COLOR_ATTACHMENT15 8cef DEPTH_ATTACHMENT 8d00 STENCIL_ATTACHMENT 8d20
FRAMEBUFFER 8d40 RENDERBUFFER 8d41 RENDERBUFFER_WIDTH 8d42 RENDERBUFFER_HEIGHT 8d43 RENDERBUFFER_INTERNAL_FORMAT 8d44 STENCIL_INDEX8 8d48
RENDERBUFFER_RED_SIZE 8d50 RENDERBUFFER_GREEN_SIZE 8d51 RENDERBUFFER_BLUE_SIZE 8d52 RENDERBUFFER_ALPHA_SIZE 8d53 RENDERBUFFER_DEPTH_SIZE 8d54
RENDERBUFFER_STENCIL_SIZE 8d55 FRAMEBUFFER_INCOMPLETE_MULTISAMPLE 8d56 MAX_SAMPLES 8d57 RGB565 8d62 ANY_SAMPLES_PASSED_CONSERVATIVE 8d6a
MAX_ELEMENT_INDEX 8d6b RGBA32UI 8d70 RGB32UI 8d71 RGBA16UI 8d76 RGB16UI 8d77 RGBA8UI 8d7c RGB8UI 8d7d RGBA32I 8d82 RGB32I 8d83 RGBA16I 8d88
RGB16I 8d89 RGBA8I 8d8e RGB8I 8d8f RED_INTEGER 8d94 RGB_INTEGER 8d98 RGBA_INTEGER 8d99 INT_2_10_10_10_REV 8d9f FLOAT_32_UNSIGNED_INT_24_8_REV 8dad
SAMPLER_2D_ARRAY 8dc1 SAMPLER_2D_ARRAY_SHADOW 8dc4 SAMPLER_CUBE_SHADOW 8dc5 UNSIGNED_INT_VEC2 8dc6 UNSIGNED_INT_VEC3 8dc7 UNSIGNED_INT_VEC4 8dc8
INT_SAMPLER_2D 8dca INT_SAMPLER_3D 8dcb INT_SAMPLER_CUBE 8dcc INT_SAMPLER_2D_ARRAY 8dcf UNSIGNED_INT_SAMPLER_2D 8dd2 UNSIGNED_INT_SAMPLER_3D 8dd3
UNSIGNED_INT_SAMPLER_CUBE 8dd4 UNSIGNED_INT_SAMPLER_2D_ARRAY 8dd7 LOW_FLOAT 8df0 MEDIUM_FLOAT 8df1 HIGH_FLOAT 8df2 LOW_INT 8df3 MEDIUM_INT 8df4
HIGH_INT 8df5 MAX_VERTEX_UNIFORM_VECTORS 8dfb MAX_VARYING_VECTORS 8dfc MAX_FRAGMENT_UNIFORM_VECTORS 8dfd TRANSFORM_FEEDBACK 8e22
TRANSFORM_FEEDBACK_PAUSED 8e23 TRANSFORM_FEEDBACK_ACTIVE 8e24 TRANSFORM_FEEDBACK_BINDING 8e25 COPY_READ_BUFFER 8f36 COPY_READ_BUFFER_BINDING 8f36
COPY_WRITE_BUFFER 8f37 COPY_WRITE_BUFFER_BINDING 8f37 R8_SNORM 8f94 RG8_SNORM 8f95 RGB8_SNORM 8f96 RGBA8_SNORM 8f97 SIGNED_NORMALIZED 8f9c
RGB10_A2UI 906f MAX_SERVER_WAIT_TIMEOUT 9111 OBJECT_TYPE 9112 SYNC_CONDITION 9113 SYNC_STATUS 9114 SYNC_FLAGS 9115 SYNC_FENCE 9116
SYNC_GPU_COMMANDS_COMPLETE 9117 UNSIGNALED 9118 SIGNALED 9119 ALREADY_SIGNALED 911a TIMEOUT_EXPIRED 911b CONDITION_SATISFIED 911c WAIT_FAILED 911d
MAX_VERTEX_OUTPUT_COMPONENTS 9122 MAX_FRAGMENT_INPUT_COMPONENTS 9125 TEXTURE_IMMUTABLE_FORMAT 912f UNPACK_FLIP_Y_WEBGL 9240
UNPACK_PREMULTIPLY_ALPHA_WEBGL 9241 CONTEXT_LOST_WEBGL 9242 UNPACK_COLORSPACE_CONVERSION_WEBGL 9243 BROWSER_DEFAULT_WEBGL 9244
MAX_CLIENT_WAIT_TIMEOUT_WEBGL 9247 INVALID_INDEX ffffffff`;
const GL = {}, words = NAMES.trim().split(/\s+/);
for (let i = 0; i < words.length; i += 2) GL[words[i]] = parseInt(words[i + 1], 16);
const TYPE = {float: 'FLOAT', vec2: 'FLOAT_VEC2', vec3: 'FLOAT_VEC3', vec4: 'FLOAT_VEC4', int: 'INT', ivec2: 'INT_VEC2', ivec3: 'INT_VEC3', ivec4: 'INT_VEC4', uint: 'UNSIGNED_INT', uvec2: 'UNSIGNED_INT_VEC2', uvec3: 'UNSIGNED_INT_VEC3', uvec4: 'UNSIGNED_INT_VEC4', bool: 'BOOL', bvec2: 'BOOL_VEC2', bvec3: 'BOOL_VEC3', bvec4: 'BOOL_VEC4',
  mat2: 'FLOAT_MAT2', mat3: 'FLOAT_MAT3', mat4: 'FLOAT_MAT4', mat2x3: 'FLOAT_MAT2x3', mat2x4: 'FLOAT_MAT2x4', mat3x2: 'FLOAT_MAT3x2', mat3x4: 'FLOAT_MAT3x4', mat4x2: 'FLOAT_MAT4x2', mat4x3: 'FLOAT_MAT4x3',
  sampler2D: 'SAMPLER_2D', sampler3D: 'SAMPLER_3D', samplerCube: 'SAMPLER_CUBE', sampler2DArray: 'SAMPLER_2D_ARRAY', sampler2DShadow: 'SAMPLER_2D_SHADOW', samplerCubeShadow: 'SAMPLER_CUBE_SHADOW', sampler2DArrayShadow: 'SAMPLER_2D_ARRAY_SHADOW',
  isampler2D: 'INT_SAMPLER_2D', isampler3D: 'INT_SAMPLER_3D', isamplerCube: 'INT_SAMPLER_CUBE', isampler2DArray: 'INT_SAMPLER_2D_ARRAY', usampler2D: 'UNSIGNED_INT_SAMPLER_2D', usampler3D: 'UNSIGNED_INT_SAMPLER_3D', usamplerCube: 'UNSIGNED_INT_SAMPLER_CUBE', usampler2DArray: 'UNSIGNED_INT_SAMPLER_2D_ARRAY'};
/** The commands of native/gl.rs. */
export const OPS = Object.fromEntries(['IMAGE', 'UPLOAD', 'MIPS', 'BUFFER', 'SUB', 'FREE', 'DROP', 'PROGRAM', 'TARGET', 'CLEAR', 'WIPE', 'BLIT', 'COPY', 'FORGET', 'DRAW', 'PACK', 'MOVE', 'EXTRA', 'DISPATCH', 'SAVE', 'SWAP', 'LOAD', 'ALIAS'].map((n, i) => [n, i + 1]));
const {IMAGE, UPLOAD, MIPS, BUFFER, SUB, FREE, DROP, PROGRAM, TARGET, CLEAR, WIPE, BLIT, COPY, FORGET, DRAW, PACK, MOVE} = OPS;
const DIMS = {[GL.TEXTURE_2D]: 0, [GL.TEXTURE_CUBE_MAP]: 1, [GL.TEXTURE_3D]: 2, [GL.TEXTURE_2D_ARRAY]: 3};
/** What a picture is kept as when only its channels were named. */
const sized = (inner, type) => {
  const {FLOAT, HALF_FLOAT} = GL, half = type === HALF_FLOAT || type === 0x8d61;
  switch (inner) {
    case GL.RGBA: case GL.LUMINANCE_ALPHA: case GL.ALPHA: case 0x80e1: return type === FLOAT ? GL.RGBA32F : half ? GL.RGBA16F : GL.RGBA8;
    case GL.RGB: case GL.LUMINANCE: return type === FLOAT ? GL.RGB32F : half ? GL.RGB16F : GL.RGB8;
    case GL.RED: return type === FLOAT ? GL.R32F : half ? GL.R16F : GL.R8;
    case GL.RG: return type === FLOAT ? GL.RG32F : half ? GL.RG16F : GL.RG8;
    case GL.DEPTH_COMPONENT: return type === FLOAT ? GL.DEPTH_COMPONENT32F : type === GL.UNSIGNED_SHORT ? GL.DEPTH_COMPONENT16 : GL.DEPTH_COMPONENT24;
    case GL.DEPTH_STENCIL: return type === GL.FLOAT_32_UNSIGNED_INT_24_8_REV ? GL.DEPTH32F_STENCIL8 : GL.DEPTH24_STENCIL8;
    default: return inner;
  }
};
const chain = (w, h, d = 1) => 32 - Math.clz32(Math.max(w, h, d));

/** Shaders that were read before, by their text. */
const read = new Map();
const parsed = (text, kind) => {
  const key = kind + text;
  let r = read.get(key);
  if (!r) {
    try {
      r = {made: shader(text, kind)};
    } catch (e) {
      if (!e.glsl) throw e;
      r = {error: e.message};
    }
    read.set(key, r);
  }
  return r;
};

class Thing {
  constructor(id) {
    this.id = id;
  }
}
const things = ['WebGLBuffer', 'WebGLFramebuffer', 'WebGLProgram', 'WebGLRenderbuffer', 'WebGLShader', 'WebGLTexture', 'WebGLVertexArrayObject', 'WebGLUniformLocation', 'WebGLSampler', 'WebGLSync', 'WebGLQuery', 'WebGLTransformFeedback'];
/** The classes of what a context hands out. */
export const kinds = Object.fromEntries(things.map((n) => [n, {[n]: class extends Thing {}}[n]]));
const CAPS = new Map([['BLEND', 0], ['CULL_FACE', 1], ['DEPTH_TEST', 2], ['POLYGON_OFFSET_FILL', 4], ['SAMPLE_ALPHA_TO_COVERAGE', 5], ['STENCIL_TEST', 6], ['SCISSOR_TEST', -1], ['DITHER', -2], ['SAMPLE_COVERAGE', -3], ['RASTERIZER_DISCARD', 15]].map(([n, b]) => [GL[n], b]));
const LIMITS = {MAX_TEXTURE_SIZE: 16384, MAX_CUBE_MAP_TEXTURE_SIZE: 16384, MAX_3D_TEXTURE_SIZE: 2048, MAX_ARRAY_TEXTURE_LAYERS: 2048, MAX_VERTEX_ATTRIBS: 16, MAX_TEXTURE_IMAGE_UNITS: 32, MAX_VERTEX_TEXTURE_IMAGE_UNITS: 32, MAX_COMBINED_TEXTURE_IMAGE_UNITS: 64, MAX_VERTEX_UNIFORM_VECTORS: 4096, MAX_FRAGMENT_UNIFORM_VECTORS: 4096, MAX_VERTEX_UNIFORM_COMPONENTS: 16384, MAX_FRAGMENT_UNIFORM_COMPONENTS: 16384,
  MAX_VARYING_VECTORS: 31, MAX_VARYING_COMPONENTS: 124, MAX_SAMPLES: 4, SUBPIXEL_BITS: 8, MAX_DRAW_BUFFERS: 8, MAX_COLOR_ATTACHMENTS: 8, MAX_RENDERBUFFER_SIZE: 16384, MAX_UNIFORM_BUFFER_BINDINGS: 72, MAX_UNIFORM_BLOCK_SIZE: 65536, UNIFORM_BUFFER_OFFSET_ALIGNMENT: 256, MAX_VERTEX_UNIFORM_BLOCKS: 14, MAX_FRAGMENT_UNIFORM_BLOCKS: 14, MAX_COMBINED_UNIFORM_BLOCKS: 28, MAX_ELEMENT_INDEX: 1073741823, MAX_ELEMENTS_INDICES: 1048576, MAX_ELEMENTS_VERTICES: 1048576, MAX_TEXTURE_LOD_BIAS: 16,
  VERSION: 'WebGL 2.0 (OpenGL ES 3.0 Chromium)', SHADING_LANGUAGE_VERSION: 'WebGL GLSL ES 3.00 (OpenGL ES GLSL ES 3.0 Chromium)', VENDOR: 'WebKit', RENDERER: 'WebKit WebGL', IMPLEMENTATION_COLOR_READ_FORMAT: 0x1908, IMPLEMENTATION_COLOR_READ_TYPE: 0x1401, RED_BITS: 8, GREEN_BITS: 8, BLUE_BITS: 8, ALPHA_BITS: 8, DEPTH_BITS: 24, STENCIL_BITS: 8};
const EXTENSIONS = {EXT_color_buffer_float: {}, EXT_color_buffer_half_float: {RGBA16F_EXT: 0x881a, RGB16F_EXT: 0x881b}, EXT_float_blend: {}, OES_texture_float_linear: {}, EXT_texture_filter_anisotropic: {TEXTURE_MAX_ANISOTROPY_EXT: 0x84fe, MAX_TEXTURE_MAX_ANISOTROPY_EXT: 0x84ff}, WEBGL_debug_renderer_info: {UNMASKED_VENDOR_WEBGL: 0x9245, UNMASKED_RENDERER_WEBGL: 0x9246}, WEBGL_lose_context: {}};
/** Compressed textures, format by format: [extension, name, number, width, height and bytes of a block, what it is unpacked to: 4 bytes, one, two or four half floats, whether its
 *  colours are those of a screen]. */
const PACKED = [
  ...['RGB_S3TC_DXT1', 'RGBA_S3TC_DXT1', 'RGBA_S3TC_DXT3', 'RGBA_S3TC_DXT5'].map((n, i) => ['WEBGL_compressed_texture_s3tc', `COMPRESSED_${n}_EXT`, 0x83f0 + i, 4, 4, i > 1 ? 16 : 8, 0]),
  ...['SRGB_S3TC_DXT1', 'SRGB_ALPHA_S3TC_DXT1', 'SRGB_ALPHA_S3TC_DXT3', 'SRGB_ALPHA_S3TC_DXT5'].map((n, i) => ['WEBGL_compressed_texture_s3tc_srgb', `COMPRESSED_${n}_EXT`, 0x8c4c + i, 4, 4, i > 1 ? 16 : 8, 0, true]),
  ...['RED_RGTC1', 'SIGNED_RED_RGTC1', 'RED_GREEN_RGTC2', 'SIGNED_RED_GREEN_RGTC2'].map((n, i) => ['EXT_texture_compression_rgtc', `COMPRESSED_${n}_EXT`, 0x8dbb + i, 4, 4, i > 1 ? 16 : 8, i > 1 ? 2 : 1]),
  ...['RGBA_BPTC_UNORM', 'SRGB_ALPHA_BPTC_UNORM', 'RGB_BPTC_SIGNED_FLOAT', 'RGB_BPTC_UNSIGNED_FLOAT'].map((n, i) => ['EXT_texture_compression_bptc', `COMPRESSED_${n}_EXT`, 0x8e8c + i, 4, 4, 16, i > 1 ? 4 : 0, i === 1]),
  ['WEBGL_compressed_texture_etc1', 'COMPRESSED_RGB_ETC1_WEBGL', 0x8d64, 4, 4, 8, 0],
  ...['R11_EAC', 'SIGNED_R11_EAC', 'RG11_EAC', 'SIGNED_RG11_EAC', 'RGB8_ETC2', 'SRGB8_ETC2', 'RGB8_PUNCHTHROUGH_ALPHA1_ETC2', 'SRGB8_PUNCHTHROUGH_ALPHA1_ETC2', 'RGBA8_ETC2_EAC', 'SRGB8_ALPHA8_ETC2_EAC'].map((n, i) => ['WEBGL_compressed_texture_etc', `COMPRESSED_${n}`, 0x9270 + i, 4, 4, /RG11|RGBA8|ALPHA8/.test(n) ? 16 : 8, i > 3 ? 0 : i > 1 ? 2 : 1, i > 3 && i % 2 === 1]),
  ...['4x4', '5x4', '5x5', '6x5', '6x6', '8x5', '8x6', '8x8', '10x5', '10x6', '10x8', '10x10', '12x10', '12x12'].flatMap((n, i) => [['RGBA', 0x93b0], ['SRGB8_ALPHA8', 0x93d0]].map(([k, at], srgb) => ['WEBGL_compressed_texture_astc', `COMPRESSED_${k}_ASTC_${n}_KHR`, at + i, ...n.split('x').map(Number), 16, 0, !!srgb])),
];
export const packed = new Map();
for (const [ext, name, format, w, h, bytes, sides, srgb] of PACKED) {
  (EXTENSIONS[ext] ??= {})[name] = format;
  packed.set(format, {ext, w, h, bytes, each: [4, 2, 4, 0, 8][sides], inner: [srgb ? GL.SRGB8_ALPHA8 : GL.RGBA8, GL.R16F, GL.RG16F, 0, GL.RGBA16F][sides], format: [GL.RGBA, GL.RED, GL.RG, 0, GL.RGBA][sides], type: sides ? GL.HALF_FLOAT : GL.UNSIGNED_BYTE});
}
EXTENSIONS.WEBGL_compressed_texture_astc.getSupportedProfiles = () => ['ldr'];
/** What the first WebGL has as extensions. */
const OLD = {
  ANGLE_instanced_arrays: (g) => ({VERTEX_ATTRIB_ARRAY_DIVISOR_ANGLE: 0x88fe, drawArraysInstancedANGLE: (...a) => g.drawArraysInstanced(...a), drawElementsInstancedANGLE: (...a) => g.drawElementsInstanced(...a), vertexAttribDivisorANGLE: (...a) => g.vertexAttribDivisor(...a)}),
  OES_vertex_array_object: (g) => ({VERTEX_ARRAY_BINDING_OES: 0x85b5, createVertexArrayOES: () => g.createVertexArray(), deleteVertexArrayOES: (a) => g.deleteVertexArray(a), isVertexArrayOES: (a) => g.isVertexArray(a), bindVertexArrayOES: (a) => g.bindVertexArray(a)}),
  WEBGL_draw_buffers: (g) => ({...Object.fromEntries(Array.from({length: 8}, (_, i) => [[`COLOR_ATTACHMENT${i}_WEBGL`, 0x8ce0 + i], [`DRAW_BUFFER${i}_WEBGL`, 0x8825 + i]]).flat()), MAX_COLOR_ATTACHMENTS_WEBGL: 0x8cdf, MAX_DRAW_BUFFERS_WEBGL: 0x8824, drawBuffersWEBGL: (l) => g.drawBuffers(l)}),
  EXT_blend_minmax: () => ({MIN_EXT: 0x8007, MAX_EXT: 0x8008}), OES_texture_half_float: () => ({HALF_FLOAT_OES: 0x8d61}), WEBGL_depth_texture: () => ({UNSIGNED_INT_24_8_WEBGL: 0x84fa}), EXT_sRGB: () => ({SRGB_EXT: 0x8c40, SRGB_ALPHA_EXT: 0x8c42, SRGB8_ALPHA8_EXT: 0x8c43}),
  OES_standard_derivatives: () => ({FRAGMENT_SHADER_DERIVATIVE_HINT_OES: 0x8b8b}), OES_texture_float: () => ({}), OES_texture_half_float_linear: () => ({}), OES_element_index_uint: () => ({}), EXT_frag_depth: () => ({}), EXT_shader_texture_lod: () => ({}), WEBGL_color_buffer_float: () => ({RGBA32F_EXT: 0x8814}),
};
const LEAST = 1 << 16;
/** The list of what native/gl.rs has to do. `native`: its calls, `lack(what)`: called for what only a browser can do. */
export class Tape {
  constructor(api, {native, lack}) {
    Object.assign(this, {api, native, lack, ids: 0, list: new Int32Array(LEAST), n: 0, blobs: [], heavy: 0, me: native.open()});
    this.real = new Float32Array(this.list.buffer);
  }
  emit(op, ...a) {
    const {length} = a;
    this.room(length + 2);
    this.list[this.n++] = op;
    this.list[this.n++] = length;
    for (let i = 0; i < length; i++) this.list[this.n++] = a[i];
  }
  room(n) {
    if (this.n + n <= this.list.length) return;
    const more = new Int32Array(Math.max(this.list.length * 2, this.n + n));
    more.set(this.list.subarray(0, this.n));
    this.list = more;
    this.real = new Float32Array(more.buffer);
  }
  /** Bytes for the list, as they are now. */
  blob(data) {
    if (!data) return -1;
    const b = ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data);
    this.heavy += b.length;
    return this.blobs.push(b.slice()) - 1;
  }
  /** Lets everything be drawn that was asked for. */
  run() {
    if (!this.n) return;
    const {list, n, blobs} = this;
    Object.assign(this, {n: 0, blobs: [], heavy: 0});
    if (!this.closed) this.safely(() => this.native.run(this.me, list.subarray(0, n), blobs));
  }
  /** What cannot be drawn after all is for a browser to do. */
  safely(work) {
    try {
      work();
    } catch (e) {
      this.lack(`${this.api} (${e.message.trim().split('\n')[0]})`);
    }
  }
  close() {
    this.closed = true;
    this.end?.();
  }
}
const face = (f) => ({func: GL.ALWAYS, ref: 0, mask: -1, write: -1, fail: GL.KEEP, zfail: GL.KEEP, zpass: GL.KEEP, f});

/** One context. `native`: the calls of native/gl.rs, `pixels(source)`: {data, w, h} of a picture, video or canvas, `lack(what)`: called for what only a
 *  browser can do. */
export class Context extends Tape {
  constructor(canvas, wish, {native, pixels, lack}, old = false) {
    super('WebGL', {native, lack});
    /** Whether the first WebGL was asked for: what it needed extensions for is there by itself, under other names. */
    this.old = old;
    Object.defineProperty(this, 'canvas', {value: canvas, enumerable: true});
    this.at = {alpha: true, antialias: true, depth: true, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false, powerPreference: 'default', failIfMajorPerformanceCaveat: false, desynchronized: false, xrCompatible: false, ...Object.fromEntries(Object.entries(wish || {}).filter(([, v]) => v !== undefined))};
    Object.assign(this, {pixels, asked: new Set()});
    this.state = {on: new Set([GL.DITHER]), unit: 0, units: Array.from({length: 64}, () => ({})), program: null, buffers: new Map(), blocks: [], vao: null, draw: null, read: null, box: null, scissor: null, clear: [0, 0, 0, 0], depth: 1, stencil: 0, colors: 15, depthMask: true, depthFunc: GL.LESS, near: 0, far: 1, front: GL.CCW, cull: GL.BACK, eq: [GL.FUNC_ADD, GL.FUNC_ADD], how: [GL.ONE, GL.ZERO, GL.ONE, GL.ZERO], tint: [0, 0, 0, 0], offset: [0, 0], sides: [face(GL.FRONT), face(GL.BACK)], store: {[GL.UNPACK_ALIGNMENT]: 4, [GL.PACK_ALIGNMENT]: 4}, line: 1, fixed: Array.from({length: 16}, () => [0, 0, 0, 1]), renderbuffer: null};
    this.plain = this.createVertexArray();
    this.state.vao = this.plain;
    this.target = this.source = undefined;
    this.shown = null;
    this.fit();
    const {width: w, height: h} = this.size;
    this.state.box = [0, 0, w, h];
    this.state.scissor = [0, 0, w, h];
  }

  /** The buffers of the canvas, in its size. */
  fit() {
    const w = Math.max(1, this.canvas.width | 0), h = Math.max(1, this.canvas.height | 0);
    if (this.size?.width === w && this.size.height === h) return;
    this.size = {width: w, height: h};
    const samples = this.at.antialias ? 4 : 0, make = (id, inner) => (this.emit(IMAGE, id, 0, inner, w, h, 1, 1, samples, 1), {id, level: 0, layer: 0});
    this.screen ??= [++this.ids, ++this.ids];
    this.back = {colors: [make(this.screen[0], this.at.alpha ? GL.RGBA8 : GL.RGB8)], depth: this.at.depth || this.at.stencil ? make(this.screen[1], this.at.stencil ? GL.DEPTH24_STENCIL8 : GL.DEPTH_COMPONENT24) : null};
    this.back.stencil = this.at.stencil ? this.back.depth : null;
    this.fresh = true;
    this.target = undefined;
  }
  /** Before something is drawn: it goes to the right place. */
  aim(what = 'draw') {
    if (this.heavy > 2 ** 28) this.run();
    this.fit();
    const {state: s} = this, f = s[what], key = what === 'draw' ? 'target' : 'source', now = f ? f.stamp : 'screen';
    if (!f && what === 'draw') this.dirty = true;
    if (this[key] !== now || (f && f.sent !== f.stamp)) {
      const t = f ?? this.back, none = [-1, 0, 0], at = (q) => (q ? [q.id ?? q.thing.id, q.level, q.layer] : none);
      const colors = f ? (what === 'draw' ? f.list : [f.from]).map((i) => (i === GL.NONE ? null : f.at.get(i))) : t.colors, depth = f ? f.at.get(GL.DEPTH_STENCIL_ATTACHMENT) ?? f.at.get(GL.DEPTH_ATTACHMENT) : t.depth, stencil = f ? f.at.get(GL.DEPTH_STENCIL_ATTACHMENT) ?? f.at.get(GL.STENCIL_ATTACHMENT) : t.stencil;
      this.emit(TARGET, what === 'draw' ? 0 : 1, colors.length, ...colors.flatMap(at), ...at(depth), ...at(stencil));
      if (f) f.sent = f.stamp;
      this[key] = now;
    }
    // what was shown is gone, unless it was to be kept
    if (!f && what === 'draw' && this.fresh) {
      this.fresh = false;
      this.wash(GL.COLOR_BUFFER_BIT | GL.DEPTH_BUFFER_BIT | GL.STENCIL_BUFFER_BIT, 0, [0, 0, 0, 0], 15, [0, 0, 0, 0], true, 1, -1, 0);
    }
  }
  wash(mask, cut, box, colors, rgba, depthMask, depth, stencilMask, stencil) {
    this.emit(CLEAR, mask, cut, ...box, colors, 0, 0, 0, 0, +depthMask, 0, stencilMask, stencil);
    this.real.set(rgba, this.n - 8);
    this.real[this.n - 3] = depth;
  }
  /** What the canvas shows: {data: four bytes for each pixel, from the top}. `idle`: nobody looks, the drawing on the canvas can be left out. */
  show(idle) {
    if (this.dirty || !this.shown) {
      this.fit();
      if (!this.dirty) this.aim();
      const {width: w, height: h} = this.size;
      this.run();
      if (idle) return null;
      const data = new Uint8Array(w * h * 4);
      if (!this.closed) this.safely(() => this.native.show(this.me, this.screen[0], data));
      this.shown = {data, w, h};
      this.dirty = false;
      if (!this.at.preserveDrawingBuffer) this.fresh = true;
    }
    return this.shown;
  }

  /* ----------------------------------------------------------------------------------------------------------- what can be asked */

  get drawingBufferWidth() { return this.fit(), this.size.width; }
  get drawingBufferHeight() { return this.fit(), this.size.height; }
  get drawingBufferFormat() { return this.at.alpha ? GL.RGBA8 : GL.RGB8; }
  getContextAttributes() { return {...this.at}; }
  isContextLost() { return !!this.closed; }
  getError() { return 0; }
  getSupportedExtensions() { return Object.keys(this.old ? {...EXTENSIONS, ...OLD} : EXTENSIONS); }
  getExtension(name) {
    if (name === 'WEBGL_lose_context') return {loseContext: () => this.close(), restoreContext() {}};
    this.asked.add(name);
    return EXTENSIONS[name] ?? (this.old ? OLD[name]?.(this) : null) ?? null;
  }
  getShaderPrecisionFormat(_, p) { return p === GL.LOW_INT || p === GL.MEDIUM_INT || p === GL.HIGH_INT ? {rangeMin: 31, rangeMax: 30, precision: 0} : {rangeMin: 127, rangeMax: 127, precision: 23}; }
  getInternalformatParameter() { return new Int32Array([4]); }
  getParameter(p) {
    const {state: s} = this, bound = (t) => s.units[s.unit][t] ?? null, buffer = (t) => s.buffers.get(t) ?? null;
    if (s.store[p] !== undefined) return s.store[p];
    if (CAPS.has(p)) return s.on.has(p);
    switch (p) {
      case GL.VIEWPORT: return new Int32Array(s.box);
      case GL.SCISSOR_BOX: return new Int32Array(s.scissor);
      case GL.MAX_VIEWPORT_DIMS: return new Int32Array([16384, 16384]);
      case GL.ALIASED_LINE_WIDTH_RANGE: return new Float32Array([1, 1]);
      case GL.ALIASED_POINT_SIZE_RANGE: return new Float32Array([1, 1024]);
      case GL.COMPRESSED_TEXTURE_FORMATS: return Uint32Array.from([...packed].filter(([, q]) => this.asked.has(q.ext)), ([f]) => f);
      case GL.SAMPLES: return (s.draw ? [...s.draw.at.values()][0]?.thing.samples : this.at.antialias ? 4 : 0) || 0;
      case GL.SAMPLE_BUFFERS: return +(this.at.antialias && !s.draw);
      case GL.CURRENT_PROGRAM: return s.program;
      case GL.FRAMEBUFFER_BINDING: return s.draw;
      case GL.READ_FRAMEBUFFER_BINDING: return s.read;
      case GL.RENDERBUFFER_BINDING: return s.renderbuffer;
      case GL.VERTEX_ARRAY_BINDING: return s.vao === this.plain ? null : s.vao;
      case GL.ARRAY_BUFFER_BINDING: return buffer(GL.ARRAY_BUFFER);
      case GL.ELEMENT_ARRAY_BUFFER_BINDING: return s.vao.index;
      case GL.UNIFORM_BUFFER_BINDING: return buffer(GL.UNIFORM_BUFFER);
      case GL.PIXEL_PACK_BUFFER_BINDING: return buffer(GL.PIXEL_PACK_BUFFER);
      case GL.PIXEL_UNPACK_BUFFER_BINDING: return buffer(GL.PIXEL_UNPACK_BUFFER);
      case GL.ACTIVE_TEXTURE: return GL.TEXTURE0 + s.unit;
      case GL.TEXTURE_BINDING_2D: return bound(GL.TEXTURE_2D);
      case GL.TEXTURE_BINDING_CUBE_MAP: return bound(GL.TEXTURE_CUBE_MAP);
      case GL.TEXTURE_BINDING_3D: return bound(GL.TEXTURE_3D);
      case GL.TEXTURE_BINDING_2D_ARRAY: return bound(GL.TEXTURE_2D_ARRAY);
      case GL.COLOR_CLEAR_VALUE: return new Float32Array(s.clear);
      case GL.DEPTH_CLEAR_VALUE: return s.depth;
      case GL.STENCIL_CLEAR_VALUE: return s.stencil;
      case GL.COLOR_WRITEMASK: return [1, 2, 4, 8].map((b) => (s.colors & b) > 0);
      case GL.DEPTH_WRITEMASK: return s.depthMask;
      case GL.DEPTH_FUNC: return s.depthFunc;
      case GL.DEPTH_RANGE: return new Float32Array([s.near, s.far]);
      case GL.CULL_FACE_MODE: return s.cull;
      case GL.FRONT_FACE: return s.front;
      case GL.LINE_WIDTH: return s.line;
      case GL.BLEND_COLOR: return new Float32Array(s.tint);
      case GL.BLEND_EQUATION_RGB: return s.eq[0];
      case GL.BLEND_EQUATION_ALPHA: return s.eq[1];
      case GL.BLEND_SRC_RGB: return s.how[0];
      case GL.BLEND_DST_RGB: return s.how[1];
      case GL.BLEND_SRC_ALPHA: return s.how[2];
      case GL.BLEND_DST_ALPHA: return s.how[3];
      case GL.READ_BUFFER: return s.read ? s.read.from : GL.BACK;
      case 0x84ff: return 16;
      case 0x9245: return 'Google Inc.';
      case 0x9246: return this.native.name;
      default:
    }
    if (p >= GL.DRAW_BUFFER0 && p < GL.DRAW_BUFFER0 + 16) return s.draw ? s.draw.list[p - GL.DRAW_BUFFER0] ?? GL.NONE : GL.BACK;
    if (this.native.card && (p === GL.MAX_TEXTURE_IMAGE_UNITS || p === GL.MAX_VERTEX_TEXTURE_IMAGE_UNITS)) return 16;
    if (this.native.card && p === GL.MAX_COMBINED_TEXTURE_IMAGE_UNITS) return 32;
    for (const k in LIMITS) if (GL[k] === p) return LIMITS[k];
    return null;
  }
  isEnabled(c) { return this.state.on.has(c); }
  flush() {}
  finish() {}
  hint() {}
  fenceSync() { return new kinds.WebGLSync(++this.ids); }
  clientWaitSync() { return this.run(), GL.ALREADY_SIGNALED; }
  waitSync() {}
  getSyncParameter() { return GL.SIGNALED; }
  deleteSync() {}

  /* --------------------------------------------------------------------------------------------------------------------- state */

  enable(c) { this.state.on.add(c); }
  disable(c) { this.state.on.delete(c); }
  viewport(x, y, w, h) { this.state.box = [x | 0, y | 0, w | 0, h | 0]; }
  scissor(x, y, w, h) { this.state.scissor = [x | 0, y | 0, w | 0, h | 0]; }
  clearColor(r, g, b, a) { this.state.clear = [r, g, b, a]; }
  clearDepth(d) { this.state.depth = Math.min(1, Math.max(0, d)); }
  clearStencil(s) { this.state.stencil = s | 0; }
  colorMask(r, g, b, a) { this.state.colors = +!!r | (+!!g << 1) | (+!!b << 2) | (+!!a << 3); }
  depthMask(on) { this.state.depthMask = !!on; }
  depthFunc(f) { this.state.depthFunc = f; }
  depthRange(a, b) { Object.assign(this.state, {near: a, far: b}); }
  frontFace(f) { this.state.front = f; }
  cullFace(f) { this.state.cull = f; }
  lineWidth(w) { this.state.line = w; }
  polygonOffset(a, b) { this.state.offset = [a, b]; }
  sampleCoverage() {}
  blendColor(...c) { this.state.tint = c; }
  blendEquation(e) { this.state.eq = [e, e]; }
  blendEquationSeparate(a, b) { this.state.eq = [a, b]; }
  blendFunc(a, b) { this.state.how = [a, b, a, b]; }
  blendFuncSeparate(...f) { this.state.how = f; }
  pixelStorei(p, v) { this.state.store[p] = v; }
  sides(f) { return this.state.sides.filter((s) => f === GL.FRONT_AND_BACK || s.f === f); }
  stencilFunc(func, ref, mask) { this.stencilFuncSeparate(GL.FRONT_AND_BACK, func, ref, mask); }
  stencilFuncSeparate(f, func, ref, mask) { for (const s of this.sides(f)) Object.assign(s, {func, ref, mask}); }
  stencilMask(write) { this.stencilMaskSeparate(GL.FRONT_AND_BACK, write); }
  stencilMaskSeparate(f, write) { for (const s of this.sides(f)) s.write = write; }
  stencilOp(...o) { this.stencilOpSeparate(GL.FRONT_AND_BACK, ...o); }
  stencilOpSeparate(f, fail, zfail, zpass) { for (const s of this.sides(f)) Object.assign(s, {fail, zfail, zpass}); }

  /* ------------------------------------------------------------------------------------------------------------------- buffers */

  createBuffer() { return Object.assign(new kinds.WebGLBuffer(++this.ids), {size: 0}); }
  isBuffer(b) { return b instanceof kinds.WebGLBuffer && !b.gone; }
  deleteBuffer(b) {
    if (!b || b.gone) return;
    b.gone = true;
    for (const [t, q] of this.state.buffers) if (q === b) this.state.buffers.delete(t);
    if (this.state.vao.index === b) this.state.vao.index = null;
    this.emit(DROP, b.id);
  }
  bindBuffer(t, b) { t === GL.ELEMENT_ARRAY_BUFFER ? (this.state.vao.index = b) : this.state.buffers.set(t, b); }
  bound(t) { return t === GL.ELEMENT_ARRAY_BUFFER ? this.state.vao.index : this.state.buffers.get(t); }
  bindBufferBase(t, i, b) { this.bindBufferRange(t, i, b, 0, 0); }
  bindBufferRange(t, i, b, at, size) {
    if (t !== GL.UNIFORM_BUFFER) return this.lack('transform feedback');
    this.state.buffers.set(t, b);
    this.state.blocks[i] = b && {b, at, size};
    return undefined;
  }
  bufferData(t, data, usage, from = 0, length = 0) {
    const b = this.bound(t);
    if (!b) return;
    const d = typeof data === 'number' || data === null ? null : ArrayBuffer.isView(data) ? cut(data, from, length) : new Uint8Array(data);
    b.size = d ? d.byteLength : data | 0;
    if (t === GL.UNIFORM_BUFFER) b.here = d ? new Uint8Array(d.buffer, d.byteOffset, d.byteLength).slice() : new Uint8Array(b.size);
    this.emit(BUFFER, b.id, b.size, usage, this.blob(d), +(t === GL.ELEMENT_ARRAY_BUFFER));
  }
  bufferSubData(t, at, data, from = 0, length = 0) {
    const b = this.bound(t);
    if (!b) return;
    const d = ArrayBuffer.isView(data) ? cut(data, from, length) : new Uint8Array(data);
    if (b.here) b.here.set(new Uint8Array(d.buffer, d.byteOffset, d.byteLength), at);
    this.emit(SUB, b.id, at, this.blob(d));
  }
  copyBufferSubData(a, b, from, to, size) { this.emit(MOVE, this.bound(a).id, this.bound(b).id, from, to, size); }
  getBufferSubData(t, at, to, from = 0, length = 0) {
    const d = cut(to, from, length);
    this.run();
    this.native.peek(this.me, this.bound(t).id, at, new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
  }
  getBufferParameter(t, p) { return p === GL.BUFFER_SIZE ? this.bound(t).size : GL.STATIC_DRAW; }

  createVertexArray() { return Object.assign(new kinds.WebGLVertexArrayObject(++this.ids), {index: null, list: Array.from({length: 16}, () => ({on: false, buffer: null, size: 4, type: GL.FLOAT, norm: false, stride: 0, at: 0, divisor: 0, whole: false}))}); }
  isVertexArray(v) { return v instanceof kinds.WebGLVertexArrayObject; }
  deleteVertexArray(v) { if (this.state.vao === v) this.state.vao = this.plain; }
  bindVertexArray(v) { this.state.vao = v ?? this.plain; }
  enableVertexAttribArray(i) { this.state.vao.list[i].on = true; }
  disableVertexAttribArray(i) { this.state.vao.list[i].on = false; }
  vertexAttribPointer(i, size, type, norm, stride, at) { Object.assign(this.state.vao.list[i], {buffer: this.bound(GL.ARRAY_BUFFER), size, type, norm: !!norm, stride, at, whole: false}); }
  vertexAttribIPointer(i, size, type, stride, at) { Object.assign(this.state.vao.list[i], {buffer: this.bound(GL.ARRAY_BUFFER), size, type, norm: false, stride, at, whole: true}); }
  vertexAttribDivisor(i, divisor) { this.state.vao.list[i].divisor = divisor; }
  getVertexAttrib(i, p) {
    const a = this.state.vao.list[i];
    return {[GL.VERTEX_ATTRIB_ARRAY_ENABLED]: a.on, [GL.VERTEX_ATTRIB_ARRAY_BUFFER_BINDING]: a.buffer, [GL.VERTEX_ATTRIB_ARRAY_SIZE]: a.size, [GL.VERTEX_ATTRIB_ARRAY_STRIDE]: a.stride, [GL.VERTEX_ATTRIB_ARRAY_TYPE]: a.type, [GL.VERTEX_ATTRIB_ARRAY_NORMALIZED]: a.norm, [GL.VERTEX_ATTRIB_ARRAY_DIVISOR]: a.divisor, [GL.CURRENT_VERTEX_ATTRIB]: new Float32Array(this.state.fixed[i])}[p] ?? null;
  }

  /* ------------------------------------------------------------------------------------------------------------------ pictures */

  createTexture() { return Object.assign(new kinds.WebGLTexture(++this.ids), {dim: -1, w: 0, h: 0, d: 1, levels: 0, inner: 0, set: {[GL.TEXTURE_MIN_FILTER]: GL.NEAREST_MIPMAP_LINEAR, [GL.TEXTURE_MAG_FILTER]: GL.LINEAR, [GL.TEXTURE_WRAP_S]: GL.REPEAT, [GL.TEXTURE_WRAP_T]: GL.REPEAT, [GL.TEXTURE_WRAP_R]: GL.REPEAT, [GL.TEXTURE_COMPARE_MODE]: 0, [GL.TEXTURE_COMPARE_FUNC]: GL.LEQUAL, [GL.TEXTURE_MIN_LOD]: -1000, [GL.TEXTURE_MAX_LOD]: 1000, [GL.TEXTURE_BASE_LEVEL]: 0, [GL.TEXTURE_MAX_LEVEL]: 1000, 0x84fe: 1}}); }
  isTexture(t) { return t instanceof kinds.WebGLTexture && !t.gone; }
  deleteTexture(t) {
    if (!t || t.gone) return;
    t.gone = true;
    for (const u of this.state.units) for (const k in u) if (u[k] === t) u[k] = null;
    if (t.dim >= 0) this.emit(FREE, t.id);
  }
  activeTexture(u) { this.state.unit = u - GL.TEXTURE0; }
  bindTexture(t, x) {
    this.state.units[this.state.unit][t] = x;
    if (x && x.dim < 0) x.kind = DIMS[t];
  }
  /** The picture that is meant, and which of its sides. */
  pic(t) {
    const cube = t >= GL.TEXTURE_CUBE_MAP_POSITIVE_X && t <= GL.TEXTURE_CUBE_MAP_NEGATIVE_Z, x = this.state.units[this.state.unit][cube ? GL.TEXTURE_CUBE_MAP : t];
    return [x, cube ? t - GL.TEXTURE_CUBE_MAP_POSITIVE_X : 0];
  }
  texParameteri(t, p, v) { this.pic(t)[0].set[p] = v; }
  texParameterf(t, p, v) { this.pic(t)[0].set[p] = v; }
  getTexParameter(t, p) { return this.pic(t)[0].set[p] ?? (p === GL.TEXTURE_IMMUTABLE_FORMAT ? this.pic(t)[0].fixed : null); }
  /** Room for a picture with all its levels. */
  room_(x, inner, w, h, d, levels, fixed) {
    // compressed textures lie there unpacked
    inner = packed.get(inner)?.inner ?? inner;
    Object.assign(x, {dim: x.kind, inner, w, h, d, levels, fixed, full: fixed ? levels : 1, samples: 0});
    this.emit(IMAGE, x.id, x.kind, inner, w, h, d, levels, 0, 0);
    this.stir(x);
  }
  /** The targets that a picture belongs to have to be told again. */
  stir(x) { for (const f of x.targets ?? []) f.stamp = ++this.ids; }
  texStorage2D(t, levels, inner, w, h) { this.room_(this.pic(t)[0], inner, w, h, 1, levels, true); }
  texStorage3D(t, levels, inner, w, h, d) { this.room_(this.pic(t)[0], inner, w, h, d, levels, true); }
  /** Pixels as they lie in a file, an array or an element, on their way to a place in a picture. */
  bring(x, level, side, X, Y, Z, w, h, d, format, type, from, at) {
    const {store: s} = this.state;
    let data = from, flip = +!!s[GL.UNPACK_FLIP_Y_WEBGL], times = +!!s[GL.UNPACK_PREMULTIPLY_ALPHA_WEBGL], row = s[GL.UNPACK_ROW_LENGTH] || 0, high = s[GL.UNPACK_IMAGE_HEIGHT] || 0, skip = [s[GL.UNPACK_SKIP_PIXELS] || 0, s[GL.UNPACK_SKIP_ROWS] || 0, s[GL.UNPACK_SKIP_IMAGES] || 0], align = s[GL.UNPACK_ALIGNMENT], one = 0;
    if (typeof data === 'number') data = this.within(GL.PIXEL_UNPACK_BUFFER, data);
    if (data && !ArrayBuffer.isView(data)) {
      const p = this.pixels(data);
      if (!p) return undefined;
      [w, h] = w < 0 ? [p.w, p.h] : [w, h];
      data = p.data;
      row = p.w;
      high = 0;
      align = 1;
      // an element comes as four bytes for each pixel, whatever is asked for; an ImageBitmap has been turned already
      one = 1;
      if (p.flat) flip = times = 0;
    } else if (data && at) data = cut(data, at, 0);
    if (data && w && h) this.emit(UPLOAD, x.id, level, X, Y, x.kind === 1 ? side : Z, w, h, d, format, type, row, high, ...skip, align, flip, times, one, this.blob(data));
    return undefined;
  }
  texImage2D(t, level, inner, ...a) {
    const [x, side] = this.pic(t), element = a.length < 5;
    let w, h, format, type, data, at = 0;
    if (element) {
      [format, type, data] = a;
      const p = this.pixels(data);
      if (!p) return;
      [w, h] = [p.w, p.h];
    } else [w, h, , format, type, data, at] = a;
    this.whole(x, level, sized(inner, type), w, h, 1);
    this.bring(x, level, side, 0, 0, 0, w, h, 1, format, type, data, at);
  }
  texImage3D(t, level, inner, w, h, d, _, format, type, data, at) {
    const [x] = this.pic(t);
    this.whole(x, level, sized(inner, type), w, h, d);
    this.bring(x, level, 0, 0, 0, 0, w, h, d, format, type, data, at);
  }
  whole(x, level, inner, w, h, d) {
    if (level) return void (x.full = Math.max(x.full ?? 1, level + 1));
    if (x.inner !== inner || x.w !== w || x.h !== h || x.d !== d || x.fixed || x.dim !== x.kind) this.room_(x, inner, w, h, d, chain(w, h, x.kind === 2 ? d : 1), false);
  }
  texSubImage2D(t, level, X, Y, ...a) {
    const [x, side] = this.pic(t);
    if (a.length < 5) this.bring(x, level, side, X, Y, 0, -1, -1, 1, a[0], a[1], a[2]);
    else this.bring(x, level, side, X, Y, 0, a[0], a[1], 1, a[2], a[3], a[4], a[5]);
  }
  texSubImage3D(t, level, X, Y, Z, w, h, d, format, type, data, at) { this.bring(this.pic(t)[0], level, 0, X, Y, Z, w, h, d, format, type, data, at); }
  /** What lies in a buffer from a place on, as an array. */
  within(t, at, n = this.bound(t).size - at) {
    const out = new Uint8Array(n);
    this.getBufferSubData(t, at, out);
    return out;
  }
  /** Blocks of a compressed texture on their way: `a` is [data, where it begins, how much of it], or [how many bytes, where they lie in a buffer]. */
  unpack(x, level, side, X, Y, Z, w, h, d, format, [data, at = 0, n = 0]) {
    const q = packed.get(format);
    if (!q || !w || !h) return;
    const from = typeof data === 'number' ? this.within(GL.PIXEL_UNPACK_BUFFER, at, data) : at || n ? cut(data, at, n) : data, bytes = new Uint8Array(from.buffer, from.byteOffset, from.byteLength);
    if (bytes.length < Math.ceil(w / q.w) * Math.ceil(h / q.h) * d * q.bytes) return;
    const out = new Uint8Array(w * h * d * q.each);
    this.native.blocks(format, w, h, d, bytes, out);
    this.emit(UPLOAD, x.id, level, X, Y, x.kind === 1 ? side : Z, w, h, d, q.format, q.type, 0, 0, 0, 0, 0, 1, 0, 0, 0, this.blob(out));
  }
  compressedTexImage2D(t, level, inner, w, h, _, ...a) {
    const [x, side] = this.pic(t);
    this.whole(x, level, packed.get(inner)?.inner ?? inner, w, h, 1);
    this.unpack(x, level, side, 0, 0, 0, w, h, 1, inner, a);
  }
  compressedTexImage3D(t, level, inner, w, h, d, _, ...a) {
    const [x] = this.pic(t);
    this.whole(x, level, packed.get(inner)?.inner ?? inner, w, h, d);
    this.unpack(x, level, 0, 0, 0, 0, w, h, d, inner, a);
  }
  compressedTexSubImage2D(t, level, X, Y, w, h, format, ...a) {
    const [x, side] = this.pic(t);
    this.unpack(x, level, side, X, Y, 0, w, h, 1, format, a);
  }
  compressedTexSubImage3D(t, level, X, Y, Z, w, h, d, format, ...a) { this.unpack(this.pic(t)[0], level, 0, X, Y, Z, w, h, d, format, a); }
  generateMipmap(t) {
    const [x] = this.pic(t);
    if (x.dim < 0) return;
    x.full = x.levels;
    this.emit(MIPS, x.id);
  }
  copyTexImage2D(t, level, inner, X, Y, w, h) {
    this.whole(this.pic(t)[0], level, sized(inner, GL.UNSIGNED_BYTE), w, h, 1);
    this.copyTexSubImage2D(t, level, 0, 0, X, Y, w, h);
  }
  copyTexSubImage2D(t, level, x, y, X, Y, w, h) {
    const [p, side] = this.pic(t);
    this.aim('read');
    this.emit(COPY, p.id, level, side, x, y, X, Y, w, h);
  }
  copyTexSubImage3D(t, level, x, y, z, X, Y, w, h) {
    this.aim('read');
    this.emit(COPY, this.pic(t)[0].id, level, z, x, y, X, Y, w, h);
  }
  createSampler() { return Object.assign(this.createTexture(), {sampler: true}); }
  deleteSampler() {}
  bindSampler(u, s) { this.state.units[u].sampler = s; }
  samplerParameteri(s, p, v) { s.set[p] = v; }
  samplerParameterf(s, p, v) { s.set[p] = v; }

  /* ------------------------------------------------------------------------------------------------------------- where it goes */

  createFramebuffer() { return Object.assign(new kinds.WebGLFramebuffer(++this.ids), {at: new Map(), list: [GL.COLOR_ATTACHMENT0], from: GL.COLOR_ATTACHMENT0, stamp: ++this.ids}); }
  isFramebuffer(f) { return f instanceof kinds.WebGLFramebuffer; }
  deleteFramebuffer(f) {
    if (this.state.draw === f) this.state.draw = null;
    if (this.state.read === f) this.state.read = null;
  }
  bindFramebuffer(t, f = null) {
    if (t !== GL.READ_FRAMEBUFFER) this.state.draw = f;
    if (t !== GL.DRAW_FRAMEBUFFER) this.state.read = f;
  }
  framebuffer(t) { return t === GL.READ_FRAMEBUFFER ? this.state.read : this.state.draw; }
  attach(t, where, thing, level, layer) {
    const f = this.framebuffer(t);
    if (!f) return;
    if (thing) f.at.set(where, {thing, level, layer}), (thing.targets ??= new Set()).add(f);
    else f.at.delete(where);
    f.stamp = ++this.ids;
  }
  framebufferTexture2D(t, where, target, x, level) { this.attach(t, where, x, level, target === GL.TEXTURE_2D ? 0 : target - GL.TEXTURE_CUBE_MAP_POSITIVE_X); }
  framebufferTextureLayer(t, where, x, level, layer) { this.attach(t, where, x, level, layer); }
  framebufferRenderbuffer(t, where, _, r) { this.attach(t, where, r, 0, 0); }
  checkFramebufferStatus() { return GL.FRAMEBUFFER_COMPLETE; }
  getFramebufferAttachmentParameter(t, where, p) {
    const a = this.framebuffer(t)?.at.get(where);
    if (p === GL.FRAMEBUFFER_ATTACHMENT_OBJECT_TYPE) return !a ? GL.NONE : a.thing instanceof kinds.WebGLTexture ? GL.TEXTURE : GL.RENDERBUFFER;
    return p === GL.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME ? a?.thing ?? null : p === GL.FRAMEBUFFER_ATTACHMENT_COLOR_ENCODING ? (a?.thing.inner === GL.SRGB8_ALPHA8 ? GL.SRGB : GL.LINEAR) : 0;
  }
  drawBuffers(list) {
    const f = this.state.draw;
    if (f) Object.assign(f, {list: [...list], stamp: ++this.ids});
  }
  readBuffer(from) {
    const f = this.state.read;
    if (f) Object.assign(f, {from, stamp: ++this.ids});
  }
  createRenderbuffer() { return new kinds.WebGLRenderbuffer(++this.ids); }
  isRenderbuffer(r) { return r instanceof kinds.WebGLRenderbuffer; }
  deleteRenderbuffer(r) { if (r && !r.gone) r.gone = true, r.inner && this.emit(FREE, r.id); }
  bindRenderbuffer(_, r) { this.state.renderbuffer = r; }
  renderbufferStorage(t, inner, w, h) { this.renderbufferStorageMultisample(t, 0, inner, w, h); }
  renderbufferStorageMultisample(_, samples, inner, w, h) {
    const r = this.state.renderbuffer;
    inner = inner === GL.DEPTH_STENCIL ? GL.DEPTH24_STENCIL8 : inner;
    Object.assign(r, {inner, w, h, samples: samples > 1 ? 4 : 0});
    this.emit(IMAGE, r.id, 0, inner, w, h, 1, 1, r.samples, 1);
    this.stir(r);
  }
  getRenderbufferParameter(_, p) {
    const r = this.state.renderbuffer;
    return {[GL.RENDERBUFFER_WIDTH]: r.w, [GL.RENDERBUFFER_HEIGHT]: r.h, [GL.RENDERBUFFER_SAMPLES]: r.samples, [GL.RENDERBUFFER_INTERNAL_FORMAT]: r.inner}[p] ?? 0;
  }
  clear(mask) {
    const {state: s} = this;
    this.aim();
    this.wash(mask, +s.on.has(GL.SCISSOR_TEST), s.scissor, s.colors, s.clear, s.depthMask, s.depth, s.sides[0].write, s.stencil);
  }
  wipe(kind, i, v, real) {
    const {state: s} = this;
    this.aim();
    this.emit(WIPE, kind, i, 0, 0, 0, 0, +s.on.has(GL.SCISSOR_TEST), ...s.scissor, s.colors, +s.depthMask, s.sides[0].write);
    for (let q = 0; q < 4 && q < v.length; q++) (real ? this.real : this.list)[this.n - 12 + q] = v[q];
  }
  clearBufferfv(b, i, v, at = 0) { this.wipe(b === GL.COLOR ? 0 : 2, i, [...v].slice(at), true); }
  clearBufferiv(b, i, v, at = 0) { this.wipe(b === GL.COLOR ? 1 : 3, i, [...v].slice(at)); }
  clearBufferuiv(b, i, v, at = 0) { this.wipe(1, i, [...v].slice(at)); }
  clearBufferfi(_, i, depth, stencil) {
    this.wipe(2, i, [depth], true);
    this.wipe(3, i, [stencil]);
  }
  blitFramebuffer(...a) {
    this.aim('read');
    this.aim();
    this.emit(BLIT, ...a, +this.state.on.has(GL.SCISSOR_TEST), ...this.state.scissor);
  }
  invalidateFramebuffer(t, list) {
    const read = t === GL.READ_FRAMEBUFFER, f = this.framebuffer(t);
    let bits = 0;
    for (const a of list) {
      if (a === GL.DEPTH_ATTACHMENT || a === GL.DEPTH) bits |= 256;
      else if (a === GL.STENCIL_ATTACHMENT || a === GL.STENCIL) bits |= 512;
      else if (a === GL.DEPTH_STENCIL_ATTACHMENT) bits |= 768;
      else bits |= 1 << (f ? Math.max(0, read ? 0 : f.list.indexOf(a)) : 0);
    }
    this.aim(read ? 'read' : 'draw');
    this.emit(FORGET, +read, bits);
  }
  invalidateSubFramebuffer() {}
  readPixels(x, y, w, h, format, type, to, at = 0) {
    this.aim('read');
    if (typeof to === 'number') return this.emit(PACK, this.bound(GL.PIXEL_PACK_BUFFER).id, to, x, y, w, h, format, type);
    const d = cut(to, at, 0);
    this.run();
    this.source = undefined;
    this.native.read(this.me, x, y, w, h, format, type, this.state.store[GL.PACK_ALIGNMENT], new Uint8Array(d.buffer, d.byteOffset, d.byteLength));
    return undefined;
  }

  /* ------------------------------------------------------------------------------------------------------------------- shaders */

  createShader(type) { return Object.assign(new kinds.WebGLShader(++this.ids), {type, text: '', log: ''}); }
  isShader(s) { return s instanceof kinds.WebGLShader; }
  deleteShader() {}
  shaderSource(s, text) { s.text = String(text); }
  getShaderSource(s) { return s.text; }
  compileShader(s) {
    const r = parsed(s.text, s.type === GL.VERTEX_SHADER ? 'vertex' : 'fragment');
    s.made = r.made;
    s.log = r.error ? `ERROR: ${r.error}` : '';
    if (r.error) this.lack(`a shader (${r.error})`);
  }
  getShaderParameter(s, p) { return p === GL.COMPILE_STATUS ? !!s.made : p === GL.SHADER_TYPE ? s.type : false; }
  getShaderInfoLog(s) { return s.log; }
  createProgram() { return Object.assign(new kinds.WebGLProgram(++this.ids), {shaders: [], bound: new Map(), log: ''}); }
  isProgram(p) { return p instanceof kinds.WebGLProgram; }
  deleteProgram() {}
  attachShader(p, s) { p.shaders.push(s); }
  detachShader(p, s) { p.shaders = p.shaders.filter((q) => q !== s); }
  getAttachedShaders(p) { return [...p.shaders]; }
  bindAttribLocation(p, i, name) { p.bound.set(name, i); }
  validateProgram() {}
  linkProgram(p) {
    const v = p.shaders.find((s) => s.type === GL.VERTEX_SHADER)?.made, f = p.shaders.find((s) => s.type === GL.FRAGMENT_SHADER)?.made;
    p.linked = false;
    if (!v || !f) return void (p.log = 'a shader is missing');
    /* the numbers of both shaders lie behind each other */
    const both = new Map(), units = v.samplers.length;
    for (const [made, at, first] of [[v, 0, 0], [f, v.words, units]]) for (const u of made.uniforms) {
      const q = both.get(u.name) ?? both.set(u.name, {...u, places: [], slots: []}).get(u.name);
      if (u.sampler !== undefined) q.slots.push(u.sampler + first);
      else q.places.push(u.at + at);
    }
    const words = v.words + f.words, memory = new ArrayBuffer(4 * Math.max(1, words)), taken = new Set(), pins = [];
    for (const a of v.ins) if (a.location !== undefined || p.bound.has(a.name)) {
      a.pin = a.location ?? p.bound.get(a.name);
      for (let i = 0; i < span(a); i++) taken.add(a.pin + i);
    }
    for (const a of v.ins) {
      let at = a.location ?? p.bound.get(a.name);
      if (at === undefined) {
        for (at = 0; Array.from({length: span(a)}, (_, i) => at + i).some((i) => taken.has(i)); ) at++;
        for (let i = 0; i < span(a); i++) taken.add(at + i);
      }
      pins.push({name: a.name, type: a.type, size: a.len, at, n: a.n / span(a), leaf: a.at, count: span(a), whole: a.whole});
    }
    // where the second shader finds what the first one gives
    const map = [];
    for (const i of f.ins) {
      const o = v.outs.find((q) => q.name === i.name);
      for (let k = 0; k < i.n; k++) map.push(o && k < o.n ? o.at + k : -1, +i.flat);
    }
    const last = v.outs[v.outs.length - 1], total = last ? last.at + last.n : 5, blocks = [...v.blocks.map((b) => ({...b, shift: 0})), ...f.blocks.map((b) => ({...b, shift: v.words}))];
    Object.assign(p, {linked: true, log: '', v, f, uniforms: [...both.values()], memory: {i: new Int32Array(memory), f: new Float32Array(memory)}, words, units: new Int32Array(units + f.samplers.length), pins, blocks: [...new Set(blocks.map((b) => b.name))].map((name) => ({name, parts: blocks.filter((b) => b.name === name), at: 0})), samplers: [...v.samplers, ...f.samplers]});
    const text = (s) => this.blob(new TextEncoder().encode(s)), sources = this.native.card ? [text(p.shaders.find((s) => s.type === GL.VERTEX_SHADER).text), text(p.shaders.find((s) => s.type === GL.FRAGMENT_SHADER).text)] : [this.native.lib(v.rust), this.native.lib(f.rust)];
    // for a graphics card: the names and kinds of all numbers and pictures
    const names = this.native.card ? text([...pins.map((a) => `a ${a.name} ${a.at}`), ...p.uniforms.filter((u) => u.places.length).map((u) => `u ${u.name} ${u.type} ${u.places[0]} ${u.size} ${u.n}`), ...p.samplers.map((s, i) => `s ${s.name} ${i}`), ...p.blocks.map((b) => `b ${b.name} ${b.parts[0].size} ${b.parts[0].list.map(([from, to, n]) => `${from},${to + b.parts[0].shift},${n}`).join(' ')}`)].join('\n')) : -1;
    this.emit(PROGRAM, p.id, ...sources, names, v.words, f.words, units, f.samplers.length, +f.kills, +f.depth, +v.size, total, f.colors.length, ...f.colors.flatMap((c) => [c.location, +(c.b !== 'f')]), f.inWords, ...map);
  }
  getProgramParameter(p, q) {
    switch (q) {
      case GL.LINK_STATUS: case GL.VALIDATE_STATUS: return !!p.linked;
      case GL.ACTIVE_UNIFORMS: return p.uniforms?.length ?? 0;
      case GL.ACTIVE_ATTRIBUTES: return p.pins?.length ?? 0;
      case GL.ACTIVE_UNIFORM_BLOCKS: return p.blocks?.length ?? 0;
      case GL.ATTACHED_SHADERS: return p.shaders.length;
      default: return q === 0x91b1 ? true : 0;
    }
  }
  getProgramInfoLog(p) { return p.log; }
  useProgram(p) { this.state.program = p; }
  getActiveUniform(p, i) {
    const u = p.uniforms[i];
    return u ? {name: u.name, size: u.size, type: GL[TYPE[u.type]]} : null;
  }
  getActiveAttrib(p, i) {
    const a = p.pins[i];
    return a ? {name: a.name, size: a.size, type: GL[TYPE[a.type]]} : null;
  }
  getAttribLocation(p, name) { return p.pins?.find((a) => a.name === name)?.at ?? -1; }
  getFragDataLocation(p) { return p.f?.colors[0]?.location ?? -1; }
  getUniformLocation(p, name) {
    if (!p.uniforms) return null;
    const m = /^(.*)\[(\d+)\]$/.exec(name), u = p.uniforms.find((q) => q.name === name || q.name === `${name}[0]`) ?? (m && p.uniforms.find((q) => q.name === `${m[1]}[0]`)), i = m && u && u.name !== name ? +m[2] : 0;
    if (!u || i >= u.size) return null;
    return Object.assign(new kinds.WebGLUniformLocation(0), {p, u, i});
  }
  getUniform(p, l) {
    const {u, i} = l;
    if (u.slots.length) return p.units[u.slots[0] + i];
    const a = (u.b === 'f' ? p.memory.f : p.memory.i).slice(u.places[0] + i * u.n, u.places[0] + (i + 1) * u.n);
    return u.n === 1 ? (u.b === 'b' ? !!a[0] : a[0]) : a;
  }
  getUniformBlockIndex(p, name) {
    const i = p.blocks?.findIndex((b) => b.name === name) ?? -1;
    return i < 0 ? GL.INVALID_INDEX : i;
  }
  uniformBlockBinding(p, i, at) { p.blocks[i].at = at; }
  getActiveUniformBlockName(p, i) { return p.blocks[i]?.name ?? null; }
  getActiveUniformBlockParameter(p, i, q) { return q === GL.UNIFORM_BLOCK_DATA_SIZE ? p.blocks[i].parts[0].size : q === GL.UNIFORM_BLOCK_BINDING ? p.blocks[i].at : null; }
  /** Numbers for a uniform. */
  give(l, v, from = 0, length = 0, turn = 0) {
    if (!l) return;
    const {p, u, i} = l, end = length ? from + length : v.length;
    if (u.slots.length) {
      for (const s of u.slots) for (let q = from; q < end && i + q - from < u.size; q++) p.units[s + i + q - from] = v[q];
      return;
    }
    const to = u.b === 'f' ? p.memory.f : p.memory.i, n = Math.min(end - from, (u.size - i) * u.n);
    for (const at of u.places) for (let q = 0; q < n; q++) {
      const w = q % u.n;
      to[at + i * u.n + q] = turn ? v[from + q - w + (w % turn) * (u.n / turn) + Math.floor(w / turn)] : v[from + q];
    }
  }

  /* ------------------------------------------------------------------------------------------------------------------- drawing */

  drawArrays(mode, first, count) { this.go(mode, first, count, 0, 1); }
  drawElements(mode, count, type, at) { this.go(mode, at, count, type, 1); }
  drawRangeElements(mode, a, b, count, type, at) { this.go(mode, at, count, type, 1); }
  drawArraysInstanced(mode, first, count, times) { this.go(mode, first, count, 0, times); }
  drawElementsInstanced(mode, count, type, at, times) { this.go(mode, at, count, type, times); }
  go(mode, first, count, type, times) {
    const {state: s} = this, {program: p, vao} = s;
    if (!p?.linked || count <= 0 || times <= 0) return;
    this.aim();
    for (const b of p.blocks) {
      const from = s.blocks[b.at];
      if (!from?.b.here) continue;
      const {here} = from.b, all = new Int32Array(here.buffer, here.byteOffset + from.at, (here.length - from.at) >> 2);
      for (const q of b.parts) for (const [a, to, n] of q.list) for (let i = 0; i < n; i++) p.memory.i[q.shift + to + i] = all[a + i] ?? 0;
    }
    let pins = 0;
    for (const a of p.pins) pins += a.count;
    const {length: pics} = p.units, n = 49 + 15 * pins + 13 * pics + p.words;
    this.room(n + 2);
    let {n: at} = this;
    const {list: i, real: f} = this, put = (v) => (i[at++] = v), real = (v) => (f[at++] = v);
    put(DRAW), put(n);
    put(mode), put(first), put(count), put(type), put(type ? vao.index?.id ?? -1 : -1), put(times), put(p.id);
    s.box.forEach(put), real(s.near), real(s.far), put(+s.on.has(GL.SCISSOR_TEST)), s.scissor.forEach(put);
    let bits = (+s.depthMask << 3) | (s.colors << 8) | (+(s.front === GL.CW) << 12) | ((s.cull === GL.FRONT ? 1 : s.cull === GL.BACK ? 2 : 3) << 13);
    for (const [c, b] of CAPS) if (b >= 0 && s.on.has(c)) bits |= 1 << b;
    put(bits), put(s.depthFunc), s.eq.forEach(put), s.how.forEach(put), s.tint.forEach(real), s.offset.forEach(real);
    for (const q of s.sides) put(q.func), put(q.ref), put(q.mask), put(q.write), put(q.fail), put(q.zfail), put(q.zpass);
    put(pins), put(pics), put(p.words);
    for (const a of p.pins) for (let c = 0; c < a.count; c++) {
      const q = vao.list[a.at + c], own = q.on && q.buffer, fixed = s.fixed[a.at + c];
      put(a.at + c), put(a.leaf + c * a.n), put(a.n), put(own ? q.buffer.id : -1), put(q.type), put(q.size), put(+q.norm), put(q.stride), put(q.at), put(q.divisor), put(+q.whole);
      for (let k = 0; k < 4; k++) (fixed.whole ? put : real)(fixed[k]);
    }
    for (let u = 0; u < pics; u++) {
      const unit = s.units[p.units[u]] ?? {}, kind = p.samplers[u], x = unit[kind.dim === '2D' ? GL.TEXTURE_2D : kind.dim === 'Cube' ? GL.TEXTURE_CUBE_MAP : kind.dim === '3D' ? GL.TEXTURE_3D : GL.TEXTURE_2D_ARRAY], set = (unit.sampler ?? x)?.set;
      if (!x || x.dim < 0) {
        put(-1), put(kind.dim === '2D' ? 0 : kind.dim === 'Cube' ? 1 : kind.dim === '3D' ? 2 : 3);
        for (let k = 0; k < 11; k++) put(0);
        continue;
      }
      put(x.id), put(set[GL.TEXTURE_WRAP_S]), put(set[GL.TEXTURE_WRAP_T]), put(set[GL.TEXTURE_WRAP_R]), put(set[GL.TEXTURE_MIN_FILTER]), put(set[GL.TEXTURE_MAG_FILTER]), put(set[GL.TEXTURE_COMPARE_MODE]), put(set[GL.TEXTURE_COMPARE_FUNC]), real(set[GL.TEXTURE_MIN_LOD]), real(set[GL.TEXTURE_MAX_LOD]);
      put(x.set[GL.TEXTURE_BASE_LEVEL]), put(Math.min(x.set[GL.TEXTURE_MAX_LEVEL], x.full - 1)), real(set[0x84fe]);
    }
    i.set(p.memory.i.subarray(0, p.words), at);
    this.n = at + p.words;
  }
}
const cut = (d, from, length) => (from || length ? (d instanceof DataView ? new Uint8Array(d.buffer, d.byteOffset + from, length || d.byteLength - from) : d.subarray(from, length ? from + length : undefined)) : d);
/** How many places an attribute takes: a matrix one for each column. */
const span = (a) => (a.type.startsWith('mat') ? +a.type[3] : 1) * a.len;

const P = Context.prototype;
for (const [n, k] of Object.entries(GL)) Object.defineProperty(P, n, {value: k, enumerable: true}), Object.defineProperty(Context, n, {value: k});
for (let n = 1; n <= 4; n++) for (const t of ['f', 'i', 'ui']) {
  P[`uniform${n}${t}`] = function (l, ...v) { this.give(l, v); };
  P[`uniform${n}${t}v`] = function (l, v, from, length) { this.give(l, v, from, length); };
}
for (const [n, c] of [['2', 2], ['3', 3], ['4', 4], ['2x3', 2], ['2x4', 2], ['3x2', 3], ['3x4', 3], ['4x2', 4], ['4x3', 4]]) P[`uniformMatrix${n}fv`] = function (l, turned, v, from, length) { this.give(l, v, from, length, turned ? +(n[2] ?? c) : 0); };
for (let n = 1; n <= 4; n++) {
  const set = (gl, i, v, whole) => (gl.state.fixed[i] = Object.assign([0, 0, 0, 1].map((d, k) => (k < v.length ? v[k] : d)), {whole}));
  P[`vertexAttrib${n}f`] = function (i, ...v) { set(this, i, v); };
  P[`vertexAttrib${n}fv`] = function (i, v) { set(this, i, [...v].slice(0, n)); };
  if (n === 4) for (const t of ['i', 'ui']) {
    P[`vertexAttribI4${t}`] = function (i, ...v) { set(this, i, v, true); };
    P[`vertexAttribI4${t}v`] = function (i, v) { set(this, i, [...v], true); };
  }
}
for (const n of ['beginQuery', 'endQuery', 'createQuery', 'getQueryParameter', 'createTransformFeedback', 'bindTransformFeedback', 'beginTransformFeedback', 'endTransformFeedback', 'transformFeedbackVaryings']) P[n] ??= function () { return this.lack(`gl.${n}()`); };
/** The two kinds of contexts, as something can be asked for them. */
for (const [n, old] of [['WebGL2RenderingContext', false], ['WebGLRenderingContext', true]]) kinds[n] = Object.defineProperty(class extends Context {}, Symbol.hasInstance, {value: (c) => c instanceof Context && c.old === old});
