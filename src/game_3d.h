#ifndef GAME_3D_H
#define GAME_3D_H

#include "game_platform.h"

/* Internal boundary between the display backend and the software renderer. */
uint8_t *game_display_draw_buffer(void);
void game_display_mark_dirty(int x, int y, int width, int height);
void game_3d_init(void *(*media_alloc)(size_t, size_t));
void game_3d_end_frame(void);

#endif
