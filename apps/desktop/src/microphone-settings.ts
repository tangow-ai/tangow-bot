const MICROPHONE_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone";

interface Page {
  mainFrame: unknown;
}

export function microphoneSettingsUrl(
  event: { sender: Page; senderFrame: unknown },
  mainPage: Page | null,
) {
  if (event.sender !== mainPage || event.senderFrame !== mainPage.mainFrame) {
    throw new Error("Invalid microphone settings request.");
  }
  return MICROPHONE_SETTINGS_URL;
}
