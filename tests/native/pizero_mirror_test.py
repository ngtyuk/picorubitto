"""Test production DVI snapshot and TFT DMA handoff without an RP2350."""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
platform = (root / 'src/game_platform.c').read_text()
dvi = (root / 'src/game_dvi.c').read_text()


def function(source, signature):
    start = source.index(signature)
    return source[start:source.index('\n}', start) + 2] + '\n'


stub = r'''
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <string.h>
#include "game_platform.h"
#include "game_dvi.h"

typedef unsigned uint;
static uint32_t scanout[2][GAME_DISPLAY_HEIGHT][GAME_DISPLAY_WIDTH / 2];
enum { SCANLINE_WORDS = GAME_DISPLAY_WIDTH / 2, DMA_SIZE_16 = 16,
       SPI_CPOL_0, SPI_CPHA_0, SPI_MSB_FIRST, SPI_SSPICR_RORIC_BITS, TFT_SPI, TFT_DC_PIN };
static uint32_t back=1, pending;
static bool ready=true;
bool game_dvi_wait_for_frame(void) { pending=0; return ready; }
static struct {uint16_t x0, y0, x1, y1;} dirty_rects[2];
static size_t dirty_rect_count;
static bool tft_mirror_busy, selected, data;
static int bits=8, first, last, transfers, waits;
static const int tft_dma_channel=6;
static struct {uint32_t dr, icr;} spi;
static const uint8_t *inflight;
static uint32_t count;
typedef unsigned dma_channel_config;
#define spi_get_hw(bus) (&spi)
#define spi_is_readable(bus) false
#define gpio_put(pin,value) (data=(value))
#define dma_channel_get_default_config(ch) 0
#define channel_config_set_transfer_data_size(cfg,size) (*(cfg)=(size))
#define channel_config_set_dreq(cfg,dreq) assert((dreq)==TFT_SPI)
#define spi_get_dreq(bus,tx) (bus)
static void tft_set_window(int x0,int y0,int x1,int y1) {
  assert(!inflight && !selected && bits==8 && x0==0 && x1==319);
  first=y0; last=y1;
}
static void tft_select(void) { selected=true; }
static void tft_deselect(void) { assert(!inflight); selected=false; }
static void tft_wait_for_idle(void) { assert(!inflight && selected); }
static void spi_write_blocking(int bus,const uint8_t *cmd,int n) {
  assert(bus==TFT_SPI && selected && !data && bits==8 && n==1 && *cmd==0x2c);
}
static void spi_set_format(int bus,int width,int polarity,int phase,int order) {
  assert(bus==TFT_SPI && polarity==SPI_CPOL_0 && phase==SPI_CPHA_0 && order==SPI_MSB_FIRST);
  bits=width;
}
static void dma_channel_configure(int ch,unsigned *cfg,void *dst,const void *src,uint32_t n,bool go) {
  assert(ch==6 && selected && data && !inflight && bits==16 && *cfg==16 && go);
  assert(dst==&spi.dr && n==(uint32_t)(last-first+1)*320);
  inflight=src; count=n; transfers++;
}
static void dma_channel_wait_for_finish_blocking(int ch) {
  assert(ch==6 && inflight && selected);
  inflight=NULL; waits++;
}
'''
main = r'''
static uint8_t source[GAME_FRAMEBUFFER_BYTES];
int main(void) {
  for (size_t i=0; i<sizeof source; i++) source[i]=(i*37+i/7)&255;
  dirty_rect_count=1; dirty_rects[0].y1=239;
  const void *a=game_dvi_present(source);
  tft_mirror_submit(a);
  assert(pending && inflight==a && count==76800 && transfers==1);
  for (size_t i=0; i<count; i++) {
    uint16_t native;
    memcpy(&native,inflight+2*i,2);
    assert(native==(source[i*2]<<8 | source[i*2+1]));
  }
  memset(source,0xff,sizeof source);
  const void *b=game_dvi_present(source);
  assert(b!=a && inflight==a && inflight[0]==37 && inflight[1]==0);
  dirty_rect_count=2; dirty_rects[0].y0=230; dirty_rects[1].y0=7; dirty_rects[1].y1=15;
  tft_mirror_submit(b);
  assert(waits==1 && first==7 && last==239 && inflight==(const uint8_t*)b+7*640);
  dirty_rect_count=0;
  assert(game_dvi_present(source)==a);
  tft_mirror_submit(a);
  assert(!inflight && !selected && !tft_mirror_busy && bits==8 && transfers==2 && waits==2);
  ready=false;
  assert(game_dvi_present(source)==NULL);
}
'''
with tempfile.TemporaryDirectory() as tmp:
    program = (stub + function(dvi, 'const void *game_dvi_present(')
               + function(platform, 'static void\ntft_mirror_submit(') + main)
    exe = Path(tmp) / 'mirror'
    subprocess.run(['cc', '-std=c11', '-Wall', '-Wextra', '-Werror', '-fsanitize=address,undefined',
                    '-I' + str(root / 'include'), '-x', 'c', '-', '-o', str(exe)],
                   input=program, text=True, check=True)
    subprocess.run([str(exe)], check=True)
print('PiZero mirror: all RGB565 pixels, snapshot lifetime, band and clean frame PASS')
