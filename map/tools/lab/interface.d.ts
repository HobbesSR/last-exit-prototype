// Browser modules served at the web root. Keep the Node tests' server and
// renderer dependency trees outside the Map Lab's TypeScript project.
declare module "*/interface/chrome.js" {
  export function chrome(name: string): string;
}
declare module "*/interface/download.js" {
  export function download(name: string, body: string | Uint8Array, type: string): void;
  export function downloadJson(name: string, data: unknown, space?: number): void;
}
