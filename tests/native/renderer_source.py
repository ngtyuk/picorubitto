"""Use the standalone renderer or extract its two parts from legacy baselines."""
from pathlib import Path

RENDERER = Path(__file__).resolve().parents[2] / 'src/game_3d.c'


def renderer_parts(source):
    start = source.index('struct game_3d_camera {')
    draw = source.index('\nbool\ngame_3d_supported(')
    if 'struct game_font {' in source:
        return (source[start:source.index('struct game_font {')],
                source[draw:source.index('\nbool\ngame_display_fill_rect(')])

    # Each comparison variant supplies its own framebuffer and dirty recorder.
    display = """
static uint8_t *game_display_draw_buffer(void) { return tft_ready ? framebuffer : NULL; }
#define game_display_mark_dirty display_dirty_add
"""
    return display + source[start:draw], source[draw:source.index('\nvoid\ngame_3d_init(')]
