# frozen_string_literal: true

require 'rbconfig'

if !RbConfig::CONFIG['EXEEXT'].empty?
  # Upstream PicoRuby 4.0.5 sets mrbcfile without exefile(), omitting .exe on Windows.
  if defined?(MRuby::Build) &&
     MRuby::Build.method_defined?(:build_mrbc_exec) &&
     !MRuby::Build.const_defined?(:PICORUBITTO_WINDOWS_MRBC_COMPAT, false)
    MRuby::Build.const_set(:PICORUBITTO_WINDOWS_MRBC_COMPAT, true)
    MRuby::Build.prepend(Module.new do
      def build_mrbc_exec
        super
        self.mrbcfile = exefile("#{build_dir}/bin/mrbc")
      end
    end)
  end

  # Upstream picoruby-mbedtls wraps string defines in POSIX single quotes
  # (KEY='"..."'), which Windows cmd.exe passes literally instead of stripping.
  if defined?(MRuby::Command::Compiler) &&
     !MRuby::Command::Compiler.const_defined?(:PICORUBITTO_WINDOWS_DEFINE_COMPAT, false)
    MRuby::Command::Compiler.const_set(:PICORUBITTO_WINDOWS_DEFINE_COMPAT, true)
    MRuby::Command::Compiler.prepend(Module.new do
      def all_flags(_defines = [], _include_paths = [], _flags = [], compiled: false)
        super.gsub(/-D([A-Za-z_][A-Za-z0-9_]*)='"([^']*)"'/, '-D\1=\"\2\"')
      end
    end)
  end

  # Upstream picoruby-wasm passes POSIX single-quoted JSON arrays to emcc via sh,
  # which Windows cmd.exe splits on spaces and keeps literal single quotes.
  if defined?(Rake::FileUtilsExt) &&
     !Rake::FileUtilsExt.const_defined?(:PICORUBITTO_WINDOWS_SH_COMPAT, false)
    Rake::FileUtilsExt.const_set(:PICORUBITTO_WINDOWS_SH_COMPAT, true)
    Rake::FileUtilsExt.prepend(Module.new do
      def sh(*cmd, &block)
        if cmd.first.is_a?(String) && cmd.first.lstrip.start_with?('emcc ')
          fixed = cmd.first.gsub(/([A-Z0-9_]+)='\[([^\]]*)\]'/) do
            key = Regexp.last_match(1)
            items = Regexp.last_match(2).scan(/"([^"]+)"/).flatten
            "#{key}=#{items.join(',')}"
          end
          cmd = [fixed, *cmd[1..]]
        end
        super(*cmd, &block)
      end
    end)
  end
end
