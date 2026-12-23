{
  lib,
  stdenvNoCC,
  bun,
  nodejs_24,
  cacert,
  fetchurl,
}:
let
  messageFormat = fetchurl {
    url = "https://cdn.jsdelivr.net/npm/@inlang/plugin-message-format@4.6.0/dist/index.js";
    hash = "sha256-4HWYlGjFzgggrAAwBEpkWjyXmYc0ixZXuK9tcWtq1wQ=";
  };
  matcher = fetchurl {
    url = "https://cdn.jsdelivr.net/npm/@inlang/plugin-m-function-matcher@2.4.6/dist/index.js";
    hash = "sha256-DBW+f48mfmRbyC0vgc0Dce+r0pCMtaBBQNpjRfBqLWU=";
  };
  # Only the fetch may use the network. Never run package scripts there.
  dependencies = stdenvNoCC.mkDerivation {
    name = "kemiri-assistant-dependencies";
    src = lib.fileset.toSource {
      root = ../web;
      fileset = lib.fileset.unions [
        ../web/package.json
        ../web/bun.lock
      ];
    };
    nativeBuildInputs = [
      bun
      cacert
    ];
    buildPhase = ''
      export HOME="$TMPDIR"
      bun install --ignore-scripts --frozen-lockfile
    '';
    installPhase = "mv node_modules $out";
    dontFixup = true;
    outputHashMode = "recursive";
    outputHash = "sha256-Z/CFlxP+ftGzU+Ujg920cwlgyM3XGLQI6mHl64ulghY=";
  };
in
stdenvNoCC.mkDerivation {
  pname = "kemiri-assistant";
  version = "0-unstable";
  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../web
      ../agent
      ../cli
      ../scripts/kemiri-assistant
      ../LICENSE
      ../THIRD-PARTY-NOTICES
    ];
  };
  nativeBuildInputs = [
    bun
    nodejs_24
  ];
  buildPhase = ''
    export HOME="$TMPDIR"
    cd web
    cp -R ${dependencies} node_modules
    chmod -R u+w node_modules
    # Without these the compiler silently builds an app with no translations.
    substituteInPlace project.inlang/settings.json \
      --replace-fail https://cdn.jsdelivr.net/npm/@inlang/plugin-message-format@4/dist/index.js ${messageFormat} \
      --replace-fail https://cdn.jsdelivr.net/npm/@inlang/plugin-m-function-matcher@2/dist/index.js ${matcher}
    BETTER_AUTH_SECRET="$(node -p 'crypto.randomBytes(32).toString("hex")')" \
      KEMIRI_ASSISTANT_PUBLIC_URLS=http://localhost:3000 DATABASE_URL="$TMPDIR/build.db" \
      KEMIRI_ASSISTANT_AGENT_DIR="$TMPDIR/box" node node_modules/vite/bin/vite.js build
    rm -rf .svelte-kit node_modules/@lix-js node_modules/binaryen
    cd ..
  '';
  installPhase = ''
    mkdir -p $out/share/kemiri-assistant
    cp -R web agent cli scripts LICENSE THIRD-PARTY-NOTICES $out/share/kemiri-assistant/
  '';
  dontFixup = true;
  meta.mainProgram = "kemiri-assistant";
}
