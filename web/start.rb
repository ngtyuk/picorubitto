Funicular.env = 'production'
page = JS.global[:GamingWeb][:page].to_s
component = case page
            when 'player' then PlayerComponent
            when 'studio' then StudioComponent
            when 'pixel' then PixelPageComponent
            when 'model3d' then Model3DPageComponent
            when 'bgm' then BgmPageComponent
            when 'runner' then RunnerComponent
            when 'docs' then DocsComponent
            else EmulatorComponent
            end
Funicular.start(component, container: 'app')
