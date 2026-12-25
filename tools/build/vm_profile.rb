# frozen_string_literal: true

require 'digest'
require 'json'
require 'fileutils'
require 'rbconfig'

module PicoRubyGaming
  # VM optimization changes only picoruby-mruby's compiler. The method
  # cache changes mrb_state's layout, so its define must apply to every gem.
  module VMProfile
    NAMES = %w[size speed].freeze
    DEFAULT = 'speed'.freeze
    DEFAULT_METHOD_CACHE_SIZE = 256
    METHOD_CACHE_SIZES = [0, 64, 128, 256, 512, 1024].freeze
    module_function

    def validate(name, debug: false)
      raise ArgumentError, "unknown VM optimization: #{name}" unless NAMES.include?(name)
      raise ArgumentError, 'VM speed comparison requires a release build' if name == 'speed' && debug
      name
    end

    def default_for(firmware: true, debug: false)
      firmware && !debug ? DEFAULT : 'size'
    end

    def method_cache_default_for(firmware: true, debug: false)
      firmware && !debug ? DEFAULT_METHOD_CACHE_SIZE : 0
    end

    def host_compiler(root)
      exe = RbConfig::CONFIG['EXEEXT']
      names = exe.empty? ? ['mrbc'] : ['mrbc', "mrbc#{exe}"]
      profiles = [DEFAULT, 'size'].uniq
      candidates = []
      profiles.each do |name|
        names.each { |bin| candidates << File.join(build_root(root, name), 'mrbc', 'default', 'bin', bin) }
      end
      (METHOD_CACHE_SIZES - [DEFAULT_METHOD_CACHE_SIZE]).each do |size|
        profiles.each do |name|
          names.each { |bin| candidates << File.join(build_root(root, name, method_cache: size), 'mrbc', 'default', 'bin', bin) }
        end
      end
      # Earlier comparison builds kept cache256 in a suffixed directory.
      profiles.each do |name|
        base = name == 'size' ? 'mruby' : 'mruby-vm-speed'
        names.each { |bin| candidates << File.join(root, "#{base}-method-cache256", 'mrbc', 'default', 'bin', bin) }
      end
      candidates.find { |path| File.file?(path) } || candidates.first
    end

    def firmware_suffix(name, default: DEFAULT)
      validate(name)
      name == default ? '' : "-vm-#{name}"
    end

    def configure(conf, name)
      validate(name)
      return if name == 'size'
      chain_picoruby_mruby_initializer(conf) do |spec|
        spec.cc.flags.flatten!
        spec.cc.flags.reject! { |flag| flag.match?(/\A-O(?:[0-3sgz]|fast)\z/) }
        spec.cc.flags << '-O2'
      end
    end

    def method_cache_size(value)
      size = Integer(value.to_s, 10)
      raise ArgumentError unless METHOD_CACHE_SIZES.include?(size)
      size
    rescue ArgumentError, TypeError
      raise ArgumentError, "method cache entries must be #{METHOD_CACHE_SIZES.join(', ')}"
    end

    def configure_method_cache(conf, value)
      size = method_cache_size(value)
      # This changes sizeof(mrb_state): use build-wide defines for every gem,
      # replacing any default cache entry added by upstream picoruby-mruby.
      apply = proc do |defines|
        defines.reject! { |d| d == 'MRB_NO_METHOD_CACHE' || d.start_with?('MRB_METHOD_CACHE_SIZE=') }
        defines << (size.positive? ? "MRB_METHOD_CACHE_SIZE=#{size}" : 'MRB_NO_METHOD_CACHE')
      end
      apply.call(conf.defines)
      if conf.respond_to?(:gems) && conf.gems && conf.gems['picoruby-mruby']
        chain_picoruby_mruby_initializer(conf) { |spec| apply.call(spec.build.defines) }
      end
    end

    def chain_picoruby_mruby_initializer(conf, &block)
      gem_spec = conf.gems['picoruby-mruby']
      previous = gem_spec.build_config_initializer
      gem_spec.build_config_initializer = proc do |spec|
        previous.call(spec) if previous
        block.call(spec)
      end
    end

    def method_cache_suffix(value, default: DEFAULT_METHOD_CACHE_SIZE)
      size = method_cache_size(value)
      return '' if size == method_cache_size(default)
      size.zero? ? '-method-cache-off' : "-method-cache#{size}"
    end

    def build_root(root, name, method_cache: DEFAULT_METHOD_CACHE_SIZE)
      validate(name)
      File.join(root, (name == 'size' ? 'mruby' : 'mruby-vm-speed') + method_cache_suffix(method_cache))
    end

    # Rake does not necessarily invalidate an existing object when only an
    # environment flag changes. Invalidate the cross target, never the checkout
    # or the host compiler; write this receipt only after a successful build.
    def prepare(target, settings)
      receipt = File.join(target, 'gaming-build.json')
      current = File.file?(receipt) ? JSON.parse(File.read(receipt)) : nil
      return if current == settings
      FileUtils.rm_rf(target)
    rescue JSON::ParserError
      FileUtils.rm_rf(target)
    end

    def record(target, settings)
      File.write(File.join(target, 'gaming-build.json'), JSON.pretty_generate(settings) + "\n")
    end
  end
end
