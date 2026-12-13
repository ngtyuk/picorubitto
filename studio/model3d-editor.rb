# Direct vertex/edge/face 3D mesh editor for Game::ThreeD::Model.
class Model3DEditorComponent < GamingComponent
  SHAPES = [
    ['box',        '直方体', 'Box'],
    ['pyramid',    '四角錐', 'Pyramid'],
    ['prism',      '三角柱', 'Prism'],
    ['octahedron', '八面体', 'Octahedron'],
    ['plane',      '板',     'Plane']
  ].freeze

  PRESETS = [
    ['cube',    '立方体', 'Cube'],
    ['pyramid', '四角錐', 'Pyramid'],
    ['ruby',    'Ruby',   'Ruby'],
    ['ship',    '宇宙船', 'Starship'],
    ['house',   '家',     'House'],
    ['empty',   '空(3頂点)', 'Blank']
  ].freeze

  PALETTE = %w[
    #cd654e #efc28f #f4d477 #8da56d #355438 #76a9b8
    #315c78 #bd839b #75446c #fffaf0 #a99a86 #493b32
  ].freeze

  def initialize_state
    { ui: {
      'name' => 'cube', 'mode' => 'vertex', 'axisLock' => 'free', 'inspectTab' => 'vertices',
      'paintColor' => '#8da56d', 'edgeColor' => '#493b32', 'depthTest' => true,
      'orthographic' => false, 'autoRotate' => false, 'showGrid' => true,
      'showVertices' => true, 'showVertexIds' => true, 'showBackfaces' => false,
      'codeMode' => 'definition',
      'undo' => false, 'redo' => false,
      'vertices' => [], 'edges' => [], 'triangles' => [],
      'selectedVertex' => 0, 'selectedEdge' => -1, 'selectedTriangle' => -1,
      'pendingHint' => '',
      'statsLabel' => '頂点 8/256 · 三角形 12/1024 · 辺 12/2048 · 336 B',
      'overLimit' => false, 'code' => '', 'message' => '', 'error' => false
    } }
  end

  def m3d_bridge
    JS.global[:StudioBridge][:model3d]
  end

  def component_mounted
    listen('model3d-state') { |data| patch(ui: data) }
  end

  def component_updated
    m3d_bridge.renderCanvases if m3d_bridge
  end

  def render_vertex_panel
    verts = state[:ui]['vertices'] || []
    sel = state[:ui]['selectedVertex'].to_i
    can_add = verts.length < 256
    can_del = verts.length > 1 && sel >= 0 && sel < verts.length

    tag(:div, class: 'm3d-subpanel') do
      tag(:div, class: 'm3d-sub-actions') do
        tag(:button, id: 'm3d-add-vertex', class: 'button m3d-mini-btn', type: 'button', disabled: !can_add,
            onclick: -> { m3d_bridge.addVertex }) { translate_ui('+ 頂点追加', '+ Add vertex') }
        tag(:button, id: 'm3d-dup-vertex', class: 'button m3d-mini-btn', type: 'button', disabled: !can_add || sel < 0,
            onclick: -> { m3d_bridge.duplicateVertex }) { translate_ui('複製', 'Duplicate') }
        tag(:button, id: 'm3d-del-vertex', class: 'button m3d-mini-btn m3d-remove-btn', type: 'button', disabled: !can_del,
            onclick: -> { m3d_bridge.removeVertex(sel) }) { translate_ui('削除', 'Delete') }
      end

      if sel >= 0 && sel < verts.length
        sel_v = verts[sel]
        tag(:div, class: 'm3d-coord-box') do
          tag(:div, class: 'm3d-coord-title') { translate_ui("選択中の頂点 ##{sel}", "Selected vertex ##{sel}") }
          tag(:div, class: 'm3d-coord-grid') do
            [['x', 'X', 0], ['y', 'Y', 1], ['z', 'Z', 2]].each do |key, label, axis_idx|
              tag(:label, class: 'm3d-num-field') do
                tag(:span) { label }
                tag(:input, id: "m3d-v#{key}", type: 'number', step: '0.1', min: '-32768', max: '32768',
                    value: sel_v[axis_idx].to_s,
                    onchange: ->(event) { m3d_bridge.updateVertexCoord(key, event.target[:value].to_s) })
              end
            end
          end
        end
      end

      tag(:div, class: 'm3d-item-list', role: 'list', 'aria-label' => translate_ui('頂点一覧', 'Vertex list')) do
        verts.each_with_index do |v, idx|
          selected = (idx == sel)
          tag(:div, class: "m3d-item-row #{selected ? 'selected' : ''}", key: "v#{idx}", role: 'listitem') do
            tag(:button, class: 'm3d-item-select', type: 'button', 'aria-pressed' => selected.to_s,
                onclick: -> { m3d_bridge.selectVertex(idx) }) do
              tag(:span, class: 'm3d-item-idx') { "v#{idx}" }
              tag(:span, class: 'm3d-item-val') { "(#{v[0]}, #{v[1]}, #{v[2]})" }
            end
            tag(:button, class: 'button m3d-mini-btn m3d-remove-btn', type: 'button', disabled: verts.length <= 1,
                onclick: -> { m3d_bridge.removeVertex(idx) }) { translate_ui('削除', 'Delete') }
          end
        end
      end
    end
  end

  def render_edge_panel
    edges = state[:ui]['edges'] || []
    sel = state[:ui]['selectedEdge'].to_i
    v_max = [(state[:ui]['vertices'] || []).length - 1, 0].max

    tag(:div, class: 'm3d-subpanel') do
      tag(:form, class: 'm3d-add-form', onsubmit: ->(event) { event.preventDefault; m3d_bridge.addEdgeFromInputs }) do
        tag(:label, class: 'm3d-idx-field') do
          tag(:span) { 'A' }
          tag(:input, id: 'm3d-edge-a', type: 'number', min: '0', max: v_max.to_s, value: '0')
        end
        tag(:label, class: 'm3d-idx-field') do
          tag(:span) { 'B' }
          tag(:input, id: 'm3d-edge-b', type: 'number', min: '0', max: v_max.to_s, value: (v_max > 0 ? '1' : '0'))
        end
        tag(:button, id: 'm3d-add-edge-btn', class: 'button m3d-mini-btn', type: 'submit') { translate_ui('+ 辺を追加', '+ Add edge') }
      end

      tag(:div, class: 'm3d-sub-actions') do
        tag(:button, id: 'm3d-gen-edges', class: 'button m3d-mini-btn', type: 'button',
            onclick: -> { m3d_bridge.generateEdges }) { translate_ui('面から辺を生成', 'Edges from faces') }
        tag(:button, id: 'm3d-clear-edges', class: 'button m3d-mini-btn m3d-remove-btn', type: 'button',
            disabled: edges.empty?,
            onclick: -> { m3d_bridge.clearEdges }) { translate_ui('辺を全消去', 'Clear edges') }
      end

      tag(:div, class: 'm3d-item-list', role: 'list', 'aria-label' => translate_ui('辺一覧', 'Edge list')) do
        if edges.empty?
          tag(:p, class: 'hint') { translate_ui('辺がありません。「辺をつなぐ」または「面から辺を生成」で追加できます。', 'No edges. Use Connect edge or Edges from faces.') }
        else
          edges.each_with_index do |e, idx|
            selected = (idx == sel)
            tag(:div, class: "m3d-item-row #{selected ? 'selected' : ''}", key: "e#{idx}", role: 'listitem') do
              tag(:button, class: 'm3d-item-select', type: 'button', 'aria-pressed' => selected.to_s,
                  onclick: -> { m3d_bridge.selectEdge(idx) }) do
                tag(:span, class: 'm3d-item-idx') { "e#{idx}" }
                tag(:span, class: 'm3d-item-val') { "v#{e[0]} — v#{e[1]}" }
              end
              tag(:button, class: 'button m3d-mini-btn', type: 'button',
                  title: translate_ui('中点に頂点を追加して辺を2分割', 'Split edge at midpoint'),
                  onclick: -> { m3d_bridge.subdivideEdge(idx) }) { translate_ui('分割', 'Split') }
              tag(:button, class: 'button m3d-mini-btn m3d-remove-btn', type: 'button',
                  onclick: -> { m3d_bridge.removeEdge(idx) }) { translate_ui('削除', 'Delete') }
            end
          end
        end
      end
    end
  end

  def render_face_panel
    tris = state[:ui]['triangles'] || []
    sel = state[:ui]['selectedTriangle'].to_i
    v_max = [(state[:ui]['vertices'] || []).length - 1, 0].max

    tag(:div, class: 'm3d-subpanel') do
      tag(:form, class: 'm3d-add-form', onsubmit: ->(event) { event.preventDefault; m3d_bridge.addFaceFromInputs }) do
        [['a', '0'], ['b', v_max >= 1 ? '1' : '0'], ['c', v_max >= 2 ? '2' : '0']].each do |axis, default_val|
          tag(:label, class: 'm3d-idx-field') do
            tag(:span) { axis.upcase }
            tag(:input, id: "m3d-face-#{axis}", type: 'number', min: '0', max: v_max.to_s, value: default_val)
          end
        end
        tag(:button, id: 'm3d-add-face-btn', class: 'button m3d-mini-btn', type: 'submit') { translate_ui('+ 面を追加', '+ Add face') }
      end

      tag(:div, class: 'm3d-item-list', role: 'list', 'aria-label' => translate_ui('面一覧', 'Face list')) do
        if tris.empty?
          tag(:p, class: 'hint') { translate_ui('面がありません。「面を張る」で3頂点をクリックして作成できます。', 'No faces. Use Add face and click 3 vertices.') }
        else
          tris.each_with_index do |tri, idx|
            selected = (idx == sel)
            tag(:div, class: "m3d-item-row #{selected ? 'selected' : ''}", key: "t#{idx}", role: 'listitem') do
              tag(:button, class: 'm3d-item-select', type: 'button', 'aria-pressed' => selected.to_s,
                  onclick: -> { m3d_bridge.selectTriangle(idx) }) do
                tag(:span, class: 'm3d-swatch-dot', style: "--part-color: #{tri['color']}", 'aria-hidden' => 'true')
                tag(:span, class: 'm3d-item-idx') { "f#{idx}" }
                tag(:span, class: 'm3d-item-val') { "(v#{tri['a']}, v#{tri['b']}, v#{tri['c']})" }
              end
              tag(:button, class: 'button m3d-mini-btn', type: 'button',
                  title: translate_ui('面の表裏を反転', 'Flip face winding'),
                  onclick: -> { m3d_bridge.flipTriangle(idx) }) { translate_ui('反転', 'Flip') }
              tag(:button, class: 'button m3d-mini-btn m3d-remove-btn', type: 'button',
                  onclick: -> { m3d_bridge.removeTriangle(idx) }) { translate_ui('削除', 'Delete') }
            end
          end
        end
      end
    end
  end

  def render
    verts = state[:ui]['vertices'] || []
    edges = state[:ui]['edges'] || []
    tris = state[:ui]['triangles'] || []
    inspect_tab = state[:ui]['inspectTab'] || 'vertices'

    tag(:section, { 'id' => 'model3d-panel', 'class' => 'panel tool-panel m3d-panel', 'aria-labelledby' => 'm3d-title' }) do
      tag(:header, { 'class' => 'panel-heading' }) do
        tag(:h2, { 'id' => 'm3d-title' }) { translate_ui('3Dモデルエディタ', '3D model editor') }
        tag(:div, { 'class' => 'm3d-head-actions' }) do
          tag(:span, { 'id' => 'm3d-stats-badge', 'class' => "m3d-stats-badge #{state[:ui]['overLimit'] ? 'error' : ''}" }) { state[:ui]['statsLabel'].to_s }
          tag(:button, { 'id' => 'm3d-close', 'class' => 'button', 'type' => 'button', onclick: -> { m3d_bridge.close } }) { translate_ui('コードに戻る', 'Back to code') }
        end
      end

      tag(:div, { 'class' => 'm3d-body' }) do
        tag(:div, { 'class' => 'm3d-toolbar' }) do
          tag(:div, { 'class' => 'm3d-toolbar-left' }) do
            tag(:label) do
              tag(:span) { translate_ui('モデル名', 'Model name') }
              tag(:input, { 'id' => 'm3d-name', 'value' => 'cube', 'maxlength' => '40', 'autocomplete' => 'off',
                  oninput: -> { m3d_bridge.rename } })
            end
            tag(:button, { 'id' => 'm3d-undo', 'class' => 'button', 'type' => 'button',
                disabled: !state[:ui]['undo'], onclick: -> { m3d_bridge.undo } }) { translate_ui('戻す', 'Undo') }
            tag(:button, { 'id' => 'm3d-redo', 'class' => 'button', 'type' => 'button',
                disabled: !state[:ui]['redo'], onclick: -> { m3d_bridge.redo } }) { translate_ui('やり直す', 'Redo') }
          end
          tag(:div, { 'class' => 'm3d-presets', 'role' => 'group', 'aria-label' => translate_ui('ひな形', 'Presets') }) do
            tag(:span, { 'class' => 'm3d-preset-label' }) { translate_ui('ひな形:', 'Preset:') }
            PRESETS.each do |id, ja, en|
              tag(:button, { 'class' => 'button m3d-mini-btn', 'type' => 'button',
                  onclick: -> { m3d_bridge.loadPreset(id) } }) { translate_ui(ja, en) }
            end
          end
        end

        tag(:div, { 'class' => 'm3d-workspace' }) do
          # Left column: 3D canvas + direct mesh editing tools
          tag(:div, { 'class' => 'm3d-preview-col' }) do
            tag(:div, { 'class' => 'm3d-mode-bar' }) do
              tag(:div, { 'class' => 'm3d-mode-buttons', 'role' => 'group', 'aria-label' => translate_ui('編集ツール', 'Edit tools') }) do
                [
                  ['vertex',     '頂点選択・移動', 'Move vertex'],
                  ['add-vertex', '頂点を追加',     'Add vertex'],
                  ['edge',       '辺をつなぐ',     'Connect edge'],
                  ['face',       '面を張る',       'Add face'],
                  ['paint',      '面を塗る',       'Paint face']
                ].each do |mode_id, ja, en|
                  tag(:button, { 'id' => "m3d-mode-#{mode_id}", 'class' => 'button m3d-mini-btn', 'type' => 'button',
                      'aria-pressed' => (state[:ui]['mode'] == mode_id).to_s,
                      onclick: -> { m3d_bridge.setMode(mode_id) } }) { translate_ui(ja, en) }
                end
              end
              if state[:ui]['mode'] == 'vertex'
                tag(:div, { 'class' => 'm3d-axis-lock', 'role' => 'group', 'aria-label' => translate_ui('移動軸', 'Move axis') }) do
                  tag(:span, { 'class' => 'm3d-preset-label' }) { translate_ui('移動軸:', 'Axis:') }
                  [['free', '自由', 'Free'], ['x', 'X', 'X'], ['y', 'Y', 'Y'], ['z', 'Z', 'Z']].each do |axis, ja, en|
                    tag(:button, { 'class' => 'button m3d-mini-btn', 'type' => 'button',
                        'aria-pressed' => (state[:ui]['axisLock'] == axis).to_s,
                        onclick: -> { m3d_bridge.setAxisLock(axis) } }) { translate_ui(ja, en) }
                  end
                end
              end
            end

            tag(:div, { 'class' => 'm3d-palette-bar' }) do
              tag(:span, { 'class' => 'm3d-preset-label' }) { translate_ui('面の色:', 'Face color:') }
              tag(:div, { 'class' => 'm3d-palette', 'role' => 'group', 'aria-label' => translate_ui('面の色', 'Face color') }) do
                tag(:input, { 'id' => 'm3d-paint-color', 'type' => 'color', 'value' => '#8da56d',
                    'aria-label' => translate_ui('面の色を選択', 'Choose face color'),
                    oninput: ->(event) { m3d_bridge.setPaintColor(event.target[:value].to_s) } })
                PALETTE.each do |color|
                  tag(:button, { 'class' => 'm3d-swatch', 'type' => 'button', 'style' => "--swatch: #{color}",
                      'aria-label' => color, 'aria-pressed' => (state[:ui]['paintColor'] == color).to_s,
                      onclick: -> { m3d_bridge.setPaintColor(color) } })
                end
              end
            end

            tag(:div, { 'class' => 'm3d-canvas-wrap' }) do
              tag(:canvas, { 'id' => 'm3d-canvas', 'width' => '520', 'height' => '390', 'tabindex' => '0', 'role' => 'img',
                  'aria-label' => translate_ui('3Dメッシュプレビュー。背景ドラッグで回転、頂点ドラッグで移動、ホイールで拡大縮小',
                                               '3D mesh preview. Drag background to orbit, drag vertex to move, scroll to zoom') })
            end

            if !state[:ui]['pendingHint'].to_s.empty?
              tag(:p, { 'class' => 'm3d-pending-hint', 'role' => 'status' }) { state[:ui]['pendingHint'].to_s }
            end

            tag(:div, { 'class' => 'm3d-view-bar' }) do
              tag(:div, { 'class' => 'm3d-camera-buttons' }) do
                tag(:button, { 'id' => 'm3d-proj-persp', 'class' => 'button m3d-mini-btn', 'type' => 'button',
                    'aria-pressed' => (!state[:ui]['orthographic']).to_s,
                    onclick: -> { m3d_bridge.setProjection('perspective') } }) { translate_ui('透視', 'Persp') }
                tag(:button, { 'id' => 'm3d-proj-ortho', 'class' => 'button m3d-mini-btn', 'type' => 'button',
                    'aria-pressed' => (!!state[:ui]['orthographic']).to_s,
                    onclick: -> { m3d_bridge.setProjection('orthographic') } }) { translate_ui('平行投影', 'Ortho') }
                [['reset', '斜め', 'Iso'], ['front', '正面', 'Front'], ['side', '横', 'Side'], ['top', '上', 'Top']].each do |view, ja, en|
                  tag(:button, { 'id' => "m3d-view-#{view}", 'class' => 'button m3d-mini-btn', 'type' => 'button',
                      onclick: -> { m3d_bridge.setCameraView(view) } }) { translate_ui(ja, en) }
                end
                [['left', '←90°'], ['right', '→90°'], ['up', '↑90°'], ['down', '↓90°']].each do |dir, label|
                  tag(:button, { 'id' => "m3d-rot-#{dir}", 'class' => 'button m3d-mini-btn', 'type' => 'button',
                      'aria-label' => translate_ui("カメラを#{label}回転", "Rotate camera #{label}"),
                      onclick: -> { m3d_bridge.rotateCamera90(dir) } }) { label }
                end
              end
              tag(:div, { 'class' => 'm3d-view-options' }) do
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:input, { 'id' => 'm3d-show-verts', 'type' => 'checkbox', 'checked' => !!state[:ui]['showVertices'],
                      onchange: -> { m3d_bridge.syncViewOptions } })
                  tag(:span) { translate_ui('頂点点', 'Vertices') }
                end
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:input, { 'id' => 'm3d-show-vids', 'type' => 'checkbox', 'checked' => !!state[:ui]['showVertexIds'],
                      onchange: -> { m3d_bridge.syncViewOptions } })
                  tag(:span) { translate_ui('番号', 'IDs') }
                end
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:input, { 'id' => 'm3d-show-backfaces', 'type' => 'checkbox', 'checked' => !!state[:ui]['showBackfaces'],
                      onchange: -> { m3d_bridge.syncViewOptions } })
                  tag(:span) { translate_ui('裏面表示', 'Backfaces') }
                end
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:input, { 'id' => 'm3d-autorotate', 'type' => 'checkbox', 'checked' => !!state[:ui]['autoRotate'],
                      onchange: -> { m3d_bridge.syncViewOptions } })
                  tag(:span) { translate_ui('自動回転', 'Spin') }
                end
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:input, { 'id' => 'm3d-grid', 'type' => 'checkbox', 'checked' => !!state[:ui]['showGrid'],
                      onchange: -> { m3d_bridge.syncViewOptions } })
                  tag(:span) { translate_ui('軸・グリッド', 'Axes & grid') }
                end
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:span) { translate_ui('辺の色', 'Edge color') }
                  tag(:input, { 'id' => 'm3d-edge-color', 'type' => 'color', 'value' => '#493b32',
                      onchange: ->(event) { m3d_bridge.setEdgeColor(event.target[:value].to_s) } })
                end
                tag(:label, { 'class' => 'm3d-check' }) do
                  tag(:input, { 'id' => 'm3d-depthtest', 'type' => 'checkbox', 'checked' => !!state[:ui]['depthTest'],
                      onchange: -> { m3d_bridge.syncDepthTest } })
                  tag(:span) { translate_ui('辺の深度判定', 'Edge depth') }
                end
              end
            end

            tag(:p, { 'class' => 'm3d-help-line' }) do
              translate_ui(
                '背景ドラッグで視点回転 · 頂点ドラッグで移動（Shiftで0.25スナップ）· 辺をつなぐ：2頂点クリック · 面を張る：3頂点クリック · 面を塗る：右クリックで反転',
                'Drag background to orbit · Drag vertex to move (Shift snaps 0.25) · Connect edge: click 2 verts · Add face: click 3 verts · Paint: right-click flips face'
              )
            end
          end

          # Right column: shape adder + vertex / edge / face inspector
          tag(:div, { 'class' => 'm3d-parts-col' }) do
            tag(:div, { 'class' => 'm3d-add-section' }) do
              tag(:h3) { translate_ui('基本形状を追加', 'Append shape') }
              tag(:div, { 'class' => 'm3d-add-buttons' }) do
                SHAPES.each do |id, ja, en|
                  tag(:button, { 'id' => "m3d-add-#{id}", 'class' => 'button m3d-mini-btn', 'type' => 'button',
                      onclick: -> { m3d_bridge.addShape(id) } }) { "+ #{translate_ui(ja, en)}" }
                end
              end
            end

            tag(:div, { 'class' => 'm3d-inspector-card' }) do
              tag(:div, { 'class' => 'm3d-subtabs', 'role' => 'tablist', 'aria-label' => translate_ui('要素の切り替え', 'Mesh elements') }) do
                [
                  ['vertices',  translate_ui("頂点 (#{verts.length})", "Vertices (#{verts.length})")],
                  ['edges',     translate_ui("辺 (#{edges.length})",    "Edges (#{edges.length})")],
                  ['triangles', translate_ui("面 (#{tris.length})",     "Faces (#{tris.length})")]
                ].each do |tab_id, label|
                  tag(:button, { 'id' => "m3d-subtab-#{tab_id}", 'class' => 'button m3d-mini-btn m3d-subtab', 'type' => 'button',
                      'aria-pressed' => (inspect_tab == tab_id).to_s,
                      onclick: -> { m3d_bridge.setInspectTab(tab_id) } }) { label }
                end
              end

              if inspect_tab == 'vertices'
                render_vertex_panel
              elsif inspect_tab == 'edges'
                render_edge_panel
              else
                render_face_panel
              end
            end
          end
        end

        # Generated Ruby code output
        tag(:div, { 'class' => 'm3d-code-section' }) do
          tag(:div, { 'class' => 'm3d-code-header' }) do
            tag(:h3) { translate_ui('生成された Ruby コード', 'Generated Ruby code') }
            tag(:div, { 'class' => 'm3d-code-mode', 'role' => 'group', 'aria-label' => translate_ui('出力形式', 'Code format') }) do
              tag(:button, { 'id' => 'm3d-code-def', 'class' => 'button m3d-mini-btn', 'type' => 'button',
                  'aria-pressed' => (state[:ui]['codeMode'] == 'definition').to_s,
                  onclick: -> { m3d_bridge.setCodeMode('definition') } }) { translate_ui('モデル定義のみ', 'Model only') }
              tag(:button, { 'id' => 'm3d-code-sample', 'class' => 'button m3d-mini-btn', 'type' => 'button',
                  'aria-pressed' => (state[:ui]['codeMode'] == 'standalone').to_s,
                  onclick: -> { m3d_bridge.setCodeMode('standalone') } }) { translate_ui('実行サンプル付き', 'Standalone sample') }
            end
          end
          tag(:pre, { 'class' => 'm3d-code-preview' }) do
            tag(:code, { 'id' => 'm3d-code' }) { state[:ui]['code'].to_s }
          end
        end

        tag(:p, { 'id' => 'm3d-status', 'class' => "m3d-status #{state[:ui]['error'] ? 'error' : ''}",
            'role' => 'status', 'aria-live' => 'polite' }) { state[:ui]['message'].to_s }
      end

      tag(:footer, { 'class' => 'm3d-footer' }) do
        tag(:label, { 'class' => 'button upload-label' }) do
          tag(:span) { translate_ui('JSONを開く', 'Open JSON') }
          tag(:input, { 'id' => 'm3d-import', 'class' => 'file-input', 'type' => 'file', 'accept' => '.json,application/json',
              'aria-label' => translate_ui('JSONを開く', 'Open JSON'), onchange: -> { m3d_bridge.importJson } })
        end
        tag(:button, { 'id' => 'm3d-export-json', 'class' => 'button', 'type' => 'button',
            onclick: -> { m3d_bridge.downloadJson } }) { translate_ui('JSON保存', 'Save JSON') }
        tag(:button, { 'id' => 'm3d-copy-code', 'class' => 'button', 'type' => 'button',
            disabled: state[:ui]['overLimit'],
            onclick: -> { m3d_bridge.copyCode } }) { translate_ui('コードをコピー', 'Copy code') }
        tag(:button, { 'id' => 'm3d-insert-code', 'class' => 'button', 'type' => 'button',
            disabled: state[:ui]['overLimit'],
            onclick: -> { m3d_bridge.insertCode } }) { translate_ui('main.rb に追加', 'Append to main.rb') }
        tag(:button, { 'id' => 'm3d-try-sample', 'class' => 'button button-primary', 'type' => 'button',
            disabled: state[:ui]['overLimit'],
            onclick: -> { m3d_bridge.trySample } }) { translate_ui('サンプルで試す', 'Try in main.rb') }
      end
    end
  end
end
