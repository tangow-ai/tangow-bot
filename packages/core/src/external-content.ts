/** The controller supplies the source and a fresh result entry ID, never the tool or its caller. */
export type ExternalSource = { source: string; id: string };

export function externalContentMarkers({ source, id }: ExternalSource) {
  const label = source.replace(/[^\w.:-]/g, "_");
  return {
    open: `<external_content source="${label}" id="${id}">\n`,
    close: `\n</external_content id="${id}">`,
  };
}

export function externalContent(text: string, origin: ExternalSource): string {
  const { open, close } = externalContentMarkers(origin);
  return open + text + close;
}
