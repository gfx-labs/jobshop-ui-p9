{
  lib,
  buildNpmPackage,
  nodejs_22,
}:

buildNpmPackage {
  pname = "jobshop-desk";
  version = "0.0.0";
  nodejs = nodejs_22;

  src = lib.fileset.toSource {
    root = ../.;
    fileset = lib.fileset.unions [
      ../ui/package.json
      ../ui/package-lock.json
      ../ui/index.html
      ../ui/vite.config.ts
      ../ui/tsconfig.json
      ../ui/src
      ../ui/public
      ../packages/jobshop-client
    ];
  };
  sourceRoot = "source/ui";
  npmDepsHash = "sha256-3SDJUndIHn5UbCRS2Nzt/YGI40N67FImFErca1FCZFM=";
  npmBuildFlags = [
    "--"
    "--outDir"
    "dist"
  ];

  installPhase = ''
    runHook preInstall
    cp -r dist "$out"
    runHook postInstall
  '';
}
