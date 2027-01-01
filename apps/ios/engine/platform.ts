/** What the shared code expects of a browser and JavaScriptCore lacks; the bundle puts these in. */

declare const urlParts: (text: string) => Record<string, string> | undefined;

/** Read by Foundation, which also opens the link: what is checked and shown is what opens. */
export class URL {
  declare protocol: string;
  declare username: string;
  declare password: string;
  declare hostname: string;
  constructor(text: string) {
    const parts = urlParts(text);
    if (!parts) throw new TypeError("Invalid URL");
    Object.assign(this, parts);
  }
}

export class TextEncoder {
  encode(text: string) {
    const bytes = unescape(encodeURIComponent(text.replace(/\p{Surrogate}/gu, "\uFFFD")));
    return Uint8Array.from(bytes, (byte) => byte.charCodeAt(0));
  }
}
