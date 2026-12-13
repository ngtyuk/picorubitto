# Shared Funicular shell for standalone Studio tool pages (pixel, model3d, bgm).
class ToolPageComponent < GamingComponent
  def bridge
    JS.global[:StudioBridge]
  end

  def component_mounted
    bridge.start
  end

  def active_page_id
    'code'
  end

  def render_tool_body; end

  def render
    current = active_page_id
    tag(:div) do
      tag(:header, { 'class' => 'topbar' }) do
        tag(:div, { 'class' => 'brand' }) do
          brand('https://github.com/ngtyuk/picorubitto')
          tag(:h1) { tag(:a, { 'href' => './' }) { 'Studio' } }
          tag(:a, { 'href' => 'docs.html', 'class' => 'docs-link', 'target' => '_blank', 'rel' => 'noopener' }) { translate_ui('ドキュメント', 'Docs') }
        end
        tag(:div, { 'class' => 'toolbar', 'aria-label' => translate_ui('ツール操作', 'Tool actions') }) do
          tag(:span, { 'id' => 'tool-save-status', 'class' => 'muted' }) { translate_ui('自動保存', 'Saved automatically') }
          tag(:button, { 'id' => 'change-language', 'class' => 'button button-quiet', 'type' => 'button',
              'aria-label' => translate_ui('英語に切り替え', 'Switch to Japanese'),
              onclick: -> { bridge.changeLanguage } }) { translate_ui('English', '日本語') }
        end
      end
      tag(:nav, { 'class' => 'workspace-tabs', 'aria-label' => translate_ui('画面切り替え', 'Switch workspace') }) do
        [
          ['code',    './',           translate_ui('コード', 'Code')],
          ['pixel',   'pixel.html',   translate_ui('ドット絵', 'Pixel art')],
          ['model3d', 'model3d.html', translate_ui('3Dモデル', '3D model')],
          ['bgm',     'bgm.html',     'BGM']
        ].each do |id, href, label|
          attrs = { 'id' => "tab-#{id}", 'class' => 'workspace-tab', 'href' => href }
          attrs['aria-current'] = 'page' if current == id
          tag(:a, attrs) { label }
        end
      end
      tag(:main, { 'class' => 'tool-workspace' }) do
        render_tool_body
      end
    end
  end
end

class PixelPageComponent < ToolPageComponent
  def active_page_id
    'pixel'
  end

  def render_tool_body
    component(PixelEditorComponent)
  end
end

class Model3DPageComponent < ToolPageComponent
  def active_page_id
    'model3d'
  end

  def render_tool_body
    component(Model3DEditorComponent)
  end
end

class BgmPageComponent < ToolPageComponent
  def active_page_id
    'bgm'
  end

  def render_tool_body
    component(BgmEditorComponent)
  end
end
