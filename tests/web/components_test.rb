# Run against the real Funicular classes in the same PicoRuby checkout as the WASM build.
require 'minitest/autorun'
require 'json'

root = ENV.fetch('PICORUBY_ROOT', File.expand_path('../../deps/picoruby', __dir__))
framework = File.join(root, 'mrbgems/picoruby-funicular/mrblib')
abort 'Set PICORUBY_ROOT to the checkout used to build the browser runtime' unless File.directory?(framework)
ENV['FUNICULAR_ENV'] = 'production'
$LOADED_FEATURES << 'js.rb'
module JS
  class Object; end
end
unless defined?(Task)
  class Task
    def self.current
      Thread.current
    end
  end
end
$LOAD_PATH.unshift(framework)
%w[0_tags version environment_inquirer funicular debug styles vdom differ runtime view_context component].each { |name| require name }
require_relative '../../web/components'
require_relative '../../studio/pixel-editor'
require_relative '../../studio/model3d-editor'
require_relative '../../studio/bgm-editor'
require_relative '../../studio/tool-page'
require_relative '../../studio/studio'
require_relative '../../studio/player'
require_relative '../../emulator/shell'

class BrowserResult
  def initialize(value, &on_await)
    @value = value
    @on_await = on_await
  end

  def await
    @on_await&.call
    JSON.generate(@value)
  end
end

class BrowserFixture
  attr_accessor :source, :result, :on_await, :web_result
  attr_reader :launches, :downloads, :compiles, :saved_log

  def initialize
    @source = 'Game.init'
    @result = { 'ok' => true, 'bytes' => 100, 'diagnostics' => [] }
    @launches = @downloads = 0
    @compiles = []
    @built_source = nil
  end

  def compile(mode)
    @compiles << mode
    @built_source = @result['ok'] ? @source.dup : nil if mode == 'build'
    BrowserResult.new(@result, &@on_await)
  end

  def builtCurrent
    @built_source == @source
  end

  def cancelCheck; end

  def launch
    @launches += 1
  end

  def downloadZip
    @downloads += 1
    2
  end

  def downloadWebZip
    @downloads += 1
    BrowserResult.new(@web_result || { 'ok' => true })
  end

  def downloadRuntimeLog(content)
    @saved_log = content
  end

  def sampleStateJson
    JSON.generate('sampleStatus' => 'loaded', 'samples' => [{ 'id' => 'picocraft', 'title' => 'Picocraft' }])
  end

  def showSamples; end
end

class StudioUnderTest < StudioComponent
  attr_reader :browser_fixture

  def initialize
    super
    @browser_fixture = BrowserFixture.new
    @busy = false
    @asset_errors = []
    @mounted = true
  end

  def bridge
    @browser_fixture
  end

  # Keep real Funicular state normalization/patching, without a browser DOM.
  def re_render; end
  def render_update; end
end

class WebComponentsTest < Minitest::Test
  def test_opening_samples_synchronizes_the_current_list
    studio = StudioUnderTest.new
    assert_empty studio.state[:ui]['samples']
    studio.show_samples
    assert_equal 'loaded', studio.state[:ui]['sampleStatus']
    assert_equal 'picocraft', studio.state[:ui]['samples'][0]['id']
  end

  def test_stale_syntax_result_does_not_replace_the_current_view
    studio = StudioUnderTest.new
    studio.bridge.result = { 'ok' => false, 'diagnostics' => [{ 'message' => 'old error' }] }
    studio.bridge.on_await = -> { studio.bridge.source = 'Game.tick(30)' }
    studio.check_source
    refute_equal 'エラー', studio.state[:ui]['build']
    assert_empty studio.state[:ui]['diagnostics']
  end

  def test_runtime_logs_survive_checks_and_runs_until_cleared
    studio = StudioUnderTest.new
    studio.record_runtime_output(['first line', 'second line'])
    studio.record_runtime_error('Exception in task: NoMethodError')
    studio.check_source
    assert_equal ['first line', 'second line', 'Exception in task: NoMethodError'], studio.state[:ui]['diagnostics'].map { |item| item['message'] }
    studio.diagnostics([{ 'severity' => 'error', 'message' => 'missing asset' }])
    assert_equal ['first line', 'second line', 'Exception in task: NoMethodError', 'missing asset'], studio.state[:ui]['diagnostics'].map { |item| item['message'] }
    studio.run_game
    assert_equal 3, studio.state[:ui]['diagnostics'].count { |item| item['source'] == 'runtime' }
    studio.record_runtime_error('second error')
    studio.run_game
    assert_equal 4, studio.state[:ui]['diagnostics'].count { |item| item['source'] == 'runtime' }
    studio.clear_runtime_logs
    refute studio.state[:ui]['diagnostics'].any? { |item| item['source'] == 'runtime' }
  end

  def test_runtime_output_and_error_in_one_batch_keep_their_order
    studio = StudioUnderTest.new
    studio.record_runtime_events([
      { 'severity' => 'info', 'message' => 'before error' },
      { 'severity' => 'error', 'message' => 'NoMethodError' }
    ])
    assert_equal ['before error', 'NoMethodError'], studio.state[:ui]['diagnostics'].map { |item| item['message'] }
    assert_equal '実行エラー', studio.state[:ui]['preview']
  end

  def test_only_recent_log_lines_are_displayed_and_all_can_be_saved
    studio = StudioUnderTest.new
    lines = 250.times.map { |i| "line #{i}" }
    studio.record_runtime_output(lines)
    studio.record_runtime_error("error first\nerror second")
    studio.record_runtime_output([''])
    assert_equal 53, studio.state[:ui]['hiddenLogLines']
    assert_equal 253, studio.state[:ui]['runtimeLogCount']
    assert_equal 200, studio.state[:ui]['diagnostics'].length
    assert_equal 'line 53', studio.state[:ui]['diagnostics'].first['message']
    assert_equal '', studio.state[:ui]['diagnostics'].last['message']
    studio.download_runtime_logs
    assert_equal (lines + ['error first', 'error second', '']).join("\n"), studio.bridge.saved_log
    studio.clear_runtime_logs
    assert_equal 0, studio.state[:ui]['runtimeLogCount']
    assert_equal 0, studio.state[:ui]['hiddenLogLines']
  end

  def test_failed_build_keeps_the_previous_game_and_releases_controls
    studio = StudioUnderTest.new
    studio.bridge.result = { 'ok' => false, 'diagnostics' => [{ 'message' => 'syntax error' }] }
    refute studio.build
    assert_equal 0, studio.bridge.launches
    assert_equal false, studio.state[:ui]['busy']
    assert_equal 'error', studio.state[:ui]['kind']
    assert_equal 'syntax error', studio.state[:ui]['diagnostics'][0]['message']
  end

  def test_successful_build_launches_once_and_reports_the_binary_size
    studio = StudioUnderTest.new
    assert studio.build
    assert_equal 1, studio.bridge.launches
    assert_equal false, studio.state[:ui]['busy']
    assert_equal 'game.mrb · 100 B', studio.state[:ui]['diagnostics'][0]['message']
  end

  def test_run_reuses_current_build_and_rebuilds_after_editing
    studio = StudioUnderTest.new
    studio.run_game
    studio.run_game
    assert_equal ['build'], studio.bridge.compiles
    assert_equal 2, studio.bridge.launches
    studio.bridge.source = 'Game.tick(30)'
    studio.run_game
    assert_equal ['build', 'build'], studio.bridge.compiles
    assert_equal 3, studio.bridge.launches
  end

  def test_zip_builds_once_and_reuses_the_current_binary
    studio = StudioUnderTest.new
    studio.download
    studio.download
    assert_equal ['build'], studio.bridge.compiles
    assert_equal 2, studio.bridge.downloads
    assert_equal 0, studio.bridge.launches
  end

  def test_failed_build_does_not_download_a_zip
    studio = StudioUnderTest.new
    studio.bridge.result = { 'ok' => false, 'diagnostics' => [] }
    studio.download
    studio.download(true)
    assert_equal 0, studio.bridge.downloads
  end

  def test_web_export_reuses_the_sd_build_without_starting_the_preview
    PlayerComponent.validate_dsl_conflicts!
    studio = StudioUnderTest.new
    studio.download
    studio.download(true)
    assert_equal ['build'], studio.bridge.compiles
    assert_equal 2, studio.bridge.downloads
    assert_equal 0, studio.bridge.launches
    assert_equal '待機中', studio.state[:ui]['preview']
    assert_includes studio.state[:ui]['diagnostics'].first['message'], 'index.html'
  end

  def test_web_export_rejects_an_edit_during_compilation
    studio = StudioUnderTest.new
    studio.bridge.on_await = -> { studio.bridge.source = 'Game.tick(30)' }
    studio.download(true)
    assert_equal 0, studio.bridge.downloads
    assert_equal 'error', studio.state[:ui]['diagnostics'].first['severity']
  end

  def test_web_export_failure_allows_retry
    studio = StudioUnderTest.new
    studio.bridge.web_result = { 'ok' => false, 'message' => 'missing player.js' }
    studio.download(true)
    assert_equal false, studio.state[:ui]['busy']
    assert_equal 'missing player.js', studio.state[:ui]['diagnostics'].first['message']
    studio.bridge.web_result = nil
    studio.download(true)
    assert_equal 'ok', studio.state[:ui]['kind']
  end

  def test_asset_discovery_handles_static_names_and_skips_interpolation
    source = %q{a = 'hero.raw'; b = "sound.WAV"; c = 'hero.raw'; d = "font.pbf"; e = "map#{n}.raw"}
    assert_equal ['hero.raw', 'sound.WAV', 'font.pbf'], EmulatorComponent.new.source_asset_names(source)
  end

  def test_standalone_tool_pages_declare_distinct_active_page_ids
    assert_equal 'pixel', PixelPageComponent.new.active_page_id
    assert_equal 'model3d', Model3DPageComponent.new.active_page_id
    assert_equal 'bgm', BgmPageComponent.new.active_page_id
  end

  def test_studio_and_standalone_tool_components_render_without_dsl_collisions
    [StudioUnderTest, PlayerComponent, PixelPageComponent, Model3DPageComponent, BgmPageComponent,
     PixelEditorComponent, Model3DEditorComponent, BgmEditorComponent].each do |klass|
      klass.validate_dsl_conflicts!
      instance = klass.new
      instance.instance_variable_set(:@rendering, true)
      instance.instance_variable_set(:@current_children, [])
      vnode = instance.render
      assert vnode, "#{klass} should render a VNode"
    end
  end
end
