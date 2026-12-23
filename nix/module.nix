{ server }:
{
  config,
  lib,
  pkgs,
  ...
}:
let
  inherit (lib) mkOption types;
  cfg = config.services.kemiri-assistant;
  name = "kemiri-assistant";
  command = import ./command.nix {
    inherit server pkgs;
    inherit (cfg) programs dataDir;
  };
  env = {
    PORT = toString cfg.port;
    HOST = cfg.listenAddress;
    KEMIRI_ASSISTANT_PUBLIC_URLS = lib.concatStringsSep "," cfg.publicUrls;
    KEMIRI_ASSISTANT_NOTES = cfg.notesDir;
    KEMIRI_ASSISTANT_TIME_ZONE = cfg.timeZone;
    KEMIRI_ASSISTANT_PAIRING_LOG = "hint";
  };
  admin = pkgs.writeShellScriptBin name ''
    set -eu
    case "''${1:-}" in
      pair|doctor)
        if (( EUID != 0 )); then echo "Run sudo ${name} $1" >&2; exit 1; fi
        cd /
        exec ${pkgs.util-linux}/bin/runuser -u ${name} -- ${pkgs.coreutils}/bin/env -i \
          ${lib.escapeShellArgs (lib.mapAttrsToList (k: v: "${k}=${v}") env)} \
          ${command}/bin/${name} "$1" ;;
      status) exec ${pkgs.systemd}/bin/systemctl status ${name} ;;
      logs) shift; exec ${pkgs.systemd}/bin/journalctl -u ${name} "$@" ;;
      service) if [[ ''${2:-} == status ]]; then exec "$0" status; fi
        echo 'Manage services.kemiri-assistant.enable in the NixOS configuration.' >&2; exit 1 ;;
      update) echo 'Update the flake input and switch to the new NixOS configuration.' >&2; exit 1 ;;
      *) echo 'Usage: kemiri-assistant pair|doctor|status|logs' >&2; exit 1 ;;
    esac
  '';
  folder = types.addCheck (types.strMatching "/[a-zA-Z0-9._/-]+") (
    p:
    builtins.all (
      c:
      !builtins.elem c [
        "."
        ".."
        ""
      ]
    ) (builtins.tail (lib.splitString "/" p))
  );
in
{
  options.services.kemiri-assistant = {
    enable = lib.mkEnableOption "Kemiri Assistant";
    port = mkOption {
      type = types.port;
      default = 3000;
    };
    listenAddress = mkOption {
      type = types.str;
      default = "127.0.0.1";
    };
    publicUrls = mkOption {
      type = types.nonEmptyListOf types.str;
      default = [ "http://127.0.0.1:${toString cfg.port}" ];
      description = "Trusted addresses, without trailing slashes. Use HTTPS off loopback.";
    };
    timeZone = mkOption {
      type = types.str;
      default = if config.time.timeZone == null then "UTC" else config.time.timeZone;
    };
    dataDir = mkOption {
      type = folder;
      default = "/var/lib/${name}";
    };
    notesDir = mkOption {
      type = folder;
      default = "${cfg.dataDir}/notes";
    };
    environmentFile = mkOption {
      type = types.nullOr (
        types.addCheck types.str (
          p: !builtins.hasContext p && lib.hasPrefix "/" p && !lib.hasPrefix "/nix/store/" p
        )
      );
      default = null;
      description = "Absolute path to a private systemd EnvironmentFile, outside the store.";
    };
    programs = mkOption {
      type = types.listOf (
        types.enum [
          "browser"
          "plot"
          "voice"
        ]
      );
      default = [
        "browser"
        "plot"
      ];
      description = "Include Chromium, Python with matplotlib, or FFmpeg.";
    };
  };
  config = lib.mkIf cfg.enable {
    assertions = [
      {
        assertion =
          cfg.notesDir == "${cfg.dataDir}/notes"
          || !(
            lib.hasPrefix "${cfg.notesDir}/" "${cfg.dataDir}/"
            || lib.hasPrefix "${cfg.dataDir}/" "${cfg.notesDir}/"
          );
        message = "Use the default notes directory or a separate vault outside the data directory.";
      }
    ];
    users.groups.${name} = { };
    users.users.${name} = {
      isSystemUser = true;
      group = name;
      home = cfg.dataDir;
    };
    systemd.tmpfiles.rules = [ "d ${cfg.dataDir} 0700 ${name} ${name} -" ];
    environment.systemPackages = [ admin ];
    systemd.services.${name} = {
      description = "Kemiri Assistant";
      wantedBy = [ "multi-user.target" ];
      after = [
        "network.target"
        "register-nix-paths.service"
      ];
      environment = env;
      serviceConfig = {
        User = name;
        Group = name;
        UMask = "0077";
        ExecStart = "${command}/bin/${name} serve";
        Restart = "on-failure";
        RestartSec = 5;
        ProtectSystem = "strict";
        ProtectHome = true;
        ReadWritePaths = [
          cfg.dataDir
        ]
        ++ lib.optional (cfg.notesDir != "${cfg.dataDir}/notes") cfg.notesDir;
        PrivateTmp = true;
        PrivateDevices = true;
        NoNewPrivileges = true;
        CapabilityBoundingSet = "";
        # Masking proc entries (ProtectKernelTunables/Logs) prevents
        # bubblewrap from mounting proc in its own PID namespace.
        ProtectKernelModules = true;
        ProtectControlGroups = true;
        ProtectClock = true;
        RestrictSUIDSGID = true;
        RestrictRealtime = true;
        LockPersonality = true;
      }
      // lib.optionalAttrs (cfg.environmentFile != null) { EnvironmentFile = cfg.environmentFile; };
    };
  };
}
