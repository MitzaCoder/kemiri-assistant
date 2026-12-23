{
  pkgs,
  module,
  upgrade ? null,
}:
let
  next = import ./command.nix {
    inherit pkgs;
    dataDir = "/var/lib/kemiri-assistant";
    server = upgrade.overrideAttrs {
      postPatch = ''
        sed -i '/^export const migrations = /a migrations.push("CREATE TABLE upgrade_test (id INTEGER)");' web/src/lib/server/db/initialize.ts
        echo "new version" >>agent/skills/plot/SKILL.md
      '';
    };
  };
  checkedBrowser = pkgs.writeShellScript "checked-chromium" ''
    set -eu
    test -z "''${CHECK_SECRET:-}"
    test ! -e /var/lib/kemiri-assistant/canary
    test ! -e /var/lib/kemiri-assistant/.agent-skill-accounts
    exec ${pkgs.chromium}/bin/chromium "$@"
  '';
in
pkgs.testers.runNixOSTest {
  name = "kemiri-assistant";
  nodes.machine = {
    imports = [ module ];
    virtualisation = {
      memorySize = 4096;
      cores = 4;
      additionalPaths = pkgs.lib.optional (upgrade != null) next;
    };
    services.kemiri-assistant = {
      enable = true;
      publicUrls = [ "http://127.0.0.1:3000" "https://assistant.test" ];
      environmentFile = "/run/test.env";
    };
    systemd.services.kemiri-assistant.serviceConfig.Restart = pkgs.lib.mkForce "no";
    systemd.services.kemiri-assistant.preStart = ''
      test "$CHECK_SECRET" = hidden
      cd /var/lib/kemiri-assistant
      mkdir -p .agent-skill-accounts
      echo private > canary
    '';
    systemd.services.kemiri-assistant.postStart = ''
      test ! -f "$HOME/workers-ok" || exit 0
      until ${pkgs.curl}/bin/curl -fs http://127.0.0.1:3000/.well-known/kemiri-assistant >/dev/null; do sleep 1; done
      cd "$(readlink /proc/$MAINPID/cwd)"
      PATH=$(tr '\0' '\n' </proc/$MAINPID/environ | sed -n 's/^PATH=//p')
      CHROMIUM=${checkedBrowser} bun -e "$(cat ${./workers.js})"
      touch "$HOME/workers-ok"
    '';
    systemd.tmpfiles.rules = [ "f /run/test.env 0600 root root - CHECK_SECRET=hidden" ];
  };
  testScript = ''
    machine.wait_for_unit("kemiri-assistant.service", timeout=65)
    machine.wait_for_open_port(3000, timeout=60)
    machine.succeed("curl -fsS http://127.0.0.1:3000/.well-known/kemiri-assistant")
    machine.succeed("kemiri-assistant status; kemiri-assistant logs --no-pager -n 2")
    machine.fail("kemiri-assistant update", "kemiri-assistant service install")
    machine.fail("runuser -u nobody -- cat /var/lib/kemiri-assistant/canary")
    print(machine.succeed("${pkgs.python3}/bin/python -u ${../scripts/exercise-install.py}"))
    print(machine.succeed("kemiri-assistant doctor"))
    machine.fail("journalctl -u kemiri-assistant | grep '#token='")
    state = "/var/lib/kemiri-assistant"
    machine.succeed(f"cd {state} && sha256sum server.db.secret agent/workspace/chart.png > /root/sums")
    machine.succeed(f"cd {state}/agent/skills; mkdir local; echo mine >local/SKILL.md")

    def persisted() -> None:
        machine.wait_for_unit("kemiri-assistant.service", timeout=60)
        machine.wait_for_open_port(3000, timeout=60)
        machine.succeed(f"cd {state} && sha256sum -c /root/sums && grep mine agent/skills/local/SKILL.md")
        machine.succeed('curl -fsS -H "Authorization: $(cat /root/session)" http://127.0.0.1:3000/api/setup | grep Sparrow')

    machine.succeed("systemctl restart kemiri-assistant")
    persisted()
  ''
  + pkgs.lib.optionalString (upgrade != null) ''
    machine.shutdown()
    machine.start()
    persisted()
    machine.succeed("mkdir -p /run/systemd/system/kemiri-assistant.service.d")
    machine.succeed("printf '[Service]\\nExecStart=\\nExecStart=${next}/bin/kemiri-assistant serve\\n' > /run/systemd/system/kemiri-assistant.service.d/upgrade.conf")
    machine.succeed("systemctl daemon-reload && systemctl restart kemiri-assistant")
    persisted()
    machine.succeed(f"cd {state} && grep 'new version' agent/skills/plot/SKILL.md")
    sqlite = "${pkgs.sqlite}/bin/sqlite3"
    machine.succeed(f"cd {state} && {sqlite} server.db '.schema upgrade_test' | grep CREATE")
    machine.succeed(f"cd {state} && {sqlite} server.db.before-v*.db 'pragma integrity_check' | grep ok")
  '';
}
