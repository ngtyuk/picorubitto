"""Exercise the actual SD bring-up code with scripted SPI and FatFs responses."""
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parents[2]
source = (root / 'src/game_platform.c').read_text()
pins = source[source.index('#define SD_SPI'):source.index('#define TFT_SPI')]
start = source.rindex('#ifdef WAVESHARE_RP2350_PIZERO', 0, source.index('sd_probe_idle(void)'))
init = source[start:source.index('static bool\nread_file_resolved', start)]
stub = r'''
#include <assert.h>
#include <stdbool.h>
#include <stdint.h>
#include <stdio.h>
#include <string.h>
enum { spi1, GPIO_OUT, GPIO_FUNC_SPI, STA_NOINIT = 1, FR_OK = 0 };
typedef int DSTATUS, FRESULT;
static int sd_fs, cs, attempts, failures, probes, reads, mounts, speed;
static bool sd_ready, timer_ok, pulls[48];
#define add_repeating_timer_ms(...) timer_ok
#define sleep_ms(ms) ((void)0)
#define gpio_init(pin) assert((pin) == 43)
#define gpio_put(pin, val) do { assert((pin)==43); cs = val; } while (0)
#define gpio_set_dir(pin, dir) assert((pin)==43 && (dir)==GPIO_OUT && cs)
#define gpio_pull_up(pin) (pulls[pin] = true)
#define gpio_get(pin) (pulls[pin])
#define gpio_set_function(pin, fn) assert(cs && (fn)==GPIO_FUNC_SPI)
#define spi_init(bus, hz) (speed = (hz))
#define spi_set_baudrate(bus, hz) (speed = (hz))
#define spi_get_baudrate(bus) speed
static int FAT_set_spi_unit(const char *name, int clk, int rx, int tx, int sel) {
  assert(!strcmp(name, "RP2040_SPI1") && clk==30 && rx==40 && tx==31 && sel==43);
  assert(pulls[31] && pulls[40] && pulls[41] && pulls[42] && pulls[43]);
  return 0;
}
static void spi_write_blocking(int bus, const uint8_t *data, size_t len) {
  const uint8_t expected[] = {0x40,0,0,0,0,0x95};
  assert(bus==spi1 && !cs && speed==100000 && reads==2 && len==6);
  assert(!memcmp(data, expected, len));
  probes++;
}
static void spi_read_blocking(int bus, int tx, uint8_t *data, size_t len) {
  assert(bus==spi1 && tx==255 && len==1 && speed==100000);
  *data = (probes && !cs && failures==1) ? 1 : 255;
  reads++;
}
static int disk_initialize(int drive) {
  assert(timer_ok && drive==2 && cs && speed==(attempts ? 100000 : 400000));
  return attempts++ < failures ? STA_NOINIT : 0;
}
static int f_mount(int *fs, const char *path, int now) {
  assert(fs==&sd_fs && !strcmp(path,"sd:") && now==1 && speed==25000000);
  mounts++;
  return FR_OK;
}
'''
main = r'''
int main(void) {
  assert(!sd_init() && !attempts);
  timer_ok = true;
  for (failures=0; failures<=2; ++failures) {
    sd_ready = false;
    attempts = probes = reads = mounts = cs = 0;
    assert(sd_init() == (failures<2));
    assert(sd_ready == (failures<2) && mounts==(failures<2));
    assert(attempts==(failures ? 2 : 1) && probes==(failures ? 1 : 0));
    assert(reads==(failures==2 ? 13 : failures==1 ? 4 : 0) && cs);
  }
}
'''
with tempfile.TemporaryDirectory() as directory:
    exe = Path(directory) / 'sd'
    subprocess.run(['cc', '-std=c11', '-Wall', '-Wextra', '-Werror', '-x', 'c',
                    '-DWAVESHARE_RP2350_PIZERO', '-', '-o', str(exe)],
                   input=pins + stub + init + main, text=True, check=True)
    subprocess.run([str(exe)], check=True)
print('PiZero SD timer, first try, retry and no response: PASS')
