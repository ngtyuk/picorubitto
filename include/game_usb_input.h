#ifndef PICO_RUBY_GAMING_GAME_USB_INPUT_H
#define PICO_RUBY_GAMING_GAME_USB_INPUT_H

#include <stdbool.h>
#include <stdint.h>

#if GAME_USB_GAMEPAD
void game_usb_input_pre_stdio_init(void);
void game_usb_input_post_stdio_init(void);
bool game_usb_input_init(void);
void game_usb_input_poll(void);
void game_usb_input_poll_now(void);
uint32_t game_usb_input_state(void);
#else
static inline void game_usb_input_pre_stdio_init(void) {}
static inline void game_usb_input_post_stdio_init(void) {}
static inline bool game_usb_input_init(void) { return true; }
static inline void game_usb_input_poll(void) {}
static inline void game_usb_input_poll_now(void) {}
static inline uint32_t game_usb_input_state(void) { return 0u; }
#endif

#endif
