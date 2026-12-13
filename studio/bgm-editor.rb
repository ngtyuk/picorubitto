# BGM piano-roll & drum-lane editor: Funicular owns controls; JS owns Canvas & Web Audio.
class BgmEditorComponent < GamingComponent
  INSTRUMENTS = [
    ['piano',    'ピアノ',       'Piano'],
    ['epiano',   'エレピ',       'Electric Piano'],
    ['organ',    'オルガン',     'Organ'],
    ['pulse50',  '矩形波 50%',   'Square 50%'],
    ['pulse25',  '矩形波 25%',   'Pulse 25%'],
    ['pulse12',  '矩形波 12.5%', 'Pulse 12.5%'],
    ['triangle', '三角波',       'Triangle'],
    ['sawtooth', 'ノコギリ波',   'Sawtooth'],
    ['bass',     'ベース',       'Synth Bass'],
    ['strings',  'ストリングス', 'Strings'],
    ['brass',    'ブラス',       'Brass'],
    ['flute',    'フルート',     'Flute'],
    ['bell',     'ベル',         'Bell']
  ].freeze

  DRUM_ROWS = [
    [0, 'BD', 'キック',     'Kick'],
    [1, 'SD', 'スネア',     'Snare'],
    [2, 'CH', 'クローズHH', 'Closed HH'],
    [3, 'OH', 'オープンHH', 'Open HH'],
    [4, 'CP', 'クラップ',   'Clap'],
    [5, 'LT', 'ロータム',   'Low Tom'],
    [6, 'HT', 'ハイタム',   'High Tom'],
    [7, 'CR', 'クラッシュ', 'Crash']
  ].freeze

  SAMPLE_RATES = [11025, 16000, 22050, 44100].freeze

  def initialize_state
    { ui: {
      'name' => 'bgm.wav', 'bpm' => 120, 'bars' => 4, 'sampleRate' => 16000,
      'snap' => 2, 'loopSeamless' => true, 'ghostNotes' => true,
      'playing' => false, 'undo' => false, 'redo' => false,
      'selectedTrackId' => 't1', 'tracks' => [], 'canAddTrack' => true,
      'drumTrack' => { 'volume' => 85, 'muted' => false, 'solo' => false },
      'sizeLabel' => '128.0 KiB / 1024 KiB · 8.0s', 'overLimit' => false,
      'busy' => false, 'message' => '', 'error' => false,
      'apply' => translate_ui('素材に追加', 'Add to assets')
    } }
  end

  def bgm_bridge
    JS.global[:StudioBridge][:bgm]
  end

  def component_mounted
    listen('bgm-state') { |data| patch(ui: data) }
  end

  def component_updated
    bgm_bridge.renderCanvases if bgm_bridge
  end

  def example_code
    [
      "require 'game'",
      'Game.init',
      '',
      "Game::Audio.play_bgm('#{state[:ui]['name']}', 255, true)",
      '',
      'loop do',
      '  Game::Display.clear(0x0010)',
      '  Game::Display.present',
      '  Game.tick(30)',
      'end'
    ].join("\n")
  end

  def render_track_list
    tracks = state[:ui]['tracks'] || []
    selected_id = state[:ui]['selectedTrackId']
    can_delete = tracks.length > 1
    tag(:div, class: 'bgm-tracks', role: 'list', 'aria-label' => translate_ui('トラック一覧', 'Track list')) do
      tracks.each_with_index do |tr, index|
        id = tr['id']
        num = index + 1
        is_selected = (id == selected_id)
        tag(:div, class: "bgm-track-row #{is_selected ? 'selected' : ''}", key: id, role: 'listitem') do
          tag(:button, class: 'bgm-track-select', type: 'button',
              'aria-pressed' => is_selected.to_s,
              'aria-label' => translate_ui("トラック#{num}を選択", "Select track #{num}"),
              onclick: -> { bgm_bridge.selectTrack(id) }) do
            tag(:span, class: 'bgm-track-swatch', style: "--track-color: #{tr['color']}", 'aria-hidden' => 'true')
            tag(:span, class: 'bgm-track-num') { "##{num}" }
          end
          tag(:select, class: 'bgm-instrument-select',
              'aria-label' => translate_ui("トラック#{num}の楽器", "Instrument for track #{num}"),
              onchange: ->(event) { bgm_bridge.setTrackInstrument(id, event.target[:value].to_s) }) do
            INSTRUMENTS.each do |inst_id, ja, en|
              attrs = { value: inst_id }
              attrs[:selected] = true if tr['instrument'] == inst_id
              tag(:option, attrs) { translate_ui(ja, en) }
            end
          end
          tag(:input, class: 'bgm-volume-slider', type: 'range', min: '0', max: '100',
              value: tr['volume'].to_i.to_s,
              'aria-label' => translate_ui("トラック#{num}の音量", "Volume for track #{num}"),
              oninput: ->(event) { bgm_bridge.setTrackVolume(id, event.target[:value].to_i) })
          tag(:button, class: 'button bgm-mini-btn', type: 'button',
              'aria-pressed' => (!!tr['muted']).to_s,
              onclick: -> { bgm_bridge.toggleTrackMute(id) }) { translate_ui('ミュート', 'Mute') }
          tag(:button, class: 'button bgm-mini-btn', type: 'button',
              'aria-pressed' => (!!tr['solo']).to_s,
              onclick: -> { bgm_bridge.toggleTrackSolo(id) }) { translate_ui('ソロ', 'Solo') }
          tag(:button, class: 'button bgm-mini-btn bgm-clear-btn', type: 'button',
              title: translate_ui('このトラックの音符をすべて消去', 'Clear all notes in this track'),
              onclick: -> { bgm_bridge.clearTrack(id) }) { translate_ui('クリア', 'Clear') }
          tag(:button, class: 'button bgm-mini-btn bgm-remove-btn', type: 'button',
              disabled: !can_delete,
              title: translate_ui('このトラックを削除', 'Delete this track'),
              'aria-label' => translate_ui("トラック#{num}を削除", "Delete track #{num}"),
              onclick: -> { bgm_bridge.removeTrack(id) }) { translate_ui('削除', 'Delete') }
        end
      end
    end
  end

  def render_drum_sidebar
    drum = state[:ui]['drumTrack'] || { 'volume' => 85, 'muted' => false, 'solo' => false }
    tag(:div, class: 'bgm-drum-head') do
      tag(:div, class: 'bgm-drum-title') do
        tag(:span, class: 'bgm-track-swatch', style: '--track-color: #75446c', 'aria-hidden' => 'true')
        tag(:strong) { translate_ui('ドラムレーン', 'Drum lane') }
      end
      tag(:div, class: 'bgm-drum-controls') do
        tag(:label, class: 'bgm-drum-vol') do
          tag(:span) { translate_ui('音量', 'Vol') }
          tag(:input, id: 'bgm-drum-volume', class: 'bgm-volume-slider', type: 'range', min: '0', max: '100',
              value: drum['volume'].to_i.to_s,
              oninput: ->(event) { bgm_bridge.setTrackVolume('drums', event.target[:value].to_i) })
        end
        tag(:button, class: 'button bgm-mini-btn', type: 'button',
            'aria-pressed' => (!!drum['muted']).to_s,
            onclick: -> { bgm_bridge.toggleTrackMute('drums') }) { translate_ui('ミュート', 'Mute') }
        tag(:button, class: 'button bgm-mini-btn', type: 'button',
            'aria-pressed' => (!!drum['solo']).to_s,
            onclick: -> { bgm_bridge.toggleTrackSolo('drums') }) { translate_ui('ソロ', 'Solo') }
        tag(:button, class: 'button bgm-mini-btn bgm-clear-btn', type: 'button',
            title: translate_ui('ドラムの入力をすべて消去', 'Clear all drum hits'),
            onclick: -> { bgm_bridge.clearTrack('drums') }) { translate_ui('クリア', 'Clear') }
      end
    end
  end

  def render_drum_labels
    tag(:div, class: 'bgm-drum-labels', role: 'group', 'aria-label' => translate_ui('ドラム音色', 'Drum sounds')) do
      DRUM_ROWS.each do |row, short, ja, en|
        tag(:button, class: 'bgm-drum-label', type: 'button',
            title: translate_ui(ja, en),
            onclick: -> { bgm_bridge.previewDrum(row) }) do
          tag(:span, class: 'bgm-drum-short') { short }
          tag(:span, class: 'bgm-drum-full') { translate_ui(ja, en) }
        end
      end
    end
  end

  def render
    tag(:section, { 'id' => 'bgm-panel', 'class' => 'panel tool-panel bgm-panel', 'aria-labelledby' => 'bgm-title' }) do
      tag(:header, { 'class' => 'panel-heading' }) do
        tag(:h2, { 'id' => 'bgm-title' }) { translate_ui('BGMエディタ', 'BGM editor') }
        tag(:div, { 'class' => 'bgm-head-actions' }) do
          tag(:span, { 'id' => 'bgm-size-badge', 'class' => "bgm-size-badge #{state[:ui]['overLimit'] ? 'error' : ''}" }) { state[:ui]['sizeLabel'].to_s }
          tag(:button, { 'id' => 'bgm-close', 'class' => 'button', 'type' => 'button', onclick: -> { bgm_bridge.close } }) { translate_ui('コードに戻る', 'Back to code') }
        end
      end

      tag(:div, { 'class' => 'bgm-body' }) do
        # Top transport & song settings bar
        tag(:div, { 'class' => 'bgm-toolbar' }) do
          tag(:div, { 'class' => 'bgm-transport' }) do
            tag(:button, { 'id' => 'bgm-play', 'class' => 'button button-primary', 'type' => 'button',
                'aria-pressed' => (!!state[:ui]['playing']).to_s,
                onclick: -> { bgm_bridge.togglePlay } }) { state[:ui]['playing'] ? translate_ui('停止', 'Stop') : translate_ui('再生', 'Play') }
            tag(:button, { 'id' => 'bgm-undo', 'class' => 'button', 'type' => 'button',
                disabled: !state[:ui]['undo'], onclick: -> { bgm_bridge.undo } }) { translate_ui('戻す', 'Undo') }
            tag(:button, { 'id' => 'bgm-redo', 'class' => 'button', 'type' => 'button',
                disabled: !state[:ui]['redo'], onclick: -> { bgm_bridge.redo } }) { translate_ui('やり直す', 'Redo') }
          end

          tag(:div, { 'class' => 'bgm-song-fields' }) do
            tag(:label) do
              tag(:span) { translate_ui('名前', 'Name') }
              tag(:input, { 'id' => 'bgm-name', 'value' => 'bgm', 'maxlength' => '64', 'autocomplete' => 'off',
                  oninput: -> { bgm_bridge.rename } })
            end
            tag(:label) do
              tag(:span) { 'BPM' }
              tag(:input, { 'id' => 'bgm-bpm', 'type' => 'number', 'min' => '40', 'max' => '240', 'value' => '120',
                  onchange: -> { bgm_bridge.changeBpm } })
            end
            tag(:label) do
              tag(:span) { translate_ui('小節', 'Bars') }
              tag(:input, { 'id' => 'bgm-bars', 'type' => 'number', 'min' => '1', 'max' => '32', 'value' => '4',
                  onchange: -> { bgm_bridge.changeBars } })
            end
            tag(:label) do
              tag(:span) { translate_ui('音符の長さ', 'Note length') }
              tag(:select, { 'id' => 'bgm-snap', onchange: ->(event) { bgm_bridge.setSnap(event.target[:value].to_i) } }) do
                [[4, '4分 (1/4)', 'Quarter (1/4)'], [2, '8分 (1/8)', 'Eighth (1/8)'], [1, '16分 (1/16)', '16th (1/16)']].each do |steps, ja, en|
                  attrs = { value: steps.to_s }
                  attrs[:selected] = true if state[:ui]['snap'].to_i == steps
                  tag(:option, attrs) { translate_ui(ja, en) }
                end
              end
            end
            tag(:label) do
              tag(:span) { translate_ui('レート', 'Rate') }
              tag(:select, { 'id' => 'bgm-rate', onchange: ->(event) { bgm_bridge.changeSampleRate(event.target[:value].to_i) } }) do
                SAMPLE_RATES.each do |rate|
                  attrs = { value: rate.to_s }
                  attrs[:selected] = true if state[:ui]['sampleRate'].to_i == rate
                  tag(:option, attrs) { "#{rate} Hz" }
                end
              end
            end
          end
        end

        # Tracks section
        tag(:div, { 'class' => 'bgm-tracks-section' }) do
          tag(:div, { 'class' => 'bgm-tracks-header' }) do
            tag(:h3) { translate_ui('楽器トラック', 'Instrument tracks') }
            tag(:div, { 'class' => 'bgm-track-options' }) do
              tag(:label, { 'class' => 'bgm-check' }) do
                tag(:input, { 'id' => 'bgm-ghost', 'type' => 'checkbox', 'checked' => !!state[:ui]['ghostNotes'],
                    onchange: -> { bgm_bridge.syncOptions } })
                tag(:span) { translate_ui('他トラックを表示', 'Show other tracks') }
              end
              tag(:label, { 'class' => 'bgm-check' }) do
                tag(:input, { 'id' => 'bgm-loop-seamless', 'type' => 'checkbox', 'checked' => !!state[:ui]['loopSeamless'],
                    onchange: -> { bgm_bridge.syncOptions } })
                tag(:span) { translate_ui('シームレスループ', 'Seamless loop') }
              end
              tag(:button, { 'id' => 'bgm-add-track', 'class' => 'button', 'type' => 'button',
                  disabled: !state[:ui]['canAddTrack'],
                  onclick: -> { bgm_bridge.addTrack } }) { translate_ui('+ トラック追加', '+ Add track') }
            end
          end
          render_track_list
        end

        # Piano roll area
        tag(:div, { 'class' => 'bgm-sequencer' }) do
          tag(:p, { 'class' => 'bgm-help-line' }) do
            translate_ui(
              'クリック＆ドラッグで配置・長さ変更 / ノート移動・右端ドラッグで伸縮 / クリックまたは右クリックで削除 / Spaceで再生・停止',
              'Click & drag to place/extend · Drag note to move or right edge to resize · Click or right-click note to delete · Space to play/stop'
            )
          end

          tag(:div, { 'class' => 'bgm-roll-frame' }) do
            tag(:div, { 'class' => 'bgm-roll-ruler-row' }) do
              tag(:div, { 'class' => 'bgm-corner-cell' }) { translate_ui('鍵盤', 'Keys') }
              tag(:div, { 'id' => 'bgm-ruler-scroll', 'class' => 'bgm-ruler-scroll' }) do
                tag(:div, { 'id' => 'bgm-ruler-spacer', 'class' => 'bgm-scroll-spacer' }) do
                  tag(:canvas, { 'id' => 'bgm-ruler-canvas', 'class' => 'bgm-sticky-canvas', 'height' => '24' })
                  tag(:div, { 'id' => 'bgm-ruler-playhead', 'class' => 'bgm-playhead' })
                end
              end
            end
            tag(:div, { 'class' => 'bgm-roll-grid-row' }) do
              tag(:div, { 'id' => 'bgm-keys-scroll', 'class' => 'bgm-keys-scroll' }) do
                tag(:canvas, { 'id' => 'bgm-keys-canvas', 'width' => '92', 'aria-label' => translate_ui('鍵盤（クリックで試聴）', 'Piano keys (click to preview)') })
              end
              tag(:div, { 'id' => 'bgm-roll-scroll', 'class' => 'bgm-roll-scroll' }) do
                tag(:div, { 'id' => 'bgm-roll-spacer', 'class' => 'bgm-scroll-spacer' }) do
                  tag(:canvas, { 'id' => 'bgm-roll-canvas', 'class' => 'bgm-sticky-canvas', 'tabindex' => '0', 'role' => 'img',
                      'aria-label' => translate_ui('ピアノロール', 'Piano roll') })
                  tag(:div, { 'id' => 'bgm-roll-playhead', 'class' => 'bgm-playhead' })
                end
              end
            end
          end

          # Drum lane area (horizontally synced with piano roll)
          tag(:div, { 'class' => 'bgm-drum-frame' }) do
            render_drum_sidebar
            tag(:div, { 'class' => 'bgm-drum-grid-row' }) do
              render_drum_labels
              tag(:div, { 'id' => 'bgm-drum-scroll', 'class' => 'bgm-drum-scroll' }) do
                tag(:div, { 'id' => 'bgm-drum-spacer', 'class' => 'bgm-scroll-spacer' }) do
                  tag(:canvas, { 'id' => 'bgm-drum-canvas', 'class' => 'bgm-sticky-canvas', 'role' => 'img',
                      'aria-label' => translate_ui('ドラムレーン', 'Drum lane') })
                  tag(:div, { 'id' => 'bgm-drum-playhead', 'class' => 'bgm-playhead' })
                end
              end
            end
          end
        end

        tag(:details, { 'class' => 'bgm-code-help' }) do
          tag(:summary) { 'Ruby' }
          tag(:pre) do
            tag(:code, { 'id' => 'bgm-code' }) { example_code }
          end
        end

        tag(:p, { 'id' => 'bgm-status', 'class' => "bgm-status #{state[:ui]['error'] ? 'error' : ''}",
            'role' => 'status', 'aria-live' => 'polite' }) { state[:ui]['message'].to_s }
      end

      tag(:footer, { 'class' => 'bgm-footer' }) do
        tag(:label, { 'class' => 'button upload-label' }) do
          tag(:span) { translate_ui('JSONを開く', 'Open JSON') }
          tag(:input, { 'id' => 'bgm-import', 'class' => 'file-input', 'type' => 'file', 'accept' => '.json,application/json',
              'aria-label' => translate_ui('JSONを開く', 'Open JSON'), onchange: -> { bgm_bridge.importJson } })
        end
        tag(:button, { 'id' => 'bgm-export-json', 'class' => 'button', 'type' => 'button',
            onclick: -> { bgm_bridge.downloadJson } }) { translate_ui('JSON保存', 'Save JSON') }
        tag(:button, { 'id' => 'bgm-download-wav', 'class' => 'button', 'type' => 'button',
            disabled: state[:ui]['busy'] || state[:ui]['overLimit'],
            onclick: -> { bgm_bridge.downloadWav } }) { translate_ui('WAV保存', 'Save WAV') }
        tag(:button, { 'id' => 'bgm-apply', 'class' => 'button button-primary', 'type' => 'button',
            disabled: state[:ui]['busy'] || state[:ui]['overLimit'],
            onclick: -> { bgm_bridge.apply } }) { state[:ui]['apply'].to_s }
      end
    end
  end
end
