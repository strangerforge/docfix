export type OcrLanguage = 'tur+eng' | 'tur' | 'eng';

export type ProcessingMode = 'local' | 'ai';

export type AutoScanMode = 'color' | 'bw' | 'soft';

export type RedactStyle = 'pixelate' | 'blur' | 'black' | 'white';

export type AnnotationTool = 'check' | 'cross' | 'highlight' | 'circle' | 'line' | 'arrow';

export type PdfExportQuality = 'compact' | 'high';

export interface PdfExportSettings {
  quality: PdfExportQuality;
  searchable?: boolean;
  maxBytes?: number | null; // e.g. 2 * 1024 * 1024 for <2MB
  jpegQualityOverride?: number; // 0.45..0.96
}

export interface Point2D {
  x: number;
  y: number;
}

export type QuadCorners = [Point2D, Point2D, Point2D, Point2D];

export type FontFamilyOption =
  | 'Arial, Helvetica, sans-serif'
  | '"Segoe UI", Roboto, "Helvetica Neue", sans-serif'
  | '"Times New Roman", Georgia, serif'
  | '"Courier New", "Liberation Mono", monospace'
  | 'Verdana, Geneva, sans-serif'
  | 'Tahoma, Geneva, sans-serif';

export interface BoundingBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextStyle {
  fontFamily: FontFamilyOption;
  fontSize: number;
  fontWeight: '400' | '700';
  fontStyle: 'normal' | 'italic';
  color: string;
  letterSpacing: number;
  scaleX?: number;
  align: 'left' | 'center' | 'right';
  rotation: number;
  offsetX: number;
  offsetY: number;
  baselineOffset?: number;
  opacity: number;
  naturalBlend: boolean;
}

export interface TextRegion {
  id: string;
  text: string;
  bbox: BoundingBox;
  confidence: number;
  source: 'ocr' | 'manual' | 'ai' | 'added';
  preserveBackground?: boolean;
  edited?: boolean;
  deleted?: boolean;
}

export type FilterPreset =
  | 'none'
  | 'document'
  | 'bw'
  | 'warm'
  | 'cool'
  | 'contrast'
  | 'vivid';

export interface ImageAdjustments {
  preset: FilterPreset;
  brightness: number; // -50 to 50
  contrast: number; // -50 to 50
  saturation: number; // -100 to 100
  sharpness: number; // 0 to 100
}

export const DEFAULT_ADJUSTMENTS: ImageAdjustments = {
  preset: 'none',
  brightness: 0,
  contrast: 0,
  saturation: 0,
  sharpness: 0
};

export interface DocumentPage {
  index: number;
  originalDataUrl: string;
  currentDataUrl: string;
  width: number;
  height: number;
  regions: TextRegion[];
}

export interface ActiveDocument {
  id: string;
  name: string;
  sourceType: 'image' | 'pdf';
  mimeType: string;
  pages: DocumentPage[];
  activePageIndex: number;
  createdAt: number;
  updatedAt: number;
}

export interface HistorySnapshot {
  pageIndex: number;
  blob: Blob;
  originalBlob: Blob;
  width: number;
  height: number;
  regions: TextRegion[];
  label: string;
}

export interface SavedSignature {
  id: string;
  name: string;
  dataUrl: string;
  width: number;
  height: number;
  createdAt: number;
}

export interface StampPlacement {
  dataUrl: string;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  naturalBlend: boolean;
}

export interface ArchivedItem {
  id: string;
  name: string;
  sourceType: 'image' | 'pdf';
  mimeType: string;
  thumbnailDataUrl: string;
  pages: DocumentPage[];
  createdAt: number;
  updatedAt: number;
  savedLocationLabel: string;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  mode: ProcessingMode;
  autoScanMode: AutoScanMode;
  ocrLanguage: OcrLanguage;
  ocrGranularity: 'line' | 'word';
  geminiApiKey: string;
  storageFolderName: string | null;
}
