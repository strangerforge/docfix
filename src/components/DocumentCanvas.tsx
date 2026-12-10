import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Edit3,
  GripVertical,
  Maximize2,
  MoveHorizontal,
  RotateCcw,
  RotateCw,
  Scan,
  Trash2,
  X,
  ZoomIn,
  ZoomOut
} from 'lucide-react';
import {
  AnnotationTool,
  BoundingBox,
  CanvasLayer,
  DocumentPage,
  ImageAdjustments,
  Point2D,
  QuadCorners,
  RedactStyle,
  StampPlacement,
  TextRegion,
  TextStyle
} from '../types';
import {
  applyCloneStampStroke,
  buildCssFilterString,
  loadImage
} from '../engine/filters';
import { drawLayerOnCanvas } from '../engine/layers';
import { inpaintRegionOnCanvas, InpaintStrength } from '../engine/inpaint';
import { RegionAnalysis } from '../engine/styleDetector';
import {
  computeRenderedTextBounds,
  renderReplacementText
} from '../engine/textRenderer';

export type CanvasToolMode =
  | 'select'
  | 'manual'
  | 'add-text'
  | 'pick-style'
  | 'brush'
  | 'clone'
  | 'annotate'
  | 'redact'
  | 'stamp'
  | 'crop'
  | 'perspective'
  | 'compare';

function isConvexQuad(q: QuadCorners): boolean {
  for (let i = 0; i < 4; i++) {
    const a = q[i];
    const b = q[(i + 1) % 4];
    const c = q[(i + 2) % 4];
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross <= 20) return false;
  }
  return true;
}

interface DocumentCanvasProps {
  page: DocumentPage;
  toolMode: CanvasToolMode;
  showBoxes: boolean;
  selectedRegionId: string | null;
  editingRegionId: string | null;
  editingText: string;
  editingStyle: TextStyle | null;
  editingAnalysis: RegionAnalysis | null;
  inpaintStrength: InpaintStrength;
  adjustments: ImageAdjustments;
  previewFilterActive: boolean;
  previewAngleDeg: number;
  redactStyle: RedactStyle;
  perspectiveQuad: QuadCorners | null;
  activeStamp: StampPlacement | null;
  ocrLoading: boolean;
  ocrStatusText: string;
  ocrProgress: number;
  onChangeToolMode: (mode: CanvasToolMode) => void;
  onChangeRedactStyle: (style: RedactStyle) => void;
  onChangePerspectiveQuad: (quad: QuadCorners) => void;
  onAutoDetectPerspectiveQuad: () => void;
  onChangeActiveStamp: (next: StampPlacement | null) => void;
  onApplyActiveStamp: () => void;
  onOpenStampPicker: () => void;
  onSelectRegion: (regionId: string | null) => void;
  onStartEditRegion: (region: TextRegion) => void;
  onUpdateEditingOffset: (offsetX: number, offsetY: number) => void;
  onQuickDeleteRegion: (region: TextRegion) => void;
  onManualBoxCreated: (bbox: BoundingBox) => void;
  onAddTextBoxCreated: (bbox: BoundingBox) => void;
  onPickStyleRegion: (bbox: BoundingBox, textHint?: string) => void;
  onApplyBrushMask: (mask: Uint8Array, bounds: BoundingBox) => void;
  onApplyClonedDataUrl: (dataUrl: string) => void;
  onApplyAnnotation: (
    tool: AnnotationTool,
    start: Point2D,
    end: Point2D,
    color: string,
    strokeWidth: number
  ) => void;
  onApplyRedaction: (bbox: BoundingBox) => void;
  onApplyCrop: (crop: BoundingBox) => void;
  onFitToA4: () => void;
  onApplyPerspective: (quad: QuadCorners) => void;
  onRotate90: () => void;
  onCancelTool: () => void;
  selectedLayerId: string | null;
  onSelectLayer: (layerId: string | null) => void;
  onUpdateLayer: (layerId: string, patch: Partial<CanvasLayer>) => void;
}

export const DocumentCanvas: React.FC<DocumentCanvasProps> = ({
  page,
  toolMode,
  showBoxes,
  selectedRegionId,
  editingRegionId,
  editingText,
  editingStyle,
  editingAnalysis,
  inpaintStrength,
  adjustments,
  previewFilterActive,
  previewAngleDeg,
  redactStyle,
  perspectiveQuad,
  activeStamp,
  ocrLoading,
  ocrStatusText,
  ocrProgress,
  onChangeToolMode,
  onChangeRedactStyle,
  onChangePerspectiveQuad,
  onAutoDetectPerspectiveQuad,
  onChangeActiveStamp,
  onApplyActiveStamp,
  onOpenStampPicker,
  onSelectRegion,
  onStartEditRegion,
  onUpdateEditingOffset,
  onQuickDeleteRegion,
  onManualBoxCreated,
  onAddTextBoxCreated,
  onPickStyleRegion,
  onApplyBrushMask,
  onApplyClonedDataUrl,
  onApplyAnnotation,
  onApplyRedaction,
  onApplyCrop,
  onFitToA4,
  onApplyPerspective,
  onRotate90,
  onCancelTool,
  selectedLayerId,
  onSelectLayer,
  onUpdateLayer
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const zoomBarRef = useRef<HTMLDivElement | null>(null);
  const zoomBarDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const [zoomBarPos, setZoomBarPos] = useState<{ x: number; y: number } | null>(null);

  // Live text edit preview canvases
  const cleanPatchCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const cleanPatchIsDarkRef = useRef<boolean>(true);
  const livePreviewCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [livePreviewReady, setLivePreviewReady] = useState(false);
  const [liveRenderedBounds, setLiveRenderedBounds] = useState<BoundingBox | null>(null);

  // Brush tool canvas & state (resolution-aware brush sizing + circular hover cursor)
  const maxPageEdge = Math.max(page.width, page.height);
  const brushMin = Math.max(8, Math.round(maxPageEdge * 0.006));
  const brushMax = Math.max(64, Math.round(maxPageEdge * 0.065));
  const brushCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const brushLastPtRef = useRef<Point2D | null>(null);
  const [brushSize, setBrushSize] = useState(() =>
    Math.max(16, Math.round(maxPageEdge * 0.022))
  );
  const [brushShape, setBrushShape] = useState<'freehand' | 'rect'>('freehand');
  const [hasBrushStrokes, setHasBrushStrokes] = useState(false);
  const [brushHoverPt, setBrushHoverPt] = useState<Point2D | null>(null);

  // Clone stamp state
  const cloneCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [cloneSource, setCloneSource] = useState<Point2D | null>(null);
  const [clonePickingSource, setClonePickingSource] = useState(true);
  const [cloneHasEdits, setCloneHasEdits] = useState(false);
  const cloneStrokeOffsetRef = useRef<Point2D | null>(null);

  // Annotation tool state
  const [annotTool, setAnnotTool] = useState<AnnotationTool>('check');
  const [annotColor, setAnnotColor] = useState('#ef4444');
  const [annotWidth, setAnnotWidth] = useState(4);

  // Snap guides while dragging edited text
  const [snapGuideX, setSnapGuideX] = useState<number | null>(null);
  const [snapGuideY, setSnapGuideY] = useState<number | null>(null);

  // Crop aspect lock
  const [lockedAspectRatio, setLockedAspectRatio] = useState<number | null>(null);

  // Loupe (magnifier) state during precision corner / manual box dragging
  const loupeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageImgRef = useRef<HTMLImageElement | null>(null);
  const [loupePoint, setLoupePoint] = useState<{
    imgX: number;
    imgY: number;
    relX: number;
    relY: number;
  } | null>(null);

  const [zoom, setZoom] = useState(1);
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 });
  const [comparePercent, setComparePercent] = useState(50);
  const [draggingCompare, setDraggingCompare] = useState(false);

  // Two-finger pinch-to-zoom state
  const pinchRef = useRef<{ startDist: number; startZoom: number } | null>(null);

  // Box drawing state (manual, add-text, pick-style, redact)
  const [drawStart, setDrawStart] = useState<Point2D | null>(null);
  const [drawCurrent, setDrawCurrent] = useState<Point2D | null>(null);

  // Dragging live text edit box
  const [textDrag, setTextDrag] = useState<{
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
  } | null>(null);

  // Dragging stamp/signature overlay
  const [stampDrag, setStampDrag] = useState<{
    mode: 'move' | 'se';
    startX: number;
    startY: number;
    orig: StampPlacement;
  } | null>(null);

  // Dragging editable canvas layer (image / text / QR / stamp)
  const layersCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [layerDrag, setLayerDrag] = useState<{
    id: string;
    mode: 'move' | 'se';
    startX: number;
    startY: number;
    orig: CanvasLayer;
  } | null>(null);

  // Space + Drag pan & Ctrl + Wheel zoom
  const [spacePressed, setSpacePressed] = useState(false);
  const panDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origScrollLeft: number;
    origScrollTop: number;
  } | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space') return;
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      e.preventDefault();
      setSpacePressed(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
        panDragRef.current = null;
      }
    };
    const onBlur = () => {
      setSpacePressed(false);
      panDragRef.current = null;
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, []);

  // Render non-interactive vector/watermark editable layers onto live overlay canvas
  useEffect(() => {
    const canvas = layersCanvasRef.current;
    if (!canvas) return;
    canvas.width = page.width;
    canvas.height = page.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    const vectorLayers = (page.layers ?? []).filter(
      (l) => l.visible && (l.kind === 'watermark' || l.kind === 'annotation')
    );
    let cancelled = false;
    (async () => {
      for (const l of vectorLayers) {
        if (cancelled) return;
        await drawLayerOnCanvas(ctx, page.width, page.height, l);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [page.width, page.height, page.layers]);

  // Crop & 4-corner perspective state
  const [cropBox, setCropBox] = useState<BoundingBox>({
    x: 0,
    y: 0,
    width: page.width,
    height: page.height
  });
  const [cropDrag, setCropDrag] = useState<{
    mode: 'move' | 'nw' | 'ne' | 'sw' | 'se';
    startX: number;
    startY: number;
    orig: BoundingBox;
  } | null>(null);
  const [perspCornerIdx, setPerspCornerIdx] = useState<number | null>(null);

  // Cache decoded HTMLImageElement for instant Loupe magnification
  useEffect(() => {
    let active = true;
    loadImage(page.currentDataUrl)
      .then((img) => {
        if (active) pageImgRef.current = img;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [page.currentDataUrl]);

  // Measure available canvas container outer dimensions (offsetWidth/Height) so
  // scrollbars appearing/disappearing during zoom never trigger a resize feedback loop
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      const w = el.offsetWidth;
      const h = el.offsetHeight;
      setViewportSize((prev) =>
        prev.width === w && prev.height === h ? prev : { width: w, height: h }
      );
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el, { box: 'border-box' });
    return () => ro.disconnect();
  }, []);

  // Keep dragged zoom bar inside visible bounds if viewport resizes (e.g. side panel opens or phone rotates)
  useEffect(() => {
    if (!zoomBarPos || !wrapperRef.current || !zoomBarRef.current) return;
    const pad = 8;
    const maxX = Math.max(pad, wrapperRef.current.clientWidth - zoomBarRef.current.offsetWidth - pad);
    const maxY = Math.max(pad, wrapperRef.current.clientHeight - zoomBarRef.current.offsetHeight - pad);
    if (zoomBarPos.x > maxX || zoomBarPos.y > maxY) {
      setZoomBarPos({
        x: Math.max(pad, Math.min(maxX, zoomBarPos.x)),
        y: Math.max(pad, Math.min(maxY, zoomBarPos.y))
      });
    }
  }, [viewportSize, zoomBarPos]);

  // Reset zoom to 100% when switching pages or document dimensions
  useEffect(() => {
    setZoom(1);
  }, [page.index, page.width, page.height]);

  const editingRegion =
    page.regions.find((r) => r.id === editingRegionId && !r.deleted) ?? null;

  // Effect 1: Prepare clean background canvas ONCE when editing starts or strength changes
  useEffect(() => {
    if (!editingRegion) {
      cleanPatchCanvasRef.current = null;
      setLivePreviewReady(false);
      setLiveRenderedBounds(null);
      return;
    }

    let cancelled = false;
    setLivePreviewReady(false);

    loadImage(page.currentDataUrl)
      .then((img) => {
        if (cancelled) return;
        const c = document.createElement('canvas');
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        if (!ctx) return;
        ctx.drawImage(img, 0, 0);

        if (!editingRegion.preserveBackground) {
          const analysis = inpaintRegionOnCanvas(
            ctx,
            editingRegion.bbox,
            inpaintStrength,
            editingAnalysis ?? undefined
          );
          cleanPatchIsDarkRef.current = analysis.isDarkText;
        } else {
          cleanPatchIsDarkRef.current = true;
        }

        cleanPatchCanvasRef.current = c;
        setLivePreviewReady(true);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [
    editingRegion?.id,
    editingRegion?.preserveBackground,
    page.currentDataUrl,
    inpaintStrength
  ]);

  // Effect 2: Render replacement text LIVE at 60fps onto preview canvas whenever text/style changes
  useEffect(() => {
    if (
      !livePreviewReady ||
      !editingRegion ||
      !editingStyle ||
      !cleanPatchCanvasRef.current ||
      !livePreviewCanvasRef.current
    ) {
      return;
    }

    const src = cleanPatchCanvasRef.current;
    const dst = livePreviewCanvasRef.current;
    if (dst.width !== src.width) dst.width = src.width;
    if (dst.height !== src.height) dst.height = src.height;

    const ctx = dst.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, dst.width, dst.height);
    ctx.drawImage(src, 0, 0);

    if (editingText) {
      const bounds = renderReplacementText(
        ctx,
        editingRegion.bbox,
        editingText,
        editingStyle,
        cleanPatchIsDarkRef.current
      );
      setLiveRenderedBounds(bounds);
    } else {
      setLiveRenderedBounds(computeRenderedTextBounds(ctx, editingRegion.bbox, ' ', editingStyle));
    }
  }, [livePreviewReady, editingRegion, editingText, editingStyle]);

  // Initialize / clear clone stamp canvas when entering clone mode
  useEffect(() => {
    if (toolMode !== 'clone') {
      setCloneHasEdits(false);
      cloneStrokeOffsetRef.current = null;
      return;
    }
    setCloneSource(null);
    setClonePickingSource(true);
    setCloneHasEdits(false);
    let cancelled = false;
    loadImage(page.currentDataUrl)
      .then((img) => {
        if (cancelled) return;
        const c = cloneCanvasRef.current;
        if (!c) return;
        c.width = img.naturalWidth;
        c.height = img.naturalHeight;
        c.getContext('2d')?.drawImage(img, 0, 0);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [toolMode, page.currentDataUrl]);

  // Keep brush size clamped to resolution-appropriate bounds when page changes
  useEffect(() => {
    setBrushSize((prev) => Math.max(brushMin, Math.min(brushMax, prev)));
  }, [brushMin, brushMax]);

  // Initialize / clear brush overlay when entering or leaving brush mode
  useEffect(() => {
    if (toolMode !== 'brush') {
      setHasBrushStrokes(false);
      brushLastPtRef.current = null;
      return;
    }
    const c = brushCanvasRef.current;
    if (c) {
      c.width = page.width;
      c.height = page.height;
      const ctx = c.getContext('2d');
      ctx?.clearRect(0, 0, c.width, c.height);
      setHasBrushStrokes(false);
    }
  }, [toolMode, page.width, page.height, page.currentDataUrl]);

  // Render 3x Loupe magnifier when loupePoint is active
  useEffect(() => {
    if (!loupePoint || !loupeCanvasRef.current || !pageImgRef.current) return;
    const c = loupeCanvasRef.current;
    const size = 116;
    if (c.width !== size) c.width = size;
    if (c.height !== size) c.height = size;
    const ctx = c.getContext('2d');
    if (!ctx) return;

    const mag = 3.0;
    const srcSpan = size / mag;
    const sx = loupePoint.imgX - srcSpan / 2;
    const sy = loupePoint.imgY - srcSpan / 2;

    ctx.fillStyle = '#0b0b0e';
    ctx.fillRect(0, 0, size, size);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(pageImgRef.current, sx, sy, srcSpan, srcSpan, 0, 0, size, size);

    // Precision crosshair
    ctx.strokeStyle = 'rgba(59, 130, 246, 0.92)';
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();
  }, [loupePoint]);

  const padPx = viewportSize.width < 640 ? 20 : 44;
  const availW = Math.max(200, viewportSize.width - padPx);
  const availH = Math.max(200, viewportSize.height - padPx);
  const fitScale = Math.min(availW / page.width, availH / page.height);
  const baseW = Math.max(120, Math.round(page.width * fitScale));
  const baseH = Math.max(120, Math.round(page.height * fitScale));
  const stageW = Math.round(baseW * zoom);
  const stageH = Math.round(baseH * zoom);

  const applyZoom = (nextZoomRaw: number) => {
    const nextZoom = Math.max(0.5, Math.min(4, Number(nextZoomRaw.toFixed(2))));
    const container = containerRef.current;
    if (!container || nextZoom === zoom) {
      setZoom(nextZoom);
      return;
    }
    const ratio = nextZoom / zoom;
    const prevCenterX = container.scrollLeft + container.clientWidth / 2;
    const prevCenterY = container.scrollTop + container.clientHeight / 2;
    setZoom(nextZoom);
    requestAnimationFrame(() => {
      if (!containerRef.current) return;
      containerRef.current.scrollLeft = Math.max(
        0,
        prevCenterX * ratio - containerRef.current.clientWidth / 2
      );
      containerRef.current.scrollTop = Math.max(
        0,
        prevCenterY * ratio - containerRef.current.clientHeight / 2
      );
    });
  };

  const applyZoomRef = useRef(applyZoom);
  applyZoomRef.current = applyZoom;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  // Desktop Ctrl/Meta + Wheel zoom (preserves viewport center cleanly)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const step = e.deltaY < 0 ? 0.2 : -0.2;
      applyZoomRef.current(zoomRef.current + step);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      pinchRef.current = {
        startDist: Math.hypot(dx, dy),
        startZoom: zoom
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchRef.current && pinchRef.current.startDist > 10) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.hypot(dx, dy);
      const next = pinchRef.current.startZoom * (dist / pinchRef.current.startDist);
      setZoom(Math.max(0.5, Math.min(4, Number(next.toFixed(2)))));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length < 2) {
      pinchRef.current = null;
    }
  };

  useEffect(() => {
    setCropBox({
      x: Math.round(page.width * 0.05),
      y: Math.round(page.height * 0.05),
      width: Math.round(page.width * 0.9),
      height: Math.round(page.height * 0.9)
    });
    setLockedAspectRatio(null);
  }, [page.width, page.height, page.index, toolMode === 'crop']);

  const clientToImageCoords = (clientX: number, clientY: number) => {
    const el = stageRef.current;
    if (!el) return { x: 0, y: 0, relX: 0.5, relY: 0.5 };
    const rect = el.getBoundingClientRect();
    const relX = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const relY = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return {
      x: relX * page.width,
      y: relY * page.height,
      relX,
      relY
    };
  };

  const paintBrushSegment = (from: Point2D, to: Point2D) => {
    const c = brushCanvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.save();
    ctx.strokeStyle = '#ef4444';
    ctx.fillStyle = '#ef4444';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = brushSize;
    ctx.beginPath();
    ctx.moveTo(from.x, from.y);
    ctx.lineTo(to.x, to.y);
    ctx.stroke();
    ctx.restore();
    setHasBrushStrokes(true);
  };

  const clearBrushOverlay = () => {
    const c = brushCanvasRef.current;
    if (!c) return;
    c.getContext('2d')?.clearRect(0, 0, c.width, c.height);
    setHasBrushStrokes(false);
  };

  const commitBrushStrokes = () => {
    const c = brushCanvasRef.current;
    if (!c || !hasBrushStrokes) return;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return;
    const w = c.width;
    const h = c.height;
    const d = ctx.getImageData(0, 0, w, h).data;

    let minX = w;
    let minY = h;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        if (d[(row + x) * 4 + 3] > 20) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return;

    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    const mask = new Uint8Array(bw * bh);
    for (let y = 0; y < bh; y++) {
      const srcRow = (minY + y) * w;
      const dstRow = y * bw;
      for (let x = 0; x < bw; x++) {
        if (d[(srcRow + minX + x) * 4 + 3] > 20) {
          mask[dstRow + x] = 1;
        }
      }
    }
    clearBrushOverlay();
    onApplyBrushMask(mask, { x: minX, y: minY, width: bw, height: bh });
  };

  const isBoxDrawMode =
    toolMode === 'manual' ||
    toolMode === 'add-text' ||
    toolMode === 'pick-style' ||
    toolMode === 'redact' ||
    toolMode === 'annotate' ||
    (toolMode === 'brush' && brushShape === 'rect');

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch' && pinchRef.current) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    if (toolMode === 'clone') {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      if (clonePickingSource || e.altKey || !cloneSource) {
        setCloneSource({ x: Math.round(pt.x), y: Math.round(pt.y) });
        setClonePickingSource(false);
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      cloneStrokeOffsetRef.current = {
        x: cloneSource.x - pt.x,
        y: cloneSource.y - pt.y
      };
      const c = cloneCanvasRef.current;
      const ctx = c?.getContext('2d');
      if (ctx) {
        applyCloneStampStroke(ctx, cloneSource, pt, brushSize / 2);
        setCloneHasEdits(true);
      }
      return;
    }

    if (toolMode === 'brush' && brushShape === 'freehand') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = clientToImageCoords(e.clientX, e.clientY);
      brushLastPtRef.current = { x: pt.x, y: pt.y };
      paintBrushSegment(pt, pt);
      return;
    }

    if (isBoxDrawMode) {
      // Allow clicking highlighted OCR/manual box buttons directly in 'redact' and 'pick-style' modes
      if ((e.target as HTMLElement).closest('button')) {
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = clientToImageCoords(e.clientX, e.clientY);
      setDrawStart({ x: pt.x, y: pt.y });
      setDrawCurrent({ x: pt.x, y: pt.y });
      if (toolMode === 'manual') {
        setLoupePoint({ imgX: pt.x, imgY: pt.y, relX: pt.relX, relY: pt.relY });
      }
      return;
    }

    if (toolMode === 'compare') {
      e.currentTarget.setPointerCapture(e.pointerId);
      const pt = clientToImageCoords(e.clientX, e.clientY);
      setComparePercent(Math.round(pt.relX * 100));
      setDraggingCompare(true);
      return;
    }

    if (toolMode === 'select') {
      if (
        e.target === e.currentTarget ||
        (e.target as HTMLElement).dataset.stageBg === 'true'
      ) {
        if (!editingRegionId) {
          onSelectRegion(null);
        }
      }
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((toolMode === 'brush' && brushShape === 'freehand') || toolMode === 'clone') {
      const hover = clientToImageCoords(e.clientX, e.clientY);
      setBrushHoverPt({ x: hover.x, y: hover.y });
    }

    if (toolMode === 'clone' && cloneStrokeOffsetRef.current && cloneCanvasRef.current) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      const srcPt = {
        x: pt.x + cloneStrokeOffsetRef.current.x,
        y: pt.y + cloneStrokeOffsetRef.current.y
      };
      const ctx = cloneCanvasRef.current.getContext('2d');
      if (ctx) {
        applyCloneStampStroke(ctx, srcPt, pt, brushSize / 2);
        setCloneHasEdits(true);
      }
      return;
    }

    if (toolMode === 'brush' && brushShape === 'freehand' && brushLastPtRef.current) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      paintBrushSegment(brushLastPtRef.current, pt);
      brushLastPtRef.current = { x: pt.x, y: pt.y };
      return;
    }

    if (draggingCompare && toolMode === 'compare') {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      setComparePercent(Math.round(pt.relX * 100));
      return;
    }

    if (textDrag && editingStyle && editingRegion) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      let nextOffX = Math.round(textDrag.origOffsetX + (pt.x - textDrag.startX));
      let nextOffY = Math.round(textDrag.origOffsetY + (pt.y - textDrag.startY));

      // Smart snap guides to neighboring OCR boxes (left edge & baseline)
      const baseLeft = editingRegion.bbox.x;
      const baseBottom = editingRegion.bbox.y + editingRegion.bbox.height;
      const curLeft = baseLeft + nextOffX;
      const curBottom = baseBottom + nextOffY;
      let guideX: number | null = null;
      let guideY: number | null = null;
      const snapTol = 6;

      for (const r of page.regions) {
        if (r.deleted || r.id === editingRegion.id) continue;
        if (Math.abs(r.bbox.x - curLeft) <= snapTol) {
          nextOffX = Math.round(r.bbox.x - baseLeft);
          guideX = r.bbox.x;
        }
        const rBot = r.bbox.y + r.bbox.height;
        if (Math.abs(rBot - curBottom) <= snapTol) {
          nextOffY = Math.round(rBot - baseBottom);
          guideY = rBot;
        }
      }
      setSnapGuideX(guideX);
      setSnapGuideY(guideY);
      onUpdateEditingOffset(nextOffX, nextOffY);
      return;
    }

    if (stampDrag && activeStamp) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      const dx = pt.x - stampDrag.startX;
      const dy = pt.y - stampDrag.startY;
      const o = stampDrag.orig;
      if (stampDrag.mode === 'move') {
        onChangeActiveStamp({
          ...o,
          x: Math.max(-o.width * 0.4, Math.min(page.width - o.width * 0.6, Math.round(o.x + dx))),
          y: Math.max(-o.height * 0.4, Math.min(page.height - o.height * 0.6, Math.round(o.y + dy)))
        });
      } else {
        const aspect = o.width / Math.max(1, o.height);
        const nextW = Math.max(36, Math.min(page.width * 0.9, Math.round(o.width + dx)));
        const nextH = Math.max(20, Math.round(nextW / aspect));
        onChangeActiveStamp({
          ...o,
          width: nextW,
          height: nextH
        });
      }
      return;
    }

    if (layerDrag) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      const dx = pt.x - layerDrag.startX;
      const dy = pt.y - layerDrag.startY;
      const o = layerDrag.orig;
      if (layerDrag.mode === 'move') {
        onUpdateLayer(layerDrag.id, {
          x: Math.max(-o.width * 0.4, Math.min(page.width - o.width * 0.6, Math.round(o.x + dx))),
          y: Math.max(-o.height * 0.4, Math.min(page.height - o.height * 0.6, Math.round(o.y + dy)))
        });
      } else {
        const aspect = o.width / Math.max(1, o.height);
        const nextW = Math.max(40, Math.min(page.width * 0.92, Math.round(o.width + dx)));
        const nextH =
          o.kind === 'text'
            ? Math.max(24, Math.round(o.height + dy))
            : Math.max(24, Math.round(nextW / aspect));
        const patch: Partial<CanvasLayer> = { width: nextW, height: nextH };
        if (o.kind === 'text' && o.fontSize) {
          patch.fontSize = Math.max(10, Math.round((nextH / Math.max(1, o.height)) * o.fontSize));
        }
        onUpdateLayer(layerDrag.id, patch);
      }
      return;
    }

    if (isBoxDrawMode && drawStart) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      setDrawCurrent({ x: pt.x, y: pt.y });
      if (toolMode === 'manual') {
        setLoupePoint({ imgX: pt.x, imgY: pt.y, relX: pt.relX, relY: pt.relY });
      }
      return;
    }

    if (toolMode === 'perspective' && perspCornerIdx !== null && perspectiveQuad) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      const nextQuad = perspectiveQuad.map((c, idx) =>
        idx === perspCornerIdx
          ? {
              x: Math.max(0, Math.min(page.width, Math.round(pt.x))),
              y: Math.max(0, Math.min(page.height, Math.round(pt.y)))
            }
          : c
      ) as QuadCorners;
      if (isConvexQuad(nextQuad)) {
        onChangePerspectiveQuad(nextQuad);
      }
      setLoupePoint({ imgX: pt.x, imgY: pt.y, relX: pt.relX, relY: pt.relY });
      return;
    }

    if (toolMode === 'crop' && cropDrag) {
      const pt = clientToImageCoords(e.clientX, e.clientY);
      const dx = pt.x - cropDrag.startX;
      const dy = pt.y - cropDrag.startY;
      const o = cropDrag.orig;
      const minSize = 40;
      const ar = lockedAspectRatio;

      if (cropDrag.mode !== 'move') {
        setLoupePoint({ imgX: pt.x, imgY: pt.y, relX: pt.relX, relY: pt.relY });
      }

      if (cropDrag.mode === 'move') {
        const nx = Math.max(0, Math.min(page.width - o.width, o.x + dx));
        const ny = Math.max(0, Math.min(page.height - o.height, o.y + dy));
        setCropBox({ ...o, x: nx, y: ny });
      } else if (cropDrag.mode === 'se') {
        let nw = Math.max(minSize, Math.min(page.width - o.x, o.width + dx));
        let nh = ar
          ? nw / ar
          : Math.max(minSize, Math.min(page.height - o.y, o.height + dy));
        if (ar && o.y + nh > page.height) {
          nh = page.height - o.y;
          nw = nh * ar;
        }
        setCropBox({ ...o, width: Math.round(nw), height: Math.round(nh) });
      } else if (cropDrag.mode === 'nw') {
        let nx = Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx));
        let nw = o.x + o.width - nx;
        let nh = ar
          ? nw / ar
          : o.y + o.height - Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy));
        let ny = o.y + o.height - nh;
        if (ar && ny < 0) {
          ny = 0;
          nh = o.y + o.height;
          nw = nh * ar;
          nx = o.x + o.width - nw;
        }
        setCropBox({
          x: Math.round(nx),
          y: Math.round(ny),
          width: Math.round(nw),
          height: Math.round(nh)
        });
      } else if (cropDrag.mode === 'ne') {
        let nw = Math.max(minSize, Math.min(page.width - o.x, o.width + dx));
        let nh = ar
          ? nw / ar
          : o.y + o.height - Math.max(0, Math.min(o.y + o.height - minSize, o.y + dy));
        let ny = o.y + o.height - nh;
        if (ar && ny < 0) {
          ny = 0;
          nh = o.y + o.height;
          nw = nh * ar;
        }
        setCropBox({
          x: o.x,
          y: Math.round(ny),
          width: Math.round(nw),
          height: Math.round(nh)
        });
      } else if (cropDrag.mode === 'sw') {
        let nx = Math.max(0, Math.min(o.x + o.width - minSize, o.x + dx));
        let nw = o.x + o.width - nx;
        let nh = ar
          ? nw / ar
          : Math.max(minSize, Math.min(page.height - o.y, o.height + dy));
        if (ar && o.y + nh > page.height) {
          nh = page.height - o.y;
          nw = nh * ar;
          nx = o.x + o.width - nw;
        }
        setCropBox({
          x: Math.round(nx),
          y: o.y,
          width: Math.round(nw),
          height: Math.round(nh)
        });
      }
    }
  };

  const handleStagePointerUp = () => {
    setLoupePoint(null);
    setSnapGuideX(null);
    setSnapGuideY(null);
    brushLastPtRef.current = null;
    cloneStrokeOffsetRef.current = null;

    if (draggingCompare) {
      setDraggingCompare(false);
      return;
    }
    if (textDrag) {
      setTextDrag(null);
      return;
    }
    if (stampDrag) {
      setStampDrag(null);
      return;
    }
    if (layerDrag) {
      setLayerDrag(null);
      return;
    }
    if (perspCornerIdx !== null) {
      setPerspCornerIdx(null);
      return;
    }
    if (cropDrag) {
      setCropDrag(null);
      return;
    }

    if (isBoxDrawMode && drawStart && drawCurrent) {
      const startPt = drawStart;
      const endPt = drawCurrent;
      const x = Math.min(startPt.x, endPt.x);
      const y = Math.min(startPt.y, endPt.y);
      const width = Math.abs(endPt.x - startPt.x);
      const height = Math.abs(endPt.y - startPt.y);
      setDrawStart(null);
      setDrawCurrent(null);

      if (toolMode === 'annotate') {
        const isStampMark = annotTool === 'check' || annotTool === 'cross';
        if (isStampMark || width >= 8 || height >= 8) {
          const defR = Math.max(24, Math.round(maxPageEdge * 0.025));
          const finalEnd =
            isStampMark && width < 10 && height < 10
              ? { x: startPt.x + defR, y: startPt.y + defR }
              : endPt;
          const scaledStroke = Math.max(
            2,
            Math.round((annotWidth * maxPageEdge) / 1000)
          );
          onApplyAnnotation(annotTool, startPt, finalEnd, annotColor, scaledStroke);
        }
        return;
      }

      if (toolMode === 'add-text') {
        if (width < 14 || height < 10) {
          const defW = Math.round(Math.min(page.width * 0.28, Math.max(140, page.width * 0.2)));
          const defH = Math.round(Math.max(28, page.height * 0.032));
          onAddTextBoxCreated({
            x: Math.max(0, Math.min(page.width - defW, Math.round(startPt.x))),
            y: Math.max(0, Math.min(page.height - defH, Math.round(startPt.y - defH / 2))),
            width: defW,
            height: defH
          });
        } else {
          onAddTextBoxCreated({
            x: Math.round(x),
            y: Math.round(y),
            width: Math.round(width),
            height: Math.round(height)
          });
        }
        return;
      }

      if (toolMode === 'brush' && brushShape === 'rect') {
        if (width >= 6 && height >= 6) {
          const bx = Math.max(0, Math.min(page.width - 1, Math.round(x)));
          const by = Math.max(0, Math.min(page.height - 1, Math.round(y)));
          const bw = Math.max(1, Math.min(page.width - bx, Math.round(width)));
          const bh = Math.max(1, Math.min(page.height - by, Math.round(height)));
          const mask = new Uint8Array(bw * bh);
          mask.fill(1);
          onApplyBrushMask(mask, { x: bx, y: by, width: bw, height: bh });
        }
        return;
      }

      if (width >= 12 && height >= 10) {
        const box = {
          x: Math.round(x),
          y: Math.round(y),
          width: Math.round(width),
          height: Math.round(height)
        };
        if (toolMode === 'manual') onManualBoxCreated(box);
        else if (toolMode === 'pick-style') onPickStyleRegion(box);
        else if (toolMode === 'redact') onApplyRedaction(box);
      }
    }
  };

  const applyAspectPreset = (ratio: number | null) => {
    setLockedAspectRatio(ratio);
    if (!ratio) {
      setCropBox({
        x: Math.round(page.width * 0.05),
        y: Math.round(page.height * 0.05),
        width: Math.round(page.width * 0.9),
        height: Math.round(page.height * 0.9)
      });
      return;
    }
    let w = page.width * 0.88;
    let h = w / ratio;
    if (h > page.height * 0.88) {
      h = page.height * 0.88;
      w = h * ratio;
    }
    setCropBox({
      x: Math.round((page.width - w) / 2),
      y: Math.round((page.height - h) / 2),
      width: Math.round(w),
      height: Math.round(h)
    });
  };

  const selectedRegion =
    page.regions.find((r) => r.id === selectedRegionId && !r.deleted) ?? null;

  const manualRect =
    drawStart && drawCurrent
      ? {
          x: Math.min(drawStart.x, drawCurrent.x),
          y: Math.min(drawStart.y, drawCurrent.y),
          width: Math.abs(drawCurrent.x - drawStart.x),
          height: Math.abs(drawCurrent.y - drawStart.y)
        }
      : null;

  const cssFilter = previewFilterActive
    ? buildCssFilterString(adjustments)
    : 'none';

  const interactiveLockScroll =
    isBoxDrawMode ||
    toolMode === 'brush' ||
    toolMode === 'clone' ||
    toolMode === 'crop' ||
    toolMode === 'perspective' ||
    toolMode === 'stamp' ||
    Boolean(textDrag);

  return (
    <div
      ref={wrapperRef}
      className="relative flex-1 flex flex-col overflow-hidden studio-workspace select-none"
    >
      {/* Contextual Top Toolbars */}
      {toolMode === 'manual' && (
        <div className="z-20 mx-auto mt-2 flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-[var(--ink-primary)] text-xs font-medium shadow-[var(--shadow-popover)]">
          <span>Düzenlemek veya silmek istediğiniz metnin etrafını çizin</span>
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {toolMode === 'add-text' && (
        <div className="z-20 mx-auto mt-2 flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-[var(--ink-primary)] text-xs font-medium shadow-[var(--shadow-popover)]">
          <span>Yeni metin eklemek istediğiniz boş alana dokunun veya kutu çizin</span>
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {toolMode === 'pick-style' && (
        <div className="z-20 mx-auto mt-2 flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium shadow-[var(--shadow-popover)]">
          <span>Yazı stilini ve rengini kopyalamak istediğiniz metne dokunun</span>
          <button
            type="button"
            onClick={() => onChangeToolMode('select')}
            className="px-2 py-0.5 rounded bg-white/15 hover:bg-white/25 text-[11px]"
          >
            İptal
          </button>
        </div>
      )}

      {toolMode === 'brush' && (
        <div className="z-20 mx-auto mt-2 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-xs shadow-[var(--shadow-popover)]">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-[var(--surface-elevated)] border border-[var(--border-subtle)]">
            <button
              type="button"
              onClick={() => {
                setBrushShape('freehand');
                setDrawStart(null);
                setDrawCurrent(null);
              }}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                brushShape === 'freehand'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Fırça
            </button>
            <button
              type="button"
              onClick={() => {
                clearBrushOverlay();
                setBrushHoverPt(null);
                setBrushShape('rect');
              }}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                brushShape === 'rect'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Dörtgen Seç
            </button>
          </div>

          {brushShape === 'freehand' ? (
            <>
              <span className="text-[var(--ink-secondary)]">Boyut:</span>
              <input
                type="range"
                min={brushMin}
                max={brushMax}
                value={brushSize}
                onChange={(e) => setBrushSize(Number(e.target.value))}
                className="w-24"
              />
              <span className="tabular-nums text-[var(--ink-primary)] w-10">
                {brushSize}px
              </span>
              <button
                type="button"
                disabled={!hasBrushStrokes}
                onClick={clearBrushOverlay}
                className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] disabled:opacity-35"
                title="Boyamayı Sıfırla"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={!hasBrushStrokes}
                onClick={commitBrushStrokes}
                className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold disabled:opacity-35 transition"
              >
                <Check className="w-3.5 h-3.5" />
                Silgiyi Uygula
              </button>
            </>
          ) : (
            <span className="text-[var(--ink-secondary)] px-1">
              Basılı tutup sürükleyerek silinecek dörtgeni seçin
            </span>
          )}

          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toolMode === 'clone' && (
        <div className="z-20 mx-auto mt-2 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-xs shadow-[var(--shadow-popover)]">
          <button
            type="button"
            onClick={() => setClonePickingSource(true)}
            className={`px-2.5 py-1 rounded-md font-medium transition ${
              clonePickingSource || !cloneSource
                ? 'bg-emerald-600 text-white'
                : 'bg-[var(--surface-hover)] text-[var(--ink-primary)]'
            }`}
          >
            {clonePickingSource || !cloneSource ? '1. Kaynağa Dokun' : 'Kaynak Değiştir'}
          </button>
          <span className="text-[var(--ink-secondary)]">Çap:</span>
          <input
            type="range"
            min={brushMin}
            max={brushMax}
            value={brushSize}
            onChange={(e) => setBrushSize(Number(e.target.value))}
            className="w-20"
          />
          <button
            type="button"
            disabled={!cloneHasEdits}
            onClick={() => {
              const c = cloneCanvasRef.current;
              if (c) onApplyClonedDataUrl(c.toDataURL('image/png'));
            }}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold disabled:opacity-35 transition"
          >
            <Check className="w-3.5 h-3.5" />
            Klonu Uygula
          </button>
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toolMode === 'annotate' && (
        <div className="z-20 mx-auto mt-2 flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-xs shadow-[var(--shadow-popover)]">
          {(
            [
              { id: 'check', label: '✓ Onay' },
              { id: 'cross', label: '✗ Çarpı' },
              { id: 'highlight', label: 'Fosforlu' },
              { id: 'circle', label: 'Daire' },
              { id: 'line', label: 'Çizgi' },
              { id: 'arrow', label: 'Ok' }
            ] as Array<{ id: AnnotationTool; label: string }>
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setAnnotTool(t.id);
                if (t.id === 'highlight') setAnnotColor('#facc15');
                else if (t.id === 'check' && annotColor === '#facc15') setAnnotColor('#16a34a');
              }}
              className={`px-2 py-1 rounded-md font-medium transition ${
                annotTool === t.id
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {t.label}
            </button>
          ))}
          <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
          {['#ef4444', '#2563eb', '#16a34a', '#facc15', '#111318'].map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => setAnnotColor(hex)}
              style={{ backgroundColor: hex }}
              aria-label={`Renk ${hex}`}
              className={`w-4 h-4 rounded-full border transition ${
                annotColor === hex
                  ? 'ring-2 ring-blue-500 border-white scale-110'
                  : 'border-[var(--border-strong)]'
              }`}
            />
          ))}
          <input
            type="range"
            min={2}
            max={10}
            value={annotWidth}
            onChange={(e) => setAnnotWidth(Number(e.target.value))}
            className="w-14 ml-1"
            title="Çizgi kalınlığı"
          />
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toolMode === 'redact' && (
        <div className="z-20 mx-auto mt-2 flex flex-wrap items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-xs shadow-[var(--shadow-popover)]">
          <span className="text-[var(--ink-muted)] mr-1 hidden sm:inline">KVKK Gizle:</span>
          {(
            [
              { id: 'pixelate', label: 'Mozaik' },
              { id: 'blur', label: 'Bulanık' },
              { id: 'black', label: 'Siyah Bant' },
              { id: 'white', label: 'Beyaz Bant' }
            ] as Array<{ id: RedactStyle; label: string }>
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeRedactStyle(opt.id)}
              className={`px-2.5 py-1 rounded-md font-medium transition ${
                redactStyle === opt.id
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
          <span className="text-[11px] text-[var(--ink-muted)] px-1 hidden md:inline">
            (Metne dokunun veya alan çizin)
          </span>
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toolMode === 'stamp' && activeStamp && (
        <div className="z-20 mx-auto mt-2 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-xs shadow-[var(--shadow-popover)]">
          <span className="text-[var(--ink-secondary)]">Eğim:</span>
          <input
            type="range"
            min={-30}
            max={30}
            value={activeStamp.rotation}
            onChange={(e) =>
              onChangeActiveStamp({ ...activeStamp, rotation: Number(e.target.value) })
            }
            className="w-16"
          />
          <span className="text-[var(--ink-secondary)]">Opaklık:</span>
          <input
            type="range"
            min={0.3}
            max={1}
            step={0.05}
            value={activeStamp.opacity}
            onChange={(e) =>
              onChangeActiveStamp({ ...activeStamp, opacity: Number(e.target.value) })
            }
            className="w-16"
          />
          <button
            type="button"
            onClick={() =>
              onChangeActiveStamp({
                ...activeStamp,
                naturalBlend: !activeStamp.naturalBlend
              })
            }
            className={`px-2 py-1 rounded-md border text-[11px] font-medium transition ${
              activeStamp.naturalBlend
                ? 'border-blue-500 bg-blue-500/15 text-[var(--ink-primary)]'
                : 'border-[var(--border-subtle)] text-[var(--ink-secondary)]'
            }`}
            title="Kağıt dokusuyla harmanla (koyu zeminlerde kapatabilirsiniz)"
          >
            Harmanla
          </button>
          <button
            type="button"
            onClick={onOpenStampPicker}
            className="px-2.5 py-1 rounded-md bg-[var(--surface-hover)] text-[var(--ink-primary)] hover:bg-[var(--surface-hover-strong)]"
          >
            Değiştir
          </button>
          <button
            type="button"
            onClick={onApplyActiveStamp}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold"
          >
            <Check className="w-3.5 h-3.5" />
            Belgeye Bas
          </button>
          <button
            type="button"
            onClick={() => {
              onChangeActiveStamp(null);
              onCancelTool();
            }}
            className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
            aria-label="İptal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(toolMode === 'crop' || toolMode === 'perspective') && (
        <div className="z-20 mx-auto mt-2 flex flex-wrap items-center justify-center gap-1 px-2.5 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)]">
          {/* Mode Switcher: Rectangle vs 4-Corner Perspective */}
          <div className="flex rounded-lg overflow-hidden border border-[var(--border-subtle)] bg-[var(--surface-input)] mr-1">
            <button
              type="button"
              onClick={() => onChangeToolMode('crop')}
              className={`px-2.5 py-1 text-xs font-medium transition ${
                toolMode === 'crop'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              Dikdörtgen
            </button>
            <button
              type="button"
              onClick={() => onChangeToolMode('perspective')}
              className={`px-2.5 py-1 text-xs font-medium transition ${
                toolMode === 'perspective'
                  ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                  : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
              }`}
            >
              4 Köşe Perspektif
            </button>
          </div>

          {toolMode === 'crop' ? (
            <>
              {(
                [
                  { label: 'Serbest', ratio: null },
                  { label: 'A4', ratio: 210 / 297 },
                  { label: 'A5', ratio: 148 / 210 },
                  { label: 'Kimlik', ratio: 85.6 / 53.98 },
                  { label: '1:1', ratio: 1 },
                  { label: 'Fiş', ratio: 1 / 2.2 }
                ] as const
              ).map((p) => {
                const isLocked =
                  (p.ratio === null && lockedAspectRatio === null) ||
                  (p.ratio !== null &&
                    lockedAspectRatio !== null &&
                    Math.abs(p.ratio - lockedAspectRatio) < 0.001);
                return (
                  <button
                    key={p.label}
                    type="button"
                    onClick={() => applyAspectPreset(p.ratio)}
                    className={`px-2 py-1 rounded-md text-xs transition ${
                      isLocked
                        ? 'bg-[var(--surface-hover-strong)] font-semibold text-[var(--ink-primary)]'
                        : 'hover:bg-[var(--surface-hover)] text-[var(--ink-secondary)]'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={onFitToA4}
                className="px-2 py-1 rounded-md bg-blue-500/15 hover:bg-blue-500/25 text-blue-500 text-xs font-semibold transition"
                title="Sayfayı beyaz A4 üzerine ortala ve sığdır"
              >
                A4&apos;e Sığdır
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={onAutoDetectPerspectiveQuad}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md hover:bg-[var(--surface-hover)] text-xs text-[var(--ink-primary)] transition"
              title="Kağıt köşelerini otomatik algıla"
            >
              <Scan className="w-3.5 h-3.5" />
              Köşeleri Bul
            </button>
          )}

          <button
            type="button"
            onClick={onRotate90}
            className="inline-flex items-center gap-1 px-2 py-1 rounded-md hover:bg-[var(--surface-hover)] text-xs text-[var(--ink-primary)] transition"
          >
            <RotateCw className="w-3.5 h-3.5" />
            90°
          </button>
          <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5" />
          <button
            type="button"
            onClick={() => {
              if (toolMode === 'perspective' && perspectiveQuad) {
                onApplyPerspective(perspectiveQuad);
              } else {
                onApplyCrop(cropBox);
              }
            }}
            className="inline-flex items-center gap-1 px-3 py-1 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-xs hover:bg-[var(--btn-primary-hover)] transition"
          >
            <Check className="w-3.5 h-3.5" />
            {toolMode === 'perspective' ? 'Perspektifi Düzelt' : 'Kırp'}
          </button>
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label="İptal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {toolMode === 'compare' && (
        <div className="z-20 mx-auto mt-2 flex items-center gap-3 px-4 py-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] text-xs text-[var(--ink-primary)] shadow-[var(--shadow-popover)]">
          <span className="text-[var(--ink-muted)]">Orijinal</span>
          <input
            type="range"
            min={0}
            max={100}
            value={comparePercent}
            onChange={(e) => setComparePercent(Number(e.target.value))}
            className="w-32 sm:w-48"
            aria-label="Öncesi sonrası kaydırıcısı"
          />
          <span className="text-[var(--ink-primary)] font-medium">Düzenlenmiş</span>
          <button
            type="button"
            onClick={onCancelTool}
            className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
            aria-label="Kapat"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Precision 3x Loupe Magnifier (switches side automatically if finger is in top-left!) */}
      {loupePoint && (
        <div
          className={`pointer-events-none absolute top-14 z-40 rounded-full overflow-hidden border-2 border-blue-500 shadow-[var(--shadow-popover)] bg-[var(--surface-panel)] ${
            loupePoint.relX < 0.42 && loupePoint.relY < 0.42 ? 'right-4' : 'left-4'
          }`}
          style={{ width: 116, height: 116 }}
        >
          <canvas ref={loupeCanvasRef} className="w-full h-full block" />
        </div>
      )}

      {/* Scrollable / zoomable stage container */}
      <div
        ref={containerRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        onWheel={(e) => {
          if (e.ctrlKey || e.metaKey) {
            e.preventDefault();
            const step = e.deltaY < 0 ? 0.15 : -0.15;
            setZoom((z) => Math.max(0.5, Math.min(3.5, Number((z + step).toFixed(2)))));
          }
        }}
        onPointerDown={(e) => {
          if (spacePressed && containerRef.current) {
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            panDragRef.current = {
              startClientX: e.clientX,
              startClientY: e.clientY,
              origScrollLeft: containerRef.current.scrollLeft,
              origScrollTop: containerRef.current.scrollTop
            };
          }
        }}
        onPointerMove={(e) => {
          if (panDragRef.current && containerRef.current) {
            containerRef.current.scrollLeft =
              panDragRef.current.origScrollLeft - (e.clientX - panDragRef.current.startClientX);
            containerRef.current.scrollTop =
              panDragRef.current.origScrollTop - (e.clientY - panDragRef.current.startClientY);
          }
        }}
        onPointerUp={() => {
          panDragRef.current = null;
        }}
        className={`flex-1 overflow-auto flex p-2.5 sm:p-5 ${
          spacePressed ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
        style={{ WebkitOverflowScrolling: 'touch' }}
      >
        <div
          ref={stageRef}
          onPointerDown={handleStagePointerDown}
          onPointerMove={handleStagePointerMove}
          onPointerUp={handleStagePointerUp}
          onPointerCancel={handleStagePointerUp}
          onPointerLeave={() => setBrushHoverPt(null)}
          style={{
            width: `${stageW}px`,
            height: `${stageH}px`,
            touchAction: interactiveLockScroll ? 'none' : 'pan-x pan-y'
          }}
          className={`relative shrink-0 m-auto shadow-[var(--shadow-stage)] rounded-md overflow-visible bg-[var(--surface-panel)] ring-1 ring-[var(--border-subtle)] ${
            isBoxDrawMode || toolMode === 'brush' || toolMode === 'clone' ? 'cursor-crosshair' : ''
          }`}
        >
          {/* Current edited image */}
          <img
            src={page.currentDataUrl}
            alt="Belge"
            draggable={false}
            data-stage-bg="true"
            style={{
              filter: cssFilter,
              transform:
                previewFilterActive && Math.abs(previewAngleDeg) >= 0.1
                  ? `rotate(${previewAngleDeg}deg)`
                  : undefined
            }}
            className="w-full h-full object-contain rounded-md block pointer-events-none transition-transform duration-75"
          />

          {/* Non-destructive Watermark & Annotation Layers Overlay */}
          {(page.layers?.length ?? 0) > 0 && (
            <canvas
              ref={layersCanvasRef}
              className="absolute inset-0 w-full h-full rounded-md pointer-events-none z-10"
            />
          )}

          {/* Interactive Movable Image / QR / Stamp / Text Form Layers */}
          {(page.layers ?? [])
            .filter((l) => l.visible && (l.kind === 'image' || l.kind === 'text'))
            .map((layer) => {
              const isSelected = layer.id === selectedLayerId;
              return (
                <div
                  key={layer.id}
                  onPointerDown={(e) => {
                    if (spacePressed || toolMode !== 'select') return;
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    onSelectLayer(layer.id);
                    const pt = clientToImageCoords(e.clientX, e.clientY);
                    setLayerDrag({
                      id: layer.id,
                      mode: 'move',
                      startX: pt.x,
                      startY: pt.y,
                      orig: layer
                    });
                  }}
                  style={{
                    left: `${(layer.x / page.width) * 100}%`,
                    top: `${(layer.y / page.height) * 100}%`,
                    width: `${(layer.width / page.width) * 100}%`,
                    height: `${(layer.height / page.height) * 100}%`,
                    transform: `rotate(${layer.rotation}deg)`,
                    opacity: layer.opacity,
                    mixBlendMode: layer.naturalBlend ? 'multiply' : 'normal'
                  }}
                  title={layer.label}
                  className={`absolute z-25 rounded-[2px] ${
                    toolMode === 'select' ? 'cursor-move' : 'pointer-events-none'
                  } ${
                    isSelected
                      ? 'border-[1.5px] border-dashed border-blue-500 ring-2 ring-blue-500/20'
                      : 'border border-transparent hover:border-blue-400/70'
                  }`}
                >
                  {layer.kind === 'image' && layer.dataUrl ? (
                    <img
                      src={layer.dataUrl}
                      alt={layer.label}
                      draggable={false}
                      className="w-full h-full object-contain pointer-events-none"
                    />
                  ) : (
                    <div
                      style={{
                        color: layer.color || '#111827',
                        backgroundColor: layer.bgColor || 'transparent',
                        fontSize: `${Math.max(10, Math.round((layer.fontSize || 24) * (stageW / Math.max(1, page.width))))}px`,
                        fontWeight: layer.fontWeight || '500'
                      }}
                      className="w-full h-full flex items-center px-1 whitespace-pre-wrap leading-tight pointer-events-none select-none overflow-hidden"
                    >
                      {layer.text}
                    </div>
                  )}

                  {isSelected && toolMode === 'select' && (
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const pt = clientToImageCoords(e.clientX, e.clientY);
                        setLayerDrag({
                          id: layer.id,
                          mode: 'se',
                          startX: pt.x,
                          startY: pt.y,
                          orig: layer
                        });
                      }}
                      title="Boyutlandır"
                      className="absolute -bottom-2 -right-2 w-4 h-4 rounded-full bg-blue-500 border-2 border-white shadow cursor-nwse-resize"
                    />
                  )}
                </div>
              );
            })}

          {/* Fine deskew alignment grid when adjusting manual angle */}
          {previewFilterActive && Math.abs(previewAngleDeg) >= 0.1 && (
            <div
              className="pointer-events-none absolute inset-0 z-20 rounded-md"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(59,130,246,0.28) 1px, transparent 1px), linear-gradient(to bottom, rgba(59,130,246,0.28) 1px, transparent 1px)',
                backgroundSize: '12.5% 12.5%'
              }}
            />
          )}

          {/* Smart Snap Alignment Guides while dragging edited text */}
          {snapGuideX !== null && (
            <div
              style={{ left: `${(snapGuideX / page.width) * 100}%` }}
              className="pointer-events-none absolute top-0 bottom-0 w-px border-l border-dashed border-sky-400 z-40"
            />
          )}
          {snapGuideY !== null && (
            <div
              style={{ top: `${(snapGuideY / page.height) * 100}%` }}
              className="pointer-events-none absolute left-0 right-0 h-px border-t border-dashed border-sky-400 z-40"
            />
          )}

          {/* LIVE REAL-TIME TEXT REPLACEMENT PREVIEW LAYER */}
          {editingRegion && editingStyle && (
            <>
              <canvas
                ref={livePreviewCanvasRef}
                style={{ filter: cssFilter }}
                className={`absolute inset-0 w-full h-full rounded-md pointer-events-none transition-opacity duration-75 ${
                  livePreviewReady ? 'opacity-100' : 'opacity-0'
                }`}
              />
              {/* Draggable live text handle on canvas */}
              {liveRenderedBounds && (
                <div
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    const pt = clientToImageCoords(e.clientX, e.clientY);
                    setTextDrag({
                      startX: pt.x,
                      startY: pt.y,
                      origOffsetX: editingStyle.offsetX,
                      origOffsetY: editingStyle.offsetY
                    });
                  }}
                  style={{
                    left: `${(liveRenderedBounds.x / page.width) * 100}%`,
                    top: `${(liveRenderedBounds.y / page.height) * 100}%`,
                    width: `${(liveRenderedBounds.width / page.width) * 100}%`,
                    height: `${(liveRenderedBounds.height / page.height) * 100}%`
                  }}
                  title="Metni taşımak için sürükleyin"
                  className="absolute z-30 border border-dashed border-blue-500/85 bg-blue-500/[0.04] rounded-[2px] cursor-grab active:cursor-grabbing"
                />
              )}
            </>
          )}

          {/* Freehand Brush Inpaint Overlay */}
          {toolMode === 'brush' && (
            <canvas
              ref={brushCanvasRef}
              className="absolute inset-0 w-full h-full rounded-md pointer-events-none opacity-55 z-20"
            />
          )}

          {/* Clone Stamp Live Canvas & Source Marker */}
          {toolMode === 'clone' && (
            <>
              <canvas
                ref={cloneCanvasRef}
                className="absolute inset-0 w-full h-full rounded-md pointer-events-none z-20"
              />
              {cloneSource && (
                <div
                  style={{
                    left: `${(cloneSource.x / page.width) * 100}%`,
                    top: `${(cloneSource.y / page.height) * 100}%`,
                    transform: 'translate(-50%, -50%)'
                  }}
                  className="pointer-events-none absolute z-30 w-5 h-5 rounded-full border-2 border-emerald-400 bg-emerald-500/20 flex items-center justify-center shadow"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                </div>
              )}
            </>
          )}

          {/* Circular Brush / Clone Hover Preview Ring */}
          {((toolMode === 'brush' && brushShape === 'freehand') || toolMode === 'clone') &&
            brushHoverPt && (
            <div
              style={{
                left: `${(brushHoverPt.x / page.width) * 100}%`,
                top: `${(brushHoverPt.y / page.height) * 100}%`,
                width: `${(brushSize / page.width) * 100}%`,
                height: `${(brushSize / page.height) * 100}%`,
                transform: 'translate(-50%, -50%)'
              }}
              className={`pointer-events-none absolute z-30 rounded-full border-[1.5px] ${
                toolMode === 'clone'
                  ? 'border-emerald-400 bg-emerald-400/10'
                  : 'border-rose-400 bg-rose-500/15'
              }`}
            />
          )}

          {/* Interactive Transparent Signature / Stamp Overlay */}
          {toolMode === 'stamp' && activeStamp && (
            <div
              onPointerDown={(e) => {
                e.stopPropagation();
                e.currentTarget.setPointerCapture(e.pointerId);
                const pt = clientToImageCoords(e.clientX, e.clientY);
                setStampDrag({
                  mode: 'move',
                  startX: pt.x,
                  startY: pt.y,
                  orig: activeStamp
                });
              }}
              style={{
                left: `${(activeStamp.x / page.width) * 100}%`,
                top: `${(activeStamp.y / page.height) * 100}%`,
                width: `${(activeStamp.width / page.width) * 100}%`,
                height: `${(activeStamp.height / page.height) * 100}%`,
                transform: `rotate(${activeStamp.rotation}deg)`,
                mixBlendMode: activeStamp.naturalBlend ? 'multiply' : 'normal',
                opacity: activeStamp.opacity
              }}
              className="absolute z-30 border-[1.5px] border-dashed border-blue-500 cursor-move"
            >
              <img
                src={activeStamp.dataUrl}
                alt="İmza / Kaşe"
                draggable={false}
                className="w-full h-full object-contain pointer-events-none"
              />
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const pt = clientToImageCoords(e.clientX, e.clientY);
                  setStampDrag({
                    mode: 'se',
                    startX: pt.x,
                    startY: pt.y,
                    orig: activeStamp
                  });
                }}
                title="Boyutlandır"
                className="absolute -bottom-2.5 -right-2.5 w-5 h-5 rounded-full bg-blue-500 border-2 border-white shadow cursor-nwse-resize"
              />
            </div>
          )}

          {/* Before-After split curtain (now 100% aligned after crop/rotate/perspective!) */}
          {toolMode === 'compare' && (
            <>
              <div
                className="absolute inset-0 overflow-hidden rounded-md pointer-events-none"
                style={{ clipPath: `inset(0 ${100 - comparePercent}% 0 0)` }}
              >
                <img
                  src={page.originalDataUrl}
                  alt="Orijinal Belge"
                  draggable={false}
                  className="w-full h-full object-contain block"
                />
                <span className="absolute top-3 left-3 px-2.5 py-1 rounded-md bg-black/80 text-zinc-100 text-[11px] font-medium">
                  Orijinal
                </span>
              </div>
              <span className="absolute top-3 right-3 px-2.5 py-1 rounded-md bg-zinc-100 text-zinc-950 text-[11px] font-semibold pointer-events-none">
                Düzenlenmiş
              </span>
              <div
                style={{ left: `${comparePercent}%` }}
                className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.7)] pointer-events-none"
              >
                <div className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-zinc-100 text-zinc-950 flex items-center justify-center shadow-[0_4px_14px_rgba(0,0,0,0.5)]">
                  <MoveHorizontal className="w-3.5 h-3.5" />
                </div>
              </div>
            </>
          )}

          {/* Clickable OCR, Manual & Added text bounding boxes */}
          {(toolMode === 'select' || toolMode === 'pick-style' || toolMode === 'redact') &&
            (showBoxes || toolMode !== 'select') && (
              <div className="absolute inset-0" data-stage-bg="true">
                {page.regions
                  .filter((r) => !r.deleted && r.id !== editingRegionId)
                  .map((region) => {
                    const leftPct = (region.bbox.x / page.width) * 100;
                    const topPct = (region.bbox.y / page.height) * 100;
                    const widthPct = (region.bbox.width / page.width) * 100;
                    const heightPct = (region.bbox.height / page.height) * 100;
                    const isSelected = region.id === selectedRegionId;

                    return (
                      <button
                        key={region.id}
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (toolMode === 'pick-style') {
                            onPickStyleRegion(region.bbox, region.text);
                            return;
                          }
                          if (toolMode === 'redact') {
                            onApplyRedaction(region.bbox);
                            return;
                          }
                          onSelectRegion(region.id);
                        }}
                        style={{
                          left: `${leftPct}%`,
                          top: `${topPct}%`,
                          width: `${widthPct}%`,
                          height: `${heightPct}%`
                        }}
                        title={
                          toolMode === 'pick-style'
                            ? `Stili kopyala: ${region.text}`
                            : toolMode === 'redact'
                            ? `Sansürle: ${region.text}`
                            : region.text || 'Seçili alan'
                        }
                        className={`absolute rounded-[2px] transition-colors cursor-pointer ${
                          toolMode === 'redact'
                            ? 'border border-rose-500/65 bg-rose-500/10 hover:bg-rose-500/25 z-10'
                            : toolMode === 'pick-style'
                            ? 'border border-sky-400/80 bg-sky-400/10 hover:bg-sky-400/25 z-10'
                            : isSelected
                            ? 'border-[1.5px] border-blue-500 bg-blue-500/15 z-20'
                            : region.edited || region.source === 'added'
                            ? 'border border-emerald-500/70 bg-emerald-500/[0.08] hover:bg-emerald-500/15 z-10'
                            : region.source === 'manual'
                            ? 'border border-amber-400/80 bg-amber-400/10 hover:bg-amber-400/20 z-10'
                            : 'border border-blue-500/45 bg-blue-500/[0.05] hover:border-blue-400 hover:bg-blue-500/15 z-10'
                        }`}
                      />
                    );
                  })}

                {/* Floating "Düzenle | Sil" action popover */}
                {toolMode === 'select' &&
                  selectedRegion &&
                  editingRegionId !== selectedRegion.id && (
                    <div
                      style={{
                        left: `${Math.min(
                          84,
                          Math.max(
                            16,
                            ((selectedRegion.bbox.x + selectedRegion.bbox.width / 2) /
                              page.width) *
                              100
                          )
                        )}%`,
                        top: `${
                          selectedRegion.bbox.y / page.height > 0.14
                            ? (selectedRegion.bbox.y / page.height) * 100
                            : ((selectedRegion.bbox.y + selectedRegion.bbox.height) /
                                page.height) *
                              100
                        }%`,
                        transform:
                          selectedRegion.bbox.y / page.height > 0.14
                            ? 'translate(-50%, calc(-100% - 8px))'
                            : 'translate(-50%, 8px)'
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="absolute z-30 flex items-center gap-1 p-1 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] whitespace-nowrap animate-sheet-in"
                    >
                      <button
                        type="button"
                        onClick={() => onStartEditRegion(selectedRegion)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                        Düzenle
                      </button>
                      <button
                        type="button"
                        onClick={() => onQuickDeleteRegion(selectedRegion)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-red-500 hover:bg-red-500/12 text-xs font-medium transition"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        Sil
                      </button>
                    </div>
                  )}
              </div>
            )}

          {/* Box drawing preview (Manual / Add-Text / Pick-Style / Redact / Rect Eraser) */}
          {isBoxDrawMode && manualRect && (
            <div
              style={{
                left: `${(manualRect.x / page.width) * 100}%`,
                top: `${(manualRect.y / page.height) * 100}%`,
                width: `${(manualRect.width / page.width) * 100}%`,
                height: `${(manualRect.height / page.height) * 100}%`
              }}
              className={`absolute border-dashed rounded-[2px] pointer-events-none z-30 ${
                toolMode === 'brush'
                  ? 'border-2 border-zinc-900 dark:border-white bg-rose-500/15 shadow-[0_0_0_1px_rgba(255,255,255,0.75)]'
                  : toolMode === 'redact'
                  ? 'border-[1.5px] border-rose-400 bg-rose-500/20'
                  : toolMode === 'add-text'
                  ? 'border-[1.5px] border-emerald-400 bg-emerald-500/15'
                  : 'border-[1.5px] border-blue-400 bg-blue-500/15'
              }`}
            />
          )}

          {/* Interactive Rectangle Crop Overlay */}
          {toolMode === 'crop' && (
            <div className="absolute inset-0 z-20">
              <div className="absolute inset-0 bg-black/55 rounded-md pointer-events-none" />
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  const pt = clientToImageCoords(e.clientX, e.clientY);
                  setCropDrag({
                    mode: 'move',
                    startX: pt.x,
                    startY: pt.y,
                    orig: cropBox
                  });
                }}
                style={{
                  left: `${(cropBox.x / page.width) * 100}%`,
                  top: `${(cropBox.y / page.height) * 100}%`,
                  width: `${(cropBox.width / page.width) * 100}%`,
                  height: `${(cropBox.height / page.height) * 100}%`
                }}
                className="absolute border-[1.5px] border-white bg-white/[0.04] cursor-move"
              >
                {(['nw', 'ne', 'sw', 'se'] as const).map((corner) => {
                  const posClass =
                    corner === 'nw'
                      ? '-top-2.5 -left-2.5 cursor-nwse-resize'
                      : corner === 'ne'
                      ? '-top-2.5 -right-2.5 cursor-nesw-resize'
                      : corner === 'sw'
                      ? '-bottom-2.5 -left-2.5 cursor-nesw-resize'
                      : '-bottom-2.5 -right-2.5 cursor-nwse-resize';
                  return (
                    <div
                      key={corner}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.currentTarget.setPointerCapture(e.pointerId);
                        const pt = clientToImageCoords(e.clientX, e.clientY);
                        setCropDrag({
                          mode: corner,
                          startX: pt.x,
                          startY: pt.y,
                          orig: cropBox
                        });
                        setLoupePoint({
                          imgX: pt.x,
                          imgY: pt.y,
                          relX: pt.relX,
                          relY: pt.relY
                        });
                      }}
                      className={`absolute w-5 h-5 rounded-full bg-white border-2 border-[#0b0b0e] shadow ${posClass}`}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* Interactive 4-Corner Perspective Quad Overlay */}
          {toolMode === 'perspective' && perspectiveQuad && (
            <div className="absolute inset-0 z-20">
              <svg
                viewBox={`0 0 ${page.width} ${page.height}`}
                preserveAspectRatio="none"
                className="absolute inset-0 w-full h-full pointer-events-none"
              >
                <defs>
                  <mask id="persp-hole">
                    <rect x="0" y="0" width={page.width} height={page.height} fill="white" />
                    <polygon
                      points={perspectiveQuad.map((p) => `${p.x},${p.y}`).join(' ')}
                      fill="black"
                    />
                  </mask>
                </defs>
                <rect
                  x="0"
                  y="0"
                  width={page.width}
                  height={page.height}
                  fill="rgba(0,0,0,0.52)"
                  mask="url(#persp-hole)"
                />
                <polygon
                  points={perspectiveQuad.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="rgba(59,130,246,0.06)"
                  stroke="#3b82f6"
                  strokeWidth={Math.max(2, page.width * 0.0028)}
                />
              </svg>

              {perspectiveQuad.map((pt, idx) => (
                <div
                  key={idx}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    e.currentTarget.setPointerCapture(e.pointerId);
                    setPerspCornerIdx(idx);
                    const c = clientToImageCoords(e.clientX, e.clientY);
                    setLoupePoint({
                      imgX: pt.x,
                      imgY: pt.y,
                      relX: c.relX,
                      relY: c.relY
                    });
                  }}
                  style={{
                    left: `${(pt.x / page.width) * 100}%`,
                    top: `${(pt.y / page.height) * 100}%`,
                    transform: 'translate(-50%, -50%)'
                  }}
                  className="absolute w-6 h-6 rounded-full bg-blue-500 border-2 border-white shadow-[0_2px_10px_rgba(0,0,0,0.6)] cursor-grab active:cursor-grabbing flex items-center justify-center"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white" />
                </div>
              ))}
            </div>
          )}

          {/* OCR scanning progress overlay */}
          {ocrLoading && (
            <div className="absolute inset-0 z-40 rounded-md bg-black/75 flex flex-col items-center justify-center p-6 text-center space-y-3">
              <div className="w-8 h-8 rounded-full border-2 border-white/20 border-t-white animate-spin" />
              <div className="space-y-2 max-w-xs">
                <p className="text-xs sm:text-sm font-medium text-zinc-100">
                  {ocrStatusText || 'Metinler algılanıyor...'}
                </p>
                <div className="w-44 h-1 rounded-full bg-white/15 overflow-hidden mx-auto">
                  <div
                    className="h-full bg-zinc-100 transition-all duration-200"
                    style={{ width: `${Math.max(8, Math.round(ocrProgress * 100))}%` }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Draggable zoom controls (defaults to bottom-right, freely movable anywhere inside canvas) */}
      <div
        ref={zoomBarRef}
        onPointerMove={(e) => {
          const drag = zoomBarDragRef.current;
          const wrap = wrapperRef.current;
          const bar = zoomBarRef.current;
          if (!drag || !wrap || !bar) return;
          const pad = 8;
          const maxX = Math.max(pad, wrap.clientWidth - bar.offsetWidth - pad);
          const maxY = Math.max(pad, wrap.clientHeight - bar.offsetHeight - pad);
          const nextX = Math.max(
            pad,
            Math.min(maxX, Math.round(drag.origX + (e.clientX - drag.startClientX)))
          );
          const nextY = Math.max(
            pad,
            Math.min(maxY, Math.round(drag.origY + (e.clientY - drag.startClientY)))
          );
          setZoomBarPos({ x: nextX, y: nextY });
        }}
        onPointerUp={() => {
          zoomBarDragRef.current = null;
        }}
        onPointerCancel={() => {
          zoomBarDragRef.current = null;
        }}
        style={
          zoomBarPos
            ? { left: `${zoomBarPos.x}px`, top: `${zoomBarPos.y}px` }
            : undefined
        }
        className={`absolute z-20 flex items-center gap-0.5 p-1 rounded-lg bg-[var(--surface-panel)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] ${
          zoomBarPos ? '' : 'bottom-3 right-3'
        }`}
      >
        <div
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            const wrap = wrapperRef.current;
            const bar = zoomBarRef.current;
            if (!wrap || !bar) return;
            e.stopPropagation();
            bar.setPointerCapture(e.pointerId);
            const wrapRect = wrap.getBoundingClientRect();
            const barRect = bar.getBoundingClientRect();
            zoomBarDragRef.current = {
              startClientX: e.clientX,
              startClientY: e.clientY,
              origX: barRect.left - wrapRect.left,
              origY: barRect.top - wrapRect.top
            };
          }}
          title="Yakınlaştırma çubuğunu sürükleyerek taşı"
          aria-label="Yakınlaştırma çubuğunu taşı"
          className="p-1 rounded-md text-[var(--ink-muted)] hover:text-[var(--ink-primary)] cursor-grab active:cursor-grabbing touch-none"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </div>
        <button
          type="button"
          onClick={() => applyZoom(zoom - 0.25)}
          disabled={zoom <= 0.5}
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 transition"
          aria-label="Uzaklaştır"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <span
          onPointerDown={(e) => {
            if (e.pointerType === 'mouse' && e.button !== 0) return;
            const wrap = wrapperRef.current;
            const bar = zoomBarRef.current;
            if (!wrap || !bar) return;
            e.stopPropagation();
            bar.setPointerCapture(e.pointerId);
            const wrapRect = wrap.getBoundingClientRect();
            const barRect = bar.getBoundingClientRect();
            zoomBarDragRef.current = {
              startClientX: e.clientX,
              startClientY: e.clientY,
              origX: barRect.left - wrapRect.left,
              origY: barRect.top - wrapRect.top
            };
          }}
          title="Sürükleyerek taşı"
          className="text-[11px] font-medium tabular-nums text-[var(--ink-primary)] px-1.5 min-w-[44px] text-center cursor-grab active:cursor-grabbing touch-none"
        >
          {Math.round(zoom * 100)}%
        </span>
        <button
          type="button"
          onClick={() => applyZoom(zoom + 0.25)}
          disabled={zoom >= 4}
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-35 transition"
          aria-label="Yakınlaştır"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => applyZoom(1)}
          className="p-1.5 rounded-md text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
          aria-label="Ekrana sığdır"
          title="Ekrana Sığdır"
        >
          <Maximize2 className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
};
