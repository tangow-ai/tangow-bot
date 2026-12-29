const { mkdir } = require("node:fs/promises");
const path = require("node:path");
const { withDangerousMod } = require("expo/config-plugins");
const avatars = require("../targets/avatar-images");

// The card needs the transparent character, without the notification crop
// and backdrop. apple-targets cannot decode the original WebP files.
module.exports = (config) =>
  withDangerousMod(config, [
    "ios",
    async (config) => {
      const sharp = require("sharp");
      const assets = path.join(config.modRequest.projectRoot, "targets/widget/assets");
      await mkdir(assets, { recursive: true });
      for (const name of Object.keys(avatars)) {
        const character = name.slice("avatar-".length);
        const source = path.join(
          __dirname,
          "../../../packages/avatars/characters",
          `${character}-mini.webp`,
        );
        await sharp(source)
          .resize(300)
          .png()
          .toFile(path.join(assets, `${name}.png`));
      }
      return config;
    },
  ]);
