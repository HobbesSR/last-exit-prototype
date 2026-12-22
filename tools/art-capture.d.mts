export interface ArtCaptureOptions {
  state?: unknown;
  zooms?: number[];
  out?: string;
  viewport?: { width: number; height: number };
  dpr?: number;
}

export interface ArtCapture {
  index: number;
  commit: string;
  dirty: boolean;
  scene: string;
  theme: string;
  seed: number;
  viewport: { width: number; height: number };
  dpr: number;
  zoom: number;
  fog: boolean;
  roofs: string;
  imageSize: { width: number; height: number };
  probes: unknown[];
  state: Record<string, unknown>;
  description: Record<string, unknown>;
  file: string;
}

export interface ArtCaptureResult {
  images: Uint8Array[];
  value: { captures: ArtCapture[]; link: string; manifest: string; output: string };
}

export function captureArt(options?: ArtCaptureOptions | Record<string, unknown>): Promise<ArtCaptureResult>;
