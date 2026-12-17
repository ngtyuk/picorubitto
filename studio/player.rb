# Single-game page packaged by Studio. The bridge fills in the title as text.
class PlayerComponent < GamingComponent
  def component_mounted
    JS.global[:GamingWeb].ready
    JS.global[:GamePlayer].launch
  end

  def render
    tag(:main, class: 'shell') do
      tag(:header, class: 'player-heading') do
        tag(:h1, id: 'game-title') { 'PicoRubitto' }
        tag(:a, href: 'index.html') { translate_ui('最初から', 'Restart') }
      end
      tag(:div, class: 'player-layout') do
        tag(:section, class: 'machine', 'aria-label' => translate_ui('ゲーム画面', 'Game screen')) do
          tag(:canvas, id: 'screen', width: 320, height: 240)
          tag(:div, class: 'status-row') do
            tag(:span, id: 'runtime-status') { translate_ui('読み込み中…', 'Loading…') }
            tag(:span, id: 'fps-status') { '-- fps' }
          end
        end
        tag(:div, class: 'player-input') do
          controls
          tag(:section, class: 'instructions') do
            tag(:h2) { translate_ui('キーボード', 'Keyboard') }
            tag(:p) { translate_ui('矢印で移動', 'Arrow keys to move') + ' · Z / X → A / B · Q / E → L / R' }
            tag(:p) { 'O → SELECT · P → START' }
            gamepad_settings_button
            tag(:p) { translate_ui('音が出ないときはゲーム画面をクリックしてください。', 'Click the game screen to enable sound.') }
            tag(:p, class: 'player-licenses') do
              tag(:a, href: 'LICENSE', target: '_blank', rel: 'noreferrer') { 'MIT License' }
              tag(:span) { ' · ' }
              tag(:a, href: 'THIRD-PARTY-LICENSES.txt', target: '_blank', rel: 'noreferrer') { translate_ui('サードパーティライセンス', 'Third-party licenses') }
            end
          end
        end
      end
      gamepad_settings_dialog
    end
  end
end
