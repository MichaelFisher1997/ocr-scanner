{
  description = "OCR Recipe Scanner";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachDefaultSystem (system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        
        # Node.js environment with required packages
        nodeEnv = pkgs.buildEnv {
          name = "node-env";
          paths = with pkgs; [
            nodejs_20
            bun
            imagemagick
            poppler-utils
            ghostscript
          ];
        };
      in
      {
        devShells.default = pkgs.mkShell {
          buildInputs = with pkgs; [
            nodejs_20
            bun
            imagemagick
            poppler-utils
            ghostscript
          ];

          shellHook = ''
            echo "🍳 OCR Recipe Scanner Environment Ready"
            echo "Available tools: bun, node, convert (ImageMagick), pdftoppm (poppler), gs (ghostscript)"
            echo ""
            echo "To get started:"
            echo "  bun install    # Install dependencies"
            echo "  bun run index.ts <pdf-file>  # Process a recipe book"
          '';
        };

        packages.default = nodeEnv;
      });
}