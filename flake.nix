{
  description = "Kemiri Assistant";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
  outputs =
    { self, nixpkgs }:
    let
      each = nixpkgs.lib.genAttrs [ "x86_64-linux" ];
    in
    {
      nixosModules.default = { pkgs, ... }: {
        imports = [
          (import ./nix/module.nix { inherit (self.packages.${pkgs.stdenv.hostPlatform.system}) server; })
        ];
      };
      checks = each (system: {
        service = import ./nix/test.nix {
          pkgs = nixpkgs.legacyPackages.${system};
          module = self.nixosModules.default;
        };
      });
      packages = each (system: {
        server = nixpkgs.legacyPackages.${system}.callPackage ./nix/package.nix { };
        # Exercise a second release separately from the normal one-build check.
        upgrade-test = import ./nix/test.nix {
          pkgs = nixpkgs.legacyPackages.${system};
          module = self.nixosModules.default;
          upgrade = self.packages.${system}.server;
        };
        default = import ./nix/command.nix {
          pkgs = nixpkgs.legacyPackages.${system};
          inherit (self.packages.${system}) server;
        };
      });
    };
}
