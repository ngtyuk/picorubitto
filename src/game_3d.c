#include "game_3d.h"

#include <limits.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#ifndef GAME_TFT_CORE1
#define GAME_TFT_CORE1 0
#endif

#ifndef GAME_3D_LINE_CLIP
#define GAME_3D_LINE_CLIP 1
#endif
#ifndef GAME_3D_PROJECTION_CACHE
#define GAME_3D_PROJECTION_CACHE 1
#endif
#ifndef GAME_3D_DEPTH_SRAM
#define GAME_3D_DEPTH_SRAM 1
#endif
#ifndef GAME_3D_MODEL_SHARED
#define GAME_3D_MODEL_SHARED 1
#endif
#ifndef GAME_3D_TRIANGLE_MODE
#define GAME_3D_TRIANGLE_MODE 2
#endif

struct game_3d_camera {
  float x;
  float y;
  float z;
  float yaw;
  float pitch;
  float fov_degrees;
  float near_clip;
  float far_clip;
  float focal_length;
  float sin_yaw;
  float cos_yaw;
  float sin_pitch;
  float cos_pitch;
  float depth_scale;
  float depth_bias;
  int32_t depth_scale_fixed;
  int32_t depth_bias_fixed;
  int64_t x_fixed;
  int64_t y_fixed;
  int64_t z_fixed;
  int64_t focal_length_fixed;
  int64_t sin_yaw_fixed;
  int64_t cos_yaw_fixed;
  int64_t sin_pitch_fixed;
  int64_t cos_pitch_fixed;
};

struct game_3d_vertex {
  float x;
  float y;
  float z;
};

struct game_3d_fixed_vertex {
  int64_t x;
  int64_t y;
  int64_t z;
};

struct game_3d_projected_vertex {
  float x;
  float y;
  float inverse_z;
  int64_t x_fixed;
  int64_t y_fixed;
  int32_t inverse_z_fixed;
};

struct game_3d_projection_entry {
  struct game_3d_projected_vertex value;
  uint32_t generation;
};
static struct game_3d_projection_entry *game_3d_projections;
static uint32_t game_3d_projection_generation;

#define GAME_3D_DEPTH_BUFFER_BYTES \
  (GAME_DISPLAY_WIDTH * GAME_DISPLAY_HEIGHT * sizeof(uint16_t))
#define GAME_3D_FIXED_SHIFT 16
#define GAME_3D_FIXED_ONE (INT64_C(1) << GAME_3D_FIXED_SHIFT)
#define GAME_3D_FIXED_HALF (GAME_3D_FIXED_ONE >> 1)
#define GAME_3D_FIXED_COORD_LIMIT 4096.0f

static uint16_t *game_3d_depth_buffer;
#if GAME_TFT_CORE1 && GAME_3D_DEPTH_SRAM
#define GAME_3D_DEPTH_SRAM_PIXELS (160u * 120u)
static uint16_t game_3d_depth_low_storage[GAME_3D_DEPTH_SRAM_PIXELS]
  __attribute__((aligned(4)));
static uint16_t *game_3d_depth_psram;
#endif
#if !GAME_TFT_CORE1 && !GAME_DVI
static uint16_t game_3d_depth_storage[GAME_DISPLAY_WIDTH * GAME_DISPLAY_HEIGHT]
  __attribute__((aligned(4)));
#endif
static bool game_3d_frame_active;
static uint16_t game_3d_viewport_x;
static uint16_t game_3d_viewport_y;
static uint16_t game_3d_viewport_width = GAME_DISPLAY_WIDTH;
static uint16_t game_3d_viewport_height = GAME_DISPLAY_HEIGHT;
static uint16_t game_3d_internal_width = GAME_DISPLAY_WIDTH;
static uint16_t game_3d_internal_height = GAME_DISPLAY_HEIGHT;
static bool game_3d_scale_2x;
static struct game_3d_fixed_vertex *game_3d_indexed_vertices;
static struct game_3d_vertex
  game_3d_wireframe_float_vertices[GAME_3D_INDEXED_MAX_VERTICES];
static struct game_3d_camera game_3d_camera = {
  0.0f, 0.0f, 0.0f,
  0.0f, 0.0f,
  70.0f, 0.1f, 100.0f,
  228.5f,
  0.0f, 1.0f,
  0.0f, 1.0f,
  0.1001001f, -0.001001001f,
  6560, -66,
  0, 0, 0, 14974976,
  0, 65536, 0, 65536
};

/* Core 0 owns depth; the presenter only reads the color framebuffer. The
 * fixed reservation is reused for every small resolution, without allocation.
 * Keep the full-size PSRAM fallback so supported? still covers every size. */
static void
game_3d_select_depth_buffer(void)
{
#if GAME_TFT_CORE1 && GAME_3D_DEPTH_SRAM
  size_t pixels = (size_t)game_3d_internal_width * game_3d_internal_height;
  uint16_t *next = game_3d_depth_psram == NULL ? NULL :
    pixels <= GAME_3D_DEPTH_SRAM_PIXELS ? game_3d_depth_low_storage :
    game_3d_depth_psram;
  static uint16_t logged_width, logged_height;
  if (next != game_3d_depth_buffer || logged_width != game_3d_internal_width ||
      logged_height != game_3d_internal_height) {
    printf("3D: depth target=%s width=%u height=%u bytes=%u\n",
           next == NULL ? "unavailable" :
           next == game_3d_depth_low_storage ? "SRAM" : "PSRAM",
           game_3d_internal_width, game_3d_internal_height,
           (unsigned)(pixels * sizeof(uint16_t)));
    logged_width = game_3d_internal_width;
    logged_height = game_3d_internal_height;
  }
  game_3d_depth_buffer = next;
#endif
}

static void
game_3d_update_scale_mode(void)
{
  game_3d_scale_2x =
    (uint32_t)game_3d_internal_width * 2u == game_3d_viewport_width &&
    (uint32_t)game_3d_internal_height * 2u == game_3d_viewport_height;
}

/* The presenter may swap buffers between frames. */
static uint8_t *draw_buffer;

bool
game_3d_supported(void)
{
  return game_display_draw_buffer() != NULL && game_3d_depth_buffer != NULL;
}

bool
game_3d_begin_frame(void)
{
  size_t depth_bytes;

  if (!game_3d_supported()) {
    game_3d_frame_active = false;
    return false;
  }
  draw_buffer = game_display_draw_buffer();
  depth_bytes = (size_t)game_3d_internal_width *
                (size_t)game_3d_internal_height * sizeof(uint16_t);
  memset(game_3d_depth_buffer, 0, depth_bytes);
  game_3d_frame_active = true;
  return true;
}

bool
game_3d_set_viewport(int x, int y, int width, int height)
{
  if (game_3d_frame_active || x < 0 || y < 0 || width <= 0 || height <= 0 ||
      x > (int)GAME_DISPLAY_WIDTH - width ||
      y > (int)GAME_DISPLAY_HEIGHT - height) {
    return false;
  }
  game_3d_viewport_x = (uint16_t)x;
  game_3d_viewport_y = (uint16_t)y;
  game_3d_viewport_width = (uint16_t)width;
  game_3d_viewport_height = (uint16_t)height;
  game_3d_update_scale_mode();
  return true;
}

static bool
game_3d_update_focal_length(void)
{
  const float degrees_to_radians = 0.017453292519943295f;
  float half_fov = game_3d_camera.fov_degrees * degrees_to_radians * 0.5f;
  float tangent = tanf(half_fov);

  if (!isfinite(tangent) || tangent <= 0.0f) {
    return false;
  }
  game_3d_camera.focal_length =
    ((float)game_3d_internal_width * 0.5f) / tangent;
  game_3d_camera.focal_length_fixed =
    (int64_t)lrintf(game_3d_camera.focal_length * (float)GAME_3D_FIXED_ONE);
  return isfinite(game_3d_camera.focal_length);
}

static int64_t
game_3d_fixed_from_float(float value)
{
  return (int64_t)lrintf(value * (float)GAME_3D_FIXED_ONE);
}

static bool
game_3d_fixed_value_supported(float value)
{
  return isfinite(value) && fabsf(value) <= 32768.0f;
}

static int64_t
game_3d_fixed_multiply(int64_t left, int64_t right)
{
  int64_t product = left * right;

  if (product >= 0) {
    return (product + GAME_3D_FIXED_HALF) >> GAME_3D_FIXED_SHIFT;
  }
  return -(((-product) + GAME_3D_FIXED_HALF) >> GAME_3D_FIXED_SHIFT);
}

bool
game_3d_set_resolution(int width, int height)
{
  uint16_t previous_width;
  uint16_t previous_height;

  if (game_3d_frame_active || width <= 0 || height <= 0 ||
      width > (int)GAME_DISPLAY_WIDTH || height > (int)GAME_DISPLAY_HEIGHT) {
    return false;
  }
  previous_width = game_3d_internal_width;
  previous_height = game_3d_internal_height;
  game_3d_internal_width = (uint16_t)width;
  game_3d_internal_height = (uint16_t)height;
  if (!game_3d_update_focal_length()) {
    game_3d_internal_width = previous_width;
    game_3d_internal_height = previous_height;
    game_3d_update_focal_length();
    return false;
  }
  game_3d_update_scale_mode();
  game_3d_select_depth_buffer();
  return true;
}

bool
game_3d_set_camera(float x, float y, float z, float yaw, float pitch,
                   float fov_degrees, float near_clip, float far_clip)
{
  const float degrees_to_radians = 0.017453292519943295f;
  float half_fov;
  float tangent;
  float focal_length;
  float near_inverse;
  float far_inverse;
  float inverse_range;

  if (!isfinite(x) || !isfinite(y) || !isfinite(z) || !isfinite(yaw) ||
      !isfinite(pitch) || !isfinite(fov_degrees) || !isfinite(near_clip) ||
      !isfinite(far_clip) || fov_degrees <= 1.0f || fov_degrees >= 179.0f ||
      near_clip <= 0.0f || far_clip <= near_clip) {
    return false;
  }

  half_fov = fov_degrees * degrees_to_radians * 0.5f;
  tangent = tanf(half_fov);
  focal_length = ((float)game_3d_internal_width * 0.5f) / tangent;
  near_inverse = 1.0f / near_clip;
  far_inverse = 1.0f / far_clip;
  inverse_range = 1.0f / (near_inverse - far_inverse);
  if (!isfinite(tangent) || tangent <= 0.0f || !isfinite(focal_length) ||
      !isfinite(near_inverse) || !isfinite(far_inverse) ||
      !isfinite(inverse_range)) {
    return false;
  }

  game_3d_camera.x = x;
  game_3d_camera.y = y;
  game_3d_camera.z = z;
  game_3d_camera.yaw = yaw;
  game_3d_camera.pitch = pitch;
  game_3d_camera.fov_degrees = fov_degrees;
  game_3d_camera.near_clip = near_clip;
  game_3d_camera.far_clip = far_clip;
  game_3d_camera.focal_length = focal_length;
  game_3d_camera.focal_length_fixed =
    (int64_t)lrintf(focal_length * (float)GAME_3D_FIXED_ONE);
  game_3d_camera.sin_yaw = sinf(yaw);
  game_3d_camera.cos_yaw = cosf(yaw);
  game_3d_camera.sin_pitch = sinf(pitch);
  game_3d_camera.cos_pitch = cosf(pitch);
  game_3d_camera.depth_scale = inverse_range;
  game_3d_camera.depth_bias = -far_inverse * inverse_range;
  game_3d_camera.depth_scale_fixed =
    (int32_t)lrintf(inverse_range * (float)GAME_3D_FIXED_ONE);
  game_3d_camera.depth_bias_fixed =
    (int32_t)lrintf(game_3d_camera.depth_bias * (float)GAME_3D_FIXED_ONE);
  game_3d_camera.x_fixed = game_3d_fixed_from_float(x);
  game_3d_camera.y_fixed = game_3d_fixed_from_float(y);
  game_3d_camera.z_fixed = game_3d_fixed_from_float(z);
  game_3d_camera.sin_yaw_fixed = game_3d_fixed_from_float(
    game_3d_camera.sin_yaw);
  game_3d_camera.cos_yaw_fixed = game_3d_fixed_from_float(
    game_3d_camera.cos_yaw);
  game_3d_camera.sin_pitch_fixed = game_3d_fixed_from_float(
    game_3d_camera.sin_pitch);
  game_3d_camera.cos_pitch_fixed = game_3d_fixed_from_float(
    game_3d_camera.cos_pitch);
  return isfinite(game_3d_camera.sin_yaw) &&
         isfinite(game_3d_camera.cos_yaw) &&
         isfinite(game_3d_camera.sin_pitch) &&
         isfinite(game_3d_camera.cos_pitch) &&
         isfinite(game_3d_camera.depth_scale) &&
         isfinite(game_3d_camera.depth_bias) &&
         game_3d_camera.depth_scale_fixed > 0;
}

static struct game_3d_vertex
game_3d_transform_vertex(float x, float y, float z)
{
  float relative_x = x - game_3d_camera.x;
  float relative_y = y - game_3d_camera.y;
  float relative_z = z - game_3d_camera.z;
  struct game_3d_vertex transformed;

  /* The camera looks along +Z. Yaw is a rotation around +Y and pitch is a
   * rotation around the camera's local X axis. */
  transformed.x = relative_x * game_3d_camera.cos_yaw -
                  relative_z * game_3d_camera.sin_yaw;
  transformed.y = -relative_x * game_3d_camera.sin_yaw *
                    game_3d_camera.sin_pitch +
                  relative_y * game_3d_camera.cos_pitch -
                  relative_z * game_3d_camera.cos_yaw *
                    game_3d_camera.sin_pitch;
  transformed.z = relative_x * game_3d_camera.cos_pitch *
                    game_3d_camera.sin_yaw +
                  relative_y * game_3d_camera.sin_pitch +
                  relative_z * game_3d_camera.cos_pitch *
                    game_3d_camera.cos_yaw;
  return transformed;
}

static struct game_3d_fixed_vertex
game_3d_transform_vertex_fixed(float x, float y, float z)
{
  int64_t relative_x = game_3d_fixed_from_float(x) -
                       game_3d_camera.x_fixed;
  int64_t relative_y = game_3d_fixed_from_float(y) -
                       game_3d_camera.y_fixed;
  int64_t relative_z = game_3d_fixed_from_float(z) -
                       game_3d_camera.z_fixed;
  struct game_3d_fixed_vertex transformed;

  transformed.x = game_3d_fixed_multiply(relative_x,
                                         game_3d_camera.cos_yaw_fixed) -
                  game_3d_fixed_multiply(relative_z,
                                         game_3d_camera.sin_yaw_fixed);
  transformed.y = -game_3d_fixed_multiply(
                    game_3d_fixed_multiply(relative_x,
                                           game_3d_camera.sin_yaw_fixed),
                    game_3d_camera.sin_pitch_fixed) +
                  game_3d_fixed_multiply(relative_y,
                                         game_3d_camera.cos_pitch_fixed) -
                  game_3d_fixed_multiply(
                    game_3d_fixed_multiply(relative_z,
                                           game_3d_camera.cos_yaw_fixed),
                    game_3d_camera.sin_pitch_fixed);
  transformed.z = game_3d_fixed_multiply(
                    game_3d_fixed_multiply(relative_x,
                                           game_3d_camera.sin_yaw_fixed),
                    game_3d_camera.cos_pitch_fixed) +
                  game_3d_fixed_multiply(relative_y,
                                         game_3d_camera.sin_pitch_fixed) +
                  game_3d_fixed_multiply(
                    game_3d_fixed_multiply(relative_z,
                                           game_3d_camera.cos_yaw_fixed),
                    game_3d_camera.cos_pitch_fixed);
  return transformed;
}

static struct game_3d_vertex
game_3d_vertex_from_fixed(const struct game_3d_fixed_vertex *vertex)
{
  struct game_3d_vertex converted;
  converted.x = (float)vertex->x / (float)GAME_3D_FIXED_ONE;
  converted.y = (float)vertex->y / (float)GAME_3D_FIXED_ONE;
  converted.z = (float)vertex->z / (float)GAME_3D_FIXED_ONE;
  return converted;
}

static bool
game_3d_vertex_inside_z(const struct game_3d_vertex *vertex, float plane,
                        bool keep_greater)
{
  return keep_greater ? vertex->z >= plane : vertex->z <= plane;
}

static int
game_3d_clip_z(const struct game_3d_vertex *input, int input_count,
               float plane, bool keep_greater,
               struct game_3d_vertex *output)
{
  int output_count = 0;

  for (int index = 0; index < input_count; index++) {
    const struct game_3d_vertex *current = &input[index];
    const struct game_3d_vertex *next = &input[(index + 1) % input_count];
    bool current_inside = game_3d_vertex_inside_z(current, plane,
                                                   keep_greater);
    bool next_inside = game_3d_vertex_inside_z(next, plane, keep_greater);

    if (current_inside != next_inside) {
      float denominator = next->z - current->z;
      float amount = denominator == 0.0f
        ? 0.0f : (plane - current->z) / denominator;
      struct game_3d_vertex intersection;
      intersection.x = current->x + (next->x - current->x) * amount;
      intersection.y = current->y + (next->y - current->y) * amount;
      intersection.z = plane;
      if (output_count < 8) output[output_count++] = intersection;
    }
    if (next_inside && output_count < 8) {
      output[output_count++] = *next;
    }
  }
  return output_count;
}

static float
game_3d_projected_area_numerator(const struct game_3d_vertex *first,
                                 const struct game_3d_vertex *second,
                                 const struct game_3d_vertex *third)
{
  float delta_x12 = second->x * first->z - first->x * second->z;
  float delta_y12 = second->y * first->z - first->y * second->z;
  float delta_x13 = third->x * first->z - first->x * third->z;
  float delta_y13 = third->y * first->z - first->y * third->z;

  /* This is the signed screen-space area with the positive focal-length and
   * Y-down conventions used by the rasterizer, with positive denominators
   * omitted. Avoiding the divisions lets back-facing triangles exit before
   * clipping and perspective projection. */
  return delta_y13 * delta_x12 - delta_x13 * delta_y12;
}

static int64_t game_3d_fixed_coordinate(float value);
static int32_t game_3d_fixed_inverse_z(float inverse_z);

static struct game_3d_projected_vertex
game_3d_project_vertex(const struct game_3d_vertex *vertex)
{
  struct game_3d_projected_vertex projected;
  projected.x = (float)game_3d_internal_width * 0.5f +
                vertex->x * game_3d_camera.focal_length / vertex->z;
  projected.y = (float)game_3d_internal_height * 0.5f -
                vertex->y * game_3d_camera.focal_length / vertex->z;
  projected.inverse_z = 1.0f / vertex->z;
  projected.x_fixed = game_3d_fixed_coordinate(projected.x);
  projected.y_fixed = game_3d_fixed_coordinate(projected.y);
  projected.inverse_z_fixed = game_3d_fixed_inverse_z(projected.inverse_z);
  return projected;
}

static float
game_3d_edge(float ax, float ay, float bx, float by, float px, float py)
{
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}

static int64_t
game_3d_fixed_coordinate(float value)
{
  const int64_t limit = (int64_t)(GAME_3D_FIXED_COORD_LIMIT *
                                  (float)GAME_3D_FIXED_ONE);

  if (value >= GAME_3D_FIXED_COORD_LIMIT) return limit;
  if (value <= -GAME_3D_FIXED_COORD_LIMIT) return -limit;
  return (int64_t)lrintf(value * (float)GAME_3D_FIXED_ONE);
}

static int64_t
game_3d_fixed_edge(int64_t ax, int64_t ay, int64_t bx, int64_t by,
                   int64_t px, int64_t py)
{
  return (px - ax) * (by - ay) - (py - ay) * (bx - ax);
}

static int32_t
game_3d_fixed_inverse_z(float inverse_z)
{
  return (int32_t)lrintf(inverse_z * (float)GAME_3D_FIXED_ONE);
}

static struct game_3d_projected_vertex
game_3d_project_fixed_vertex(const struct game_3d_fixed_vertex *vertex)
{
  int64_t projected_x = (vertex->x * game_3d_camera.focal_length_fixed) /
                        vertex->z;
  int64_t projected_y = (vertex->y * game_3d_camera.focal_length_fixed) /
                        vertex->z;
  int64_t inverse_z = ((int64_t)GAME_3D_FIXED_ONE *
                       (int64_t)GAME_3D_FIXED_ONE + vertex->z / 2) /
                      vertex->z;
  struct game_3d_projected_vertex projected;

  projected.x_fixed = ((int64_t)game_3d_internal_width *
                       GAME_3D_FIXED_ONE) / 2 + projected_x;
  projected.y_fixed = ((int64_t)game_3d_internal_height *
                       GAME_3D_FIXED_ONE) / 2 - projected_y;
  projected.inverse_z_fixed = (int32_t)inverse_z;
  projected.x = (float)projected.x_fixed / (float)GAME_3D_FIXED_ONE;
  projected.y = (float)projected.y_fixed / (float)GAME_3D_FIXED_ONE;
  projected.inverse_z = (float)projected.inverse_z_fixed /
                        (float)GAME_3D_FIXED_ONE;
  return projected;
}


/* Epochs limit reuse to one indexed draw, including calls made by Model. */
static void
game_3d_projection_begin(void)
{
#if GAME_3D_PROJECTION_CACHE
  if (game_3d_projections && ++game_3d_projection_generation == 0) {
    memset(game_3d_projections, 0, sizeof(*game_3d_projections) *
                                    GAME_3D_INDEXED_MAX_VERTICES);
    game_3d_projection_generation = 1;
  }
#endif
}

static struct game_3d_projected_vertex
game_3d_project_shared_vertex(const struct game_3d_fixed_vertex *vertex)
{
#if GAME_3D_PROJECTION_CACHE
  uintptr_t offset = (uintptr_t)vertex - (uintptr_t)game_3d_indexed_vertices;
  if (game_3d_projections && game_3d_projection_generation != 0 &&
      offset < sizeof(*vertex) * GAME_3D_INDEXED_MAX_VERTICES &&
      offset % sizeof(*vertex) == 0) {
    struct game_3d_projection_entry *entry =
      &game_3d_projections[offset / sizeof(*vertex)];
    if (entry->generation != game_3d_projection_generation) {
      entry->value = game_3d_project_fixed_vertex(vertex);
      entry->generation = game_3d_projection_generation;
    }
    return entry->value;
  }
#endif
  return game_3d_project_fixed_vertex(vertex);
}

static uint16_t
game_3d_depth_value_fixed(int32_t inverse_z)
{
  int64_t normalized = ((int64_t)inverse_z *
                       game_3d_camera.depth_scale_fixed) >>
                      GAME_3D_FIXED_SHIFT;
  int64_t depth;

  normalized += game_3d_camera.depth_bias_fixed;
  if (normalized <= 0) return 0;
  if (normalized >= GAME_3D_FIXED_ONE) return UINT16_MAX;
  depth = (normalized * (int64_t)UINT16_MAX + GAME_3D_FIXED_HALF) >>
          GAME_3D_FIXED_SHIFT;
  return (uint16_t)depth;
}

static void
game_3d_add_dirty_rect(int left, int top, int right, int bottom)
{
  int output_left = (int)game_3d_viewport_x +
                    (left * (int)game_3d_viewport_width) /
                    (int)game_3d_internal_width;
  int output_top = (int)game_3d_viewport_y +
                   (top * (int)game_3d_viewport_height) /
                   (int)game_3d_internal_height;
  int output_right = (int)game_3d_viewport_x +
                     (((right + 1) * (int)game_3d_viewport_width +
                       (int)game_3d_internal_width - 1) /
                      (int)game_3d_internal_width) - 1;
  int output_bottom = (int)game_3d_viewport_y +
                      (((bottom + 1) * (int)game_3d_viewport_height +
                        (int)game_3d_internal_height - 1) /
                       (int)game_3d_internal_height) - 1;

  game_display_mark_dirty(output_left, output_top,
                    output_right - output_left + 1,
                    output_bottom - output_top + 1);
}

static void
game_3d_write_pixel(int x, int y, uint8_t high, uint8_t low)
{
  if (game_3d_internal_width == game_3d_viewport_width &&
      game_3d_internal_height == game_3d_viewport_height) {
    size_t offset = (((size_t)game_3d_viewport_y + (size_t)y) *
                     GAME_DISPLAY_WIDTH +
                     (size_t)game_3d_viewport_x + (size_t)x) * 2u;
    draw_buffer[offset] = high;
    draw_buffer[offset + 1u] = low;
    return;
  }

  if (game_3d_scale_2x) {
    int output_x = (int)game_3d_viewport_x + (x << 1);
    int output_y = (int)game_3d_viewport_y + (y << 1);
    size_t offset = ((size_t)output_y * GAME_DISPLAY_WIDTH +
                     (size_t)output_x) * 2u;

    draw_buffer[offset] = high;
    draw_buffer[offset + 1u] = low;
    draw_buffer[offset + 2u] = high;
    draw_buffer[offset + 3u] = low;
    offset += (size_t)GAME_DISPLAY_WIDTH * 2u;
    draw_buffer[offset] = high;
    draw_buffer[offset + 1u] = low;
    draw_buffer[offset + 2u] = high;
    draw_buffer[offset + 3u] = low;
    return;
  }

  {
    int left = (int)game_3d_viewport_x +
               (x * (int)game_3d_viewport_width) /
               (int)game_3d_internal_width;
    int top = (int)game_3d_viewport_y +
              (y * (int)game_3d_viewport_height) /
              (int)game_3d_internal_height;
    int right = (int)game_3d_viewport_x +
                (((x + 1) * (int)game_3d_viewport_width +
                  (int)game_3d_internal_width - 1) /
                 (int)game_3d_internal_width) - 1;
    int bottom = (int)game_3d_viewport_y +
                 (((y + 1) * (int)game_3d_viewport_height +
                   (int)game_3d_internal_height - 1) /
                  (int)game_3d_internal_height) - 1;

    for (int output_y = top; output_y <= bottom; output_y++) {
      size_t row_offset = (size_t)output_y * GAME_DISPLAY_WIDTH * 2u;
      for (int output_x = left; output_x <= right; output_x++) {
        size_t offset = row_offset + (size_t)output_x * 2u;
        draw_buffer[offset] = high;
        draw_buffer[offset + 1u] = low;
      }
    }
  }
}

#if GAME_3D_TRIANGLE_MODE == 2
/* Intersect a row with E(x) >= 0. Called only inside the +/-4096 scan
 * bound, so the 16.16 products and bounds fit int64_t. */
static bool
game_3d_triangle_span(int64_t edge, int64_t step, int *begin, int *end)
{
  if (step > 0 && edge < 0) {
    int64_t first = (-edge + step - 1) / step;
    if (first > *end) return false;
    if (first > *begin) *begin = (int)first;
  } else if (step < 0) {
    if (edge < 0) return false;
    int64_t last = edge / -step;
    if (last < *begin) return false;
    if (last < *end) *end = (int)last;
  } else if (step == 0 && edge < 0) {
    return false;
  }
  return true;
}
#endif

static void
game_3d_raster_triangle(const struct game_3d_projected_vertex *first,
                        const struct game_3d_projected_vertex *second,
                        const struct game_3d_projected_vertex *third,
                        uint16_t color)
{
  float area = game_3d_edge(first->x, first->y, second->x, second->y,
                            third->x, third->y);
  float min_x = first->x < second->x ? first->x : second->x;
  float max_x = first->x > second->x ? first->x : second->x;
  float min_y = first->y < second->y ? first->y : second->y;
  float max_y = first->y > second->y ? first->y : second->y;
  int left;
  int right;
  int top;
  int bottom;
  uint8_t high = (uint8_t)(color >> 8);
  uint8_t low = (uint8_t)color;
  int64_t first_x_fixed;
  int64_t first_y_fixed;
  int64_t second_x_fixed;
  int64_t second_y_fixed;
  int64_t third_x_fixed;
  int64_t third_y_fixed;
  int64_t fixed_area;
  int64_t edge0_step_x;
  int64_t edge1_step_x;
  int64_t edge2_step_x;
  float inverse_area;
  float inverse_z_at_start;
  float inverse_z_step_x;
  float inverse_z_step_y;
  int32_t inverse_z_row;
  int32_t inverse_z_step_x_fixed;
  int32_t inverse_z_step_y_fixed;

  if (third->x < min_x) min_x = third->x;
  if (third->x > max_x) max_x = third->x;
  if (third->y < min_y) min_y = third->y;
  if (third->y > max_y) max_y = third->y;

  /* The projected coordinate system has Y down, so positive area is the
   * front-facing winding used by the Game API. */
  if (!isfinite(area) || area <= 0.000001f ||
      !isfinite(min_x) || !isfinite(max_x) ||
      !isfinite(min_y) || !isfinite(max_y) ||
      max_x < 0.0f || max_y < 0.0f ||
      min_x >= (float)game_3d_internal_width ||
      min_y >= (float)game_3d_internal_height) {
    return;
  }
  left = min_x <= 0.0f ? 0 : (int)floorf(min_x);
  right = max_x >= (float)game_3d_internal_width
    ? (int)game_3d_internal_width - 1 : (int)ceilf(max_x) - 1;
  top = min_y <= 0.0f ? 0 : (int)floorf(min_y);
  bottom = max_y >= (float)game_3d_internal_height
    ? (int)game_3d_internal_height - 1 : (int)ceilf(max_y) - 1;
  if (left > right || top > bottom) return;

  first_x_fixed = first->x_fixed;
  first_y_fixed = first->y_fixed;
  second_x_fixed = second->x_fixed;
  second_y_fixed = second->y_fixed;
  third_x_fixed = third->x_fixed;
  third_y_fixed = third->y_fixed;
  fixed_area = game_3d_fixed_edge(first_x_fixed, first_y_fixed,
                                  second_x_fixed, second_y_fixed,
                                  third_x_fixed, third_y_fixed);
  if (fixed_area <= 0) return;

  inverse_area = 1.0f / area;
  inverse_z_at_start =
    (game_3d_edge(second->x, second->y, third->x, third->y,
                  (float)left + 0.5f, (float)top + 0.5f) * first->inverse_z +
     game_3d_edge(third->x, third->y, first->x, first->y,
                  (float)left + 0.5f, (float)top + 0.5f) * second->inverse_z +
     game_3d_edge(first->x, first->y, second->x, second->y,
                  (float)left + 0.5f, (float)top + 0.5f) * third->inverse_z) *
    inverse_area;
  inverse_z_step_x = ((third->y - second->y) * first->inverse_z +
                      (first->y - third->y) * second->inverse_z +
                      (second->y - first->y) * third->inverse_z) *
                     inverse_area;
  inverse_z_step_y = ((second->x - third->x) * first->inverse_z +
                      (third->x - first->x) * second->inverse_z +
                      (first->x - second->x) * third->inverse_z) *
                     inverse_area;
  inverse_z_row = game_3d_fixed_inverse_z(inverse_z_at_start);
  inverse_z_step_x_fixed = game_3d_fixed_inverse_z(inverse_z_step_x);
  inverse_z_step_y_fixed = game_3d_fixed_inverse_z(inverse_z_step_y);
  edge0_step_x = (third_y_fixed - second_y_fixed) * GAME_3D_FIXED_ONE;
  edge1_step_x = (first_y_fixed - third_y_fixed) * GAME_3D_FIXED_ONE;
  edge2_step_x = (second_y_fixed - first_y_fixed) * GAME_3D_FIXED_ONE;
#if GAME_3D_TRIANGLE_MODE != 0
  const int64_t scan_limit = INT64_C(4096) * GAME_3D_FIXED_ONE;
  bool triangle_fast_safe =
    first_x_fixed >= -scan_limit && first_x_fixed <= scan_limit &&
    first_y_fixed >= -scan_limit && first_y_fixed <= scan_limit &&
    second_x_fixed >= -scan_limit && second_x_fixed <= scan_limit &&
    second_y_fixed >= -scan_limit && second_y_fixed <= scan_limit &&
    third_x_fixed >= -scan_limit && third_x_fixed <= scan_limit &&
    third_y_fixed >= -scan_limit && third_y_fixed <= scan_limit;
  int64_t sample_x = ((int64_t)left << GAME_3D_FIXED_SHIFT) + GAME_3D_FIXED_HALF;
  int64_t sample_y = ((int64_t)top << GAME_3D_FIXED_SHIFT) + GAME_3D_FIXED_HALF;
  int64_t edge0_row = triangle_fast_safe ? game_3d_fixed_edge(second_x_fixed, second_y_fixed,
    third_x_fixed, third_y_fixed, sample_x, sample_y) : 0;
  int64_t edge1_row = triangle_fast_safe ? game_3d_fixed_edge(third_x_fixed, third_y_fixed,
    first_x_fixed, first_y_fixed, sample_x, sample_y) : 0;
  int64_t edge2_row = triangle_fast_safe ? game_3d_fixed_edge(first_x_fixed, first_y_fixed,
    second_x_fixed, second_y_fixed, sample_x, sample_y) : 0;
  int64_t edge0_step_y = triangle_fast_safe ? (second_x_fixed - third_x_fixed) * GAME_3D_FIXED_ONE : 0;
  int64_t edge1_step_y = triangle_fast_safe ? (third_x_fixed - first_x_fixed) * GAME_3D_FIXED_ONE : 0;
  int64_t edge2_step_y = triangle_fast_safe ? (first_x_fixed - second_x_fixed) * GAME_3D_FIXED_ONE : 0;
#endif
  game_3d_add_dirty_rect(left, top, right, bottom);
  for (int pixel_y = top; pixel_y <= bottom; pixel_y++) {
#if GAME_3D_TRIANGLE_MODE != 0
    int64_t row_sample_y = ((int64_t)pixel_y << GAME_3D_FIXED_SHIFT) + GAME_3D_FIXED_HALF;
    int64_t edge0 = triangle_fast_safe ? edge0_row : game_3d_fixed_edge(
      second_x_fixed, second_y_fixed, third_x_fixed, third_y_fixed, sample_x, row_sample_y);
    int64_t edge1 = triangle_fast_safe ? edge1_row : game_3d_fixed_edge(
      third_x_fixed, third_y_fixed, first_x_fixed, first_y_fixed, sample_x, row_sample_y);
    int64_t edge2 = triangle_fast_safe ? edge2_row : game_3d_fixed_edge(
      first_x_fixed, first_y_fixed, second_x_fixed, second_y_fixed, sample_x, row_sample_y);
#else
    int64_t sample_x = ((int64_t)left << GAME_3D_FIXED_SHIFT) + GAME_3D_FIXED_HALF;
    int64_t sample_y = ((int64_t)pixel_y << GAME_3D_FIXED_SHIFT) + GAME_3D_FIXED_HALF;
    int64_t edge0 = game_3d_fixed_edge(second_x_fixed, second_y_fixed,
      third_x_fixed, third_y_fixed, sample_x, sample_y);
    int64_t edge1 = game_3d_fixed_edge(third_x_fixed, third_y_fixed,
      first_x_fixed, first_y_fixed, sample_x, sample_y);
    int64_t edge2 = game_3d_fixed_edge(first_x_fixed, first_y_fixed,
      second_x_fixed, second_y_fixed, sample_x, sample_y);
#endif
    int32_t inverse_z = inverse_z_row;
    int begin_x = left, end_x = right;
#if GAME_3D_TRIANGLE_MODE == 2
    /* Keep small triangles on the addition-only path: a 64-bit divide per
     * boundary can cost more than scanning a few pixels on Cortex-M33. */
    if (triangle_fast_safe && right - left >= 15) {
      int begin = 0, end = right - left;
      if (!game_3d_triangle_span(edge0, edge0_step_x, &begin, &end) ||
          !game_3d_triangle_span(edge1, edge1_step_x, &begin, &end) ||
          !game_3d_triangle_span(edge2, edge2_step_x, &begin, &end)) {
        end_x = left - 1;
      } else {
        begin_x += begin; end_x = left + end;
        edge0 += edge0_step_x * begin;
        edge1 += edge1_step_x * begin;
        edge2 += edge2_step_x * begin;
        inverse_z = (int32_t)((int64_t)inverse_z + (int64_t)inverse_z_step_x_fixed * begin);
      }
    }
#endif
#if GAME_3D_TRIANGLE_MODE == 3
    if (triangle_fast_safe && right - left >= 15) {
      for (int pixel_x = left; pixel_x <= right; ) {
        int count = right - pixel_x + 1;
        if (count > 8) count = 8;
        int64_t last0 = edge0 + edge0_step_x * (count - 1);
        int64_t last1 = edge1 + edge1_step_x * (count - 1);
        int64_t last2 = edge2 + edge2_step_x * (count - 1);
        /* An edge is linear along a row. Endpoint rejection is exact;
         * full inclusion also avoids three edge updates per pixel. */
        bool outside = (edge0 < 0 && last0 < 0) ||
                       (edge1 < 0 && last1 < 0) || (edge2 < 0 && last2 < 0);
        bool inside = edge0 >= 0 && last0 >= 0 && edge1 >= 0 && last1 >= 0 &&
                      edge2 >= 0 && last2 >= 0;
        if (outside) {
          edge0 += edge0_step_x * count;
          edge1 += edge1_step_x * count;
          edge2 += edge2_step_x * count;
          inverse_z = (int32_t)((int64_t)inverse_z + (int64_t)inverse_z_step_x_fixed * count);
          pixel_x += count;
        } else if (inside) {
          for (int n = 0; n < count; n++, pixel_x++) {
            if (inverse_z > 0) {
              size_t offset = (size_t)pixel_y * game_3d_internal_width +
                              (size_t)pixel_x;
              uint16_t depth = game_3d_depth_value_fixed(inverse_z);
              if (depth > game_3d_depth_buffer[offset]) {
                game_3d_depth_buffer[offset] = depth;
                game_3d_write_pixel(pixel_x, pixel_y, high, low);
              }
            }
            inverse_z += inverse_z_step_x_fixed;
          }
          edge0 += edge0_step_x * count;
          edge1 += edge1_step_x * count;
          edge2 += edge2_step_x * count;
        } else {
          for (int n = 0; n < count; n++, pixel_x++) {
            if (edge0 >= 0 && edge1 >= 0 && edge2 >= 0 && inverse_z > 0) {
              size_t offset = (size_t)pixel_y * game_3d_internal_width +
                              (size_t)pixel_x;
              uint16_t depth = game_3d_depth_value_fixed(inverse_z);
              if (depth > game_3d_depth_buffer[offset]) {
                game_3d_depth_buffer[offset] = depth;
                game_3d_write_pixel(pixel_x, pixel_y, high, low);
              }
            }
            edge0 += edge0_step_x;
            edge1 += edge1_step_x;
            edge2 += edge2_step_x;
            inverse_z += inverse_z_step_x_fixed;
          }
        }
      }
    } else
#endif
    {
      for (int pixel_x = begin_x; pixel_x <= end_x; pixel_x++) {
        if (edge0 >= 0 && edge1 >= 0 && edge2 >= 0 && inverse_z > 0) {
          size_t offset = (size_t)pixel_y * game_3d_internal_width +
                          (size_t)pixel_x;
          uint16_t depth = game_3d_depth_value_fixed(inverse_z);
          if (depth > game_3d_depth_buffer[offset]) {
            game_3d_depth_buffer[offset] = depth;
            game_3d_write_pixel(pixel_x, pixel_y, high, low);
          }
        }
        edge0 += edge0_step_x;
        edge1 += edge1_step_x;
        edge2 += edge2_step_x;
        inverse_z += inverse_z_step_x_fixed;
      }
    }
#if GAME_3D_TRIANGLE_MODE != 0
    if (triangle_fast_safe) {
      edge0_row += edge0_step_y;
      edge1_row += edge1_step_y;
      edge2_row += edge2_step_y;
    }
#endif
    inverse_z_row += inverse_z_step_y_fixed;
  }
}

static int64_t
game_3d_fixed_pixel_coordinate(int64_t coordinate)
{
  if (coordinate >= 0) {
    return (coordinate + GAME_3D_FIXED_HALF) >> GAME_3D_FIXED_SHIFT;
  }
  return -((-coordinate + GAME_3D_FIXED_HALF) >> GAME_3D_FIXED_SHIFT);
}

/* Exact minor-axis advance and remainder for Bresenham's strict tie rule.
 * Use a multiply/divide normally, bounded long multiplication for huge near-
 * plane projections. Neither step*minor nor its error reconstruction overflows. */
static uint64_t
game_3d_line_minor_at(uint64_t step, uint64_t major, uint64_t minor,
                      uint64_t *remainder)
{
  uint64_t bias = (major - 1u) / 2u;
  uint64_t quotient = 0, rest = 0;
  if (minor == 0 || step <= (UINT64_MAX - bias) / minor) {
    uint64_t value = step * minor + bias;
    *remainder = value % major;
    return value / major;
  }
  uint64_t bit = UINT64_C(1) << 63;
  while ((step & bit) == 0) bit >>= 1;
  for (; bit != 0; bit >>= 1) {
    quotient *= 2u;
    rest *= 2u;
    if (rest >= major) { rest -= major; quotient++; }
    if (step & bit) {
      rest += minor;
      if (rest >= major) { rest -= major; quotient++; }
    }
  }
  rest += bias;
  if (rest >= major) { rest -= major; quotient++; }
  *remainder = rest;
  return quotient;
}

static void
game_3d_raster_line(const struct game_3d_projected_vertex *first,
                    const struct game_3d_projected_vertex *second,
                    uint16_t color, bool depth_test)
{
  int64_t x0 = game_3d_fixed_pixel_coordinate(first->x_fixed);
  int64_t y0 = game_3d_fixed_pixel_coordinate(first->y_fixed);
  int64_t x1 = game_3d_fixed_pixel_coordinate(second->x_fixed);
  int64_t y1 = game_3d_fixed_pixel_coordinate(second->y_fixed);
  int64_t delta_x = x1 - x0;
  int64_t delta_y = y1 - y0;
  int64_t absolute_x = delta_x < 0 ? -delta_x : delta_x;
  int64_t absolute_y = delta_y < 0 ? -delta_y : delta_y;
  int64_t steps = absolute_x > absolute_y ? absolute_x : absolute_y;
  int step_x = delta_x < 0 ? -1 : 1;
  int step_y = delta_y < 0 ? -1 : 1;
  int64_t error = absolute_x - absolute_y;
  int64_t min_x = x0 < x1 ? x0 : x1;
  int64_t max_x = x0 > x1 ? x0 : x1;
  int64_t min_y = y0 < y1 ? y0 : y1;
  int64_t max_y = y0 > y1 ? y0 : y1;
  int64_t inverse_z = first->inverse_z_fixed;
  int64_t inverse_z_step = steps == 0
    ? 0
    : ((int64_t)second->inverse_z_fixed - first->inverse_z_fixed) / steps;
  uint8_t high = (uint8_t)(color >> 8);
  uint8_t low = (uint8_t)color;

  if (max_x < 0 || max_y < 0 ||
      min_x >= (int)game_3d_internal_width ||
      min_y >= (int)game_3d_internal_height) {
    return;
  }
  if (min_x < 0) min_x = 0;
  if (min_y < 0) min_y = 0;
  if (max_x >= (int)game_3d_internal_width) {
    max_x = (int)game_3d_internal_width - 1;
  }
  if (max_y >= (int)game_3d_internal_height) {
    max_y = (int)game_3d_internal_height - 1;
  }
  game_3d_add_dirty_rect(min_x, min_y, max_x, max_y);

  int64_t begin = 0, end = steps;
#if GAME_3D_LINE_CLIP
  if (steps > 0) {
    bool x_major = absolute_x >= absolute_y;
    int64_t origin = x_major ? x0 : y0;
    int direction = x_major ? step_x : step_y;
    int64_t limit = (x_major ? game_3d_internal_width : game_3d_internal_height) - 1;
    begin = direction > 0 ? -origin : origin - limit;
    end = direction > 0 ? limit - origin : origin;
    if (begin < 0) begin = 0;
    if (end > steps) end = steps;
    if (begin > end) return;
    if (begin > 0) {
      uint64_t rest;
      int64_t minor = x_major ? absolute_y : absolute_x;
      int64_t moved = (int64_t)game_3d_line_minor_at(begin, steps, minor, &rest);
      int64_t bias = (steps - 1) / 2;
      x0 += step_x * (x_major ? begin : moved);
      y0 += step_y * (x_major ? moved : begin);
      error += x_major ? bias - (int64_t)rest : (int64_t)rest - bias;
      inverse_z += begin * inverse_z_step;
    }
  }
#endif
  for (int64_t sample = begin; ; sample++) {
    if (x0 >= 0 && y0 >= 0 &&
        x0 < (int)game_3d_internal_width &&
        y0 < (int)game_3d_internal_height &&
        (!depth_test || inverse_z > 0)) {
      size_t offset = (size_t)y0 * game_3d_internal_width + (size_t)x0;
      if (!depth_test) {
        game_3d_write_pixel(x0, y0, high, low);
      } else {
        uint16_t depth = game_3d_depth_value_fixed(inverse_z);
        if (depth > game_3d_depth_buffer[offset]) {
          game_3d_depth_buffer[offset] = depth;
          game_3d_write_pixel(x0, y0, high, low);
        }
      }
    }
    if (sample == end) break;

    {
      int64_t doubled_error = error * 2;
      if (doubled_error > -absolute_y) {
        error -= absolute_y;
        x0 += step_x;
      }
      if (doubled_error < absolute_x) {
        error += absolute_x;
        y0 += step_y;
      }
    }
    inverse_z += inverse_z_step;
  }
}

static bool
game_3d_triangle_needs_clipping(const struct game_3d_vertex *input)
{
  for (int index = 0; index < 3; index++) {
    if (input[index].z < game_3d_camera.near_clip ||
        input[index].z > game_3d_camera.far_clip) {
      return true;
    }
  }
  return false;
}

static bool
game_3d_clip_segment_z(const struct game_3d_vertex *first,
                       const struct game_3d_vertex *second,
                       struct game_3d_vertex *clipped_first,
                       struct game_3d_vertex *clipped_second)
{
  float delta_z = second->z - first->z;
  float start = 0.0f;
  float end = 1.0f;

  if (delta_z == 0.0f) {
    if (first->z < game_3d_camera.near_clip ||
        first->z > game_3d_camera.far_clip) {
      return false;
    }
  } else if (delta_z > 0.0f) {
    float near_start = (game_3d_camera.near_clip - first->z) / delta_z;
    float far_end = (game_3d_camera.far_clip - first->z) / delta_z;
    if (near_start > start) start = near_start;
    if (far_end < end) end = far_end;
  } else {
    float far_start = (game_3d_camera.far_clip - first->z) / delta_z;
    float near_end = (game_3d_camera.near_clip - first->z) / delta_z;
    if (far_start > start) start = far_start;
    if (near_end < end) end = near_end;
  }
  if (start > end) return false;

  clipped_first->x = first->x + (second->x - first->x) * start;
  clipped_first->y = first->y + (second->y - first->y) * start;
  clipped_first->z = first->z + delta_z * start;
  clipped_second->x = first->x + (second->x - first->x) * end;
  clipped_second->y = first->y + (second->y - first->y) * end;
  clipped_second->z = first->z + delta_z * end;
  return true;
}

static bool
game_3d_render_float_line(const struct game_3d_vertex *first,
                          const struct game_3d_vertex *second,
                          uint16_t color, bool depth_test)
{
  struct game_3d_vertex clipped_first;
  struct game_3d_vertex clipped_second;
  struct game_3d_projected_vertex projected_first;
  struct game_3d_projected_vertex projected_second;

  if (!isfinite(first->x) || !isfinite(first->y) ||
      !isfinite(first->z) || !isfinite(second->x) ||
      !isfinite(second->y) || !isfinite(second->z)) {
    return false;
  }
  if (!game_3d_clip_segment_z(first, second, &clipped_first,
                              &clipped_second)) {
    return true;
  }
  projected_first = game_3d_project_vertex(&clipped_first);
  projected_second = game_3d_project_vertex(&clipped_second);
  if (!isfinite(projected_first.x) || !isfinite(projected_first.y) ||
      !isfinite(projected_first.inverse_z) ||
      !isfinite(projected_second.x) || !isfinite(projected_second.y) ||
      !isfinite(projected_second.inverse_z)) {
    return true;
  }
  game_3d_raster_line(&projected_first, &projected_second, color,
                      depth_test);
  return true;
}

static bool
game_3d_render_float_triangle(const struct game_3d_vertex *input,
                              uint16_t color)
{
  struct game_3d_vertex clipped_near[8];
  struct game_3d_vertex clipped_far[8];
  const struct game_3d_vertex *polygon = input;
  int polygon_count = 3;

  if (input[0].z > 0.0f && input[1].z > 0.0f && input[2].z > 0.0f) {
    float projected_area = game_3d_projected_area_numerator(&input[0],
                                                              &input[1],
                                                              &input[2]);
    if (isfinite(projected_area) && projected_area <= 0.0f) return true;
  }
  if (game_3d_triangle_needs_clipping(input)) {
    polygon_count = game_3d_clip_z(input, 3, game_3d_camera.near_clip, true,
                                   clipped_near);
    if (polygon_count < 3) return true;
    polygon_count = game_3d_clip_z(clipped_near, polygon_count,
                                   game_3d_camera.far_clip, false,
                                   clipped_far);
    if (polygon_count < 3) return true;
    polygon = clipped_far;
  }

  {
    struct game_3d_projected_vertex first =
      game_3d_project_vertex(&polygon[0]);
    if (!isfinite(first.x) || !isfinite(first.y) ||
        !isfinite(first.inverse_z)) return true;
    for (int index = 1; index + 1 < polygon_count; index++) {
      struct game_3d_projected_vertex second =
        game_3d_project_vertex(&polygon[index]);
      struct game_3d_projected_vertex third =
        game_3d_project_vertex(&polygon[index + 1]);
      if (isfinite(second.x) && isfinite(second.y) &&
          isfinite(second.inverse_z) && isfinite(third.x) &&
          isfinite(third.y) && isfinite(third.inverse_z)) {
        game_3d_raster_triangle(&first, &second, &third, color);
      }
    }
  }
  return true;
}

static bool
game_3d_fixed_vertex_inside_z(const struct game_3d_fixed_vertex *vertex)
{
  float z = (float)vertex->z / (float)GAME_3D_FIXED_ONE;
  return z >= game_3d_camera.near_clip && z <= game_3d_camera.far_clip;
}

static bool
game_3d_render_fixed_line(const struct game_3d_fixed_vertex *first,
                          const struct game_3d_fixed_vertex *second,
                          uint16_t color, bool depth_test)
{
  if (game_3d_fixed_vertex_inside_z(first) &&
      game_3d_fixed_vertex_inside_z(second)) {
    struct game_3d_projected_vertex projected_first =
      game_3d_project_shared_vertex(first);
    struct game_3d_projected_vertex projected_second =
      game_3d_project_shared_vertex(second);
    game_3d_raster_line(&projected_first, &projected_second, color,
                        depth_test);
    return true;
  }

  {
    struct game_3d_vertex float_first = game_3d_vertex_from_fixed(first);
    struct game_3d_vertex float_second = game_3d_vertex_from_fixed(second);
    return game_3d_render_float_line(&float_first, &float_second, color,
                                     depth_test);
  }
}

static bool
game_3d_render_fixed_triangle_refs(const struct game_3d_fixed_vertex *a,
                                   const struct game_3d_fixed_vertex *b,
                                   const struct game_3d_fixed_vertex *c,
                                   uint16_t color)
{
  const struct game_3d_fixed_vertex *input[3] = {a, b, c};
  struct game_3d_vertex float_input[3];
  bool inside = game_3d_fixed_vertex_inside_z(input[0]) &&
                game_3d_fixed_vertex_inside_z(input[1]) &&
                game_3d_fixed_vertex_inside_z(input[2]);

  for (int index = 0; index < 3; index++) {
    float_input[index] = game_3d_vertex_from_fixed(input[index]);
  }
  if (!inside) return game_3d_render_float_triangle(float_input, color);
  if (float_input[0].z > 0.0f && float_input[1].z > 0.0f &&
      float_input[2].z > 0.0f) {
    float projected_area = game_3d_projected_area_numerator(&float_input[0],
                                                              &float_input[1],
                                                              &float_input[2]);
    if (isfinite(projected_area) && projected_area <= 0.0f) return true;
  }

  {
    struct game_3d_projected_vertex first =
      game_3d_project_shared_vertex(input[0]);
    struct game_3d_projected_vertex second =
      game_3d_project_shared_vertex(input[1]);
    struct game_3d_projected_vertex third =
      game_3d_project_shared_vertex(input[2]);
    if (isfinite(first.x) && isfinite(first.y) &&
        isfinite(first.inverse_z) && isfinite(second.x) &&
        isfinite(second.y) && isfinite(second.inverse_z) &&
        isfinite(third.x) && isfinite(third.y) &&
        isfinite(third.inverse_z)) {
      game_3d_raster_triangle(&first, &second, &third, color);
    }
  }
  return true;
}

static bool
game_3d_render_fixed_triangle(const struct game_3d_fixed_vertex *input,
                              uint16_t color)
{
  return game_3d_render_fixed_triangle_refs(&input[0], &input[1], &input[2], color);
}

static bool
game_3d_fixed_triangle_inputs_supported(const float *values)
{
  if (!game_3d_fixed_value_supported(game_3d_camera.x) ||
      !game_3d_fixed_value_supported(game_3d_camera.y) ||
      !game_3d_fixed_value_supported(game_3d_camera.z)) return false;
  for (int index = 0; index < 9; index++) {
    if (!game_3d_fixed_value_supported(values[index])) return false;
  }
  return true;
}

bool
game_3d_draw_triangle(float x1, float y1, float z1,
                      float x2, float y2, float z2,
                      float x3, float y3, float z3,
                      uint16_t color)
{
  const float values[9] = {x1, y1, z1, x2, y2, z2, x3, y3, z3};

  if (!game_3d_frame_active || !game_3d_supported() ||
      !isfinite(x1) || !isfinite(y1) || !isfinite(z1) ||
      !isfinite(x2) || !isfinite(y2) || !isfinite(z2) ||
      !isfinite(x3) || !isfinite(y3) || !isfinite(z3)) {
    return false;
  }
  if (game_3d_fixed_triangle_inputs_supported(values)) {
    struct game_3d_fixed_vertex input[3];
    input[0] = game_3d_transform_vertex_fixed(x1, y1, z1);
    input[1] = game_3d_transform_vertex_fixed(x2, y2, z2);
    input[2] = game_3d_transform_vertex_fixed(x3, y3, z3);
    return game_3d_render_fixed_triangle(input, color);
  }

  {
    struct game_3d_vertex input[3];
    input[0] = game_3d_transform_vertex(x1, y1, z1);
    input[1] = game_3d_transform_vertex(x2, y2, z2);
    input[2] = game_3d_transform_vertex(x3, y3, z3);
    for (int index = 0; index < 3; index++) {
      if (!isfinite(input[index].x) || !isfinite(input[index].y) ||
          !isfinite(input[index].z)) return false;
    }
    return game_3d_render_float_triangle(input, color);
  }
}

static bool
game_3d_draw_indexed_mesh_internal(const float *vertices, size_t vertex_count,
                          const uint16_t *indices, size_t triangle_count,
                          const uint16_t *colors, bool *fixed_ready)
{
  bool fixed_supported =
    game_3d_fixed_value_supported(game_3d_camera.x) &&
    game_3d_fixed_value_supported(game_3d_camera.y) &&
    game_3d_fixed_value_supported(game_3d_camera.z);

  if (fixed_ready != NULL) *fixed_ready = false;
  if (!game_3d_frame_active || !game_3d_supported() ||
      vertex_count > GAME_3D_INDEXED_MAX_VERTICES ||
      (triangle_count > 0 &&
       (vertices == NULL || indices == NULL || colors == NULL))) {
    return false;
  }
  if (triangle_count == 0) return true;
  if ((game_3d_indexed_vertices == NULL && fixed_supported) ||
      vertex_count == 0) return false;

  game_3d_projection_begin();
  for (size_t vertex = 0; vertex < vertex_count; vertex++) {
    const float *source = &vertices[vertex * 3u];
    if (!isfinite(source[0]) || !isfinite(source[1]) ||
        !isfinite(source[2])) return false;
    if (!game_3d_fixed_value_supported(source[0]) ||
        !game_3d_fixed_value_supported(source[1]) ||
        !game_3d_fixed_value_supported(source[2])) {
      fixed_supported = false;
    }
    if (fixed_supported) {
      game_3d_indexed_vertices[vertex] =
        game_3d_transform_vertex_fixed(source[0], source[1], source[2]);
    }
  }
  for (size_t triangle = 0; triangle < triangle_count; triangle++) {
    uint16_t first_index = indices[triangle * 3u];
    uint16_t second_index = indices[triangle * 3u + 1u];
    uint16_t third_index = indices[triangle * 3u + 2u];
    if (first_index >= vertex_count || second_index >= vertex_count ||
        third_index >= vertex_count) return false;
    if (!fixed_supported) {
      const float *first = &vertices[(size_t)first_index * 3u];
      const float *second = &vertices[(size_t)second_index * 3u];
      const float *third = &vertices[(size_t)third_index * 3u];
      if (!game_3d_draw_triangle(first[0], first[1], first[2],
                                 second[0], second[1], second[2],
                                 third[0], third[1], third[2],
                                 colors[triangle])) return false;
    } else {
      if (!game_3d_render_fixed_triangle_refs(
            &game_3d_indexed_vertices[first_index],
            &game_3d_indexed_vertices[second_index],
            &game_3d_indexed_vertices[third_index], colors[triangle])) {
        return false;
      }
    }
  }
  if (fixed_ready != NULL) *fixed_ready = fixed_supported;
  return true;
}

bool
game_3d_draw_indexed_mesh(const float *vertices, size_t vertex_count,
                          const uint16_t *indices, size_t triangle_count,
                          const uint16_t *colors)
{
  return game_3d_draw_indexed_mesh_internal(vertices, vertex_count, indices,
                                           triangle_count, colors, NULL);
}

bool
game_3d_draw_wireframe(const float *vertices, size_t vertex_count,
                       const uint16_t *edges, size_t edge_count,
                       uint16_t color, bool depth_test)
{
  bool fixed_supported =
    game_3d_fixed_value_supported(game_3d_camera.x) &&
    game_3d_fixed_value_supported(game_3d_camera.y) &&
    game_3d_fixed_value_supported(game_3d_camera.z);

  if (!game_3d_frame_active || !game_3d_supported() ||
      vertex_count > GAME_3D_INDEXED_MAX_VERTICES ||
      (edge_count > 0 && (vertices == NULL || edges == NULL))) {
    return false;
  }
  if (edge_count == 0) return true;
  if ((game_3d_indexed_vertices == NULL && fixed_supported) ||
      vertex_count == 0) {
    return false;
  }

  game_3d_projection_begin();
  for (size_t vertex = 0; vertex < vertex_count; vertex++) {
    const float *source = &vertices[vertex * 3u];
    if (!isfinite(source[0]) || !isfinite(source[1]) ||
        !isfinite(source[2])) {
      return false;
    }
    if (!game_3d_fixed_value_supported(source[0]) ||
        !game_3d_fixed_value_supported(source[1]) ||
        !game_3d_fixed_value_supported(source[2])) {
      fixed_supported = false;
    }
  }
  /* Select one numeric path for the entire batch before writing either
   * workspace. A later large transformed vertex must not leave the prefix
   * of the float fallback uninitialized. */
  for (size_t vertex = 0; vertex < vertex_count; vertex++) {
    const float *source = &vertices[vertex * 3u];
    if (fixed_supported) {
      game_3d_indexed_vertices[vertex] =
        game_3d_transform_vertex_fixed(source[0], source[1], source[2]);
    } else {
      game_3d_wireframe_float_vertices[vertex] =
        game_3d_transform_vertex(source[0], source[1], source[2]);
      if (!isfinite(game_3d_wireframe_float_vertices[vertex].x) ||
          !isfinite(game_3d_wireframe_float_vertices[vertex].y) ||
          !isfinite(game_3d_wireframe_float_vertices[vertex].z)) {
        return false;
      }
    }
  }

  for (size_t edge = 0; edge < edge_count; edge++) {
    uint16_t first_index = edges[edge * 2u];
    uint16_t second_index = edges[edge * 2u + 1u];
    if (first_index >= vertex_count || second_index >= vertex_count) {
      return false;
    }
    if (fixed_supported) {
      game_3d_render_fixed_line(&game_3d_indexed_vertices[first_index],
                                &game_3d_indexed_vertices[second_index],
                                color, depth_test);
    } else {
      game_3d_render_float_line(
        &game_3d_wireframe_float_vertices[first_index],
        &game_3d_wireframe_float_vertices[second_index], color, depth_test);
    }
  }
  return true;
}

/* Only a Model instance may reuse this prepared workspace across its surface
 * and edges. Public array calls still start independent projection epochs. */
bool
game_3d_draw_model_geometry(const float *vertices, size_t vertex_count,
                            const uint16_t *indices, size_t triangle_count,
                            const uint16_t *colors, const uint16_t *edges,
                            size_t edge_count, uint16_t color, bool depth_test)
{
#if GAME_3D_MODEL_SHARED
  if (triangle_count > 0 && edge_count > 0) {
    bool fixed_ready;
    if (!game_3d_draw_indexed_mesh_internal(vertices, vertex_count, indices,
                                            triangle_count, colors, &fixed_ready)) {
      return false;
    }
    if (fixed_ready) {
      if (edges == NULL) return false;
      for (size_t edge = 0; edge < edge_count; edge++) {
        uint16_t first = edges[edge * 2u], second = edges[edge * 2u + 1u];
        if (first >= vertex_count || second >= vertex_count) return false;
        game_3d_render_fixed_line(&game_3d_indexed_vertices[first],
                                   &game_3d_indexed_vertices[second], color, depth_test);
      }
      return true;
    }
    /* Keep the existing per-triangle float fallback and independent wire
     * path, including mixed fixed-point ranges. No numeric rules change. */
    return game_3d_draw_wireframe(vertices, vertex_count, edges, edge_count,
                                   color, depth_test);
  }
#endif
  return game_3d_draw_indexed_mesh(vertices, vertex_count, indices,
                                   triangle_count, colors) &&
    (edge_count == 0 || game_3d_draw_wireframe(vertices, vertex_count, edges,
                                              edge_count, color, depth_test));
}

void
game_3d_init(void *(*media_alloc)(size_t, size_t))
{
#if GAME_TFT_CORE1 || GAME_DVI
  game_3d_depth_buffer = (uint16_t *)media_alloc(GAME_3D_DEPTH_BUFFER_BYTES,
                                                 4u);
#if GAME_TFT_CORE1 && GAME_3D_DEPTH_SRAM
  game_3d_depth_psram = game_3d_depth_buffer;
  printf("3D: low depth SRAM reserved bytes=%u\n",
         (unsigned)sizeof(game_3d_depth_low_storage));
#endif
  if (game_3d_depth_buffer == NULL) {
    printf("3D: depth buffer allocation failed; capability disabled\n");
  } else {
    printf("3D: depth buffer ready PSRAM bytes=%u\n",
           (unsigned)GAME_3D_DEPTH_BUFFER_BYTES);
  }
#else
  game_3d_depth_buffer = game_3d_depth_storage;
  printf("3D: depth buffer ready SRAM bytes=%u\n",
         (unsigned)GAME_3D_DEPTH_BUFFER_BYTES);
#endif
  game_3d_select_depth_buffer();
  game_3d_indexed_vertices = (struct game_3d_fixed_vertex *)media_alloc(
    sizeof(*game_3d_indexed_vertices) * GAME_3D_INDEXED_MAX_VERTICES, 8u);
  if (game_3d_indexed_vertices == NULL) {
    printf("3D: indexed mesh scratch allocation failed\n");
  }
  printf("3D: optimizations clip=%d projection_cache=%d depth_sram=%d model_shared=%d triangle=%d\n",
         GAME_3D_LINE_CLIP, GAME_3D_PROJECTION_CACHE,
         GAME_TFT_CORE1 && GAME_3D_DEPTH_SRAM, GAME_3D_MODEL_SHARED,
         GAME_3D_TRIANGLE_MODE);
#if GAME_3D_PROJECTION_CACHE
  game_3d_projections = media_alloc(sizeof(*game_3d_projections) *
                                    GAME_3D_INDEXED_MAX_VERTICES, 8u);
  if (game_3d_projections != NULL) {
    memset(game_3d_projections, 0, sizeof(*game_3d_projections) *
                                    GAME_3D_INDEXED_MAX_VERTICES);
    printf("3D: projection scratch ready PSRAM bytes=%u\n",
           (unsigned)(sizeof(*game_3d_projections) * GAME_3D_INDEXED_MAX_VERTICES));
  } else {
    printf("3D: projection scratch unavailable; using uncached path\n");
  }
#endif
}

void
game_3d_end_frame(void)
{
  game_3d_frame_active = false;
}
