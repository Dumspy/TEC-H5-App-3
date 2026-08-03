{
  pkgs,
  lib,
  config,
  ...
}:
{
  languages = {
    javascript = {
      enable = true;

      pnpm = {
        enable = true;
        install.enable = true;
      };
      npm = {
        enable = true;
        install = {
          enable = true;
        };
      };
    };
  };
}
