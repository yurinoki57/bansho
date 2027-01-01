declare module "cloudflare:workers" {
  interface ProvidedEnv {
    DB: Env["DB"];
    ASSETS: Env["ASSETS"];
    PUBLIC_ORIGIN: Env["PUBLIC_ORIGIN"];
  }
}
