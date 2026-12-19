require 'minitest/autorun'
require 'open3'
require_relative '../../tools/build/engine_options'

class BuildOptionsTest < Minitest::Test
  ROOT = File.expand_path('../..', __dir__)
  WORKFLOW = File.join(ROOT, 'tools/build/workflow.rb')

  def test_board_defaults_and_pin_override_use_distinct_build_directories
    parse = lambda do |*args|
      PicoRubyGaming::EngineOptions.parse(args, root: ROOT, picoruby_root: ROOT, arm_toolchain: nil)
    end
    mirror = parse.call('--board', 'waveshare_rp2350_pizero', '--display-output', 'mirror', '--audio-output', 'i2s')
    assert_equal 17, mirror[:i2s_data]
    assert_match(/-mirror-audio-i2s\z/, mirror[:firmware_dir])
    standard = parse.call('--audio-output', 'i2s')
    assert_equal 28, standard[:i2s_data]
    custom = parse.call('--audio-output', 'i2s', '--i2s-data', '17')
    assert_equal standard[:firmware_dir] + '-bclk26-data17', custom[:firmware_dir]
  end

  def test_obsolete_experiment_switches_are_rejected
    %w[--tft-dma --tft-pipeline --tft-core1 --baseline --framebuffer-sram
       --dirty-rect --frame-diff --background-layer --optimize-for-speed
       --i2s-single-dma --i2s-wide-math --no-3d-line-clip
       --no-3d-projection-cache --no-3d-depth-sram --no-3d-model-shared
       --3d-triangle].each do |option|
      _, error, status = Open3.capture3('ruby', WORKFLOW, 'engine', option)
      refute status.success?, option
      assert_includes error, 'invalid option', option
    end
  end

  def test_board_audio_and_vm_configuration_remain_available
    output, status = Open3.capture2('ruby', WORKFLOW, 'engine', '--help')
    assert status.success?
    %w[--board --audio-output --audio-max-gain --volume-knob --i2s-bclk
       --i2s-data --vm-opt --method-cache --tft-clock --profiling --clock-profile --clock-diagnostics
       --firmware-only --wasm-only].each do |option|
      assert_includes output, option
    end
  end

  def test_method_cache_rejects_invalid_sizes_and_wasm_only
    [3, -1, 2048].each do |size|
      _, error, status = Open3.capture3('ruby', WORKFLOW, 'engine', '--method-cache', size.to_s)
      refute status.success?
      assert_includes error, 'method cache entries must be'
    end
    _, error, status = Open3.capture3('ruby', WORKFLOW, 'engine', '--wasm-only', '--method-cache', '256')
    refute status.success?
    assert_includes error, '--method-cache requires an RP2350 firmware build'
  end
end
