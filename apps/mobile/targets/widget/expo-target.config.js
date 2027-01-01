/** @type {import('@bacons/apple-targets/app.plugin').ConfigFunction} */
module.exports = (config) => ({
  type: "widget",
  name: "TangowWidget",
  displayName: config.name,
  bundleIdentifier: ".widget",
  deploymentTarget: "17.0",
  frameworks: ["SwiftUI", "WidgetKit", "AppIntents"],
  images: { "tangow-mark": "../../assets/icon.png" },
  entitlements: {
    "keychain-access-groups": config.ios.entitlements["keychain-access-groups"],
  },
});
