#include "game_usb_input.h"
#include "game_platform.h"

#if GAME_USB_GAMEPAD

#include <stdio.h>
#include <string.h>

#include <hardware/clocks.h>
#include <hardware/dma.h>
#include <hardware/irq.h>
#include <hardware/timer.h>
#include <pico/time.h>

#include "pio_usb.h"
#include "tusb.h"

#ifndef GAME_USB_PINOUT_DMDP
#define GAME_USB_PINOUT_DMDP 0
#endif

#define USB_HOST_RHPORT 1u
#define USB_PIO_INSTANCE_NUM 2u

#define NINTENDO_VID 0x057Eu
#define SWITCH_PRO_PID 0x2009u

/* Switch Pro left-stick neutral calibration and deadzone (12-bit 0..4095). */
#define SWITCH_PRO_STICK_DEFAULT_CENTER 2048
#define SWITCH_PRO_STICK_CENTER_MIN 1200
#define SWITCH_PRO_STICK_CENTER_MAX 2900
#define SWITCH_PRO_STICK_DEADZONE 650

#define SWITCH_PRO_STEP_INTERVAL_US 25000u
#define SWITCH_PRO_RETRY_TIMEOUT_US 1000000u
#define SWITCH_PRO_MAX_RETRIES 3u

/* Standard Switch Pro subcommand output header: report 0x01 + counter + 8-byte neutral rumble. */
static const uint8_t switch_pro_neutral_rumble[8] = {
  0x00, 0x01, 0x40, 0x40, 0x00, 0x01, 0x40, 0x40
};

enum switch_pro_step {
  SWITCH_PRO_IDLE = 0,
  SWITCH_PRO_SEND_HANDSHAKE,
  SWITCH_PRO_SEND_DISABLE_TIMEOUT,
  SWITCH_PRO_SEND_FULL_REPORT_MODE,
  SWITCH_PRO_SEND_PLAYER_LED,
  SWITCH_PRO_ACTIVE,
};

struct switch_pro_device {
  bool mounted;
  uint8_t dev_addr;
  uint8_t instance;
  enum switch_pro_step step;
  uint8_t packet_counter;
  uint8_t retry_count;
  bool full_report_seen;
  bool stick_calibrated;
  int16_t center_lx;
  int16_t center_ly;
  uint32_t last_step_us;
};

static bool usb_host_ready;
static alarm_pool_t *usb_alarm_pool;
static volatile uint32_t usb_button_state;
static struct switch_pro_device procon;
static uint32_t last_usb_poll_us;

static void
switch_pro_reset(void)
{
  memset(&procon, 0, sizeof(procon));
  procon.center_lx = SWITCH_PRO_STICK_DEFAULT_CENTER;
  procon.center_ly = SWITCH_PRO_STICK_DEFAULT_CENTER;
  usb_button_state = 0;
}

static bool
switch_pro_send_subcommand(uint8_t subcmd, uint8_t arg)
{
  uint8_t payload[12];
  payload[0] = 0x01u;
  payload[1] = (uint8_t)(procon.packet_counter++ & 0x0Fu);
  memcpy(&payload[2], switch_pro_neutral_rumble, sizeof(switch_pro_neutral_rumble));
  payload[10] = subcmd;
  payload[11] = arg;
  return tuh_hid_send_report(procon.dev_addr, procon.instance, 0, payload, sizeof(payload));
}

static void
switch_pro_service(void)
{
  if (!procon.mounted) return;

  uint32_t now = time_us_32();
  if (procon.step == SWITCH_PRO_ACTIVE) {
    if (!procon.full_report_seen &&
        procon.retry_count < SWITCH_PRO_MAX_RETRIES &&
        (uint32_t)(now - procon.last_step_us) >= SWITCH_PRO_RETRY_TIMEOUT_US) {
      procon.retry_count++;
      procon.step = SWITCH_PRO_SEND_HANDSHAKE;
      procon.last_step_us = now;
      printf("USB: Switch Pro init retry %u\n", (unsigned)procon.retry_count);
    }
    return;
  }

  if ((uint32_t)(now - procon.last_step_us) < SWITCH_PRO_STEP_INTERVAL_US) return;
  if (!tuh_hid_send_ready(procon.dev_addr, procon.instance)) return;

  bool sent = false;
  switch (procon.step) {
  case SWITCH_PRO_SEND_HANDSHAKE: {
    static const uint8_t cmd[2] = { 0x80u, 0x02u };
    sent = tuh_hid_send_report(procon.dev_addr, procon.instance, 0, cmd, sizeof(cmd));
    if (sent) procon.step = SWITCH_PRO_SEND_DISABLE_TIMEOUT;
    break;
  }
  case SWITCH_PRO_SEND_DISABLE_TIMEOUT: {
    static const uint8_t cmd[2] = { 0x80u, 0x04u };
    sent = tuh_hid_send_report(procon.dev_addr, procon.instance, 0, cmd, sizeof(cmd));
    if (sent) procon.step = SWITCH_PRO_SEND_FULL_REPORT_MODE;
    break;
  }
  case SWITCH_PRO_SEND_FULL_REPORT_MODE:
    sent = switch_pro_send_subcommand(0x03u, 0x30u);
    if (sent) procon.step = SWITCH_PRO_SEND_PLAYER_LED;
    break;
  case SWITCH_PRO_SEND_PLAYER_LED:
    sent = switch_pro_send_subcommand(0x30u, 0x01u);
    if (sent) {
      procon.step = SWITCH_PRO_ACTIVE;
      printf("USB: Switch Pro handshake sent\n");
    }
    break;
  default:
    break;
  }

  if (sent) procon.last_step_us = now;
}

static uint32_t
parse_switch_pro_full_report(const uint8_t *report, uint16_t len)
{
  if (len < 9u) return 0u;

  /* Nintendo Switch standard full input report (0x30 / 0x21):
   * byte 3: bit0=Y bit1=X bit2=B bit3=A bit4=SR bit5=SL bit6=R bit7=ZR
   * byte 4: bit0=Minus bit1=Plus bit2=RS bit3=LS bit4=Home bit5=Capture
   * byte 5: bit0=Down bit1=Up bit2=Right bit3=Left bit4=SR bit5=SL bit6=L bit7=ZL
   * byte 6..8: 12-bit left stick X and Y (Y increases upward). */
  uint8_t right = report[3];
  uint8_t shared = report[4];
  uint8_t left = report[5];
  uint32_t buttons = 0u;

  if (left & 0x02u) buttons |= GAME_BUTTON_UP;
  if (left & 0x01u) buttons |= GAME_BUTTON_DOWN;
  if (left & 0x08u) buttons |= GAME_BUTTON_LEFT;
  if (left & 0x04u) buttons |= GAME_BUTTON_RIGHT;

  /* Map printed labels directly: A -> A, B -> B. */
  if (right & 0x08u) buttons |= GAME_BUTTON_A;
  if (right & 0x04u) buttons |= GAME_BUTTON_B;

  if (left & 0xC0u) buttons |= GAME_BUTTON_L;
  if (right & 0xC0u) buttons |= GAME_BUTTON_R;
  if (shared & 0x02u) buttons |= GAME_BUTTON_START;
  if (shared & 0x01u) buttons |= GAME_BUTTON_SELECT;

  int16_t lx = (int16_t)((uint16_t)report[6] | ((uint16_t)(report[7] & 0x0Fu) << 8));
  int16_t ly = (int16_t)(((uint16_t)report[7] >> 4) | ((uint16_t)report[8] << 4));
  if (!procon.stick_calibrated) {
    if (lx >= SWITCH_PRO_STICK_CENTER_MIN && lx <= SWITCH_PRO_STICK_CENTER_MAX) {
      procon.center_lx = lx;
    }
    if (ly >= SWITCH_PRO_STICK_CENTER_MIN && ly <= SWITCH_PRO_STICK_CENTER_MAX) {
      procon.center_ly = ly;
    }
    procon.stick_calibrated = true;
  }

  /* D-Pad takes precedence over the analog stick when pressed. */
  const uint32_t dpad_mask =
    GAME_BUTTON_UP | GAME_BUTTON_DOWN | GAME_BUTTON_LEFT | GAME_BUTTON_RIGHT;
  if ((buttons & dpad_mask) == 0u) {
    int dx = (int)lx - (int)procon.center_lx;
    int dy = (int)ly - (int)procon.center_ly;
    if (dx > SWITCH_PRO_STICK_DEADZONE) buttons |= GAME_BUTTON_RIGHT;
    else if (dx < -SWITCH_PRO_STICK_DEADZONE) buttons |= GAME_BUTTON_LEFT;
    if (dy > SWITCH_PRO_STICK_DEADZONE) buttons |= GAME_BUTTON_UP;
    else if (dy < -SWITCH_PRO_STICK_DEADZONE) buttons |= GAME_BUTTON_DOWN;
  }

  return buttons;
}

void
game_usb_input_pre_stdio_init(void)
{
  /* Initialize native USB device (RHPORT 0) before stdio_init_all() so
   * PIO-USB host (RHPORT 1) can be configured later after clock/PIO setup.
   * Keep USBCTRL_IRQ at the same priority as the PIO-USB SOF alarm (0x40)
   * so neither preempts the other while both stay above I2S/timers (0x80). */
  const tusb_rhport_init_t dev_init = {
    .role = TUSB_ROLE_DEVICE,
    .speed = TUSB_SPEED_FULL,
  };
  irq_set_priority(USBCTRL_IRQ, 0x40u);
  tusb_rhport_init(0, &dev_init);
}

void
game_usb_input_post_stdio_init(void)
{
  /* Lower the stdio_usb CDC worker IRQ below I2S/timers and kick it once
   * in case the host sent a bus reset before stdio_usb_init() hooked USBCTRL_IRQ. */
  irq_set_priority(PICO_STDIO_USB_LOW_PRIORITY_IRQ, 0xC0u);
  irq_set_pending(PICO_STDIO_USB_LOW_PRIORITY_IRQ);
}

bool
game_usb_input_init(void)
{
  uint32_t sys_hz = clock_get_hz(clk_sys);
  if (sys_hz < 96000000u || (sys_hz % 12000000u) != 0u) {
    printf("USB: PIO-USB skipped; sys_clk=%lu Hz is not a 12 MHz multiple (>=96 MHz)\n",
           (unsigned long)sys_hz);
    return false;
  }

  /* pio_usb_bus_init() claims tx_ch internally via dma_claim_mask(). Find an
   * unused channel and release it immediately before handing the index over. */
  int tx_ch = dma_claim_unused_channel(false);
  if (tx_ch < 0) {
    printf("USB: no unused DMA channel for PIO-USB TX\n");
    return false;
  }
  dma_channel_unclaim((uint)tx_ch);

  /* Give the 1 ms USB SOF timer its own hardware alarm at higher priority than
   * I2S DMA_IRQ_0 (0x80) and the default alarm pool, since Core 1 runs DVI. */
  usb_alarm_pool = alarm_pool_create_with_unused_hardware_alarm(4);
  if (usb_alarm_pool == NULL) {
    printf("USB: no unused hardware alarm for PIO-USB SOF\n");
    return false;
  }
  uint alarm_num = alarm_pool_hardware_alarm_num(usb_alarm_pool);
  uint alarm_irq = hardware_alarm_get_irq_num(alarm_num);
  irq_set_priority(alarm_irq, 0x40u);

  pio_usb_configuration_t pio_cfg = PIO_USB_DEFAULT_CONFIG;
  pio_cfg.pio_tx_num = USB_PIO_INSTANCE_NUM;
  pio_cfg.pio_rx_num = USB_PIO_INSTANCE_NUM;
  pio_cfg.sm_tx = 0;
  pio_cfg.sm_rx = 1;
  pio_cfg.sm_eop = 2;
  pio_cfg.tx_ch = (uint8_t)tx_ch;
  pio_cfg.alarm_pool = usb_alarm_pool;
#if GAME_USB_PINOUT_DMDP
  pio_cfg.pin_dp = 29;
  pio_cfg.pinout = PIO_USB_PINOUT_DMDP;
  uint pin_dm = 28;
#else
  pio_cfg.pin_dp = 28;
  pio_cfg.pinout = PIO_USB_PINOUT_DPDM;
  uint pin_dm = 29;
#endif

  switch_pro_reset();
  if (!tuh_configure(USB_HOST_RHPORT, TUH_CFGID_RPI_PIO_USB_CONFIGURATION, &pio_cfg)) {
    printf("USB: tuh_configure(PIO-USB) failed\n");
    return false;
  }
  const tusb_rhport_init_t host_init = {
    .role = TUSB_ROLE_HOST,
    .speed = TUSB_SPEED_FULL,
  };
  if (!tusb_rhport_init(USB_HOST_RHPORT, &host_init)) {
    printf("USB: tusb_rhport_init(%u) failed\n", (unsigned)USB_HOST_RHPORT);
    return false;
  }

  usb_host_ready = true;
  last_usb_poll_us = time_us_32();
  printf("USB: PIO-USB host ready PIO%u SM0..2 DMA=%d DP=GP%u DM=GP%u alarm=%u irq=%u sys_hz=%lu\n",
         (unsigned)USB_PIO_INSTANCE_NUM, tx_ch, (unsigned)pio_cfg.pin_dp,
         pin_dm, alarm_num, alarm_irq, (unsigned long)sys_hz);
  return true;
}

static void
usb_input_poll_internal(void)
{
  if (!usb_host_ready) return;
  last_usb_poll_us = time_us_32();
  tuh_task();
  switch_pro_service();
}

void
game_usb_input_poll(void)
{
  /* PIO-USB advances on 1 ms SOF frames. Throttling tight-loop polling avoids
   * hammering TinyUSB's interrupt-disabling osal_queue critical section. */
  if (!usb_host_ready) return;
  if ((uint32_t)(time_us_32() - last_usb_poll_us) < 1000u) return;
  usb_input_poll_internal();
}

void
game_usb_input_poll_now(void)
{
  usb_input_poll_internal();
}

uint32_t
game_usb_input_state(void)
{
  return usb_button_state;
}

/* TinyUSB host callbacks */

void
tuh_mount_cb(uint8_t daddr)
{
  uint16_t vid = 0;
  uint16_t pid = 0;
  tuh_vid_pid_get(daddr, &vid, &pid);
  printf("USB: device mounted addr=%u vid=%04x pid=%04x\n",
         (unsigned)daddr, (unsigned)vid, (unsigned)pid);
}

void
tuh_umount_cb(uint8_t daddr)
{
  printf("USB: device unmounted addr=%u\n", (unsigned)daddr);
  if (procon.mounted && procon.dev_addr == daddr) {
    switch_pro_reset();
  }
}

void
tuh_hid_mount_cb(uint8_t dev_addr, uint8_t instance,
                 uint8_t const *desc_report, uint16_t desc_len)
{
  (void)desc_report;
  uint16_t vid = 0;
  uint16_t pid = 0;
  tuh_vid_pid_get(dev_addr, &vid, &pid);
  uint8_t protocol = tuh_hid_interface_protocol(dev_addr, instance);
  printf("USB: HID mounted addr=%u inst=%u vid=%04x pid=%04x proto=%u desc=%u\n",
         (unsigned)dev_addr, (unsigned)instance, (unsigned)vid, (unsigned)pid,
         (unsigned)protocol, (unsigned)desc_len);

  if (vid == NINTENDO_VID && pid == SWITCH_PRO_PID) {
    switch_pro_reset();
    procon.mounted = true;
    procon.dev_addr = dev_addr;
    procon.instance = instance;
    procon.step = SWITCH_PRO_SEND_HANDSHAKE;
    procon.last_step_us = time_us_32();
    printf("USB: Nintendo Switch Pro Controller detected\n");
  }

  if (!tuh_hid_receive_report(dev_addr, instance)) {
    printf("USB: HID receive_report failed addr=%u inst=%u\n",
           (unsigned)dev_addr, (unsigned)instance);
  }
}

void
tuh_hid_umount_cb(uint8_t dev_addr, uint8_t instance)
{
  printf("USB: HID unmounted addr=%u inst=%u\n",
         (unsigned)dev_addr, (unsigned)instance);
  if (procon.mounted && procon.dev_addr == dev_addr && procon.instance == instance) {
    switch_pro_reset();
  }
}

void
tuh_hid_report_received_cb(uint8_t dev_addr, uint8_t instance,
                           uint8_t const *report, uint16_t len)
{
  if (procon.mounted && procon.dev_addr == dev_addr && procon.instance == instance &&
      report != NULL && len > 0u) {
    uint8_t report_id = report[0];
    if (report_id == 0x30u || report_id == 0x21u) {
      if (!procon.full_report_seen && report_id == 0x30u) {
        procon.full_report_seen = true;
        printf("USB: Switch Pro input active (report 0x30, len=%u)\n", (unsigned)len);
      }
      usb_button_state = parse_switch_pro_full_report(report, len);
    } else if (report_id == 0x81u && len >= 2u) {
      printf("USB: Switch Pro ack subcmd=0x%02x\n", (unsigned)report[1]);
    }
  }

  tuh_hid_receive_report(dev_addr, instance);
}

#endif
