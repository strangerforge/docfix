export type UiLanguage = 'tr' | 'en';

export type OcrLanguage = 'tur+eng' | 'tur' | 'eng';

export type AutoScanMode =
  | 'color'
  | 'bw'
  | 'soft'
  | 'adaptive'
  | 'pencil'
  | 'whiteboard';

export const AUTO_SCAN_MODES: ReadonlyArray<{
  id: AutoScanMode;
  labelTr: string;
  labelEn: string;
  shortTr: string;
  shortEn: string;
}> = [
  { id: 'color', labelTr: 'Renkli Belge', labelEn: 'Color Document', shortTr: 'Renkli', shortEn: 'Color' },
  { id: 'bw', labelTr: 'Siyah-Beyaz Belge', labelEn: 'Black & White', shortTr: 'Siyah-Beyaz', shortEn: 'B&W' },
  { id: 'soft', labelTr: 'Yalnızca Gölge Sil', labelEn: 'Shadow Clean Only', shortTr: 'Gölge Sil', shortEn: 'Shadow' },
  { id: 'pencil', labelTr: 'Kurşun Kalem / El Yazısı', labelEn: 'Pencil / Handwriting', shortTr: 'Kurşun Kalem', shortEn: 'Pencil' },
  { id: 'whiteboard', labelTr: 'Beyaz Tahta', labelEn: 'Whiteboard', shortTr: 'Beyaz Tahta', shortEn: 'Whiteboard' }
];

export type CropPreset = 'free' | 'a4' | 'a5' | 'id-card' | 'square' | 'receipt';

export type RedactStyle = 'pixelate' | 'blur' | 'black' | 'white';

export type AnnotationTool = 'check' | 'cross' | 'highlight' | 'circle' | 'line' | 'arrow';

export type PdfExportQuality = 'compact' | 'high';

export interface PdfExportSettings {
  quality: PdfExportQuality;
  searchable?: boolean;
  maxBytes?: number | null; // e.g. 2 * 1024 * 1024 for <2MB
  maxLongEdgeOverride?: number; // e.g. 3508 for 300 DPI print preset
  jpegQualityOverride?: number; // 0.45..0.96
  footerPageNumbers?: boolean;
  footerDate?: boolean;
  footerPosition?: 'bottom-center' | 'bottom-right';
  password?: string; // optional PDF encryption user password
}

export interface SourceImageMetadata {
  hasExif: boolean;
  hasGps: boolean;
  cameraMake?: string;
  cameraModel?: string;
  dateTime?: string;
  pngTextKeys?: string[];
  detectedFields: string[];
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
  source: 'ocr' | 'manual' | 'added';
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

export interface WatermarkConfig {
  text: string;
  includeDate: boolean;
  layout: 'tiled' | 'single';
  angle: number; // -60..60 deg
  opacity: number; // 0.06..0.6
  fontSize: number; // relative % of page min edge (2..12)
  color: string;
}

export type PiiCategory =
  | 'tckn'
  | 'iban'
  | 'phone'
  | 'email'
  | 'plate'
  | 'card';

export interface PiiRegionSpan {
  regionId: string;
  start: number;
  end: number;
  fullRegion: boolean;
}

export interface PiiMatch {
  id: string;
  category: PiiCategory;
  pageIndex: number;
  regionId: string;
  regionIds?: string[];
  regionSpans?: PiiRegionSpan[];
  matchedText: string;
  fullText: string;
  bbox: BoundingBox;
  verified: boolean;
}

export type CanvasLayerKind = 'image' | 'annotation' | 'text' | 'watermark';

export interface CanvasLayer {
  id: string;
  kind: CanvasLayerKind;
  label: string;
  visible: boolean;
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  opacity: number;
  naturalBlend?: boolean;
  // Image / stamp / QR layer payload
  dataUrl?: string;
  // Text / form-profile layer payload
  text?: string;
  fontSize?: number;
  fontFamily?: string;
  fontWeight?: '400' | '700';
  color?: string;
  bgColor?: string;
  // Annotation layer payload
  annotationTool?: AnnotationTool;
  start?: Point2D;
  end?: Point2D;
  strokeWidth?: number;
  // Watermark payload
  watermark?: WatermarkConfig;
}

export interface FormProfileField {
  id: string;
  label: string;
  value: string;
}

export interface DocumentPage {
  index: number;
  originalDataUrl: string;
  currentDataUrl: string;
  width: number;
  height: number;
  regions: TextRegion[];
  layers?: CanvasLayer[];
  sourceMetadata?: SourceImageMetadata;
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

export interface HistoryPageEntry {
  blob: Blob;
  originalBlob: Blob;
  width: number;
  height: number;
  regions: TextRegion[];
  layers?: CanvasLayer[];
  sourceMetadata?: SourceImageMetadata;
}

export interface HistorySnapshot {
  pageIndex: number;
  blob: Blob;
  originalBlob: Blob;
  width: number;
  height: number;
  regions: TextRegion[];
  layers?: CanvasLayer[];
  /** Present when an action changes the document's page count (e.g., Book Spread Split). */
  allPages?: HistoryPageEntry[];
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
  folder?: string;
  tags?: string[];
  searchText?: string;
}

export interface AppSettings {
  theme: 'dark' | 'light';
  uiLanguage: UiLanguage;
  autoScanMode: AutoScanMode;
  autoOcrOnLoad: boolean;
  ocrLanguage: OcrLanguage;
  ocrGranularity: 'line' | 'word';
  storageFolderName: string | null;
}
