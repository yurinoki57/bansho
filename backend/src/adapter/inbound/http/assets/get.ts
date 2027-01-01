export async function getPublicAsset(
  request: Request,
  assets: Fetcher,
): Promise<Response> {
  const path = new URL(request.url).pathname;
  if (
    !/^\/assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_.-]+\.(?:js|css)$/u.test(path)
  ) {
    return new Response("Not Found", { status: 404 });
  }
  const response = await assets.fetch(request);
  const type = response.headers.get("Content-Type")?.split(";", 1)[0];
  const notModified = response.status === 304;
  if (
    (response.status !== 200 && !notModified) ||
    (type !== "text/javascript" &&
      type !== "application/javascript" &&
      type !== "text/css" &&
      !(notModified && type === undefined))
  ) {
    return new Response("Not Found", { status: 404 });
  }
  return new Response(notModified ? null : response.body, response);
}
