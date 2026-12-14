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
            tag(:h2) { translate_ui('ゲームパッド', 'Gamepad') }
            tag(:p, id: 'pad-status', role: 'status')
            tag(:p) { translate_ui('十字キー・左スティックで移動。右側の下ボタンがA、右ボタンがBです。', 'Move with the D-pad or left stick. The bottom face button is A and the right one is B.') }
            tag(:p) { translate_ui('音が出ないときはゲーム画面をクリックしてください。', 'Click the game screen to enable sound.') }
          end
        end
      end
    end
  end
end
