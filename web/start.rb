Funicular.env = 'production'
page = JS.global[:GamingWeb][:page].to_s
component = case page
            when 'player' then PlayerComponent
            when 'studio' then StudioComponent
            when 'runner' then RunnerComponent
            when 'docs' then DocsComponent
            else EmulatorComponent
            end
Funicular.start(component, container: 'app')
