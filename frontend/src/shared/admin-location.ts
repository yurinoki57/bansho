export function appsSelected(): boolean {
  return new URLSearchParams(window.location.search).get("view") === "apps";
}
