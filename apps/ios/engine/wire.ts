/** A call in the server's wire format: a path, and a body holding the input under `json`. */
export function wire(path: string, input: unknown) {
  return JSON.stringify({ path: `rpc/${path}`, body: JSON.stringify({ json: input ?? {} }) });
}

export function unwrap<T>(raw: string): T {
  const { json, meta } = JSON.parse(raw);
  if (meta && Object.keys(meta).length) throw Error("Unsupported metadata");
  return json;
}
