# XDG
$env.XDG_CONFIG_HOME = ($env.HOME | path join ".config")
$env.FOO = "bar"

# Locale: Rex sets LC_ALL to a BCP-47 id (en-US-u-...), which isn't a POSIX
# locale, so tools fall back to C and pbcopy mangles UTF-8
$env.LC_ALL = "en_US.UTF-8"

# Regenerate an init script only when its generator binary is newer than the
# cached output (brew relinks on upgrade). Spawning these every shell start
# costs ~25ms.
def cache-init [bin: string, out: string, ...args: string, --transform: closure] {
    if not ($bin | path exists) { return }
    let stale = (not ($out | path exists)) or ((ls $bin | get 0.modified) > (ls $out | get 0.modified))
    if $stale {
        let script = (^$bin ...$args | str join)
        let script = if $transform != null { $script | do $transform } else { $script }
        $script | save -f $out
    }
}

# Carapace
$env.CARAPACE_BRIDGES = 'zsh,fish,bash,inshellisense'
mkdir $"($nu.cache-dir)"
cache-init /opt/homebrew/bin/carapace $"($nu.cache-dir)/carapace.nu" _carapace nushell

# Homebrew
let brew_prefix = "/opt/homebrew"
$env.HOMEBREW_PREFIX = $brew_prefix
$env.HOMEBREW_CELLAR = ($brew_prefix | path join "Cellar")
$env.HOMEBREW_REPOSITORY = $brew_prefix

# Erlang/OTP
$env.KERL_BUILD_DOCS = "yes"
$env.KERL_CONFIGURE_OPTIONS = $"--with-ssl=($brew_prefix)/opt/openssl"
$env.ERL_AFLAGS = "-kernel shell_history enabled"

# Python
$env.PYENV_ROOT = ($env.HOME | path join ".pyenv")

# Java
$env.JAVA_HOME = "/usr/libexec/java_home"

# Editors
$env.EDITOR = "nvim"
$env.ELIXIR_EDITOR = "nvim +__LINE__ __FILE__"
$env.VISUAL = $env.EDITOR

# Elixir
$env.MIX_OS_DEPS_COMPILE_PARTITION_COUNT = ((sys cpu | length) / 2 | into string)

# Build flags
$env.LDFLAGS = $"-L($brew_prefix)/opt/icu4c@76/lib"
$env.CPPFLAGS = $"-I($brew_prefix)/opt/icu4c@76/include"
$env.PKG_CONFIG_PATH = $"($brew_prefix)/opt/icu4c@76/lib/pkgconfig"

# Bun
$env.BUN_INSTALL = ($env.HOME | path join ".bun")

# PATH
$env.PATH = (
    $env.PATH
    | prepend $"($brew_prefix)/sbin"
    | prepend $"($brew_prefix)/bin"
    | prepend $"($env.HOME)/.cargo/bin"
    | prepend $"($env.HOME)/.local/share/bob/nvim-bin"
    | prepend $"($brew_prefix)/opt/postgresql@18/bin"
    | prepend $"($brew_prefix)/opt/qt@5/bin"
    | prepend $"($env.HOME)/scripts"
    | prepend $"($brew_prefix)/opt/icu4c@76/bin"
    | prepend $"($brew_prefix)/opt/icu4c@76/sbin"
    | prepend $"($env.HOME)/.local/bin"
    | prepend $"($env.HOME)/.bun/bin"
    | prepend $"($env.HOME)/.sst/bin"
    | prepend $"($env.HOME)/.blood/bin"
    | prepend "/Applications/Obsidian.app/Contents/MacOS"
    | prepend $"($env.HOME)/dev/ai/plz"
    | prepend "/usr/local/bin"
    | uniq
)

# Source API keys from ~/.envrc
if ($env.HOME | path join ".envrc" | path exists) {
    open ($env.HOME | path join ".envrc")
    | lines
    | where {|line| ($line | str trim) starts-with "export " }
    | each {|line|
        let kv = ($line | str replace "export " "" | split column "=" name value | first)
        {($kv.name): $kv.value}
    }
    | reduce {|it, acc| $acc | merge $it}
    | load-env
}

# Generate starship.nu for config.nu to source. Bake in the continuation prompt
# (starship's default dim "∙ ") instead of spawning starship for it at startup.
cache-init /opt/homebrew/bin/starship ($nu.default-config-dir | path join "starship.nu") init nu --transform {
    str replace -r '\(\s*\^\S*starship prompt --continuation\s*\)' '"\e[90m∙\e[0m "'
}

# Generate mise.nu for config.nu to source. `mise activate` hard-codes a
# snapshot of $env.PATH (plus its shims dir); swap that for a plain prepend of
# the shims dir so the output is cacheable.
# Also drop the pre_prompt hook so `mise hook-env` (~17ms) runs on cd, not on
# every prompt. Trade-off: editing a mise.toml in place needs a cd to apply.
cache-init $"($brew_prefix)/bin/mise" ($nu.default-config-dir | path join "mise.nu") activate nu --transform {
    str replace -r r##'\$env\.PATH = \(r#'([^:']*/mise/shims)[^']*'# \| split row \(char esep\)\)'## r##'$$env.PATH = ($$env.PATH | prepend r#'${1}'#)'##
    | str replace 'add-hook hooks.pre_prompt $mise_hook' ''
}

# pnpm
$env.PNPM_HOME = "/Users/zachdaniel/Library/pnpm"
$env.PATH = ($env.PATH | split row (char esep) | prepend $env.PNPM_HOME )
# pnpm end
