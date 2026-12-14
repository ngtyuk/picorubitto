# Browser Studio: Funicular owns the page, actions, assets and diagnostics.
class StudioComponent < GamingComponent
  VISIBLE_RUNTIME_LOG_LINES = 200

  def initialize_state
    { ui: { "build" => translate_ui('準備中', 'Preparing'), "preview" => translate_ui('待機中', 'Waiting'), "save" => translate_ui('自動保存', 'Saved automatically'),
            "kind" => "", "busy" => false, "ready" => false, "assets" => [], "diagnostics" => [], "hiddenLogLines" => 0, "runtimeLogCount" => 0,
            "samples" => [], "sampleStatus" => "loading" } }
  end

  def bridge
    JS.global[:StudioBridge]
  end

  def component_mounted
    @busy = false
    @asset_errors = []
    @runtime_logs = []
    @current_diagnostics = []
    @diagnostic_fallback = 'OK'
    listen('studio-state') { |data| update_view(data) }
    listen('studio-asset-list') { |assets| update_view('assets' => assets) }
    listen('studio-assets') do |errors|
      @asset_errors = errors
      diagnostics(errors, translate_ui('構文OK', 'Syntax OK'))
    end
    listen('studio-check') { check_source }
    listen('studio-runtime-events') { |data| record_runtime_events(data['events']) }
    bridge.start
  end

  def update_view(values)
    # Asset imports can finish while other asynchronous UI updates are pending.
    # Always render the current bridge state instead of an older event snapshot.
    values = values.merge('assets' => JSON.parse(bridge.assetListJson.to_s)) if JS.respond_to?(:global)
    patch(ui: state[:ui].merge(values))
  end

  def diagnostics(items, fallback = 'OK')
    @current_diagnostics = items.dup
    @diagnostic_fallback = fallback
    refresh_diagnostics
  end

  def refresh_diagnostics(extra = {})
    logs = @runtime_logs || []
    items = logs.last(VISIBLE_RUNTIME_LOG_LINES) + (@current_diagnostics || [])
    items = [{ 'severity' => 'ok', 'line' => 0, 'message' => @diagnostic_fallback || 'OK' }] if items.empty?
    update_view(extra.merge('diagnostics' => items, 'hiddenLogLines' => [logs.length - VISIBLE_RUNTIME_LOG_LINES, 0].max, 'runtimeLogCount' => logs.length))
  end

  def record_runtime_events(events)
    @runtime_logs ||= []
    has_error = false
    events.each do |event|
      is_error = event['severity'] == 'error'
      has_error ||= is_error
      message = event['message'].to_s
      lines = message.empty? ? [''] : message.split("\n", -1)
      lines.each do |line|
        @runtime_logs << { 'severity' => is_error ? 'error' : 'info', 'source' => 'runtime', 'line' => 0, 'message' => line }
      end
    end
    extra = has_error ? { 'preview' => translate_ui('実行エラー', 'Runtime error') } : {}
    refresh_diagnostics(extra)
  end

  def record_runtime_error(message)
    record_runtime_events([{ 'severity' => 'error', 'message' => message }])
  end

  def record_runtime_output(messages)
    record_runtime_events(messages.map { |message| { 'severity' => 'info', 'message' => message } })
  end

  def clear_runtime_logs
    @runtime_logs = []
    refresh_diagnostics
  end

  def download_runtime_logs
    bridge.downloadRuntimeLog((@runtime_logs || []).map { |item| item['message'] }.join("\n"))
  end

  def show_samples
    update_view(JSON.parse(bridge.sampleStateJson.to_s))
    bridge.showSamples
  end

  def check_source
    return if @busy
    source = bridge.source.to_s
    update_view('build' => translate_ui('構文チェック中', 'Checking syntax'), 'kind' => '')
    result = JSON.parse(bridge.compile('check').await.to_s)
    return if source != bridge.source.to_s || @busy
    update_view('build' => result['ok'] ? translate_ui('構文OK', 'Syntax OK') : translate_ui('エラー', 'Error'), 'kind' => result['ok'] ? 'ok' : 'error')
    diagnostics(result['ok'] ? @asset_errors : result['diagnostics'], translate_ui('構文OK', 'Syntax OK'))
  end

  def build(run = true)
    return false if @busy
    bridge.cancelCheck
    @busy = true
    status = { 'busy' => true, 'build' => translate_ui('ビルド中', 'Building'), 'kind' => '' }
    status['preview'] = translate_ui('ビルド中…', 'Building…') if run
    update_view(status)
    begin
      result = JSON.parse(bridge.compile('build').await.to_s)
      unless result['ok']
        update_view('build' => translate_ui('エラー', 'Error'), 'kind' => 'error', 'preview' => translate_ui('ログを確認してください', 'Check the log'))
        diagnostics(result['diagnostics'])
        return false
      end
      update_view('build' => translate_ui('ビルド成功', 'Build succeeded'), 'kind' => 'ok')
      diagnostics(@asset_errors, "game.mrb · #{result['bytes']} B")
      bridge.launch if run
      true
    ensure
      @busy = false
      update_view('busy' => false)
    end
  end

  def run_game
    return false if @busy
    if bridge.builtCurrent == true
      diagnostics(@asset_errors)
      bridge.launch
    else
      build
    end
  end

  def download(web = false)
    return if @busy
    return unless bridge.builtCurrent == true || build(false)
    unless bridge.builtCurrent == true
      diagnostics([{ 'severity' => 'error', 'message' => translate_ui('コードが変更されました。もう一度書き出してください。', 'Code changed. Please export again.') }])
      return
    end
    unless web
      count = bridge.downloadZip.to_i
      diagnostics(@asset_errors, translate_ui("ZIPを保存 · #{count}ファイル", "ZIP saved · #{count} files")) if count > 0
      return
    end
    @busy = true
    update_view('busy' => true, 'build' => translate_ui('Web用ZIPを作成中…', 'Preparing web ZIP…'), 'kind' => '')
    begin
      result = JSON.parse(bridge.downloadWebZip.await.to_s)
      if result['ok']
        update_view('build' => translate_ui('Web用ZIPを保存', 'Web ZIP saved'), 'kind' => 'ok')
        diagnostics(@asset_errors, translate_ui('ZIPを展開し、index.htmlと同じ階層のファイルとフォルダをすべてWebサーバーに配置してください。', 'Extract the ZIP and upload index.html and all accompanying files and folders to your web server.'))
      else
        update_view('build' => translate_ui('書き出しエラー', 'Export failed'), 'kind' => 'error')
        diagnostics([{ 'severity' => 'error', 'message' => result['message'] }])
      end
    ensure
      @busy = false
      update_view('busy' => false)
    end
  end

  def render_assets
    tag(:div, id: 'asset-list', class: 'asset-list', 'aria-live' => 'polite') do
      state[:ui]['assets'].each do |asset|
        name = asset['name']
        tag(:div, class: 'asset-row', key: name) do
          tag(:div, class: 'asset-meta') do
            tag(:span) { name }
            if asset['sourceName'] != name
              tag(:span, class: 'asset-source') { translate_ui("(#{asset['sourceName']}から変換)", "(converted from #{asset['sourceName']})") }
            end
          end
          tag(:div, class: 'asset-actions') do
            if asset['editable']
              tag(:button, class: 'asset-edit', type: 'button', 'aria-label' => translate_ui("#{name}を編集", "Edit #{name}"),
                 onclick: -> { bridge.openPixel(name) }) { translate_ui('編集', 'Edit') }
            end
            tag(:button, class: 'asset-remove', type: 'button', title: translate_ui("#{name}を削除", "Remove #{name}"),
               onclick: -> { bridge.removeAsset(name) }) { '×' }
          end
        end
      end
    end
  end

  def render_diagnostics
    tag(:div, id: 'diagnostics-list', class: 'diagnostics-list', role: 'log', 'aria-live' => 'polite') do
      if state[:ui]['hiddenLogLines'].to_i > 0
        hidden = state[:ui]['hiddenLogLines']
        tag(:p, class: 'hint') { translate_ui("古いログ#{hidden}行は非表示です。すべて保存から確認できます。", "#{hidden} older log lines are hidden. Save the full log to view them.") }
      end
      state[:ui]['diagnostics'].each do |item|
        tag(:div, class: "diagnostic #{item['severity']}") do
          tag(:div, class: 'diagnostic-location') do
            if item['line'].to_i > 0
              line = item['line'].to_i
              column = item['column'].to_i
              tag(:button, type: 'button', onclick: -> { bridge.goToLocation(line, column) }) { "#{line}:#{column}" }
            else
              tag(:span) { item['source'] == 'runtime' ? 'runtime' : 'build' }
            end
          end
          tag(:div) { item['message'] }
        end
      end
    end
  end

  def render
    tag(:div) do
      tag(:header, { "class" => "topbar" }) do
        tag(:div, { "class" => "brand" }) do
          brand('https://github.com/ngtyuk/picorubitto')
          tag(:h1) { tag(:a, { "href" => "./" }) { "Studio" } }
          tag(:a, { "href" => "docs.html", "class" => "docs-link", "target" => "_blank", "rel" => "noopener" }) { translate_ui('ドキュメント', 'Docs') }
        end
        tag(:div, { "class" => "toolbar", "aria-label" => translate_ui('プロジェクト操作', 'Project actions') }) do
          tag(:input, { "id" => "project-name", "class" => "project-name", "value" => "my-game", "aria-label" => translate_ui('プロジェクト名', 'Project name') })
          tag(:button, { "id" => "new-project", "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.newProject } }) { translate_ui('新規', 'New') }
          tag(:button, { "id" => "import-source", "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.openSource } }) { translate_ui('開く', 'Open') }
          tag(:button, { "id" => "open-samples", "class" => "button button-quiet", "type" => "button", onclick: -> { show_samples } }) { translate_ui('サンプルゲーム', 'Sample games') }
          tag(:input, { "id" => "source-file", "type" => "file", "accept" => ".rb,text/plain", "hidden" => true, onchange: -> { bridge.importSource } })
          tag(:button, { "id" => "download-zip", disabled: state[:ui]["busy"] || !state[:ui]['ready'], "class" => "button button-accent", "type" => "button", onclick: -> { download } }) { translate_ui('SD用ZIP', 'SD ZIP') }
          tag(:button, { "id" => "download-web-zip", disabled: state[:ui]["busy"] || !state[:ui]['ready'], "class" => "button button-accent", "type" => "button", onclick: -> { download(true) } }) { translate_ui('Web用ZIP', 'Web ZIP') }
          tag(:button, { "id" => "change-language", disabled: !state[:ui]['ready'], "class" => "button button-quiet", "type" => "button", "aria-label" => translate_ui('英語に切り替え', 'Switch to Japanese'), onclick: -> { bridge.changeLanguage } }) { translate_ui('English', '日本語') }
        end
      end
      tag(:main, { "class" => "studio-shell" }) do
        tag(:section, { "class" => "panel editor-panel", "aria-label" => translate_ui('Rubyコード', 'Ruby code') }) do
          tag(:div, { "class" => "panel-heading" }) do
            tag(:div) do
              tag(:h2) { "main.rb" }
            end
            tag(:span, { "id" => "build-status", "class" => "status-chip #{state[:ui]['kind']}" }) { state[:ui]["build"] }
          end
          tag(:div, { "class" => "editor-wrap" }) do
            tag(:div, { "id" => "line-numbers", "class" => "line-numbers", "aria-hidden" => "true" }) { "1" }
            tag(:div, { "class" => "editor-surface" }) do
              tag(:pre, { "id" => "editor-highlight", "class" => "editor-highlight", "aria-hidden" => "true" }) do
                tag(:code, { "id" => "highlighted-code" })
              end
              tag(:textarea, { "id" => "editor", "wrap" => "off", "spellcheck" => "false", "autocapitalize" => "off", "autocomplete" => "off", "autocorrect" => "off", "aria-label" => translate_ui('main.rbのRubyコード', 'Ruby code in main.rb'), oninput: -> { bridge.editSource } })
            end
          end
          tag(:div, { "class" => "editor-footer" }) do
            tag(:span, { "id" => "cursor-position" }) { "1:1" }
            tag(:span) { translate_ui('Tab: インデント · Shift+Tab: 戻す · Esc後にTab: 移動', 'Tab: indent · Shift+Tab: outdent · Esc then Tab: move focus') }
            tag(:span) { "Ruby" }
          end
          tag(:div, { "class" => "assets-section" }) do
            tag(:div, { "class" => "section-heading" }) do
              tag(:div) do
                tag(:h3) { translate_ui('素材', 'Assets') }
              end
              tag(:button, { "id" => "open-pixel-editor", "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.openPixel } }) { translate_ui('ドット絵', 'Pixel art') }
              tag(:button, { "id" => "open-color-tool", "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.openColorTool } }) { translate_ui('色変換', 'Color converter') }
              tag(:label, { "class" => "button button-quiet upload-label" }) do
                tag(:span) { translate_ui('素材を追加', 'Add assets') }
                tag(:input, { "id" => "asset-files", "class" => "file-input", "type" => "file", "accept" => ".png,.raw,.wav,.pbf", "multiple" => true, "aria-label" => translate_ui('素材を追加', 'Add assets'), onchange: -> { bridge.importAssets } })
              end
            end
            tag(:p, { "class" => "hint" }) { "PNG / RAW / WAV / PBF" }
            render_assets
          end
        end
        tag(:section, { "class" => "panel preview-panel", "aria-label" => translate_ui('エミュレータ', 'Emulator') }) do
          tag(:div, { "class" => "panel-heading" }) do
            tag(:div) do
              tag(:h2) { translate_ui('ゲーム', 'Game') }
            end
            tag(:div, { "class" => "preview-actions" }) do
              tag(:button, { "id" => "open-key-config", "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.showKeyConfig } }) { translate_ui('キー設定', 'Key settings') }
              tag(:button, { "id" => "build-run", disabled: state[:ui]["busy"], "class" => "button button-primary", "type" => "button", onclick: -> { run_game } }) { translate_ui('実行', 'Run') }
            end
          end
          tag(:div, { "class" => "preview-frame" }) do
            tag(:iframe, { "id" => "runner", "title" => translate_ui('PicoRubittoエミュレータ', 'PicoRubitto emulator'), "scrolling" => "no", "src" => "runner.html?boot=1&lang=#{translate_ui('ja', 'en')}" })
          end
          tag(:div, { "class" => "preview-footer" }) do
            tag(:span, { "id" => "preview-status" }) { state[:ui]["preview"] }
          end
        end
      end
      tag(:section, { "class" => "diagnostics panel", "aria-label" => translate_ui('ビルド結果', 'Build results') }) do
        tag(:div, { "class" => "panel-heading diagnostics-heading" }) do
          tag(:div) do
            tag(:h2) { translate_ui('ログ', 'Log') }
          end
          tag(:button, { "id" => "download-log", "class" => "button button-quiet", "type" => "button", disabled: state[:ui]['runtimeLogCount'].to_i == 0, onclick: -> { download_runtime_logs } }) { translate_ui('すべて保存', 'Save all') }
          tag(:button, { "id" => "clear-log", "class" => "button button-quiet", "type" => "button", onclick: -> { clear_runtime_logs } }) { translate_ui('クリア', 'Clear') }
          tag(:span, { "id" => "save-status", "class" => "muted" }) { state[:ui]["save"] }
        end
        render_diagnostics
      end
      tag(:footer, { "class" => "footer" }) do
        tag(:a, { "href" => "../docs/hardware.md" }) { translate_ui('実機であそぶ', 'Play on hardware') }
        tag(:a, { "href" => "../emulator/", "target" => "_blank", "rel" => "noreferrer" }) { translate_ui('ゲーム一覧', 'Games') }
      end
      tag(:dialog, { "id" => "color-dialog", "class" => "sample-dialog color-dialog", "aria-labelledby" => "color-title" }) do
        tag(:header, { "class" => "panel-heading" }) do
          tag(:h2, { "id" => "color-title" }) { translate_ui('色をRGB565に変換', 'Convert color to RGB565') }
          tag(:button, { "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.closeColorTool } }) { translate_ui('閉じる', 'Close') }
        end
        tag(:div, { "class" => "sample-body" }) do
          tag(:p, { "class" => "hint" }) { translate_ui('色を選ぶか、RGBのカラーコードを入力してください。', 'Pick a color or enter an RGB hex code.') }
          tag(:div, { "class" => "color-fields" }) do
            tag(:label, { "for" => "color-picker" }) { translate_ui('色', 'Color') }
            tag(:input, { "id" => "color-picker", "type" => "color", "value" => "#cd654e" })
            tag(:label, { "for" => "color-hex" }) { 'RGB' }
            tag(:input, { "id" => "color-hex", "type" => "text", "value" => "#cd654e", "maxlength" => "7", "spellcheck" => "false", "autocomplete" => "off", "aria-describedby" => "color-status" })
          end
          tag(:div, { "class" => "color-result" }) do
            tag(:label, { "for" => "color-rgb565" }) { 'RGB565' }
            tag(:input, { "id" => "color-rgb565", "type" => "text", "readonly" => true, "value" => "0xCB29" })
            tag(:button, { "id" => "copy-rgb565", "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.copyColor } }) { translate_ui('コピー', 'Copy') }
          end
          tag(:p, { "id" => "color-status", "class" => "hint", "role" => "status", "aria-live" => "polite" })
          tag(:p, { "class" => "hint" }) { translate_ui('スプライトでは 0xF81F が透明色として扱われます。', 'Sprites treat 0xF81F as transparent.') }
        end
      end
      tag(:dialog, { "id" => "sample-dialog", "class" => "sample-dialog", "aria-labelledby" => "sample-title" }) do
        tag(:header, { "class" => "panel-heading" }) do
          tag(:h2, { "id" => "sample-title" }) { translate_ui('サンプルゲーム', 'Sample games') }
          tag(:button, { "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.closeSamples } }) { translate_ui('閉じる', 'Close') }
        end
        tag(:div, { "class" => "sample-body" }) do
          tag(:p, { "class" => "hint" }) { translate_ui('選んだゲームのコードと素材を読み込みます。', 'Load the selected game’s code and assets.') }
          if state[:ui]['sampleStatus'] == 'loading'
            tag(:p, { "class" => "hint", "role" => "status" }) { translate_ui('サンプルゲームを読み込み中…', 'Loading sample games…') }
          elsif state[:ui]['sampleStatus'] == 'error'
            tag(:p, { "class" => "hint", "role" => "alert" }) { translate_ui('サンプルゲームを読み込めませんでした。', 'Could not load sample games.') }
            tag(:button, { "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.retrySamples } }) { translate_ui('再試行', 'Retry') }
          elsif state[:ui]['samples'].empty?
            tag(:p, { "class" => "hint" }) { translate_ui('サンプルゲームはありません。', 'No sample games are available.') }
          else
            state[:ui]['samples'].each do |sample|
              tag(:button, { "class" => "button sample-item", "type" => "button", onclick: -> { bridge.openSample(sample['id']) } }) { sample['title'] }
            end
          end
        end
      end
      tag(:dialog, { "id" => "key-dialog", "class" => "sample-dialog key-dialog", "aria-labelledby" => "key-title" }) do
        tag(:header, { "class" => "panel-heading" }) do
          tag(:h2, { "id" => "key-title" }) { translate_ui('キー設定', 'Key settings') }
          tag(:button, { "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.closeKeyConfig } }) { translate_ui('閉じる', 'Close') }
        end
        tag(:div, { "class" => "sample-body" }) do
          tag(:p, { "class" => "hint" }) { translate_ui('変更する操作を選び、割り当てたいキーを押してください。', 'Select an action, then press the key you want to assign.') }
          tag(:div, { "class" => "key-grid" }) do
            [['UP', '↑'], ['DOWN', '↓'], ['LEFT', '←'], ['RIGHT', '→'], ['A', 'A'], ['B', 'B'], ['L', 'L'], ['R', 'R'], ['SELECT', 'SELECT'], ['START', 'START']].each do |action, label|
              tag(:button, { "class" => "button key-binding", "type" => "button", "data-key-action" => action, onclick: -> { bridge.captureKey(action) } }) do
                tag(:span) { label }
                tag(:span, { "id" => "key-value-#{action}", "class" => "key-value" })
              end
            end
          end
          tag(:p, { "id" => "key-config-status", "class" => "hint", "role" => "status", "aria-live" => "polite" })
          tag(:button, { "class" => "button button-quiet", "type" => "button", onclick: -> { bridge.resetKeys } }) { translate_ui('初期設定に戻す', 'Restore defaults') }
        end
      end
      component(PixelEditorComponent)
    end
  end
end
