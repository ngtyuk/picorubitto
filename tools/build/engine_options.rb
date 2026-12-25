# frozen_string_literal: true

require 'optparse'
require_relative 'vm_profile'

module PicoRubyGaming
  module EngineOptions
    DEFAULT_PICO_BOARD = 'pimoroni_pico_plus2_rp2350'
    PIZERO_BOARD = 'waveshare_rp2350_pizero'
    SUPPORTED_PICO_BOARDS = [
      DEFAULT_PICO_BOARD,
      'weact_studio_rp2350b_core',
      PIZERO_BOARD
    ].freeze
    module_function

    def parse(argv, root:, picoruby_root:, arm_toolchain:)
      options = {
        picoruby_root: ENV.fetch('PICORUBY_ROOT', picoruby_root),
        board: DEFAULT_PICO_BOARD,
        build_root: File.join(root, 'build'),
        firmware_dir: nil,
        arm_toolchain: arm_toolchain,
        build_type: 'Release',
        vm_opt: nil,
        method_cache: nil,
        vm_state: 'psram',
        clock_profile: 'stock',
        clock_diagnostics: false,
        display_output: 'tft',
        audio_output: 'pwm',
        audio_max_gain: 100,
        i2s_bclk: 26,
        i2s_data: nil,
        volume_knob: false,
        battery_warning: false,
        firmware: true,
        wasm: true,
        emulator: true,
        profiling: false,
        tft_clock_mhz: nil,
        tft_stripe_rows: nil,
        dirty_merge_extra_pixels: nil
      }

      parser = OptionParser.new do |opts|
        opts.banner = 'Usage: workflow.rb engine [options]'
        opts.on('--picoruby-root PATH', 'PicoRuby checkout') { |value| options[:picoruby_root] = value }
        opts.on('--board BOARD', SUPPORTED_PICO_BOARDS,
                "RP2350 board (#{SUPPORTED_PICO_BOARDS.join(', ')})") do |value|
          options[:board] = value
        end
        opts.on('--build-root PATH', 'generated build root') { |value| options[:build_root] = value }
        opts.on('--firmware-dir PATH', 'CMake firmware build directory') { |value| options[:firmware_dir] = value }
        opts.on('--arm-toolchain PATH', 'arm-none-eabi/bin directory') { |value| options[:arm_toolchain] = value }
        opts.on('--debug', 'build a Debug firmware') { options[:build_type] = 'Debug' }
        opts.on('--vm-opt PROFILE', VMProfile::NAMES,
                'RP2350 mruby core: speed (-O2, release default) or size (-Os)') { |value| options[:vm_opt] = value }
        opts.on('--method-cache ENTRIES', Integer, 'RP2350 method cache: 256 (release default), 0 disables; 64, 128, 512, 1024') do |value|
          options[:method_cache] = value
        end
        opts.on('--vm-state REGION', %w[psram sram], 'RP2350 VM state: psram (default) or sram (comparison)') do |value|
          options[:vm_state] = value
        end
        opts.on('--audio-output OUTPUT', %w[pwm i2s], 'audio transport (default: pwm)') { |value| options[:audio_output] = value }
        opts.on('--audio-max-gain PERCENT', Integer, 'output gain ceiling: 0..100 (default: 100)') { |value| options[:audio_max_gain] = value }
        opts.on('--i2s-bclk GPIO', Integer, 'I2S BCLK pin, WS is GPIO+1 (default: 26)') { |value| options[:i2s_bclk] = value }
        opts.on('--battery-warning', 'WeAct GP40 battery monitor and GP24 status LED') { options[:battery_warning] = true }
        opts.on('--volume-knob', 'ADC2/GP42 master volume (Pico Plus header GP28)') { options[:volume_knob] = true }
        opts.on('--i2s-data GPIO', Integer, 'I2S data pin (default: 28; PiZero or with volume knob: 17)') { |value| options[:i2s_data] = value }
        opts.on('--profiling', 'build firmware with USB serial frame profiling') { options[:profiling] = true }
        opts.on('--clock-profile PROFILE', %w[stock pizero-300 weact-150 weact-200 weact-250 weact-300],
                'stock (TFT 150 MHz, DVI/mirror 252 MHz), pizero-300 or weact-{150,200,250,300}') do |value|
          options[:clock_profile] = value
        end
        opts.on('--clock-diagnostics', 'check the full scratch PSRAM before boot (PiZero or a WeAct clock profile)') do
          options[:clock_diagnostics] = true
        end
        opts.on('--display-output OUTPUT', %w[tft dvi mirror], 'tft (default), dvi or mirror (TFT + DVI, PiZero)') do |value|
          options[:display_output] = value
        end
        opts.on('--tft-clock MHZ', Integer, 'set TFT SPI clock in MHz') { |value| options[:tft_clock_mhz] = value }
        opts.on('--tft-stripe-rows ROWS', Integer, 'set the SRAM TFT transfer stripe height') do |value|
          options[:tft_stripe_rows] = value
        end
        opts.on('--dirty-merge-extra PIXELS', Integer,
                'set the extra pixel budget for dirty-rectangle merging') do |value|
          options[:dirty_merge_extra_pixels] = value
        end
        opts.on('--firmware-only', 'skip WASM and emulator runtime') do
          options[:wasm] = false
          options[:emulator] = false
        end
        opts.on('--wasm-only', 'skip RP2350 firmware') { options[:firmware] = false }
        opts.on('--no-emulator-runtime', 'do not copy WASM files into emulator/picoruby') do
          options[:emulator] = false
        end
        opts.on('-h', '--help', 'show this help') do
          puts opts
          exit
        end
      end
      parser.parse!(argv)
      vm_debug = options[:build_type] == 'Debug' || !!(ENV['PICORUBY_DEBUG'] || ENV['PICORB_DEBUG'])
      options[:vm_opt] ||= VMProfile.default_for(firmware: options[:firmware], debug: vm_debug)
      options[:method_cache] ||= VMProfile.method_cache_default_for(
        firmware: options[:firmware], debug: vm_debug)
      i2s_pin_variant = validate_board!(options)
      VMProfile.validate(options[:vm_opt], debug: vm_debug)
      options[:method_cache] = VMProfile.method_cache_size(options[:method_cache])
      raise ArgumentError, '--vm-opt speed requires an RP2350 firmware build' if options[:vm_opt] == 'speed' && !options[:firmware]
      raise ArgumentError, '--method-cache requires an RP2350 firmware build' if options[:method_cache].positive? && !options[:firmware]
      raise ArgumentError, '--vm-state sram requires an RP2350 firmware build' if options[:vm_state] == 'sram' && !options[:firmware]

      if options[:tft_clock_mhz] && !options[:tft_clock_mhz].between?(1, 100)
        raise ArgumentError, 'TFT clock must be between 1 and 100 MHz'
      end
      if options[:tft_stripe_rows] && options[:tft_stripe_rows] < 1
        raise ArgumentError, 'TFT stripe rows must be positive'
      end
      if options[:dirty_merge_extra_pixels] && options[:dirty_merge_extra_pixels] < 0
        raise ArgumentError, 'dirty merge extra pixels must be non-negative'
      end
      options[:firmware_dir] = firmware_directory(options, vm_debug, i2s_pin_variant)
      options
    end

    def validate_board!(options)
      pizero = options[:board] == PIZERO_BOARD
      if options[:clock_profile] != 'stock'
        if options[:clock_profile] == 'pizero-300'
          raise ArgumentError, '--clock-profile pizero-300 requires PiZero' unless pizero
        elsif options[:board] != 'weact_studio_rp2350b_core'
          raise ArgumentError, '--clock-profile requires WeAct RP2350B Core'
        end
        raise ArgumentError, '--clock-profile requires an RP2350 firmware build' unless options[:firmware]
      end
      dvi = options[:display_output] != 'tft'
      if dvi && !(pizero && options[:firmware])
        raise ArgumentError, "--display-output #{options[:display_output]} requires a PiZero firmware build"
      end
      if options[:clock_diagnostics]
        raise ArgumentError, '--clock-diagnostics requires an RP2350 firmware build' unless options[:firmware]
        if options[:clock_profile] == 'stock' && !pizero
          raise ArgumentError, '--clock-diagnostics requires PiZero or a WeAct --clock-profile'
        end
      end
      raise ArgumentError, '--audio-max-gain must be an integer from 0 to 100' unless (0..100).cover?(options[:audio_max_gain])
      raise ArgumentError, '--battery-warning requires WeAct RP2350B Core' if options[:battery_warning] && options[:board] != 'weact_studio_rp2350b_core'
      raise ArgumentError, '--volume-knob is unavailable on PiZero: GP42 is wired to the microSD slot' if pizero && options[:volume_knob]
      default_i2s_data = pizero || options[:volume_knob] ? 17 : 28
      options[:i2s_data] ||= default_i2s_data
      if pizero && options[:audio_output] == 'i2s' &&
         (options[:i2s_bclk] != 26 || options[:i2s_data] != 17)
        raise ArgumentError, 'PiZero I2S requires BCLK=26, WS=27, DATA=17; GP28 is wired to PIO-USB'
      end
      i2s_pin_variant = if options[:audio_output] == 'i2s' &&
                          (options[:i2s_bclk] != 26 || options[:i2s_data] != default_i2s_data)
                          "bclk#{options[:i2s_bclk]}-data#{options[:i2s_data]}"
                        end
      if options[:audio_output] == 'i2s' &&
         (![26, 27].include?(options[:i2s_bclk]) ||
          ![17, 26, 27, 28].include?(options[:i2s_data]) ||
          [options[:i2s_bclk], options[:i2s_bclk] + 1].include?(options[:i2s_data]))
        raise ArgumentError, 'I2S uses free GPIOs 17 or 26..28; BCLK/WS must be adjacent and DATA distinct'
      end
      dial_data_pins = options[:board] == 'weact_studio_rp2350b_core' ? [17, 28] : [17]
      if options[:volume_knob] && options[:audio_output] == 'i2s' &&
         (options[:i2s_bclk] != 26 || !dial_data_pins.include?(options[:i2s_data]))
        raise ArgumentError, 'I2S with volume knob requires BCLK=26, WS=27, DATA=17 (WeAct also allows DATA=28)'
      end
      i2s_pin_variant
    end

    def firmware_directory(options, vm_debug, i2s_pin_variant)
      return File.expand_path(options[:firmware_dir]) if options[:firmware_dir]

      firmware_suffix = options[:board] == DEFAULT_PICO_BOARD ? '' : "-#{options[:board].tr('_', '-')}"
      firmware_suffix += VMProfile.firmware_suffix(options[:vm_opt],
        default: VMProfile.default_for(debug: vm_debug))
      firmware_suffix += VMProfile.method_cache_suffix(options[:method_cache],
        default: VMProfile.method_cache_default_for(debug: vm_debug))
      firmware_suffix += '-vm-state-sram' if options[:vm_state] == 'sram'
      firmware_suffix += "-#{options[:clock_profile]}" unless options[:clock_profile] == 'stock'
      firmware_suffix += "-#{options[:display_output]}" unless options[:display_output] == 'tft'
      firmware_suffix += '-clock-check' if options[:clock_diagnostics]
      firmware_suffix += '-audio-i2s' if options[:audio_output] == 'i2s'
      firmware_suffix += '-battery-warning' if options[:battery_warning]
      firmware_suffix += '-volume-knob' if options[:volume_knob]
      firmware_suffix += "-audio-gain#{options[:audio_max_gain]}" unless options[:audio_max_gain] == 100
      firmware_suffix += "-#{i2s_pin_variant}" if i2s_pin_variant
      File.join(File.expand_path(options[:build_root]), "firmware-release#{firmware_suffix}")
    end
  end
end
