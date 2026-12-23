import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Camera,
  ChevronLeft,
  ChevronRight,
  ClipboardPaste,
  Clock,
  Columns2,
  CopyPlus,
  Cpu,
  CreditCard,
  Crop,
  Download,
  Droplets,
  ChevronDown,
  Eraser,
  Eye,
  EyeOff,
  FileDiff,
  FileSpreadsheet,
  FileText,
  Highlighter,
  ImagePlus,
  Keyboard,
  Languages,
  Layers,
  Moon,
  QrCode,
  Receipt,
  Redo2,
  RefreshCw,
  ScanSearch,
  ScanText,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  SquareDashedMousePointer,
  Stamp,
  Sun,
  Type,
  Undo2,
  Upload,
  UserCheck,
  Wand2
} from 'lucide-react';
import {
  ActiveDocument,
  AnnotationTool,
  AppSettings,
  ArchivedItem,
  AUTO_SCAN_MODES,
  AutoScanMode,
  BoundingBox,
  CanvasLayer,
  DEFAULT_ADJUSTMENTS,
  DocumentPage,
  HistoryPageEntry,
  HistorySnapshot,
  ImageAdjustments,
  PiiMatch,
  Point2D,
  QuadCorners,
  RedactStyle,
  SavedSignature,
  SourceImageMetadata,
  StampPlacement,
  TextRegion,
  TextStyle,
  WatermarkConfig
} from './types';
import { tr } from './i18n/translations';
import { runLocalOcr } from './engine/ocr';
import { analyzeTextRegion, RegionAnalysis } from './engine/styleDetector';
import {
  inpaintBrushMaskOnCanvas,
  inpaintRegionOnCanvas,
  InpaintStrength
} from './engine/inpaint';
import { renderReplacementText } from './engine/textRenderer';
import {
  applyAdjustmentsToDataUrl,
  applyRedactionOnCanvas,
  createThumbnail,
  cropDataUrl,
  loadImage,
  rotateDataUrl90
} from './engine/filters';
import {
  adaptiveShadowCleanDataUrl,
  autoEnhanceDocumentDataUrl,
  combineTwoPagesToA4,
  detectDocumentQuadForDataUrl,
  fitImageToA4DataUrl,
  flipDataUrl,
  rotateDataUrlByAngle,
  splitBookSpreadDataUrl,
  warpPerspectiveDataUrl
} from './engine/autoScan';
import {
  inspectImageMetadataFromDataUrl,
  inspectImageMetadataFromFile
} from './engine/exifInspector';
import {
  exportPagesToPdfBlob,
  loadPdfPages,
  PdfPasswordRequiredError
} from './engine/pdfHandler';
import { applyWatermarkToDataUrl } from './engine/watermark';
import { applyPiiRedactionToRegions } from './engine/piiDetector';
import { flattenPageDataUrl } from './engine/layers';
import {
  denoiseDocumentDataUrl,
  superResolveDocumentDataUrl
} from './engine/localEnhance';
import {
  blobToDataUrl,
  clearAllArchivedItems,
  clearDraftDocument,
  clearStoredSaveFolder,
  dataUrlToBlobFast,
  dataUrlToImageBlob,
  deleteArchivedItem,
  deleteSignatureItem,
  getStoredSaveFolderHandle,
  listArchivedItems,
  listSignatureItems,
  loadDraftDocument,
  renameArchivedItem,
  saveDraftDocument,
  saveSignatureItem,
  pickAndStoreSaveFolder,
  saveArchivedItem,
  saveBlobToChosenFolder,
  shareBlobNative,
  triggerBrowserDownload,
  updateArchivedItemMeta
} from './storage/archiveDb';
import { generateSamplePatternedDocument } from './utils/sampleDoc';
import { CanvasToolMode, DocumentCanvas } from './components/DocumentCanvas';
import { TextEditSheet } from './components/TextEditSheet';
import { AdjustmentsPanel } from './components/AdjustmentsPanel';
import { CameraModal } from './components/CameraModal';
import { ExportOptions, SaveExportModal } from './components/SaveExportModal';
import { SignatureStampModal } from './components/SignatureStampModal';
import { PdfPagesModal } from './components/PdfPagesModal';
import { TextSearchModal } from './components/TextSearchModal';
import { ExcelConvertModal } from './components/ExcelConvertModal';
import { WordConvertModal } from './components/WordConvertModal';
import { ArchiveDrawer } from './components/ArchiveDrawer';
import { SettingsModal } from './components/SettingsModal';
import { WatermarkModal } from './components/WatermarkModal';
import { PiiRedactModal } from './components/PiiRedactModal';
import { PdfPasswordModal } from './components/PdfPasswordModal';
import { LayersPanel } from './components/LayersPanel';
import { IdCardWizardModal } from './components/IdCardWizardModal';
import { ReceiptExpenseModal } from './components/ReceiptExpenseModal';
import { DocCompareModal } from './components/DocCompareModal';
import { ShortcutsModal } from './components/ShortcutsModal';
import { BatchModal } from './components/BatchModal';
import { QrModal } from './components/QrModal';
import { FormProfilesModal } from './components/FormProfilesModal';
import { LocalEnhanceModal } from './components/LocalEnhanceModal';

const SETTINGS_KEY = 'belgemetin-settings-v1';
const MAX_UNDO = 15;

function cloneRegions(regions: TextRegion[]): TextRegion[] {
  return regions.map((r) => ({ ...r, bbox: { ...r.bbox } }));
}

function replaceCaseInsensitiveTr(
  source: string,
  query: string,
  replacement: string
): string {
  const escaped = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Handle Turkish I/ı and İ/i pairs safely without index drift
  const trPattern = escaped
    .replace(/[İiIı]/g, (ch) =>
      ch === 'İ' || ch === 'i' ? '[İi]' : '[Iı]'
    );
  try {
    return source.replace(new RegExp(trPattern, 'giu'), replacement);
  } catch {
    return source.replace(new RegExp(escaped, 'gi'), replacement);
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function loadSavedSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        theme: parsed.theme === 'light' ? 'light' : 'dark',
        uiLanguage: parsed.uiLanguage === 'en' ? 'en' : 'tr',
        autoScanMode:
          parsed.autoScanMode === 'bw' ||
          parsed.autoScanMode === 'soft' ||
          parsed.autoScanMode === 'adaptive' ||
          parsed.autoScanMode === 'pencil' ||
          parsed.autoScanMode === 'whiteboard'
            ? parsed.autoScanMode
            : 'color',
        autoOcrOnLoad: parsed.autoOcrOnLoad === true,
        ocrLanguage:
          parsed.ocrLanguage === 'tur' || parsed.ocrLanguage === 'eng'
            ? parsed.ocrLanguage
            : 'tur+eng',
        ocrGranularity:
          parsed.ocrGranularityDefaultV2 === true && parsed.ocrGranularity === 'line'
            ? 'line'
            : 'word',
        storageFolderName:
          typeof parsed.storageFolderName === 'string'
            ? parsed.storageFolderName
            : null
      };
    }
  } catch {
    // ignore storage errors
  }
  return {
    theme: 'dark',
    uiLanguage: 'tr',
    autoScanMode: 'color',
    autoOcrOnLoad: false,
    ocrLanguage: 'tur+eng',
    ocrGranularity: 'word',
    storageFolderName: null
  };
}

export default function App() {
  const [settings, setSettings] = useState<AppSettings>(loadSavedSettings);
  const lang = settings.uiLanguage;
  const t = (key: Parameters<typeof tr>[1]) => tr(lang, key);
  const [doc, setDoc] = useState<ActiveDocument | null>(null);
  const [toolMode, setToolMode] = useState<CanvasToolMode>('select');
  const [showBoxes, setShowBoxes] = useState(true);
  const [showFiltersPanel, setShowFiltersPanel] = useState(false);
  const [isDraggingFile, setIsDraggingFile] = useState(false);

  // Selected & Editing text region state
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [editingRegionId, setEditingRegionId] = useState<string | null>(null);
  const [editingText, setEditingText] = useState('');
  const [editingStyle, setEditingStyle] = useState<TextStyle | null>(null);
  const [editingAnalysis, setEditingAnalysis] = useState<RegionAnalysis | null>(null);
  const [inpaintStrength, setInpaintStrength] = useState<InpaintStrength>('natural');
  const [actionBusy, setActionBusy] = useState(false);

  // Adjustments (Filters & Effects)
  const [adjustments, setAdjustments] = useState<ImageAdjustments>(DEFAULT_ADJUSTMENTS);

  // Undo / Redo stacks
  const [undoStack, setUndoStack] = useState<HistorySnapshot[]>([]);
  const [redoStack, setRedoStack] = useState<HistorySnapshot[]>([]);

  // OCR state
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrStatusText, setOcrStatusText] = useState('');
  const [ocrProgress, setOcrProgress] = useState(0);

  // Modals & Drawers
  const [cameraOpen, setCameraOpen] = useState(false);
  const [saveModalOpen, setSaveModalOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [archiveItems, setArchiveItems] = useState<ArchivedItem[]>([]);

  // PWA install prompt
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);

  // Toast feedback
  const [toast, setToast] = useState<{ text: string; tone: 'info' | 'error' } | null>(
    null
  );
  const [autoFixNotice, setAutoFixNotice] = useState<{
    pageIndex: number;
    preFixDataUrl: string;
    preFixOriginalDataUrl: string;
    appliedDataUrl: string;
    cropped: boolean;
  } | null>(null);
  const [autoMenuOpen, setAutoMenuOpen] = useState(false);
  const [ocrMenuOpen, setOcrMenuOpen] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [redactStyle, setRedactStyle] = useState<RedactStyle>('pixelate');
  const [perspectiveQuad, setPerspectiveQuad] = useState<QuadCorners | null>(null);
  const [enhanceAfterPerspective, setEnhanceAfterPerspective] = useState(false);
  const [activeStamp, setActiveStamp] = useState<StampPlacement | null>(null);
  const [signatures, setSignatures] = useState<SavedSignature[]>([]);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [pagesModalOpen, setPagesModalOpen] = useState(false);
  const [searchModalOpen, setSearchModalOpen] = useState(false);
  const [excelModalOpen, setExcelModalOpen] = useState(false);
  const [wordModalOpen, setWordModalOpen] = useState(false);
  const [idCardWizardOpen, setIdCardWizardOpen] = useState(false);
  const [receiptModalOpen, setReceiptModalOpen] = useState(false);
  const [compareModalOpen, setCompareModalOpen] = useState(false);
  const pendingConvertTargetRef = useRef<'excel' | 'word' | null>(null);
  const [watermarkModalOpen, setWatermarkModalOpen] = useState(false);
  const [piiModalOpen, setPiiModalOpen] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [qrModalOpen, setQrModalOpen] = useState(false);
  const [formProfilesOpen, setFormProfilesOpen] = useState(false);
  const [localEnhanceOpen, setLocalEnhanceOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [showLayersPanel, setShowLayersPanel] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
  const [pdfPasswordPrompt, setPdfPasswordPrompt] = useState<{
    file: File;
    incorrect: boolean;
  } | null>(null);
  const [cameraAppendMode, setCameraAppendMode] = useState(false);
  const [angleDeg, setAngleDeg] = useState(0);
  const [savedDraft, setSavedDraft] = useState<{
    doc: ActiveDocument;
    savedAt: number;
  } | null>(null);
  const [swUpdateFn, setSwUpdateFn] = useState<(() => Promise<void>) | null>(null);
  const lastOcrKeyRef = useRef('');
  const ocrJobIdRef = useRef(0);
  const dirtyBeforeAddRef = useRef(false);
  const preAdjustRestoreRef = useRef<{
    pageIndex: number;
    currentDataUrl: string;
    originalDataUrl: string;
    width: number;
    height: number;
    regions: TextRegion[];
    notice: {
      pageIndex: number;
      preFixDataUrl: string;
      preFixOriginalDataUrl: string;
      appliedDataUrl: string;
      cropped: boolean;
    };
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  const notify = useCallback((text: string, tone: 'info' | 'error' = 'info') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3800);
    return () => clearTimeout(t);
  }, [toast]);

  // Global Escape & keyboard shortcuts handler for calm desktop ergonomics
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const inInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        Boolean(target?.isContentEditable);

      if (e.key === 'Escape') {
        if (pdfPasswordPrompt) setPdfPasswordPrompt(null);
        else if (shortcutsOpen) setShortcutsOpen(false);
        else if (watermarkModalOpen) setWatermarkModalOpen(false);
        else if (piiModalOpen) setPiiModalOpen(false);
        else if (batchModalOpen) setBatchModalOpen(false);
        else if (qrModalOpen) setQrModalOpen(false);
        else if (formProfilesOpen) setFormProfilesOpen(false);
        else if (localEnhanceOpen) setLocalEnhanceOpen(false);
        else if (cameraOpen) setCameraOpen(false);
        else if (signatureModalOpen) setSignatureModalOpen(false);
        else if (pagesModalOpen) setPagesModalOpen(false);
        else if (searchModalOpen) setSearchModalOpen(false);
        else if (excelModalOpen) setExcelModalOpen(false);
        else if (wordModalOpen) setWordModalOpen(false);
        else if (saveModalOpen) setSaveModalOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (archiveOpen) setArchiveOpen(false);
        else if (autoMenuOpen) setAutoMenuOpen(false);
        else if (showLayersPanel) setShowLayersPanel(false);
        else if (toolMode === 'pick-style') setToolMode('select');
        else if (editingRegionId) {
          closeEditing();
        } else if (showFiltersPanel) {
          setShowFiltersPanel(false);
          setAdjustments(DEFAULT_ADJUSTMENTS);
        } else if (toolMode !== 'select') {
          cancelTool();
        } else if (selectedLayerId) {
          setSelectedLayerId(null);
        } else if (selectedRegionId) {
          setSelectedRegionId(null);
        }
        return;
      }

      if (inInput) return;

      if (e.key === '?') {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      if (!doc) return;

      // Single-key tool shortcuts (when no modifier key is pressed)
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'v') {
          e.preventDefault();
          cancelTool();
        } else if (k === 'b') {
          e.preventDefault();
          toggleTool('brush');
        } else if (k === 't') {
          e.preventDefault();
          toggleTool('add-text');
        } else if (k === 'r') {
          e.preventDefault();
          toggleTool('redact');
        } else if (k === 'h') {
          e.preventDefault();
          toggleTool('annotate');
        } else if (k === 'k') {
          e.preventDefault();
          toggleTool('clone');
        } else if (k === 'c') {
          e.preventDefault();
          toggleTool('crop');
        } else if (k === 'w') {
          e.preventDefault();
          setWatermarkModalOpen(true);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    doc,
    pdfPasswordPrompt,
    shortcutsOpen,
    watermarkModalOpen,
    piiModalOpen,
    batchModalOpen,
    qrModalOpen,
    formProfilesOpen,
    localEnhanceOpen,
    showLayersPanel,
    selectedLayerId,
    cameraOpen,
    signatureModalOpen,
    pagesModalOpen,
    searchModalOpen,
    excelModalOpen,
    wordModalOpen,
    autoMenuOpen,
    saveModalOpen,
    settingsOpen,
    archiveOpen,
    editingRegionId,
    showFiltersPanel,
    toolMode,
    selectedRegionId
  ]);

  useEffect(() => {
    try {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ ...settings, ocrGranularityDefaultV2: true })
      );
    } catch {
      // ignore
    }
    document.documentElement.dataset.theme = settings.theme;
    document.documentElement.lang = settings.uiLanguage;
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute(
        'content',
        settings.theme === 'light' ? '#ffffff' : '#0d0d10'
      );
    }
  }, [settings]);

  useEffect(() => {
    listArchivedItems()
      .then(setArchiveItems)
      .catch(() => {});

    getStoredSaveFolderHandle()
      .then((handle) => {
        if (handle) {
          setSettings((prev) => ({ ...prev, storageFolderName: handle.name }));
        }
      })
      .catch(() => {});

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const activePage: DocumentPage | null = doc
    ? doc.pages[doc.activePageIndex] ?? null
    : null;

  const makeSnapshot = useCallback(
    async (page: DocumentPage, label: string): Promise<HistorySnapshot> => {
      const blob = await dataUrlToBlobFast(page.currentDataUrl);
      const originalBlob =
        page.originalDataUrl === page.currentDataUrl
          ? blob
          : await dataUrlToBlobFast(page.originalDataUrl);
      return {
        pageIndex: page.index,
        blob,
        originalBlob,
        width: page.width,
        height: page.height,
        regions: cloneRegions(page.regions),
        layers: (page.layers ?? []).map((l) => ({ ...l })),
        label
      };
    },
    []
  );

  const commitUndoSnapshot = useCallback((snap: HistorySnapshot) => {
    setUndoStack((prev) => [...prev.slice(-(MAX_UNDO - 1)), snap]);
    setRedoStack([]);
  }, []);

  const updateActivePage = useCallback(
    (updater: (page: DocumentPage) => DocumentPage) => {
      setDoc((prev) => {
        if (!prev) return prev;
        const nextPages = prev.pages.map((p, idx) =>
          idx === prev.activePageIndex ? updater(p) : p
        );
        return { ...prev, pages: nextPages, updatedAt: Date.now() };
      });
      setIsDirty(true);
    },
    []
  );

  const runOcrForPage = useCallback(
    async (targetDataUrl: string, targetPageIndex: number) => {
      const jobId = ++ocrJobIdRef.current;
      lastOcrKeyRef.current = `${settings.ocrLanguage}|${settings.ocrGranularity}`;
      setOcrLoading(true);
      setOcrProgress(0.08);
      setOcrStatusText('Cihazda Türkçe / İngilizce metinler taranıyor...');

      try {
        const regions = await runLocalOcr(
          targetDataUrl,
          settings.ocrLanguage,
          settings.ocrGranularity,
          (p) => {
            if (ocrJobIdRef.current !== jobId) return;
            setOcrStatusText(p.status);
            setOcrProgress(p.progress);
          }
        );

        // Discard stale OCR results if user switched documents, edited, or started a newer scan
        if (ocrJobIdRef.current !== jobId) return;

        setDoc((prev) => {
          if (!prev) return prev;
          const nextPages = prev.pages.map((p, idx) =>
            idx === targetPageIndex ? { ...p, regions } : p
          );
          return { ...prev, pages: nextPages };
        });

        setShowBoxes(true);
        if (regions.length === 0) {
          notify(
            'Otomatik metin bulunamadı. “Elle Seç” aracıyla alanı kendiniz işaretleyebilirsiniz.'
          );
        } else {
          notify(`${regions.length} seçilebilir metin bulundu.`);
        }

        if (pendingConvertTargetRef.current) {
          const target = pendingConvertTargetRef.current;
          pendingConvertTargetRef.current = null;
          if (target === 'excel') setExcelModalOpen(true);
          else if (target === 'word') setWordModalOpen(true);
        }
      } catch (err) {
        if (ocrJobIdRef.current !== jobId) return;
        const msg =
          err instanceof Error ? err.message : 'Metin algılama sırasında hata oluştu.';
        notify(msg, 'error');
      } finally {
        if (ocrJobIdRef.current === jobId) {
          setOcrLoading(false);
          setOcrProgress(0);
        }
      }
    },
    [settings.ocrLanguage, settings.ocrGranularity, notify]
  );

  const openImageDataUrl = useCallback(
    async (
      dataUrl: string,
      name: string,
      mimeType: string = 'image/png',
      initialAutoFix?: {
        preFixDataUrl: string;
        preFixOriginalDataUrl: string;
        syncedOriginalDataUrl?: string;
        cropped: boolean;
      },
      preCapturedMetadata?: SourceImageMetadata
    ) => {
      // Inspect EXIF/GPS BEFORE canvas re-encoding strips headers
      const sourceMetadata =
        preCapturedMetadata ??
        inspectImageMetadataFromDataUrl(initialAutoFix?.preFixDataUrl ?? dataUrl);
      const img = await loadImage(dataUrl);
      const maxEdge = 4096;
      let finalUrl = dataUrl;
      let width = img.naturalWidth;
      let height = img.naturalHeight;

      if (Math.max(width, height) > maxEdge) {
        const scale = maxEdge / Math.max(width, height);
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.imageSmoothingEnabled = true;
          ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, width, height);
          finalUrl = canvas.toDataURL('image/png');
        }
      }

      const newDoc: ActiveDocument = {
        id: `doc-${Date.now()}`,
        name,
        sourceType: 'image',
        mimeType,
        pages: [
          {
            index: 0,
            originalDataUrl: initialAutoFix?.syncedOriginalDataUrl ?? finalUrl,
            currentDataUrl: finalUrl,
            width,
            height,
            regions: [],
            sourceMetadata
          }
        ],
        activePageIndex: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };

      setDoc(newDoc);
      setUndoStack([]);
      setRedoStack([]);
      setSelectedRegionId(null);
      setEditingRegionId(null);
      setToolMode('select');
      setShowFiltersPanel(false);
      setAdjustments(DEFAULT_ADJUSTMENTS);
      setAutoFixNotice(
        initialAutoFix
          ? {
              pageIndex: 0,
              preFixDataUrl: initialAutoFix.preFixDataUrl,
              preFixOriginalDataUrl: initialAutoFix.preFixOriginalDataUrl,
              appliedDataUrl: finalUrl,
              cropped: initialAutoFix.cropped
            }
          : null
      );
      setActiveStamp(null);
      setIsDirty(false);
      ocrJobIdRef.current += 1;
      setOcrLoading(false);
      setOcrProgress(0);
      setShowBoxes(false);

      if (settings.autoOcrOnLoad || pendingConvertTargetRef.current) {
        runOcrForPage(finalUrl, 0);
      }
    },
    [runOcrForPage, settings.autoOcrOnLoad]
  );

  const handleFileSelected = async (file: File, pdfPassword?: string) => {
    const isPdf =
      file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');

    if (isPdf) {
      setOcrLoading(true);
      setOcrStatusText('PDF sayfaları açılıyor...');
      setOcrProgress(0.15);
      try {
        const pages = await loadPdfPages(
          file,
          (cur, tot) => {
            setOcrStatusText(`PDF hazırlanıyor (Sayfa ${cur}/${tot})...`);
            setOcrProgress(cur / tot);
          },
          pdfPassword
        );
        if (pages.length === 0) {
          throw new Error('PDF içinde okunabilir sayfa bulunamadı.');
        }

        setPdfPasswordPrompt(null);
        const newDoc: ActiveDocument = {
          id: `pdf-${Date.now()}`,
          name: file.name,
          sourceType: 'pdf',
          mimeType: 'application/pdf',
          pages,
          activePageIndex: 0,
          createdAt: Date.now(),
          updatedAt: Date.now()
        };

        setDoc(newDoc);
        setUndoStack([]);
        setRedoStack([]);
        setSelectedRegionId(null);
        setSelectedLayerId(null);
        setEditingRegionId(null);
        setToolMode('select');
        setShowFiltersPanel(false);
        setShowLayersPanel(false);
        setAdjustments(DEFAULT_ADJUSTMENTS);
        setAutoFixNotice(null);
        setActiveStamp(null);
        setIsDirty(false);

        setOcrLoading(false);
        if (pages[0].regions.length > 0) {
          // Digital PDF already yielded exact native vector text layers for all pages
          setShowBoxes(true);
          const totalNative = pages.reduce((acc, p) => acc + p.regions.length, 0);
          notify(`${totalNative} metin bloğu PDF içinden doğrudan okundu.`);
          if (pendingConvertTargetRef.current) {
            const target = pendingConvertTargetRef.current;
            pendingConvertTargetRef.current = null;
            if (target === 'excel') setExcelModalOpen(true);
            else if (target === 'word') setWordModalOpen(true);
          }
        } else if (settings.autoOcrOnLoad || pendingConvertTargetRef.current) {
          runOcrForPage(pages[0].currentDataUrl, 0);
        } else {
          setShowBoxes(false);
        }
      } catch (err) {
        setOcrLoading(false);
        if (err instanceof PdfPasswordRequiredError) {
          setPdfPasswordPrompt({
            file,
            incorrect: err.reason === 'incorrect'
          });
          return;
        }
        notify(
          err instanceof Error ? err.message : 'PDF dosyası açılamadı.',
          'error'
        );
      }
      return;
    }

    const preMeta = await inspectImageMetadataFromFile(file);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        openImageDataUrl(reader.result, file.name, file.type || 'image/png', undefined, preMeta);
      }
    };
    reader.onerror = () => notify('Fotoğraf dosyası okunamadı.', 'error');
    reader.readAsDataURL(file);
  };

  const handleOpenMultipleSharedFiles = async (files: File[]) => {
    if (files.length === 0) return;
    if (files.length === 1) {
      await handleFileSelected(files[0]);
      return;
    }
    setOcrLoading(true);
    setOcrStatusText(`${files.length} paylaşılan dosya hazırlanıyor...`);
    setOcrProgress(0.1);
    try {
      const mergedPages: DocumentPage[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        setOcrStatusText(`Paylaşılan dosya ${i + 1}/${files.length}: ${file.name}`);
        setOcrProgress((i + 1) / files.length);
        const isPdf =
          file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        if (isPdf) {
          try {
            const pdfPages = await loadPdfPages(file);
            mergedPages.push(...pdfPages);
          } catch (err) {
            if (err instanceof PdfPasswordRequiredError) {
              setOcrLoading(false);
              setPdfPasswordPrompt({ file, incorrect: err.reason === 'incorrect' });
              return;
            }
          }
        } else {
          const meta = await inspectImageMetadataFromFile(file);
          const rawUrl = await readFileAsDataUrl(file);
          const norm = await normalizeImageDataUrl(rawUrl);
          mergedPages.push({
            index: mergedPages.length,
            originalDataUrl: norm.url,
            currentDataUrl: norm.url,
            width: norm.width,
            height: norm.height,
            regions: [],
            sourceMetadata: meta
          });
        }
      }
      if (mergedPages.length === 0) {
        notify('Paylaşılan dosyalardan geçerli sayfa okunamadı.', 'error');
        return;
      }
      const indexed = reindexPages(mergedPages);
      setDoc({
        id: `doc-${Date.now()}`,
        name: `Paylasilan-${indexed.length}-Sayfa.pdf`,
        sourceType: indexed.length > 1 ? 'pdf' : 'image',
        mimeType: indexed.length > 1 ? 'application/pdf' : 'image/png',
        pages: indexed,
        activePageIndex: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      });
      setUndoStack([]);
      setRedoStack([]);
      setSelectedRegionId(null);
      setEditingRegionId(null);
      setToolMode('select');
      setAutoFixNotice(null);
      setIsDirty(false);
      notify(`${indexed.length} paylaşılan sayfa tek belgede açıldı.`);
    } finally {
      setOcrLoading(false);
      setOcrProgress(0);
    }
  };

  // PWA File Handling API ("Open With → DocFix" on Windows / macOS / ChromeOS)
  useEffect(() => {
    const win = window as unknown as {
      launchQueue?: {
        setConsumer: (
          cb: (params: {
            files?: Array<{ getFile: () => Promise<File> }>;
          }) => void
        ) => void;
      };
    };
    if (!win.launchQueue?.setConsumer) return;
    win.launchQueue.setConsumer(async (launchParams) => {
      if (!launchParams?.files || launchParams.files.length === 0) return;
      try {
        const first = await launchParams.files[0].getFile();
        if (first) {
          await handleFileSelected(first);
        }
      } catch {
        // ignore invalid launch handles
      }
    });
  }, []);

  const handleStartEditRegion = useCallback(
    async (region: TextRegion, pageOverride?: DocumentPage) => {
      const targetPage = pageOverride ?? activePage;
      if (!targetPage) return;
      setSelectedRegionId(region.id);
      setEditingRegionId(region.id);
      setEditingText(region.text);
      setEditingStyle(null);
      setEditingAnalysis(null);
      setShowFiltersPanel(false);
      setToolMode('select');

      try {
        const img = await loadImage(targetPage.currentDataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas oluşturulamadı.');
        ctx.drawImage(img, 0, 0);

        const analysis = analyzeTextRegion(ctx, region.bbox, region.text);
        setEditingAnalysis(analysis);
        setEditingStyle(analysis.style);
        setInpaintStrength('natural');
      } catch {
        setEditingStyle({
          fontFamily: 'Arial, Helvetica, sans-serif',
          fontSize: Math.max(10, Math.round(region.bbox.height * 0.72)),
          fontWeight: '400',
          fontStyle: 'normal',
          color: '#14161c',
          letterSpacing: 0,
          scaleX: 1,
          align: 'left',
          rotation: 0,
          offsetX: 0,
          offsetY: 0,
          baselineOffset: Math.round(region.bbox.height * 0.8),
          opacity: 0.98,
          naturalBlend: true
        });
        setInpaintStrength('natural');
        notify('Yazı stili analiz edilemedi, varsayılan ayarlar açıldı.', 'error');
      }
    },
    [activePage, notify]
  );

  const handleDeleteRegion = useCallback(
    async (region: TextRegion, strength: InpaintStrength = 'natural') => {
      if (!activePage) return;
      setActionBusy(true);
      try {
        const snap = await makeSnapshot(
          activePage,
          `Metin silindi: ${region.text || 'Seçili alan'}`
        );

        const img = await loadImage(activePage.currentDataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('Canvas oluşturulamadı.');
        ctx.drawImage(img, 0, 0);

        inpaintRegionOnCanvas(ctx, region.bbox, strength);

        const nextUrl = canvas.toDataURL('image/png');
        commitUndoSnapshot(snap);
        updateActivePage((p) => ({
          ...p,
          currentDataUrl: nextUrl,
          regions: p.regions.map((r) =>
            r.id === region.id ? { ...r, deleted: true } : r
          )
        }));

        setSelectedRegionId(null);
        setEditingRegionId(null);
        setEditingStyle(null);
        setEditingAnalysis(null);
        notify('Metin arka plan deseni korunarak silindi.');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'Metin silinirken hata oluştu.',
          'error'
        );
      } finally {
        setActionBusy(false);
      }
    },
    [activePage, makeSnapshot, commitUndoSnapshot, updateActivePage, notify]
  );

  const handleApplyTextEdit = useCallback(async () => {
    if (!activePage || !editingRegionId || !editingStyle) return;
    const region = activePage.regions.find((r) => r.id === editingRegionId);
    if (!region) return;

    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, `Metin düzenlendi: ${editingText}`);

      const img = await loadImage(activePage.currentDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas oluşturulamadı.');
      ctx.drawImage(img, 0, 0);

      let isDark = true;
      if (!region.preserveBackground) {
        const analysis = inpaintRegionOnCanvas(
          ctx,
          region.bbox,
          inpaintStrength,
          editingAnalysis ?? undefined
        );
        isDark = analysis.isDarkText;
      }

      const newBounds = renderReplacementText(
        ctx,
        region.bbox,
        editingText,
        editingStyle,
        isDark
      );

      const nextUrl = canvas.toDataURL('image/png');
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: nextUrl,
        regions: p.regions.map((r) =>
          r.id === region.id
            ? {
                ...r,
                text: editingText,
                bbox: newBounds,
                edited: true,
                preserveBackground: false
              }
            : r
        )
      }));

      setEditingRegionId(null);
      setEditingStyle(null);
      setEditingAnalysis(null);
      setSelectedRegionId(null);
      notify('Metin belge stiline uyumlu şekilde güncellendi.');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Metin uygulanırken hata oluştu.',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  }, [
    activePage,
    editingRegionId,
    editingStyle,
    editingText,
    editingAnalysis,
    inpaintStrength,
    makeSnapshot,
    commitUndoSnapshot,
    updateActivePage,
    notify
  ]);

  const closeEditing = () => {
    const id = editingRegionId;
    if (id) {
      const wasUnappliedAdded = Boolean(
        activePage?.regions.some(
          (r) => r.id === id && r.source === 'added' && !r.edited
        )
      );
      if (wasUnappliedAdded) {
        setDoc((prev) =>
          prev
            ? {
                ...prev,
                pages: prev.pages.map((p) => ({
                  ...p,
                  regions: p.regions.filter(
                    (r) => !(r.id === id && r.source === 'added' && !r.edited)
                  )
                }))
              }
            : prev
        );
        if (!dirtyBeforeAddRef.current) {
          setIsDirty(false);
        }
      }
    }
    setEditingRegionId(null);
    setEditingStyle(null);
    setEditingAnalysis(null);
    setToolMode((m) => (m === 'pick-style' ? 'select' : m));
  };

  const handleManualBoxCreated = useCallback(
    (bbox: BoundingBox) => {
      if (!activePage) return;
      const manualRegion: TextRegion = {
        id: `manual-${Date.now()}`,
        text: '',
        bbox,
        confidence: 100,
        source: 'manual'
      };
      updateActivePage((p) => ({
        ...p,
        regions: [...p.regions, manualRegion]
      }));
      setToolMode('select');
      setShowBoxes(true);
      setSelectedRegionId(manualRegion.id);
      notify('Alan seçildi. “Düzenle” veya “Sil” seçin.');
    },
    [activePage, updateActivePage, notify]
  );

  const snapshotToUrls = async (snap: HistorySnapshot) => {
    const url = await blobToDataUrl(snap.blob);
    const originalUrl =
      snap.originalBlob === snap.blob
        ? url
        : await blobToDataUrl(snap.originalBlob);
    return { url, originalUrl };
  };

  const makeFullDocSnapshot = async (
    targetDoc: ActiveDocument,
    label: string
  ): Promise<HistorySnapshot> => {
    const entries: HistoryPageEntry[] = [];
    for (const p of targetDoc.pages) {
      const blob = await dataUrlToBlobFast(p.currentDataUrl);
      const originalBlob =
        p.originalDataUrl === p.currentDataUrl
          ? blob
          : await dataUrlToBlobFast(p.originalDataUrl);
      entries.push({
        blob,
        originalBlob,
        width: p.width,
        height: p.height,
        regions: p.regions,
        layers: p.layers,
        sourceMetadata: p.sourceMetadata
      });
    }
    const cur = entries[targetDoc.activePageIndex] ?? entries[0];
    return {
      pageIndex: targetDoc.activePageIndex,
      blob: cur.blob,
      originalBlob: cur.originalBlob,
      width: cur.width,
      height: cur.height,
      regions: cur.regions,
      layers: cur.layers,
      allPages: entries,
      label
    };
  };

  const restoreAllPagesFromEntries = async (
    entries: HistoryPageEntry[]
  ): Promise<DocumentPage[]> => {
    const restored: DocumentPage[] = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      const url = await blobToDataUrl(e.blob);
      const origUrl = e.originalBlob === e.blob ? url : await blobToDataUrl(e.originalBlob);
      restored.push({
        index: i,
        currentDataUrl: url,
        originalDataUrl: origUrl,
        width: e.width,
        height: e.height,
        regions: e.regions,
        layers: e.layers ?? [],
        sourceMetadata: e.sourceMetadata
      });
    }
    return restored;
  };

  const handleUndo = async () => {
    if (!doc || undoStack.length === 0 || actionBusy) return;
    const last = undoStack[undoStack.length - 1];

    if (last.allPages) {
      const redoSnap = await makeFullDocSnapshot(doc, last.label);
      const restoredPages = await restoreAllPagesFromEntries(last.allPages);
      setRedoStack((prev) => [...prev, redoSnap]);
      setUndoStack((prev) => {
        const next = prev.slice(0, -1);
        if (next.length === 0) setIsDirty(false);
        return next;
      });
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              pages: restoredPages,
              activePageIndex: Math.min(last.pageIndex, restoredPages.length - 1),
              sourceType: restoredPages.length > 1 ? 'pdf' : prev.sourceType
            }
          : prev
      );
      setSelectedRegionId(null);
      setEditingRegionId(null);
      setEditingStyle(null);
      setAutoFixNotice(null);
      notify('Son işlem geri alındı.');
      return;
    }

    const currPage = doc.pages[last.pageIndex];
    if (!currPage) return;

    const redoSnap = await makeSnapshot(currPage, last.label);
    const { url, originalUrl } = await snapshotToUrls(last);

    setRedoStack((prev) => [...prev, redoSnap]);
    setUndoStack((prev) => {
      const next = prev.slice(0, -1);
      if (next.length === 0) setIsDirty(false);
      return next;
    });

    setDoc((prev) => {
      if (!prev) return prev;
      const nextPages = prev.pages.map((p, idx) =>
        idx === last.pageIndex
          ? {
              ...p,
              currentDataUrl: url,
              originalDataUrl: originalUrl,
              width: last.width,
              height: last.height,
              regions: last.regions,
              layers: last.layers ?? []
            }
          : p
      );
      return { ...prev, pages: nextPages, activePageIndex: last.pageIndex };
    });
    setSelectedRegionId(null);
    setEditingRegionId(null);
    setEditingStyle(null);
    setAutoFixNotice(null);
    notify('Son işlem geri alındı.');
  };

  const handleRedo = async () => {
    if (!doc || redoStack.length === 0 || actionBusy) return;
    const next = redoStack[redoStack.length - 1];

    if (next.allPages) {
      const undoSnap = await makeFullDocSnapshot(doc, next.label);
      const restoredPages = await restoreAllPagesFromEntries(next.allPages);
      setUndoStack((prev) => [...prev, undoSnap]);
      setRedoStack((prev) => prev.slice(0, -1));
      setDoc((prev) =>
        prev
          ? {
              ...prev,
              pages: restoredPages,
              activePageIndex: Math.min(next.pageIndex, restoredPages.length - 1),
              sourceType: restoredPages.length > 1 ? 'pdf' : prev.sourceType
            }
          : prev
      );
      setAutoFixNotice(null);
      notify('İşlem ileri alındı.');
      return;
    }

    const currPage = doc.pages[next.pageIndex];
    if (!currPage) return;

    const undoSnap = await makeSnapshot(currPage, next.label);
    const { url, originalUrl } = await snapshotToUrls(next);

    setUndoStack((prev) => [...prev, undoSnap]);
    setRedoStack((prev) => prev.slice(0, -1));

    setDoc((prev) => {
      if (!prev) return prev;
      const nextPages = prev.pages.map((p, idx) =>
        idx === next.pageIndex
          ? {
              ...p,
              currentDataUrl: url,
              originalDataUrl: originalUrl,
              width: next.width,
              height: next.height,
              regions: next.regions,
              layers: next.layers ?? []
            }
          : p
      );
      return { ...prev, pages: nextPages, activePageIndex: next.pageIndex };
    });
    setAutoFixNotice(null);
    notify('İşlem ileri alındı.');
  };

  const handleSplitBookSpread = async () => {
    if (!doc || !activePage || actionBusy) return;
    setAutoMenuOpen(false);
    setActionBusy(true);
    notify('Çift sayfa cilt çizgisinden ikiye bölünüyor...');
    try {
      const snap = await makeFullDocSnapshot(doc, 'Çift Sayfa Böl');
      const res = await splitBookSpreadDataUrl(activePage.currentDataUrl);
      const leftPage: DocumentPage = {
        index: activePage.index,
        originalDataUrl: res.left.dataUrl,
        currentDataUrl: res.left.dataUrl,
        width: res.left.width,
        height: res.left.height,
        regions: [],
        sourceMetadata: activePage.sourceMetadata
      };
      const rightPage: DocumentPage = {
        index: activePage.index + 1,
        originalDataUrl: res.right.dataUrl,
        currentDataUrl: res.right.dataUrl,
        width: res.right.width,
        height: res.right.height,
        regions: [],
        sourceMetadata: activePage.sourceMetadata
      };
      commitUndoSnapshot(snap);
      setDoc((prev) => {
        if (!prev) return prev;
        const next = [
          ...prev.pages.slice(0, activePage.index),
          leftPage,
          rightPage,
          ...prev.pages.slice(activePage.index + 1)
        ];
        return {
          ...prev,
          sourceType: 'pdf',
          mimeType: 'application/pdf',
          pages: reindexPages(next),
          activePageIndex: activePage.index,
          updatedAt: Date.now()
        };
      });
      setAutoFixNotice(null);
      notify('Çift sayfa sol ve sağ olarak 2 ayrı sayfaya bölündü (Geri Al destekli).');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Sayfa bölünemedi.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  /** Crops the current image and its Before/After companion identically so Compare stays aligned. */
  const cropAligned = async (page: DocumentPage, crop: BoundingBox) => {
    const res = await cropDataUrl(page.currentDataUrl, crop);
    let originalUrl = res.dataUrl;
    if (page.originalDataUrl !== page.currentDataUrl) {
      try {
        const origImg = await loadImage(page.originalDataUrl);
        const rx = origImg.naturalWidth / page.width;
        const ry = origImg.naturalHeight / page.height;
        const o = await cropDataUrl(page.originalDataUrl, {
          x: crop.x * rx,
          y: crop.y * ry,
          width: crop.width * rx,
          height: crop.height * ry
        });
        originalUrl = o.dataUrl;
      } catch {
        // keep fallback
      }
    }
    return { res, originalUrl };
  };

  const handleApplyCrop = async (crop: BoundingBox) => {
    if (!activePage) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Kırpıldı');
      const { res, originalUrl } = await cropAligned(activePage, crop);
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: res.dataUrl,
        originalDataUrl: originalUrl,
        width: res.width,
        height: res.height,
        regions: []
      }));
      const shouldReOcr = settings.autoOcrOnLoad || activePage.regions.length > 0;
      setToolMode('select');
      setSelectedRegionId(null);
      setAutoFixNotice(null);
      if (shouldReOcr) {
        notify('Belge kırpıldı, metinler yeniden taranıyor...');
        runOcrForPage(res.dataUrl, activePage.index);
      } else {
        notify('Belge kırpıldı.');
      }
    } catch {
      notify('Kırpma işlemi başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRotate90 = async () => {
    if (!activePage) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, '90° döndürüldü');
      const oldH = activePage.height;
      const res = await rotateDataUrl90(activePage.currentDataUrl, true);
      let originalUrl = res.dataUrl;
      if (activePage.originalDataUrl !== activePage.currentDataUrl) {
        try {
          originalUrl = (await rotateDataUrl90(activePage.originalDataUrl, true))
            .dataUrl;
        } catch {
          // keep fallback
        }
      }
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: res.dataUrl,
        originalDataUrl: originalUrl,
        width: res.width,
        height: res.height,
        regions: []
      }));
      if (toolMode === 'perspective' && perspectiveQuad) {
        // Rotate quad 90° clockwise and re-index [BL, TL, TR, BR] -> [TL, TR, BR, BL]
        const rotated = perspectiveQuad.map((pt) => ({
          x: Math.max(0, Math.min(res.width, Math.round(oldH - pt.y))),
          y: Math.max(0, Math.min(res.height, Math.round(pt.x)))
        }));
        setPerspectiveQuad([rotated[3], rotated[0], rotated[1], rotated[2]]);
      }
      const shouldReOcr = settings.autoOcrOnLoad || activePage.regions.length > 0;
      setAutoFixNotice(null);
      if (shouldReOcr) {
        notify('Belge 90° döndürüldü, metinler yeniden taranıyor...');
        runOcrForPage(res.dataUrl, activePage.index);
      } else {
        notify('Belge 90° döndürüldü.');
      }
    } catch {
      notify('Döndürme başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const insetQuad = (w: number, h: number): QuadCorners => {
    const mx = Math.round(w * 0.06);
    const my = Math.round(h * 0.06);
    return [
      { x: mx, y: my },
      { x: w - mx, y: my },
      { x: w - mx, y: h - my },
      { x: mx, y: h - my }
    ];
  };

  const handleAutoDetectPerspectiveQuad = async () => {
    if (!activePage) return;
    try {
      const det = await detectDocumentQuadForDataUrl(activePage.currentDataUrl);
      setPerspectiveQuad(det.quad);
      notify(
        det.detected
          ? 'Belge köşeleri bulundu. Gerekirse köşeleri sürükleyin.'
          : 'Köşeler otomatik bulunamadı; noktaları belgenin köşelerine sürükleyin.'
      );
    } catch {
      notify('Köşe algılama başarısız oldu.', 'error');
    }
  };

  const changeToolMode = async (mode: CanvasToolMode) => {
    setToolMode(mode);
    if (mode === 'perspective' && activePage) {
      setPerspectiveQuad(insetQuad(activePage.width, activePage.height));
      try {
        const det = await detectDocumentQuadForDataUrl(activePage.currentDataUrl);
        setPerspectiveQuad(det.quad);
      } catch {
        // keep default inset quad
      }
    }
  };

  const cancelTool = () => {
    if (enhanceAfterPerspective && preAdjustRestoreRef.current) {
      const r = preAdjustRestoreRef.current;
      preAdjustRestoreRef.current = null;
      setDoc((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          pages: prev.pages.map((p, idx) =>
            idx === r.pageIndex
              ? {
                  ...p,
                  currentDataUrl: r.currentDataUrl,
                  originalDataUrl: r.originalDataUrl,
                  width: r.width,
                  height: r.height,
                  regions: r.regions
                }
              : p
          )
        };
      });
      setAutoFixNotice(r.notice);
    }
    setToolMode('select');
    setActiveStamp(null);
    setEnhanceAfterPerspective(false);
  };

  const toggleTool = (mode: CanvasToolMode) => {
    setShowFiltersPanel(false);
    setSelectedRegionId(null);
    if (editingRegionId) closeEditing();
    const sameGroup =
      toolMode === mode ||
      (mode === 'crop' && toolMode === 'perspective');
    if (sameGroup) cancelTool();
    else changeToolMode(mode);
  };

  const handleApplyPerspective = async (quad: QuadCorners) => {
    if (!activePage) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Perspektif düzeltildi');
      const hasCompanion = activePage.originalDataUrl !== activePage.currentDataUrl;
      const warped = await warpPerspectiveDataUrl(
        activePage.currentDataUrl,
        quad,
        hasCompanion ? activePage.originalDataUrl : undefined
      );
      let finalUrl = warped.dataUrl;
      let finalW = warped.width;
      let finalH = warped.height;
      let finalOriginal = warped.warpedOriginalDataUrl ?? warped.dataUrl;

      if (enhanceAfterPerspective) {
        const enh = await autoEnhanceDocumentDataUrl(warped.dataUrl, {
          skipCrop: true,
          mode: settings.autoScanMode,
          originalToSyncDataUrl: finalOriginal
        });
        finalUrl = enh.dataUrl;
        finalW = enh.width;
        finalH = enh.height;
        finalOriginal = enh.syncedOriginalDataUrl ?? finalOriginal;
      }

      commitUndoSnapshot(snap);
      preAdjustRestoreRef.current = null;
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: finalUrl,
        originalDataUrl: finalOriginal,
        width: finalW,
        height: finalH,
        regions: []
      }));
      const shouldReOcr = settings.autoOcrOnLoad || activePage.regions.length > 0;
      setEnhanceAfterPerspective(false);
      setToolMode('select');
      setSelectedRegionId(null);
      setAutoFixNotice(null);
      if (shouldReOcr) {
        notify('Belge perspektifi düzeltildi, metinler yeniden taranıyor...');
        runOcrForPage(finalUrl, activePage.index);
      } else {
        notify('Belge perspektifi düzeltildi.');
      }
    } catch {
      notify('Perspektif düzeltme başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleApplyAdjustments = async () => {
    if (!activePage) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Filtre / Açı uygulandı');
      let nextUrl = activePage.currentDataUrl;
      let nextOriginal = activePage.originalDataUrl;
      const rotated = Math.abs(angleDeg) >= 0.2;

      if (rotated) {
        const rCur = await rotateDataUrlByAngle(nextUrl, angleDeg);
        nextUrl = rCur.dataUrl;
        if (nextOriginal !== activePage.currentDataUrl) {
          try {
            nextOriginal = (await rotateDataUrlByAngle(nextOriginal, angleDeg)).dataUrl;
          } catch {
            // keep fallback
          }
        } else {
          nextOriginal = nextUrl;
        }
      }

      const hasFilter =
        adjustments.preset !== 'none' ||
        adjustments.brightness !== 0 ||
        adjustments.contrast !== 0 ||
        adjustments.saturation !== 0 ||
        adjustments.sharpness !== 0;

      if (hasFilter) {
        nextUrl = await applyAdjustmentsToDataUrl(nextUrl, adjustments);
      }

      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: nextUrl,
        originalDataUrl: nextOriginal,
        regions: rotated ? [] : p.regions
      }));
      setAdjustments(DEFAULT_ADJUSTMENTS);
      setAngleDeg(0);
      setAutoFixNotice(null);
      setShowFiltersPanel(false);
      if (rotated && (settings.autoOcrOnLoad || activePage.regions.length > 0)) {
        notify('Açı ve filtre uygulandı, metinler yeniden taranıyor...');
        runOcrForPage(nextUrl, activePage.index);
      } else if (rotated) {
        notify('Açı ve filtre uygulandı.');
      } else {
        notify('Filtre ve efektler uygulandı.');
      }
    } catch {
      notify('Filtre uygulanırken hata oluştu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleFlipPage = async (axis: 'h' | 'v') => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(
        activePage,
        axis === 'h' ? 'Yatay çevrildi' : 'Dikey çevrildi'
      );
      const res = await flipDataUrl(activePage.currentDataUrl, axis);
      let origUrl = res.dataUrl;
      if (activePage.originalDataUrl !== activePage.currentDataUrl) {
        try {
          origUrl = (await flipDataUrl(activePage.originalDataUrl, axis)).dataUrl;
        } catch {
          // keep fallback
        }
      }
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: res.dataUrl,
        originalDataUrl: origUrl,
        regions: []
      }));
      const shouldReOcr = settings.autoOcrOnLoad || activePage.regions.length > 0;
      setAutoFixNotice(null);
      if (shouldReOcr) {
        notify(
          axis === 'h'
            ? 'Belge yatay çevrildi, metinler yeniden taranıyor...'
            : 'Belge dikey çevrildi, metinler yeniden taranıyor...'
        );
        runOcrForPage(res.dataUrl, activePage.index);
      } else {
        notify(axis === 'h' ? 'Belge yatay çevrildi.' : 'Belge dikey çevrildi.');
      }
    } catch {
      notify('Çevirme başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAutoFixDocument = async (
    modeOverride?: AutoScanMode,
    source?: { url: string; original: string }
  ) => {
    if (!activePage || actionBusy || ocrLoading) return;
    const mode = modeOverride ?? settings.autoScanMode;
    if (modeOverride && modeOverride !== settings.autoScanMode) {
      setSettings((prev) => ({ ...prev, autoScanMode: modeOverride }));
    }
    setAutoMenuOpen(false);
    setActionBusy(true);
    setShowFiltersPanel(false);
    setEditingRegionId(null);
    setEditingStyle(null);
    setSelectedRegionId(null);
    setToolMode('select');
    // Re-running "Otomatik Düzelt" on an unmodified auto-scanned page always re-processes from the
    // raw pre-fix photo so edges, double table borders, and punctuation never suffer double processing.
    const reusableSource =
      !source &&
      autoFixNotice &&
      autoFixNotice.pageIndex === activePage.index &&
      autoFixNotice.appliedDataUrl === activePage.currentDataUrl
        ? autoFixNotice
        : null;
    const preFixUrl = source?.url ?? reusableSource?.preFixDataUrl ?? activePage.currentDataUrl;
    const preFixOriginal =
      source?.original ?? reusableSource?.preFixOriginalDataUrl ?? activePage.originalDataUrl;
    notify('Belge otomatik düzeltiliyor...');
    try {
      const snap = await makeSnapshot(activePage, 'Otomatik Düzelt');
      const res = await autoEnhanceDocumentDataUrl(preFixUrl, {
        mode,
        originalToSyncDataUrl: preFixOriginal
      });
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: res.dataUrl,
        originalDataUrl: res.syncedOriginalDataUrl ?? p.originalDataUrl,
        width: res.width,
        height: res.height,
        regions: []
      }));
      setAutoFixNotice({
        pageIndex: activePage.index,
        preFixDataUrl: preFixUrl,
        preFixOriginalDataUrl: preFixOriginal,
        appliedDataUrl: res.dataUrl,
        cropped: res.cropped
      });
      const shouldReOcr = settings.autoOcrOnLoad || activePage.regions.length > 0;
      if (shouldReOcr) {
        notify(
          res.cropped
            ? 'Belge kırpıldı, temizlendi ve metinler yeniden taranıyor...'
            : 'Belge temizlendi ve netleştirildi, metinler yeniden taranıyor...'
        );
        runOcrForPage(res.dataUrl, activePage.index);
      } else {
        notify(
          res.cropped
            ? 'Belge kırpıldı ve temizlendi.'
            : 'Belge temizlendi ve netleştirildi.'
        );
      }
    } catch {
      notify('Otomatik düzeltme sırasında hata oluştu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAdjustAutoFixCrop = async () => {
    if (!activePage || !autoFixNotice || actionBusy) return;
    const notice = autoFixNotice;
    preAdjustRestoreRef.current = {
      pageIndex: activePage.index,
      currentDataUrl: activePage.currentDataUrl,
      originalDataUrl: activePage.originalDataUrl,
      width: activePage.width,
      height: activePage.height,
      regions: cloneRegions(activePage.regions),
      notice
    };
    setAutoFixNotice(null);
    setActionBusy(true);
    notify('Tam belge, köşe ayarı için hazırlanıyor...');
    try {
      const img = await loadImage(notice.preFixDataUrl);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: notice.preFixDataUrl,
        originalDataUrl: notice.preFixOriginalDataUrl,
        width: img.naturalWidth,
        height: img.naturalHeight,
        regions: []
      }));
      setPerspectiveQuad(insetQuad(img.naturalWidth, img.naturalHeight));
      setEnhanceAfterPerspective(true);
      setToolMode('perspective');
      try {
        const det = await detectDocumentQuadForDataUrl(notice.preFixDataUrl);
        setPerspectiveQuad(det.quad);
      } catch {
        // keep default inset quad
      }
      notify('4 köşeyi belgenin köşelerine sürükleyip “Perspektifi Düzelt”e basın.');
    } catch {
      setToolMode('crop');
    } finally {
      setActionBusy(false);
    }
  };

  const handleChooseFolder = async () => {
    try {
      const name = await pickAndStoreSaveFolder();
      if (name) {
        setSettings((prev) => ({ ...prev, storageFolderName: name }));
        notify(`Saklama klasörü seçildi: ${name}`);
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      notify('Klasör seçimi bu tarayıcıda desteklenmiyor veya iptal edildi.', 'error');
    }
  };

  const handleClearFolder = async () => {
    await clearStoredSaveFolder();
    setSettings((prev) => ({ ...prev, storageFolderName: null }));
    notify('Varsayılan saklama konumuna dönüldü.');
  };

  const persistToArchive = async (
    targetDoc: ActiveDocument,
    savedLocationLabel: string
  ) => {
    const thumb = await createThumbnail(targetDoc.pages[0].currentDataUrl);
    const archived: ArchivedItem = {
      id: targetDoc.id,
      name: targetDoc.name,
      sourceType: targetDoc.sourceType,
      mimeType: targetDoc.mimeType,
      thumbnailDataUrl: thumb,
      pages: targetDoc.pages,
      createdAt: targetDoc.createdAt,
      updatedAt: Date.now(),
      savedLocationLabel
    };
    await saveArchivedItem(archived);
    const updatedList = await listArchivedItems();
    setArchiveItems(updatedList);
  };

  const buildExportBlob = async (opts: ExportOptions): Promise<Blob> => {
    if (!doc || !activePage) throw new Error('Aktif belge yok.');
    if (opts.format === 'pdf') {
      const pages = opts.pageScope === 'all' ? doc.pages : [activePage];
      return exportPagesToPdfBlob(pages, {
        quality: opts.pdfQuality,
        searchable: opts.searchablePdf,
        maxBytes: opts.maxPdfBytes,
        maxLongEdgeOverride: opts.maxLongEdgeOverride,
        footerPageNumbers: opts.footerPageNumbers,
        footerDate: opts.footerDate,
        password: opts.pdfPassword
      });
    }
    const flattenedUrl = await flattenPageDataUrl(activePage);
    return dataUrlToImageBlob(flattenedUrl, opts.format);
  };

  const handleCopyImageToClipboard = async (): Promise<boolean> => {
    if (!activePage) return false;
    try {
      const flattenedUrl = await flattenPageDataUrl(activePage);
      const blob = await dataUrlToImageBlob(flattenedUrl, 'png');
      if (typeof ClipboardItem === 'undefined' || !navigator.clipboard?.write) {
        notify('Bu tarayıcı görseli doğrudan panoya kopyalamayı desteklemiyor.', 'error');
        return false;
      }
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      notify('Belge görseli panoya kopyalandı.');
      return true;
    } catch {
      notify('Görsel panoya kopyalanamadı.', 'error');
      return false;
    }
  };

  const handlePrintDocument = async () => {
    if (!doc) return;
    const flattenedPages = await Promise.all(doc.pages.map((p) => flattenPageDataUrl(p)));
    const win = window.open('', '_blank', 'width=900,height=1100');
    if (!win) {
      window.print();
      return;
    }
    const printDoc = win.document;
    printDoc.title = doc.name;
    const style = printDoc.createElement('style');
    style.textContent = [
      '@page { margin: 8mm; }',
      'body { margin: 0; background: #fff; }',
      '.page { page-break-after: always; display: flex; align-items: center; justify-content: center; }',
      '.page:last-child { page-break-after: auto; }',
      'img { max-width: 100%; max-height: 96vh; object-fit: contain; display: block; }'
    ].join('\n');
    printDoc.head.replaceChildren(style);
    const titleEl = printDoc.createElement('title');
    titleEl.textContent = doc.name;
    printDoc.head.prepend(titleEl);

    const fragment = printDoc.createDocumentFragment();
    for (const url of flattenedPages) {
      if (!url.startsWith('data:image/')) continue;
      const wrapper = printDoc.createElement('div');
      wrapper.className = 'page';
      const img = printDoc.createElement('img');
      img.src = url;
      img.alt = 'Document page';
      wrapper.appendChild(img);
      fragment.appendChild(wrapper);
    }
    printDoc.body.replaceChildren(fragment);
    win.focus();
    setTimeout(() => {
      win.print();
      win.close();
    }, 350);
  };

  const handleSaveExport = async (opts: ExportOptions) => {
    if (!doc) return;
    setActionBusy(true);
    try {
      const blob = await buildExportBlob(opts);
      const folderResult = await saveBlobToChosenFolder(blob, opts.fileName);

      if (folderResult.savedToFolder) {
        await persistToArchive(doc, `Klasör: ${folderResult.folderName}`);
        notify(`“${opts.fileName}” klasöre (${folderResult.folderName}) kaydedildi.`);
      } else {
        triggerBrowserDownload(blob, opts.fileName);
        await persistToArchive(doc, 'Cihaz İndirilenler + Uygulama Arşivi');
        notify(
          settings.storageFolderName
            ? `Klasör izni alınamadı; “${opts.fileName}” İndirilenler'e kaydedildi.`
            : `“${opts.fileName}” cihazınıza indirildi ve geçmişe eklendi.`
        );
      }
      clearDraftDocument();
      setSavedDraft(null);
      setIsDirty(false);
      setSaveModalOpen(false);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Dosya kaydedilemedi.',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleShareExport = async (opts: ExportOptions) => {
    if (!doc) return;
    setActionBusy(true);
    try {
      const blob = await buildExportBlob(opts);
      const status = await shareBlobNative(blob, opts.fileName, doc.name);
      if (status === 'shared') {
        await persistToArchive(doc, 'Paylaşıldı + Uygulama Arşivi');
        notify('Belge paylaşıldı ve geçmişe kaydedildi.');
        setIsDirty(false);
        setSaveModalOpen(false);
      } else if (status === 'cancelled') {
        notify('Paylaşım iptal edildi.');
      } else {
        triggerBrowserDownload(blob, opts.fileName);
        await persistToArchive(doc, 'Cihaz İndirilenler + Uygulama Arşivi');
        notify('Dosya indirildi; cihazınızdan doğrudan paylaşabilirsiniz.');
        setIsDirty(false);
        setSaveModalOpen(false);
      }
    } catch {
      notify('Paylaşım sırasında bir hata oluştu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Dock button styling ----------
  const dockBtn = (active: boolean) =>
    `flex flex-col sm:flex-row items-center gap-1 sm:gap-1.5 px-3 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium transition shrink-0 disabled:opacity-45 ${
      active
        ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
        : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
    }`;

  // ---------- Image helpers for appended pages ----------
  const readFileAsDataUrl = (file: File) =>
    new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () =>
        typeof reader.result === 'string'
          ? resolve(reader.result)
          : reject(new Error('Dosya okunamadı.'));
      reader.onerror = () => reject(new Error('Dosya okunamadı.'));
      reader.readAsDataURL(file);
    });

  const normalizeImageDataUrl = async (dataUrl: string) => {
    const img = await loadImage(dataUrl);
    const maxEdge = 4096;
    let width = img.naturalWidth;
    let height = img.naturalHeight;
    if (Math.max(width, height) <= maxEdge) {
      return { url: dataUrl, width, height };
    }
    const scale = maxEdge / Math.max(width, height);
    width = Math.round(width * scale);
    height = Math.round(height * scale);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { url: dataUrl, width: img.naturalWidth, height: img.naturalHeight };
    ctx.drawImage(img, 0, 0, width, height);
    return { url: canvas.toDataURL('image/jpeg', 0.95), width, height };
  };

  const dataUrlsToPages = async (urls: string[]): Promise<DocumentPage[]> => {
    const pages: DocumentPage[] = [];
    for (const u of urls) {
      const n = await normalizeImageDataUrl(u);
      pages.push({
        index: 0,
        originalDataUrl: n.url,
        currentDataUrl: n.url,
        width: n.width,
        height: n.height,
        regions: []
      });
    }
    return pages;
  };

  const reindexPages = (pages: DocumentPage[]) =>
    pages.map((p, i) => ({ ...p, index: i }));

  const resetEditorForNewDoc = () => {
    setUndoStack([]);
    setRedoStack([]);
    setSelectedRegionId(null);
    setEditingRegionId(null);
    setEditingStyle(null);
    setToolMode('select');
    setShowFiltersPanel(false);
    setAdjustments(DEFAULT_ADJUSTMENTS);
    setAutoFixNotice(null);
    setActiveStamp(null);
    setIsDirty(false);
  };

  const appendPagesToDoc = (newPages: DocumentPage[], activateIndex?: number) => {
    setDoc((prev) => {
      if (!prev) return prev;
      const merged = reindexPages([...prev.pages, ...newPages]);
      return {
        ...prev,
        sourceType: merged.length > 1 ? 'pdf' : prev.sourceType,
        mimeType: merged.length > 1 ? 'application/pdf' : prev.mimeType,
        pages: merged,
        activePageIndex: activateIndex ?? prev.activePageIndex,
        updatedAt: Date.now()
      };
    });
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(true);
  };

  const handleAppendFiles = async (files: FileList) => {
    if (!doc) return;
    setActionBusy(true);
    try {
      const added: DocumentPage[] = [];
      for (const file of Array.from(files)) {
        const isPdf =
          file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
        if (isPdf) {
          added.push(...(await loadPdfPages(file)));
        } else {
          const url = await readFileAsDataUrl(file);
          added.push(...(await dataUrlsToPages([url])));
        }
      }
      if (added.length === 0) return;
      const firstIdx = doc.pages.length;
      appendPagesToDoc(added, firstIdx);
      notify(`${added.length} sayfa eklendi.`);
      if (settings.autoOcrOnLoad && added[0].regions.length === 0) {
        runOcrForPage(added[0].currentDataUrl, firstIdx);
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Sayfa eklenemedi.',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleMovePage = (from: number, to: number) => {
    if (!doc || to < 0 || to >= doc.pages.length) return;
    const activeObj = doc.pages[doc.activePageIndex];
    const arr = [...doc.pages];
    const [moved] = arr.splice(from, 1);
    arr.splice(to, 0, moved);
    const newActive = Math.max(0, arr.indexOf(activeObj));
    setDoc({
      ...doc,
      pages: reindexPages(arr),
      activePageIndex: newActive,
      updatedAt: Date.now()
    });
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(true);
  };

  const handleDeletePage = (idx: number) => {
    if (!doc || doc.pages.length <= 1) return;
    if (!window.confirm(`Sayfa ${idx + 1} silinsin mi?`)) return;
    const arr = doc.pages.filter((_, i) => i !== idx);
    const nextActive = Math.min(
      idx < doc.activePageIndex ? doc.activePageIndex - 1 : doc.activePageIndex,
      arr.length - 1
    );
    setDoc({
      ...doc,
      pages: reindexPages(arr),
      activePageIndex: Math.max(0, nextActive),
      updatedAt: Date.now()
    });
    setSelectedRegionId(null);
    setEditingRegionId(null);
    setEditingStyle(null);
    setUndoStack([]);
    setRedoStack([]);
    setIsDirty(true);
  };

  const handleCameraCapture = async (
    dataUrl: string,
    name: string,
    rawOriginalDataUrl?: string,
    autoCropped?: boolean
  ) => {
    setCameraOpen(false);
    if (cameraAppendMode && doc) {
      setCameraAppendMode(false);
      const pages = await dataUrlsToPages([dataUrl]);
      const firstIdx = doc.pages.length;
      appendPagesToDoc(pages, firstIdx);
      if (settings.autoOcrOnLoad) {
        runOcrForPage(pages[0].currentDataUrl, firstIdx);
      }
      return;
    }
    const isPng = dataUrl.startsWith('data:image/png') || name.toLowerCase().endsWith('.png');
    openImageDataUrl(
      dataUrl,
      name,
      isPng ? 'image/png' : 'image/jpeg',
      rawOriginalDataUrl
        ? {
            preFixDataUrl: rawOriginalDataUrl,
            preFixOriginalDataUrl: rawOriginalDataUrl,
            cropped: Boolean(autoCropped)
          }
        : undefined
    );
  };

  const handleOpenPrimaryCamera = () => {
    // Open DocFix's camera modal on both desktop and mobile so the flash bar (incl. continuous
    // torch "Açık Kal"), tap-to-focus, and multi-page PDF capture stay directly reachable.
    // Users can still switch to the OS camera anytime via the "Sistem Kamerası" button inside.
    setCameraOpen(true);
  };

  const handleCameraCaptureMulti = async (dataUrls: string[], name: string) => {
    setCameraOpen(false);
    try {
      const pages = await dataUrlsToPages(dataUrls);
      if (cameraAppendMode && doc) {
        setCameraAppendMode(false);
        const firstIdx = doc.pages.length;
        appendPagesToDoc(pages, firstIdx);
        notify(`${pages.length} sayfa eklendi.`);
        if (settings.autoOcrOnLoad) {
          runOcrForPage(pages[0].currentDataUrl, firstIdx);
        }
        return;
      }
      const newDoc: ActiveDocument = {
        id: `scan-${Date.now()}`,
        name,
        sourceType: 'pdf',
        mimeType: 'application/pdf',
        pages: reindexPages(pages),
        activePageIndex: 0,
        createdAt: Date.now(),
        updatedAt: Date.now()
      };
      setDoc(newDoc);
      resetEditorForNewDoc();
      if (settings.autoOcrOnLoad) {
        runOcrForPage(newDoc.pages[0].currentDataUrl, 0);
      }
    } catch {
      notify('Çekilen sayfalar işlenemedi.', 'error');
    }
  };

  const handleCombineToA4 = async () => {
    if (!doc || doc.pages.length < 2 || actionBusy) return;
    setActionBusy(true);
    setPagesModalOpen(false);
    notify('Ön ve arka yüz tek A4 sayfasında birleştiriliyor...');
    try {
      const i1 = doc.activePageIndex;
      const i2 = i1 + 1 < doc.pages.length ? i1 + 1 : 0;
      const combined = await combineTwoPagesToA4(
        doc.pages[i1].currentDataUrl,
        doc.pages[i2].currentDataUrl
      );
      const newPage: DocumentPage = {
        index: doc.pages.length,
        originalDataUrl: combined.dataUrl,
        currentDataUrl: combined.dataUrl,
        width: combined.width,
        height: combined.height,
        regions: []
      };
      const targetIdx = doc.pages.length;
      appendPagesToDoc([newPage], targetIdx);
      notify('İki sayfa tek A4 sayfasında birleştirildi ve eklendi.');
      if (settings.autoOcrOnLoad) {
        runOcrForPage(newPage.currentDataUrl, targetIdx);
      }
    } catch {
      notify('A4 birleştirme başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleAutoFixAllPages = async () => {
    if (!doc || doc.pages.length < 2 || actionBusy) return;
    setActionBusy(true);
    setPagesModalOpen(false);
    try {
      const nextPages: DocumentPage[] = [];
      for (let i = 0; i < doc.pages.length; i++) {
        notify(`Sayfa ${i + 1} / ${doc.pages.length} otomatik düzeltiliyor...`);
        const p = doc.pages[i];
        const res = await autoEnhanceDocumentDataUrl(p.currentDataUrl, {
          mode: settings.autoScanMode,
          originalToSyncDataUrl: p.originalDataUrl
        });
        nextPages.push({
          ...p,
          currentDataUrl: res.dataUrl,
          originalDataUrl: res.syncedOriginalDataUrl ?? p.originalDataUrl,
          width: res.width,
          height: res.height,
          regions: []
        });
      }
      setDoc((prev) =>
        prev ? { ...prev, pages: nextPages, updatedAt: Date.now() } : prev
      );
      setUndoStack([]);
      setRedoStack([]);
      setIsDirty(true);
      notify(`${nextPages.length} sayfanın tamamı otomatik düzeltildi.`);
      const activeHadRegions = (doc.pages[doc.activePageIndex]?.regions.length ?? 0) > 0;
      const active = nextPages[doc.activePageIndex];
      if (active && (settings.autoOcrOnLoad || activeHadRegions)) {
        runOcrForPage(active.currentDataUrl, doc.activePageIndex);
      }
    } catch {
      notify('Toplu otomatik düzeltme sırasında hata oluştu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Add text / style eyedropper ----------
  const handleAddTextBoxCreated = async (bbox: BoundingBox) => {
    if (!activePage) return;
    dirtyBeforeAddRef.current = isDirty;
    const id = `added-${Date.now()}`;
    let style: TextStyle = {
      fontFamily: 'Arial, Helvetica, sans-serif',
      fontSize: Math.max(10, Math.round(bbox.height * 0.62)),
      fontWeight: '400',
      fontStyle: 'normal',
      color: '#14161c',
      letterSpacing: 0,
      scaleX: 1,
      align: 'left',
      rotation: 0,
      offsetX: 0,
      offsetY: 0,
      baselineOffset: Math.round(bbox.height * 0.74),
      opacity: 0.98,
      naturalBlend: true
    };

    try {
      const cx = bbox.x + bbox.width / 2;
      const cy = bbox.y + bbox.height / 2;
      const near = activePage.regions
        .filter((r) => !r.deleted && r.text.trim().length > 0)
        .sort((a, b) => {
          const da = Math.hypot(a.bbox.x + a.bbox.width / 2 - cx, a.bbox.y + a.bbox.height / 2 - cy);
          const db = Math.hypot(b.bbox.x + b.bbox.width / 2 - cx, b.bbox.y + b.bbox.height / 2 - cy);
          return da - db;
        })[0];
      if (near) {
        const img = await loadImage(activePage.currentDataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0);
          const a = analyzeTextRegion(ctx, near.bbox, near.text);
          const fs = Math.min(a.style.fontSize, Math.floor(bbox.height / 1.2));
          style = {
            ...a.style,
            fontSize: Math.max(8, fs),
            align: 'left',
            offsetX: 0,
            offsetY: 0,
            rotation: a.style.rotation,
            baselineOffset: Math.round(bbox.height * 0.76)
          };
        }
      }
    } catch {
      // keep default style
    }

    const region: TextRegion = {
      id,
      text: '',
      bbox,
      confidence: 100,
      source: 'added',
      preserveBackground: true
    };
    updateActivePage((p) => ({ ...p, regions: [...p.regions, region] }));
    setSelectedRegionId(id);
    setEditingRegionId(id);
    setEditingText('');
    setEditingStyle(style);
    setEditingAnalysis(null);
    setInpaintStrength('natural');
    setShowFiltersPanel(false);
    setShowBoxes(true);
    setToolMode('select');
  };

  const handlePickStyleRegion = async (bbox: BoundingBox, textHint?: string) => {
    if (!activePage || !editingStyle) {
      setToolMode('select');
      return;
    }
    try {
      const img = await loadImage(activePage.currentDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('canvas');
      ctx.drawImage(img, 0, 0);
      const s = analyzeTextRegion(ctx, bbox, textHint).style;
      setEditingStyle({
        ...editingStyle,
        fontFamily: s.fontFamily,
        fontSize: s.fontSize,
        fontWeight: s.fontWeight,
        fontStyle: s.fontStyle,
        color: s.color,
        letterSpacing: s.letterSpacing,
        scaleX: s.scaleX,
        opacity: s.opacity,
        naturalBlend: s.naturalBlend
      });
      notify('Yazı stili ve rengi kopyalandı.');
    } catch {
      notify('Stil kopyalanamadı.', 'error');
    }
    setToolMode('select');
  };

  // ---------- Brush eraser, Clone stamp, Annotations ----------
  const handleApplyBrushMask = async (mask: Uint8Array, bounds: BoundingBox) => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Fırça ile silindi');
      const img = await loadImage(activePage.currentDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas oluşturulamadı.');
      ctx.drawImage(img, 0, 0);
      inpaintBrushMaskOnCanvas(ctx, mask, bounds);
      const nextUrl = canvas.toDataURL('image/png');
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({ ...p, currentDataUrl: nextUrl }));
      notify('Boyanan alan desen korunarak silindi.');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Fırça ile silme başarısız oldu.',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleApplyClonedDataUrl = async (nextUrl: string) => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Klon damgası uygulandı');
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({ ...p, currentDataUrl: nextUrl }));
      setToolMode('select');
      notify('Klon damgası uygulandı.');
    } catch {
      notify('Klon damgası uygulanamadı.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleApplyAnnotation = async (
    tool: AnnotationTool,
    start: Point2D,
    end: Point2D,
    color: string,
    strokeWidth: number
  ) => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'İşaretleme katmanı eklendi');
      const newLayer: CanvasLayer = {
        id: `layer-annot-${Date.now()}`,
        kind: 'annotation',
        label:
          tool === 'check'
            ? 'Onay İşareti'
            : tool === 'cross'
            ? 'Çarpı İşareti'
            : tool === 'highlight'
            ? 'Fosforlu Vurgu'
            : tool === 'circle'
            ? 'Daire'
            : tool === 'arrow'
            ? 'Ok'
            : 'Çizgi',
        visible: true,
        x: Math.min(start.x, end.x),
        y: Math.min(start.y, end.y),
        width: Math.max(10, Math.abs(end.x - start.x)),
        height: Math.max(10, Math.abs(end.y - start.y)),
        rotation: 0,
        opacity: 1,
        annotationTool: tool,
        start,
        end,
        color,
        strokeWidth
      };
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        layers: [...(p.layers ?? []), newLayer]
      }));
      setSelectedLayerId(newLayer.id);
      notify('İşaretleme düzenlenebilir katman olarak eklendi.');
    } catch {
      notify('İşaretleme eklenemedi.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Privacy redaction ----------
  const handleApplyRedaction = async (bbox: BoundingBox) => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Gizlendi (KVKK)');
      const pad = 3;
      const box: BoundingBox = {
        x: Math.max(0, bbox.x - pad),
        y: Math.max(0, bbox.y - pad),
        width: bbox.width + pad * 2,
        height: bbox.height + pad * 2
      };
      const img = await loadImage(activePage.currentDataUrl);
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('Canvas oluşturulamadı.');
      ctx.drawImage(img, 0, 0);
      applyRedactionOnCanvas(ctx, box, redactStyle);
      const nextUrl = canvas.toDataURL('image/png');
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: nextUrl,
        regions: p.regions.map((r) => {
          const rcx = r.bbox.x + r.bbox.width / 2;
          const rcy = r.bbox.y + r.bbox.height / 2;
          const inside =
            rcx >= box.x &&
            rcx <= box.x + box.width &&
            rcy >= box.y &&
            rcy <= box.y + box.height;
          return inside ? { ...r, deleted: true } : r;
        })
      }));
      notify('Alan geri döndürülemez şekilde gizlendi.');
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Gizleme başarısız oldu.',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Signature / stamp ----------
  const handlePlaceStamp = async (
    item: { dataUrl: string; width: number; height: number },
    saveForLater: boolean,
    label: string
  ) => {
    setSignatureModalOpen(false);
    if (saveForLater) {
      try {
        await saveSignatureItem({
          id: `sig-${Date.now()}`,
          name: label,
          dataUrl: item.dataUrl,
          width: item.width,
          height: item.height,
          createdAt: Date.now()
        });
        setSignatures(await listSignatureItems());
        notify('İmza / kaşe cihazınıza kaydedildi.');
      } catch {
        // ignore storage errors
      }
    }
    if (!activePage) return;
    const w = Math.round(
      Math.min(activePage.width * 0.32, Math.max(120, item.width))
    );
    const h = Math.max(20, Math.round((w * item.height) / Math.max(1, item.width)));
    setEditingRegionId(null);
    setEditingStyle(null);
    setSelectedRegionId(null);
    setShowFiltersPanel(false);
    setActiveStamp({
      dataUrl: item.dataUrl,
      x: Math.round((activePage.width - w) / 2),
      y: Math.round((activePage.height - h) / 2),
      width: w,
      height: h,
      rotation: 0,
      opacity: 1,
      naturalBlend: true
    });
    setToolMode('stamp');
  };

  const handleApplyActiveStamp = async () => {
    if (!activePage || !activeStamp || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'İmza / kaşe katmanı eklendi');
      const newLayer: CanvasLayer = {
        id: `layer-stamp-${Date.now()}`,
        kind: 'image',
        label: 'İmza / Kaşe',
        visible: true,
        x: activeStamp.x,
        y: activeStamp.y,
        width: activeStamp.width,
        height: activeStamp.height,
        rotation: activeStamp.rotation,
        opacity: activeStamp.opacity,
        naturalBlend: activeStamp.naturalBlend,
        dataUrl: activeStamp.dataUrl
      };
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        layers: [...(p.layers ?? []), newLayer]
      }));
      setSelectedLayerId(newLayer.id);
      setActiveStamp(null);
      setToolMode('select');
      notify('İmza / kaşe düzenlenebilir katman olarak eklendi (Katmanlar panelinden yönetebilirsiniz).');
    } catch {
      notify('İmza eklenemedi.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Editable Canvas Layers ----------
  const handleUpdateLayer = useCallback(
    (layerId: string, patch: Partial<CanvasLayer>) => {
      updateActivePage((p) => ({
        ...p,
        layers: (p.layers ?? []).map((l) =>
          l.id === layerId ? { ...l, ...patch } : l
        )
      }));
    },
    [updateActivePage]
  );

  const handleMoveLayer = (layerId: string, direction: 'up' | 'down') => {
    updateActivePage((p) => {
      const list = [...(p.layers ?? [])];
      const idx = list.findIndex((l) => l.id === layerId);
      if (idx === -1) return p;
      const target = direction === 'up' ? idx + 1 : idx - 1;
      if (target < 0 || target >= list.length) return p;
      const [moved] = list.splice(idx, 1);
      list.splice(target, 0, moved);
      return { ...p, layers: list };
    });
  };

  const handleDeleteLayer = async (layerId: string) => {
    if (!activePage) return;
    const snap = await makeSnapshot(activePage, 'Katman silindi');
    commitUndoSnapshot(snap);
    updateActivePage((p) => ({
      ...p,
      layers: (p.layers ?? []).filter((l) => l.id !== layerId)
    }));
    if (selectedLayerId === layerId) setSelectedLayerId(null);
    notify('Katman silindi.');
  };

  const handleFlattenLayers = async () => {
    if (!activePage || !(activePage.layers && activePage.layers.length > 0)) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Katmanlar düzleştirildi');
      const nextUrl = await flattenPageDataUrl(activePage);
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: nextUrl,
        layers: []
      }));
      setSelectedLayerId(null);
      notify('Tüm görünür katmanlar belgeye sabitlendi.');
    } catch {
      notify('Katmanlar birleştirilemedi.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Watermark ----------
  const handleApplyWatermark = async (
    config: WatermarkConfig,
    applyAllPages: boolean,
    asLayer: boolean
  ) => {
    if (!doc || !activePage || actionBusy) return;
    setActionBusy(true);
    try {
      if (asLayer) {
        const snap = await makeSnapshot(activePage, 'Filigran katmanı eklendi');
        commitUndoSnapshot(snap);
        const makeWmLayer = (): CanvasLayer => ({
          id: `layer-wm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          kind: 'watermark',
          label: `Filigran: ${config.text.slice(0, 18)}`,
          visible: true,
          x: 0,
          y: 0,
          width: activePage.width,
          height: activePage.height,
          rotation: 0,
          opacity: 1,
          watermark: { ...config }
        });
        setDoc((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            pages: prev.pages.map((p, idx) =>
              applyAllPages || idx === prev.activePageIndex
                ? { ...p, layers: [...(p.layers ?? []), makeWmLayer()] }
                : p
            ),
            updatedAt: Date.now()
          };
        });
        setIsDirty(true);
      } else {
        const snap = await makeSnapshot(activePage, 'Filigran eklendi');
        commitUndoSnapshot(snap);
        const nextPages = await Promise.all(
          doc.pages.map(async (p, idx) => {
            if (!applyAllPages && idx !== doc.activePageIndex) return p;
            const nextUrl = await applyWatermarkToDataUrl(p.currentDataUrl, config);
            return { ...p, currentDataUrl: nextUrl };
          })
        );
        setDoc((prev) =>
          prev ? { ...prev, pages: nextPages, updatedAt: Date.now() } : prev
        );
        setIsDirty(true);
      }
      setWatermarkModalOpen(false);
      notify(
        applyAllPages && doc.pages.length > 1
          ? `Filigran ${doc.pages.length} sayfaya uygulandı.`
          : 'Filigran uygulandı.'
      );
    } catch {
      notify('Filigran uygulanamadı.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- Smart PII Scan & Multi-Page OCR ----------
  const handleScanAllPagesOcr = async () => {
    if (!doc || ocrLoading) return;
    setOcrLoading(true);
    try {
      const updatedPages = [...doc.pages];
      for (let i = 0; i < updatedPages.length; i++) {
        if (updatedPages[i].regions.length > 0) continue;
        setOcrStatusText(`Sayfa ${i + 1} / ${updatedPages.length} OCR taranıyor...`);
        setOcrProgress((i + 0.5) / updatedPages.length);
        const regions = await runLocalOcr(
          updatedPages[i].currentDataUrl,
          settings.ocrLanguage,
          settings.ocrGranularity
        );
        updatedPages[i] = { ...updatedPages[i], regions };
      }
      setDoc((prev) =>
        prev ? { ...prev, pages: updatedPages, updatedAt: Date.now() } : prev
      );
      notify('Tüm sayfaların OCR taraması tamamlandı.');
    } catch {
      notify('Toplu OCR taraması sırasında hata oluştu.', 'error');
    } finally {
      setOcrLoading(false);
      setOcrProgress(0);
    }
  };

  const handleRedactPiiMatches = async (
    matches: PiiMatch[],
    style: RedactStyle
  ) => {
    if (!doc || !activePage || matches.length === 0 || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, `Otomatik PII Sansür (${matches.length})`);
      commitUndoSnapshot(snap);

      const byPage = new Map<number, PiiMatch[]>();
      for (const m of matches) {
        const arr = byPage.get(m.pageIndex) ?? [];
        arr.push(m);
        byPage.set(m.pageIndex, arr);
      }

      const nextPages = await Promise.all(
        doc.pages.map(async (p, idx) => {
          const list = byPage.get(idx);
          if (!list || list.length === 0) return p;
          const img = await loadImage(p.currentDataUrl);
          const canvas = document.createElement('canvas');
          canvas.width = img.naturalWidth;
          canvas.height = img.naturalHeight;
          const ctx = canvas.getContext('2d', { willReadFrequently: true });
          if (!ctx) return p;
          ctx.drawImage(img, 0, 0);
          for (const item of list) {
            const pad = 4;
            applyRedactionOnCanvas(
              ctx,
              {
                x: Math.max(0, item.bbox.x - pad),
                y: Math.max(0, item.bbox.y - pad),
                width: item.bbox.width + pad * 2,
                height: item.bbox.height + pad * 2
              },
              style
            );
          }
          return {
            ...p,
            currentDataUrl: canvas.toDataURL('image/png'),
            regions: applyPiiRedactionToRegions(p.regions, list)
          };
        })
      );

      setDoc((prev) =>
        prev ? { ...prev, pages: nextPages, updatedAt: Date.now() } : prev
      );
      setIsDirty(true);
      setPiiModalOpen(false);
      notify(`${matches.length} hassas veri geri döndürülemez şekilde sansürlendi.`);
    } catch {
      notify('Hassas veri sansürlenemedi.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- PDF Split ----------
  const handleExportSplitPdf = async (indices: number[]) => {
    if (!doc || indices.length === 0 || actionBusy) return;
    setActionBusy(true);
    try {
      const selected = indices
        .map((i) => doc.pages[i])
        .filter((p): p is DocumentPage => Boolean(p));
      if (selected.length === 0) return;
      const blob = await exportPagesToPdfBlob(selected, {
        quality: 'compact',
        searchable: true
      });
      const base = doc.name.replace(/\.[^.]+$/, '') || 'belge';
      triggerBrowserDownload(blob, `${base}-sayfalar-${indices.map((i) => i + 1).join('-')}.pdf`);
      notify(`${selected.length} sayfa ayrı PDF olarak indirildi.`);
    } catch {
      notify('PDF ayırma sırasında hata oluştu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  // ---------- QR & Form Profiles Layer Insert ----------
  const handleInsertQrLayer = async (
    item: { dataUrl: string; width: number; height: number },
    label: string
  ) => {
    if (!activePage) return;
    const snap = await makeSnapshot(activePage, 'QR kod eklendi');
    commitUndoSnapshot(snap);
    const size = Math.round(Math.min(activePage.width, activePage.height) * 0.22);
    const layer: CanvasLayer = {
      id: `layer-qr-${Date.now()}`,
      kind: 'image',
      label,
      visible: true,
      x: Math.round(activePage.width - size - 32),
      y: Math.round(activePage.height - size - 32),
      width: size,
      height: size,
      rotation: 0,
      opacity: 1,
      naturalBlend: false,
      dataUrl: item.dataUrl
    };
    updateActivePage((p) => ({ ...p, layers: [...(p.layers ?? []), layer] }));
    setSelectedLayerId(layer.id);
    setToolMode('select');
    notify('QR kod düzenlenebilir katman olarak eklendi — sürükleyip taşıyabilirsiniz.');
  };

  const handleInsertFormTextLayer = async (text: string, label: string) => {
    if (!activePage) return;
    const snap = await makeSnapshot(activePage, `Form alanı: ${label}`);
    commitUndoSnapshot(snap);
    const fontSize = Math.max(18, Math.round(Math.min(activePage.width, activePage.height) * 0.024));
    const estW = Math.min(
      Math.round(activePage.width * 0.72),
      Math.max(160, Math.round(text.length * fontSize * 0.62 + 24))
    );
    const estH = Math.round(fontSize * 1.6);
    const layer: CanvasLayer = {
      id: `layer-text-${Date.now()}`,
      kind: 'text',
      label: `${label}: ${text.slice(0, 16)}`,
      visible: true,
      x: Math.round((activePage.width - estW) / 2),
      y: Math.round((activePage.height - estH) / 2),
      width: estW,
      height: estH,
      rotation: 0,
      opacity: 1,
      text,
      fontSize,
      fontWeight: '400',
      color: '#111827',
      bgColor: 'transparent'
    };
    updateActivePage((p) => ({ ...p, layers: [...(p.layers ?? []), layer] }));
    setSelectedLayerId(layer.id);
    setToolMode('select');
    notify(`"${label}" sürüklenebilir metin katmanı olarak eklendi.`);
  };

  // ---------- Fit to A4 & Local On-Device Engine ----------
  const handleFitToA4 = async () => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, "A4'e sığdırıldı");
      const res = await fitImageToA4DataUrl(activePage.currentDataUrl);
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: res.dataUrl,
        originalDataUrl: res.dataUrl,
        width: res.width,
        height: res.height,
        regions: []
      }));
      setToolMode('select');
      notify('Belge standart A4 sayfasına ortalanıp sığdırıldı.');
    } catch {
      notify('A4 sığdırma başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunSuperResolve = async (strength: number) => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, '2x Süper-Çözünürlük');
      const res = await superResolveDocumentDataUrl(activePage.currentDataUrl, strength);
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({
        ...p,
        currentDataUrl: res.dataUrl,
        width: res.width,
        height: res.height
      }));
      notify(`Belge yerel 2× motorla netleştirildi (${res.width}×${res.height}px).`);
    } catch {
      notify('Netleştirme sırasında hata oluştu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunDenoise = async () => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Gürültü Temizlendi');
      const res = await denoiseDocumentDataUrl(activePage.currentDataUrl);
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({ ...p, currentDataUrl: res.dataUrl }));
      notify('Kumlanma ve JPEG gürültüsü yerelde temizlendi.');
    } catch {
      notify('Gürültü temizleme başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleRunAdaptiveShadow = async () => {
    if (!activePage || actionBusy) return;
    setActionBusy(true);
    try {
      const snap = await makeSnapshot(activePage, 'Adaptif Gölge Temizlendi');
      const res = await adaptiveShadowCleanDataUrl(activePage.currentDataUrl);
      commitUndoSnapshot(snap);
      updateActivePage((p) => ({ ...p, currentDataUrl: res.dataUrl }));
      notify('Sarı ışık ve telefon gölgeleri adaptif motorla temizlendi.');
    } catch {
      notify('Adaptif gölge temizleme başarısız oldu.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleOpenBatchInEditor = (pages: DocumentPage[], name: string) => {
    if (pages.length === 0) return;
    setDoc({
      id: `batch-${Date.now()}`,
      name,
      sourceType: 'pdf',
      mimeType: 'application/pdf',
      pages,
      activePageIndex: 0,
      createdAt: Date.now(),
      updatedAt: Date.now()
    });
    setUndoStack([]);
    setRedoStack([]);
    setSelectedRegionId(null);
    setSelectedLayerId(null);
    setToolMode('select');
    setIsDirty(true);
    notify(`${pages.length} sayfa toplu işlenip editörde açıldı.`);
  };

  // ---------- Search / replace (single page or all PDF pages) ----------
  const handleReplaceAll = async (
    query: string,
    replacement: string,
    scope: 'page' | 'all'
  ) => {
    if (!doc || !activePage || actionBusy) return;
    const q = query.toLocaleLowerCase('tr-TR');
    const pageIndices =
      scope === 'all' && doc.pages.length > 1
        ? doc.pages.map((_, i) => i)
        : [doc.activePageIndex];

    const totalTargets = pageIndices.reduce(
      (acc, pi) =>
        acc +
        doc.pages[pi].regions.filter(
          (r) => !r.deleted && r.text.toLocaleLowerCase('tr-TR').includes(q)
        ).length,
      0
    );
    if (totalTargets === 0) return;

    setActionBusy(true);
    try {
      if (pageIndices.length === 1) {
        const snap = await makeSnapshot(activePage, `Bul-değiştir: ${query}`);
        commitUndoSnapshot(snap);
      }

      const updatedPages = [...doc.pages];
      for (const pi of pageIndices) {
        const pg = doc.pages[pi];
        const targets = pg.regions.filter(
          (r) => !r.deleted && r.text.toLocaleLowerCase('tr-TR').includes(q)
        );
        if (targets.length === 0) continue;

        const img = await loadImage(pg.currentDataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) throw new Error('Canvas oluşturulamadı.');
        ctx.drawImage(img, 0, 0);

        const updates = new Map<
          string,
          { text: string; bbox: BoundingBox; deleted?: boolean }
        >();
        for (const r of targets) {
          const analysis = analyzeTextRegion(ctx, r.bbox, r.text);
          inpaintRegionOnCanvas(ctx, r.bbox, 'natural', analysis);
          const out = replaceCaseInsensitiveTr(r.text, query, replacement).trim();
          if (!out) {
            updates.set(r.id, { text: '', bbox: r.bbox, deleted: true });
          } else {
            const b = renderReplacementText(
              ctx,
              r.bbox,
              out,
              analysis.style,
              analysis.isDarkText
            );
            updates.set(r.id, { text: out, bbox: b });
          }
        }

        updatedPages[pi] = {
          ...pg,
          currentDataUrl: canvas.toDataURL('image/png'),
          regions: pg.regions.map((r) => {
            const u = updates.get(r.id);
            if (!u) return r;
            return u.deleted
              ? { ...r, deleted: true }
              : { ...r, text: u.text, bbox: u.bbox, edited: true };
          })
        };
      }

      setDoc((prev) =>
        prev ? { ...prev, pages: updatedPages, updatedAt: Date.now() } : prev
      );
      setIsDirty(true);
      setSearchModalOpen(false);
      notify(
        replacement === ''
          ? `${totalTargets} eşleşen metin silindi.`
          : `${totalTargets} metin değiştirildi.`
      );
    } catch (err) {
      notify(
        err instanceof Error ? err.message : 'Değiştirme başarısız oldu.',
        'error'
      );
    } finally {
      setActionBusy(false);
    }
  };

  const handleJumpToRegion = (pageIndex: number, region: TextRegion) => {
    if (!doc) return;
    const targetPage = doc.pages[pageIndex];
    setDoc((prev) => (prev ? { ...prev, activePageIndex: pageIndex } : prev));
    setShowBoxes(true);
    handleStartEditRegion(region, targetPage);
  };

  // ---------- Shortcuts, paste, draft auto-save, SW update, share target ----------
  const shortcutRef = useRef({
    undo: () => {},
    redo: () => {},
    save: () => {},
    find: () => {},
    del: () => {},
    nudge: (_dx: number, _dy: number) => {}
  });
  shortcutRef.current = {
    undo: handleUndo,
    redo: handleRedo,
    save: () => {
      if (doc) setSaveModalOpen(true);
    },
    find: () => {
      if (doc) setSearchModalOpen(true);
    },
    del: () => {
      if (!activePage || !selectedRegionId || editingRegionId) return;
      const r = activePage.regions.find((x) => x.id === selectedRegionId);
      if (r && !r.deleted) handleDeleteRegion(r, 'natural');
    },
    nudge: (dx: number, dy: number) => {
      if (!editingRegionId || !editingStyle) return;
      setEditingStyle((s) =>
        s ? { ...s, offsetX: s.offsetX + dx, offsetY: s.offsetY + dy } : s
      );
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing =
        !!t &&
        (t.tagName === 'INPUT' ||
          t.tagName === 'TEXTAREA' ||
          t.tagName === 'SELECT' ||
          t.isContentEditable);
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z' && !e.shiftKey) {
        if (typing) return;
        e.preventDefault();
        shortcutRef.current.undo();
      } else if (mod && (key === 'y' || (key === 'z' && e.shiftKey))) {
        if (typing) return;
        e.preventDefault();
        shortcutRef.current.redo();
      } else if (mod && key === 's') {
        e.preventDefault();
        shortcutRef.current.save();
      } else if (mod && key === 'f') {
        if (typing) return;
        e.preventDefault();
        shortcutRef.current.find();
      } else if (!mod && e.key === 'Delete' && !typing) {
        shortcutRef.current.del();
      } else if (!mod && !typing && e.key.startsWith('Arrow')) {
        const step = e.shiftKey ? 5 : 1;
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          shortcutRef.current.nudge(-step, 0);
        } else if (e.key === 'ArrowRight') {
          e.preventDefault();
          shortcutRef.current.nudge(step, 0);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          shortcutRef.current.nudge(0, -step);
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          shortcutRef.current.nudge(0, step);
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Global Ctrl+V clipboard image paste support
  const pasteFileRef = useRef<(file: File) => void>(() => {});
  pasteFileRef.current = (file: File) => {
    if (
      doc &&
      isDirty &&
      !window.confirm(
        'Panodaki görseli yeni belge olarak açarsanız mevcut kaydedilmemiş değişiklikler kaybolur. Devam edilsin mi?'
      )
    ) {
      return;
    }
    handleFileSelected(file);
  };

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)
      ) {
        return;
      }
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const ext = item.type.includes('jpeg') ? 'jpg' : 'png';
            const f = new File([blob], `Pano-${Date.now()}.${ext}`, {
              type: item.type
            });
            pasteFileRef.current(f);
            break;
          }
        }
      }
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  }, []);

  // Listen for non-disruptive SW update events
  useEffect(() => {
    const onSwUpdate = (e: Event) => {
      const fn = (e as CustomEvent<{ updateSW?: (reload?: boolean) => Promise<void> }>)
        .detail?.updateSW;
      if (fn) {
        setSwUpdateFn(() => () => fn(true));
      }
    };
    window.addEventListener('docfix:sw-update', onSwUpdate);
    return () => window.removeEventListener('docfix:sw-update', onSwUpdate);
  }, []);

  // Check for saved crash-recovery draft & incoming PWA Share Target file on startup
  useEffect(() => {
    loadDraftDocument()
      .then((d) => {
        if (d?.doc && d.doc.pages.length > 0) setSavedDraft(d);
      })
      .catch(() => {});

    const params = new URLSearchParams(window.location.search);
    if (params.get('shared') === '1' && 'caches' in window) {
      window.history.replaceState({}, '', '/');
      caches
        .open('docfix-shared-files')
        .then(async (cache) => {
          const manifestRes = await cache.match('/__shared_manifest__');
          if (manifestRes) {
            const manifest = (await manifestRes.json()) as {
              files?: Array<{ key: string; name: string; type: string }>;
            };
            await cache.delete('/__shared_manifest__');
            const sharedFiles: File[] = [];
            for (const item of manifest.files ?? []) {
              const fileRes = await cache.match(item.key);
              if (!fileRes) continue;
              const blob = await fileRes.blob();
              await cache.delete(item.key);
              sharedFiles.push(
                new File([blob], item.name || 'paylasilan-belge.png', {
                  type: item.type || blob.type || 'image/png'
                })
              );
            }
            if (sharedFiles.length > 0) {
              await handleOpenMultipleSharedFiles(sharedFiles);
              return;
            }
          }
          const res = await cache.match('/__shared_file__');
          if (!res) return;
          const blob = await res.blob();
          const rawName = res.headers.get('X-Shared-Filename');
          const name = rawName ? decodeURIComponent(rawName) : 'paylasilan-belge.png';
          await cache.delete('/__shared_file__');
          const file = new File([blob], name, {
            type: res.headers.get('Content-Type') || blob.type || 'image/png'
          });
          handleFileSelected(file);
        })
        .catch(() => {});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Auto-save active document draft (debounced 1.5s) for crash/reload recovery
  useEffect(() => {
    if (!doc || !isDirty) return;
    const t = setTimeout(() => {
      saveDraftDocument(doc);
    }, 1500);
    return () => clearTimeout(t);
  }, [doc, isDirty]);

  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  useEffect(() => {
    listSignatureItems()
      .then(setSignatures)
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (settingsOpen || !doc || !activePage || ocrLoading) return;
    const key = `${settings.ocrLanguage}|${settings.ocrGranularity}`;
    if (
      lastOcrKeyRef.current &&
      lastOcrKeyRef.current !== key &&
      (settings.autoOcrOnLoad || activePage.regions.length > 0)
    ) {
      notify('OCR ayarı değişti, sayfa yeniden taranıyor...');
      runOcrForPage(activePage.currentDataUrl, activePage.index);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settingsOpen]);

  const handleInstallPwa = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      notify('Uygulama cihazınıza kuruldu.');
      setInstallPrompt(null);
    }
  };

  const handleOpenSample = () => {
    const sample = generateSamplePatternedDocument();
    openImageDataUrl(sample.dataUrl, 'Ornek-Proje-Belgesi.png', 'image/png');
  };

  const handlePasteFromClipboardButton = async () => {
    try {
      if (!navigator.clipboard?.read) {
        notify('Bu tarayıcıda klavyeden Ctrl+V ile doğrudan yapıştırabilirsiniz.');
        return;
      }
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const imgType = item.types.find((t) => t.startsWith('image/'));
        if (imgType) {
          const blob = await item.getType(imgType);
          const ext = imgType.includes('jpeg') ? 'jpg' : 'png';
          const file = new File([blob], `Pano-${Date.now()}.${ext}`, { type: imgType });
          handleFileSelected(file);
          return;
        }
      }
      notify('Panoda yapıştırılacak görsel bulunamadı.', 'error');
    } catch {
      notify('Pano erişimi reddedildi; klavyeden Ctrl+V ile yapıştırabilirsiniz.');
    }
  };

  const handleRestoreDraft = () => {
    if (!savedDraft?.doc) return;
    setDoc(savedDraft.doc);
    setUndoStack([]);
    setRedoStack([]);
    setSelectedRegionId(null);
    setEditingRegionId(null);
    setEditingStyle(null);
    setEditingAnalysis(null);
    setToolMode('select');
    setAutoFixNotice(null);
    setActiveStamp(null);
    setAngleDeg(0);
    setIsDirty(true);
    setSavedDraft(null);
    notify('Yarım kalan çalışma geri yüklendi.');
  };

  const handleDiscardDraft = () => {
    clearDraftDocument();
    setSavedDraft(null);
    notify('Kayıtlı taslak silindi.');
  };

  const handleSwitchPdfPage = (nextIndex: number) => {
    if (!doc || nextIndex < 0 || nextIndex >= doc.pages.length) return;
    setDoc((prev) => (prev ? { ...prev, activePageIndex: nextIndex } : prev));
    setSelectedRegionId(null);
    setEditingRegionId(null);
    setEditingStyle(null);
    setEditingAnalysis(null);
    setActiveStamp(null);
    setAutoFixNotice(null);
    setToolMode('select');
    setAngleDeg(0);
    const targetPage = doc.pages[nextIndex];
    if (settings.autoOcrOnLoad && targetPage && targetPage.regions.length === 0 && !ocrLoading) {
      runOcrForPage(targetPage.currentDataUrl, nextIndex);
    }
  };

  const handleOpenArchivedItem = (item: ArchivedItem) => {
    setDoc({
      id: item.id,
      name: item.name,
      sourceType: item.sourceType,
      mimeType: item.mimeType,
      pages: item.pages,
      activePageIndex: 0,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt
    });
    setUndoStack([]);
    setRedoStack([]);
    setSelectedRegionId(null);
    setEditingRegionId(null);
    setToolMode('select');
    setAutoFixNotice(null);
    setActiveStamp(null);
    setIsDirty(false);
    setArchiveOpen(false);
    notify(`“${item.name}” arşivden açıldı.`);
  };

  const editingRegion =
    activePage?.regions.find((r) => r.id === editingRegionId) ?? null;

  const toggleTheme = () => {
    setSettings((prev) => ({
      ...prev,
      theme: prev.theme === 'dark' ? 'light' : 'dark'
    }));
  };

  return (
    <div className="h-dvh w-full flex flex-col bg-[var(--surface-canvas)] text-[var(--ink-primary)] overflow-hidden transition-colors duration-150">
      {/* Hidden native inputs */}
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            if (cameraAppendMode && doc) {
              setCameraAppendMode(false);
              try {
                const url = await readFileAsDataUrl(f);
                const pages = await dataUrlsToPages([url]);
                const firstIdx = doc.pages.length;
                appendPagesToDoc(pages, firstIdx);
                notify('Kamera fotoğrafı yeni sayfa olarak eklendi.');
                if (settings.autoOcrOnLoad) {
                  runOcrForPage(pages[0].currentDataUrl, firstIdx);
                }
              } catch {
                notify('Kamera fotoğrafı eklenemedi.', 'error');
              }
            } else {
              handleFileSelected(f);
            }
          }
          e.target.value = '';
        }}
      />
      <input
        ref={pdfInputRef}
        type="file"
        accept="application/pdf"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            if (cameraAppendMode && doc) {
              setCameraAppendMode(false);
              try {
                const url = await readFileAsDataUrl(f);
                const pages = await dataUrlsToPages([url]);
                const firstIdx = doc.pages.length;
                appendPagesToDoc(pages, firstIdx);
                notify('Kamera fotoğrafı yeni sayfa olarak eklendi.');
                if (settings.autoOcrOnLoad) {
                  runOcrForPage(pages[0].currentDataUrl, firstIdx);
                }
              } catch {
                notify('Kamera fotoğrafı eklenemedi.', 'error');
              }
            } else {
              handleFileSelected(f);
            }
          }
          e.target.value = '';
        }}
      />
      <input
        ref={nativeCameraInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f) {
            setActionBusy(true);
            notify('Kamera fotoğrafı tam çözünürlükte temizleniyor...');
            try {
              const rawUrl = await readFileAsDataUrl(f);
              let finalUrl = rawUrl;
              let syncedOriginal: string | undefined;
              let autoCropped = false;
              let cleanedOk = false;
              try {
                // Warp & clean directly from full-sensor native photo in a single pass
                const cleaned = await autoEnhanceDocumentDataUrl(rawUrl, {
                  mode: settings.autoScanMode,
                  originalToSyncDataUrl: rawUrl
                });
                finalUrl = cleaned.dataUrl;
                syncedOriginal = cleaned.syncedOriginalDataUrl;
                autoCropped = cleaned.cropped;
                cleanedOk = true;
              } catch {
                // Fall back gracefully to raw captured photo
              }
              if (cameraAppendMode && doc) {
                setCameraAppendMode(false);
                const pages = await dataUrlsToPages([finalUrl]);
                const firstIdx = doc.pages.length;
                appendPagesToDoc(pages, firstIdx);
                notify('Kamera fotoğrafı temizlenip yeni sayfa olarak eklendi.');
                if (settings.autoOcrOnLoad) {
                  runOcrForPage(pages[0].currentDataUrl, firstIdx);
                }
              } else {
                const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
                await openImageDataUrl(
                  finalUrl,
                  cleanedOk ? `Kamera-${stamp}.png` : f.name,
                  cleanedOk ? 'image/png' : f.type || 'image/jpeg',
                  cleanedOk
                    ? {
                        preFixDataUrl: rawUrl,
                        preFixOriginalDataUrl: rawUrl,
                        syncedOriginalDataUrl: syncedOriginal,
                        cropped: autoCropped
                      }
                    : undefined
                );
              }
            } catch {
              notify('Kamera fotoğrafı okunamadı.', 'error');
            } finally {
              setActionBusy(false);
            }
          }
          e.target.value = '';
        }}
      />

      {/* TOP STUDIO BAR */}
      <header className="safe-pt shrink-0 z-30 min-h-13 bg-[var(--surface-chrome)] border-b border-[var(--border-subtle)] px-3 sm:px-4 py-1.5 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          {doc ? (
            <button
              type="button"
              onClick={() => {
                if (
                  isDirty &&
                  !window.confirm(
                    'Kaydedilmemiş değişiklikler var. Ana ekrana dönerseniz kaybolacak. Devam edilsin mi?'
                  )
                ) {
                  return;
                }
                clearDraftDocument();
                setSavedDraft(null);
                setIsDirty(false);
                setAutoFixNotice(null);
                setActiveStamp(null);
                setAngleDeg(0);
                setDoc(null);
                setSelectedRegionId(null);
                setEditingRegionId(null);
                setEditingStyle(null);
                setEditingAnalysis(null);
                setShowFiltersPanel(false);
                setToolMode('select');
              }}
              className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition shrink-0"
              aria-label="Ana ekrana dön"
              title="Yeni Belge / Ana Ekran"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
          ) : (
            <div className="flex items-center gap-2 shrink-0">
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                className="text-[var(--ink-primary)]"
              >
                <rect
                  x="3"
                  y="3"
                  width="18"
                  height="18"
                  rx="4"
                  stroke="currentColor"
                  strokeWidth="1.6"
                />
                <path
                  d="M7.5 8.5H16.5M7.5 12H13.5M7.5 15.5H11"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
                <circle cx="16.2" cy="15.2" r="2.2" fill="#3b82f6" />
              </svg>
            </div>
          )}

          <div className="min-w-0 flex items-baseline gap-2.5">
            <h1 className="font-semibold text-sm text-[var(--ink-primary)] tracking-[-0.015em] truncate">
              {doc ? doc.name : 'DocFix'}
            </h1>
            {doc && (
              <span className="hidden sm:inline text-xs text-[var(--ink-muted)] tabular-nums shrink-0">
                {activePage?.regions.filter((r) => !r.deleted).length ?? 0} metin ·{' '}
                {settings.ocrLanguage === 'tur+eng'
                  ? 'TR / EN'
                  : settings.ocrLanguage === 'tur'
                  ? 'TR'
                  : 'EN'}
              </span>
            )}
          </div>
        </div>

        {/* Right studio controls */}
        <div className="flex items-center gap-1 shrink-0">
          {/* Local-only offline badge */}
          <span
            className="inline-flex items-center gap-1.5 px-2 sm:px-2.5 py-1.5 rounded-lg text-xs font-medium text-[var(--ink-secondary)] border border-[var(--border-subtle)] mr-1 select-none"
            title="Tüm işlemler yalnızca cihazınızda (çevrimdışı) yapılır"
          >
            <Cpu className="w-3.5 h-3.5 text-[var(--ink-muted)]" />
            <span className="hidden sm:inline">Cihazda</span>
          </span>

          {doc && (
            <>
              <button
                type="button"
                disabled={undoStack.length === 0}
                onClick={handleUndo}
                className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 transition"
                aria-label="Geri Al"
                title="Geri Al"
              >
                <Undo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={redoStack.length === 0}
                onClick={handleRedo}
                className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-30 transition"
                aria-label="İleri Al"
                title="İleri Al"
              >
                <Redo2 className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  setToolMode((m) => (m === 'compare' ? 'select' : 'compare'))
                }
                className={`p-2 rounded-lg transition ${
                  toolMode === 'compare'
                    ? 'bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                    : 'text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)]'
                }`}
                aria-label="Öncesi Sonrası Karşılaştır"
                title="Öncesi–Sonrası Karşılaştır"
              >
                <Columns2 className="w-4 h-4" />
              </button>
              <div className="w-px h-4 bg-[var(--border-subtle)] mx-1 hidden sm:block" />
              <button
                type="button"
                onClick={() => setSaveModalOpen(true)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-xs hover:bg-[var(--btn-primary-hover)] active:scale-[0.98] transition"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Kaydet</span>
              </button>
            </>
          )}

          {/* One-click TR / EN UI language toggle */}
          <button
            type="button"
            onClick={() =>
              setSettings((prev) => ({
                ...prev,
                uiLanguage: prev.uiLanguage === 'tr' ? 'en' : 'tr'
              }))
            }
            className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-subtle)] text-xs font-semibold transition"
            aria-label="Dil Değiştir / Switch Language"
            title={lang === 'tr' ? 'Switch to English' : 'Türkçeye geç'}
          >
            <Languages className="w-3.5 h-3.5" />
            <span>{lang.toUpperCase()}</span>
          </button>

          {/* Keyboard Shortcuts Guide (?) */}
          <button
            type="button"
            onClick={() => setShortcutsOpen(true)}
            className="hidden md:inline-flex p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label={t('shortcuts')}
            title={t('shortcuts')}
          >
            <Keyboard className="w-4 h-4" />
          </button>

          {/* One-click Light / Dark theme toggle */}
          <button
            type="button"
            onClick={toggleTheme}
            className={`${doc ? 'hidden sm:inline-flex' : 'inline-flex'} items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] border border-transparent hover:border-[var(--border-subtle)] text-xs font-medium transition`}
            aria-label={settings.theme === 'dark' ? t('lightMode') : t('darkMode')}
            title={settings.theme === 'dark' ? t('lightMode') : t('darkMode')}
          >
            {settings.theme === 'dark' ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
            {!doc && (
              <span className="hidden sm:inline">
                {settings.theme === 'dark' ? t('lightMode') : t('darkMode')}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setArchiveOpen(true)}
            className={`${doc ? 'hidden sm:inline-flex' : 'inline-flex'} relative p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition`}
            aria-label="Geçmiş ve Arşiv"
            title="Geçmiş ve Arşiv"
          >
            <Clock className="w-4 h-4" />
            {archiveItems.length > 0 && (
              <span className="absolute top-1 right-1 min-w-[14px] h-3.5 px-1 rounded-full bg-blue-500 text-white text-[9px] font-semibold tabular-nums flex items-center justify-center">
                {archiveItems.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="p-2 rounded-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
            aria-label="Ayarlar"
            title="Ayarlar"
          >
            <Settings className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Non-disruptive SW Update Banner */}
      {swUpdateFn && (
        <div className="shrink-0 z-30 bg-blue-600 text-white px-4 py-2 flex items-center justify-center gap-3 text-xs font-medium">
          <span>DocFix&apos;in yeni sürümü hazır.</span>
          <button
            type="button"
            onClick={() => swUpdateFn()}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white text-blue-700 font-semibold hover:bg-blue-50 transition"
          >
            <RefreshCw className="w-3 h-3" />
            Yenile
          </button>
          <button
            type="button"
            onClick={() => setSwUpdateFn(null)}
            className="text-blue-100 hover:text-white transition"
          >
            Sonra
          </button>
        </div>
      )}

      {/* MAIN CONTENT AREA */}
      {!doc || !activePage ? (
        /* FOCUSED STUDIO LAUNCH SCREEN */
        <main
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingFile(true);
          }}
          onDragLeave={() => setIsDraggingFile(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingFile(false);
            const f = e.dataTransfer.files?.[0];
            if (f) handleFileSelected(f);
          }}
          className="relative flex-1 overflow-y-auto studio-workspace px-4 sm:px-6 py-8 sm:py-12 flex flex-col items-center justify-center"
        >
          {/* Launch screen PDF / image loading progress overlay */}
          {ocrLoading && (
            <div className="absolute inset-0 z-30 bg-[var(--surface-canvas)]/80 backdrop-blur-sm flex items-center justify-center p-4">
              <div className="w-full max-w-xs rounded-2xl bg-[var(--surface-panel)] border border-[var(--border-strong)] p-5 shadow-[var(--shadow-popover)] space-y-3 text-center">
                <p className="text-sm font-semibold text-[var(--ink-primary)]">
                  {ocrStatusText || 'Belge hazırlanıyor...'}
                </p>
                <div className="h-1.5 rounded-full bg-[var(--surface-hover)] overflow-hidden">
                  <div
                    className="h-full bg-blue-500 transition-all duration-200"
                    style={{ width: `${Math.max(8, Math.round(ocrProgress * 100))}%` }}
                  />
                </div>
              </div>
            </div>
          )}

          <div className="w-full max-w-xl space-y-8">
            {/* Crash/reload draft recovery banner */}
            {savedDraft && (
              <div className="rounded-xl border border-amber-500/35 bg-amber-500/[0.08] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[var(--ink-primary)]">
                    Yarım kalan bir çalışmanız var
                  </p>
                  <p className="text-[11px] text-[var(--ink-secondary)] truncate">
                    {savedDraft.doc.name} ·{' '}
                    {new Date(savedDraft.savedAt).toLocaleTimeString('tr-TR', {
                      hour: '2-digit',
                      minute: '2-digit'
                    })}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleRestoreDraft}
                    className="px-3 py-1.5 rounded-lg bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] text-xs font-semibold hover:bg-[var(--btn-primary-hover)] transition"
                  >
                    Devam Et
                  </button>
                  <button
                    type="button"
                    onClick={handleDiscardDraft}
                    className="px-2.5 py-1.5 rounded-lg text-xs text-[var(--ink-muted)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition"
                  >
                    Sil
                  </button>
                </div>
              </div>
            )}
            <div className="space-y-2.5">
              <h2 className="text-2xl sm:text-[2rem] font-semibold tracking-[-0.025em] text-[var(--ink-primary)] leading-[1.15]">
                {t('appTagline')}
              </h2>
              <p className="text-sm sm:text-[15px] text-[var(--ink-secondary)] leading-relaxed max-w-[56ch]">
                {t('appSubtitle')}
              </p>
            </div>

            {/* Primary Studio Dropzone & Direct Actions */}
            <div
              className={`rounded-2xl border transition-colors p-6 sm:p-7 space-y-5 shadow-[var(--shadow-stage)] ${
                isDraggingFile
                  ? 'border-blue-500 bg-blue-500/[0.06]'
                  : 'border-[var(--border-subtle)] bg-[var(--surface-panel)]'
              }`}
            >
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    pendingConvertTargetRef.current = null;
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold text-sm hover:bg-[var(--btn-primary-hover)] active:scale-[0.99] transition shadow-sm"
                >
                  <ImagePlus className="w-4 h-4" />
                  {t('selectFileOrPdf')}
                </button>

                <button
                  type="button"
                  onClick={handleOpenPrimaryCamera}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[var(--surface-hover)] hover:bg-[var(--surface-hover-strong)] border border-[var(--border-subtle)] text-[var(--ink-primary)] font-medium text-sm transition"
                >
                  <Camera className="w-4 h-4 text-[var(--ink-secondary)]" />
                  {t('captureCamera')}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    pendingConvertTargetRef.current = null;
                    pdfInputRef.current?.click();
                  }}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-transparent hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] font-medium text-sm transition"
                >
                  <FileText className="w-4 h-4 text-[var(--ink-muted)]" />
                  {t('openPdf')}
                </button>

                <button
                  type="button"
                  onClick={() => setBatchModalOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-transparent hover:bg-[var(--surface-hover)] border border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] font-medium text-sm transition"
                >
                  <Layers className="w-4 h-4 text-[var(--ink-muted)]" />
                  {t('batchProcess')}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    pendingConvertTargetRef.current = 'excel';
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600/10 hover:bg-emerald-600/20 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 font-medium text-sm transition"
                >
                  <FileSpreadsheet className="w-4 h-4" />
                  {t('toExcel')}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    pendingConvertTargetRef.current = 'word';
                    fileInputRef.current?.click();
                  }}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-blue-600/10 hover:bg-blue-600/20 border border-blue-500/35 text-blue-700 dark:text-blue-300 font-medium text-sm transition"
                >
                  <FileText className="w-4 h-4" />
                  {t('toWord')}
                </button>

                <button
                  type="button"
                  onClick={() => setIdCardWizardOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-sky-600/10 hover:bg-sky-600/20 border border-sky-500/35 text-sky-700 dark:text-sky-300 font-medium text-sm transition"
                >
                  <CreditCard className="w-4 h-4" />
                  {lang === 'en' ? 'ID Card A4' : 'Kimlik A4'}
                </button>

                <button
                  type="button"
                  onClick={() => setReceiptModalOpen(true)}
                  className="inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-amber-600/10 hover:bg-amber-600/20 border border-amber-500/35 text-amber-700 dark:text-amber-300 font-medium text-sm transition"
                >
                  <Receipt className="w-4 h-4" />
                  {lang === 'en' ? 'Receipts → Excel' : 'Fiş → Masraf Excel'}
                </button>
              </div>

              <div className="pt-4 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3 text-xs text-[var(--ink-muted)]">
                <span className="inline-flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5" />
                  {t('dropHint')}
                </span>

                <div className="flex items-center gap-3 flex-wrap">
                  <button
                    type="button"
                    onClick={handlePasteFromClipboardButton}
                    className="inline-flex items-center gap-1 text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition font-medium"
                    title="Ctrl+V"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    {t('pasteClipboard')}
                  </button>

                  <button
                    type="button"
                    onClick={handleOpenSample}
                    className="text-[var(--ink-primary)] hover:opacity-80 underline underline-offset-4 decoration-[var(--border-strong)] transition font-medium"
                  >
                    {t('trySample')}
                  </button>

                  {installPrompt && (
                    <button
                      type="button"
                      onClick={handleInstallPwa}
                      className="text-blue-500 hover:text-blue-400 font-medium transition"
                    >
                      {t('installApp')}
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Recent local archive strip */}
            {archiveItems.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-medium text-[var(--ink-secondary)]">
                    Son Çalışmalar
                  </h3>
                  <button
                    type="button"
                    onClick={() => setArchiveOpen(true)}
                    className="text-xs text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] transition"
                  >
                    Tümünü gör ({archiveItems.length})
                  </button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {archiveItems.slice(0, 3).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => handleOpenArchivedItem(item)}
                      className="group flex items-center gap-2.5 p-2 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-subtle)] hover:border-[var(--border-strong)] text-left transition"
                    >
                      <img
                        src={item.thumbnailDataUrl}
                        alt={item.name}
                        className="w-10 h-10 rounded-lg object-cover bg-[var(--surface-elevated)] shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[var(--ink-primary)] truncate">
                          {item.name}
                        </p>
                        <p className="text-[11px] text-[var(--ink-muted)]">
                          {item.sourceType === 'pdf'
                            ? `PDF · ${item.pages.length} syf`
                            : 'Fotoğraf'}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </main>
      ) : (
        /* ACTIVE DOCUMENT EDITOR WORKSPACE */
        <div
          onDragOver={(e) => {
            if (e.dataTransfer.types.includes('Files')) {
              e.preventDefault();
            }
          }}
          onDrop={(e) => {
            const f = e.dataTransfer.files?.[0];
            if (!f) return;
            e.preventDefault();
            if (
              isDirty &&
              !window.confirm(
                'Yeni dosya açarsanız mevcut kaydedilmemiş değişiklikler kaybolur. Devam edilsin mi?'
              )
            ) {
              return;
            }
            handleFileSelected(f);
          }}
          className="flex-1 flex flex-col lg:flex-row overflow-hidden"
        >
          <div className="flex-1 flex flex-col overflow-hidden">
            {/* Multi-page PDF pager bar */}
            {doc.pages.length > 1 && (
              <div className="shrink-0 bg-[var(--surface-chrome)] border-b border-[var(--border-subtle)] px-3 py-1.5 flex items-center justify-center gap-3 text-xs">
                <button
                  type="button"
                  disabled={doc.activePageIndex === 0}
                  onClick={() => handleSwitchPdfPage(doc.activePageIndex - 1)}
                  className="p-1 rounded-md text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                  aria-label="Önceki sayfa"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-[var(--ink-primary)] font-medium tabular-nums">
                  Sayfa {doc.activePageIndex + 1} / {doc.pages.length}
                </span>
                <button
                  type="button"
                  disabled={doc.activePageIndex === doc.pages.length - 1}
                  onClick={() => handleSwitchPdfPage(doc.activePageIndex + 1)}
                  className="p-1 rounded-md text-[var(--ink-secondary)] hover:bg-[var(--surface-hover)] disabled:opacity-30"
                  aria-label="Sonraki sayfa"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Post-AutoFix manual crop adjustment bar */}
            {autoFixNotice &&
              autoFixNotice.pageIndex === activePage.index &&
              toolMode === 'select' && (
                <div className="shrink-0 bg-[var(--surface-elevated)] border-b border-[var(--border-subtle)] px-3 py-1.5 flex flex-wrap items-center justify-center gap-2 text-xs">
                  <span className="text-[var(--ink-secondary)]">
                    Otomatik düzeltme uygulandı
                  </span>
                  {AUTO_SCAN_MODES.map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        handleAutoFixDocument(m.id, {
                          url: autoFixNotice.preFixDataUrl,
                          original: autoFixNotice.preFixOriginalDataUrl
                        })
                      }
                      className={`px-2 py-1 rounded-md border font-medium transition disabled:opacity-45 ${
                        settings.autoScanMode === m.id
                          ? 'border-[var(--btn-primary-bg)] bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)]'
                          : 'border-[var(--border-subtle)] text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {lang === 'en' ? m.shortEn : m.shortTr}
                    </button>
                  ))}
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={handleAdjustAutoFixCrop}
                    className="px-2.5 py-1 rounded-md bg-[var(--btn-primary-bg)] text-[var(--btn-primary-fg)] font-semibold hover:bg-[var(--btn-primary-hover)] transition disabled:opacity-45"
                  >
                    Kırpmayı Elle Ayarla (4 Köşe)
                  </button>
                  <button
                    type="button"
                    onClick={() => setAutoFixNotice(null)}
                    className="text-[var(--ink-muted)] hover:text-[var(--ink-primary)] transition"
                  >
                    Tamam
                  </button>
                </div>
              )}

            {/* Interactive Document Canvas */}
            <DocumentCanvas
              page={activePage}
              toolMode={toolMode}
              showBoxes={showBoxes}
              selectedRegionId={selectedRegionId}
              editingRegionId={editingRegionId}
              editingText={editingText}
              editingStyle={editingStyle}
              editingAnalysis={editingAnalysis}
              inpaintStrength={inpaintStrength}
              adjustments={adjustments}
              previewFilterActive={showFiltersPanel}
              previewAngleDeg={showFiltersPanel ? angleDeg : 0}
              redactStyle={redactStyle}
              perspectiveQuad={perspectiveQuad}
              activeStamp={activeStamp}
              ocrLoading={ocrLoading}
              ocrStatusText={ocrStatusText}
              ocrProgress={ocrProgress}
              onChangeToolMode={changeToolMode}
              onChangeRedactStyle={setRedactStyle}
              onChangePerspectiveQuad={setPerspectiveQuad}
              onAutoDetectPerspectiveQuad={handleAutoDetectPerspectiveQuad}
              onChangeActiveStamp={setActiveStamp}
              onApplyActiveStamp={handleApplyActiveStamp}
              onOpenStampPicker={() => setSignatureModalOpen(true)}
              onSelectRegion={(id) => {
                setSelectedRegionId(id);
                if (!id) {
                  setEditingRegionId(null);
                  setEditingStyle(null);
                  setEditingAnalysis(null);
                }
              }}
              onStartEditRegion={handleStartEditRegion}
              onUpdateEditingOffset={(x, y) =>
                setEditingStyle((s) => (s ? { ...s, offsetX: x, offsetY: y } : s))
              }
              onQuickDeleteRegion={(r) => handleDeleteRegion(r, 'natural')}
              onManualBoxCreated={handleManualBoxCreated}
              onAddTextBoxCreated={handleAddTextBoxCreated}
              onPickStyleRegion={handlePickStyleRegion}
              onApplyBrushMask={handleApplyBrushMask}
              onApplyClonedDataUrl={handleApplyClonedDataUrl}
              onApplyAnnotation={handleApplyAnnotation}
              onApplyRedaction={handleApplyRedaction}
              onApplyCrop={handleApplyCrop}
              onFitToA4={handleFitToA4}
              onApplyPerspective={handleApplyPerspective}
              onRotate90={handleRotate90}
              onCancelTool={cancelTool}
              selectedLayerId={selectedLayerId}
              onSelectLayer={setSelectedLayerId}
              onUpdateLayer={handleUpdateLayer}
            />

            {/* BOTTOM EDITOR DOCK */}
            <nav className="safe-pb shrink-0 z-20 bg-[var(--surface-chrome)] border-t border-[var(--border-subtle)] px-2 py-2 flex items-center gap-0.5 sm:gap-1 overflow-x-auto">
              <div className="flex items-center shrink-0">
                <button
                  type="button"
                  disabled={ocrLoading || actionBusy}
                  onClick={() => handleAutoFixDocument()}
                  className="flex flex-col sm:flex-row items-center gap-1 sm:gap-1.5 pl-3 pr-1.5 py-1.5 rounded-l-lg text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] text-[11px] sm:text-xs font-medium transition disabled:opacity-45"
                  title={t('autoFix')}
                >
                  <Wand2 className="w-4 h-4" />
                  <span>{t('autoFix')}</span>
                </button>
                <button
                  type="button"
                  disabled={ocrLoading || actionBusy}
                  onClick={() => {
                    setOcrMenuOpen(false);
                    setAutoMenuOpen((v) => !v);
                  }}
                  className="px-1.5 py-2 rounded-r-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition disabled:opacity-45"
                  aria-label="Otomatik düzeltme modu"
                  title="Mod seç: Renkli / Siyah-Beyaz / Gölge Sil / Adaptif"
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="shrink-0 flex items-center rounded-lg border border-transparent hover:border-[var(--border-subtle)] transition">
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={() => {
                    setOcrMenuOpen(false);
                    runOcrForPage(activePage.currentDataUrl, activePage.index);
                  }}
                  className="flex flex-col sm:flex-row items-center gap-1 sm:gap-1.5 pl-3 pr-1.5 py-1.5 rounded-l-lg text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] text-[11px] sm:text-xs font-medium transition disabled:opacity-45"
                  title={t('scanText')}
                >
                  <ScanText className="w-4 h-4" />
                  <span>{t('scanText')}</span>
                </button>
                <button
                  type="button"
                  disabled={ocrLoading}
                  onClick={() => {
                    setAutoMenuOpen(false);
                    setOcrMenuOpen((v) => !v);
                  }}
                  className="px-1.5 py-2 rounded-r-lg text-[var(--ink-secondary)] hover:text-[var(--ink-primary)] hover:bg-[var(--surface-hover)] transition disabled:opacity-45"
                  aria-label={t('ocrMenuLabel')}
                  aria-expanded={ocrMenuOpen}
                  title={t('ocrMenuLabel')}
                >
                  <ChevronDown className="w-3.5 h-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => toggleTool('manual')}
                className={dockBtn(toolMode === 'manual')}
              >
                <SquareDashedMousePointer className="w-4 h-4" />
                <span>{t('manualSelect')}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleTool('add-text')}
                className={dockBtn(toolMode === 'add-text')}
              >
                <Type className="w-4 h-4" />
                <span>{t('addText')}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleTool('brush')}
                className={dockBtn(toolMode === 'brush')}
              >
                <Eraser className="w-4 h-4" />
                <span>{t('brushEraser')}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleTool('clone')}
                className={dockBtn(toolMode === 'clone')}
              >
                <CopyPlus className="w-4 h-4" />
                <span>{t('clone')}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleTool('annotate')}
                className={dockBtn(toolMode === 'annotate')}
              >
                <Highlighter className="w-4 h-4" />
                <span>{t('annotate')}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleTool('redact')}
                className={dockBtn(toolMode === 'redact')}
              >
                <ShieldAlert className="w-4 h-4" />
                <span>{t('redact')}</span>
              </button>

              <button
                type="button"
                onClick={() => setPiiModalOpen(true)}
                className={dockBtn(piiModalOpen)}
                title={t('piiScan')}
              >
                <ScanSearch className="w-4 h-4 text-rose-500" />
                <span>{t('piiScan')}</span>
              </button>

              <button
                type="button"
                onClick={() => setWatermarkModalOpen(true)}
                className={dockBtn(watermarkModalOpen)}
                title={`${t('watermark')} (W)`}
              >
                <Droplets className="w-4 h-4 text-blue-500" />
                <span>{t('watermark')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowFiltersPanel(false);
                  setShowLayersPanel(false);
                  if (editingRegionId) closeEditing();
                  setSignatureModalOpen(true);
                }}
                className={dockBtn(toolMode === 'stamp')}
              >
                <Stamp className="w-4 h-4" />
                <span>{t('stamp')}</span>
              </button>

              <button
                type="button"
                onClick={() => setFormProfilesOpen(true)}
                className={dockBtn(formProfilesOpen)}
              >
                <UserCheck className="w-4 h-4 text-emerald-500" />
                <span>{t('formProfiles')}</span>
              </button>

              <button
                type="button"
                onClick={() => setQrModalOpen(true)}
                className={dockBtn(qrModalOpen)}
              >
                <QrCode className="w-4 h-4" />
                <span>{t('qrTools')}</span>
              </button>

              <button
                type="button"
                onClick={() => toggleTool('crop')}
                className={dockBtn(toolMode === 'crop' || toolMode === 'perspective')}
              >
                <Crop className="w-4 h-4" />
                <span>{t('crop')}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  if (editingRegionId) closeEditing();
                  setSelectedRegionId(null);
                  setShowLayersPanel(false);
                  setToolMode('select');
                  setShowFiltersPanel((v) => !v);
                }}
                className={dockBtn(showFiltersPanel)}
              >
                <SlidersHorizontal className="w-4 h-4" />
                <span>{t('filters')}</span>
              </button>

              <button
                type="button"
                onClick={() => setLocalEnhanceOpen(true)}
                className={dockBtn(localEnhanceOpen)}
              >
                <Sparkles className="w-4 h-4 text-amber-500" />
                <span>{t('localEngine')}</span>
              </button>

              <div className="w-px h-4 bg-[var(--border-subtle)] mx-0.5 hidden sm:block shrink-0" />

              <button
                type="button"
                onClick={() => {
                  setShowFiltersPanel(false);
                  if (editingRegionId) closeEditing();
                  setShowLayersPanel((v) => !v);
                }}
                className={dockBtn(showLayersPanel)}
              >
                <Layers className="w-4 h-4" />
                <span>
                  {t('layers')}
                  {(activePage.layers?.length ?? 0) > 0
                    ? ` (${activePage.layers!.length})`
                    : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSearchModalOpen(true)}
                className={dockBtn(false)}
              >
                <Search className="w-4 h-4" />
                <span>{t('searchCopy')}</span>
              </button>

              <button
                type="button"
                onClick={() => setExcelModalOpen(true)}
                className={dockBtn(excelModalOpen)}
              >
                <FileSpreadsheet className="w-4 h-4 text-emerald-500" />
                <span>{t('toExcel')}</span>
              </button>

              <button
                type="button"
                onClick={() => setWordModalOpen(true)}
                className={dockBtn(wordModalOpen)}
              >
                <FileText className="w-4 h-4 text-blue-500" />
                <span>{t('toWord')}</span>
              </button>

              <button
                type="button"
                onClick={() => setReceiptModalOpen(true)}
                className={dockBtn(receiptModalOpen)}
                title="Birden fazla fişten formüllü masraf Excel raporu üret"
              >
                <Receipt className="w-4 h-4 text-amber-500" />
                <span>{lang === 'en' ? 'Receipts' : 'Fiş Excel'}</span>
              </button>

              <button
                type="button"
                onClick={() => setIdCardWizardOpen(true)}
                className={dockBtn(idCardWizardOpen)}
                title="Kimlik/Ehliyet ön-arka A4 güvenli paylaşım sihirbazı"
              >
                <CreditCard className="w-4 h-4 text-sky-400" />
                <span>{lang === 'en' ? 'ID Card' : 'Kimlik A4'}</span>
              </button>

              <button
                type="button"
                onClick={() => setCompareModalOpen(true)}
                className={dockBtn(compareModalOpen)}
                title="İki belgeyi görsel ve metin farkıyla karşılaştır"
              >
                <FileDiff className="w-4 h-4 text-violet-400" />
                <span>{lang === 'en' ? 'Compare' : 'Karşılaştır'}</span>
              </button>

              <button
                type="button"
                disabled={actionBusy}
                onClick={() => void handleSplitBookSpread()}
                className={dockBtn(false)}
                title="Açık kitap/defter fotoğrafını ortadan 2 ayrı sayfaya böl"
              >
                <BookOpen className="w-4 h-4 text-teal-400" />
                <span>{lang === 'en' ? 'Split Spread' : 'Çift Sayfa Böl'}</span>
              </button>

              <button
                type="button"
                onClick={() => setPagesModalOpen(true)}
                className={dockBtn(false)}
              >
                <Layers className="w-4 h-4" />
                <span>
                  {t('pages')}
                  {doc.pages.length > 1 ? ` (${doc.pages.length})` : ''}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowBoxes((v) => !v)}
                className={dockBtn(!showBoxes)}
              >
                {showBoxes ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                <span>{showBoxes ? t('boxesOn') : t('boxesOff')}</span>
              </button>
            </nav>

            {/* Auto-fix mode menu (rendered outside the scrolling dock so it is never clipped) */}
            {autoMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setAutoMenuOpen(false)}
                />
                <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 w-72 p-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] animate-sheet-in">
                  {(
                    [
                      {
                        id: 'adaptive',
                        label: t('modeAdaptive'),
                        desc: t('modeAdaptiveDesc')
                      },
                      {
                        id: 'color',
                        label: t('modeColor'),
                        desc: t('modeColorDesc')
                      },
                      {
                        id: 'bw',
                        label: t('modeBw'),
                        desc: t('modeBwDesc')
                      },
                      {
                        id: 'soft',
                        label: t('modeSoft'),
                        desc: t('modeSoftDesc')
                      },
                      {
                        id: 'pencil',
                        label: lang === 'en' ? 'Pencil / Handwriting' : 'Kurşun Kalem / El Yazısı',
                        desc:
                          lang === 'en'
                            ? 'Boosts faint graphite & pencil strokes on clean white paper'
                            : 'Silik kurşun kalem notlarını kaybetmeden okunaklı netleştirir'
                      },
                      {
                        id: 'whiteboard',
                        label: lang === 'en' ? 'Whiteboard' : 'Beyaz Tahta',
                        desc:
                          lang === 'en'
                            ? 'Removes glare & makes colored whiteboard markers vivid'
                            : 'Parlamayı temizler ve renkli tahta kalemlerini canlı çıkarır'
                      }
                    ] as Array<{ id: AutoScanMode; label: string; desc: string }>
                  ).map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleAutoFixDocument(m.id)}
                      className={`w-full text-left px-3 py-2 rounded-lg transition ${
                        settings.autoScanMode === m.id
                          ? 'bg-[var(--surface-hover-strong)]'
                          : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <p className="text-xs font-semibold text-[var(--ink-primary)]">
                        {m.label}
                        {settings.autoScanMode === m.id ? ' ✓' : ''}
                      </p>
                      <p className="text-[11px] text-[var(--ink-muted)]">{m.desc}</p>
                    </button>
                  ))}
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    disabled={actionBusy}
                    onClick={() => void handleSplitBookSpread()}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-45"
                  >
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      {lang === 'en' ? 'Split Book Spread (2 Pages)' : 'Kitap / Çift Sayfa Böl (2 Sayfa)'}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {lang === 'en'
                        ? 'Auto-detects center spine gutter and splits into 2 clean pages'
                        : 'Cilt çizgisini bulur, sol ve sağ sayfayı 2 ayrı sayfaya ayırır'}
                    </p>
                  </button>
                </div>
              </>
            )}

            {ocrMenuOpen && (
              <>
                <div
                  className="fixed inset-0 z-30"
                  onClick={() => setOcrMenuOpen(false)}
                />
                <div className="fixed bottom-20 left-1/2 -translate-x-1/2 z-40 w-72 p-1.5 rounded-xl bg-[var(--surface-panel)] border border-[var(--border-strong)] shadow-[var(--shadow-popover)] animate-sheet-in">
                  <button
                    type="button"
                    disabled={ocrLoading}
                    onClick={() => {
                      setOcrMenuOpen(false);
                      runOcrForPage(activePage.currentDataUrl, activePage.index);
                    }}
                    className="w-full text-left px-3 py-2 rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-45"
                  >
                    <p className="text-xs font-semibold text-[var(--ink-primary)]">
                      {t('ocrScanCurrentPage')}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      {t('ocrScanCurrentPageDesc')}
                    </p>
                  </button>
                  <div className="my-1 border-t border-[var(--border-subtle)]" />
                  <button
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={settings.autoOcrOnLoad}
                    onClick={() => {
                      const next = !settings.autoOcrOnLoad;
                      setSettings((prev) => ({ ...prev, autoOcrOnLoad: next }));
                      notify(
                        lang === 'en'
                          ? next
                            ? 'Auto OCR enabled for newly opened documents.'
                            : 'Auto OCR disabled. Use “Scan OCR” when needed.'
                          : next
                          ? 'Otomatik metin tanıma açıldı.'
                          : 'Otomatik metin tanıma kapatıldı. Gerektiğinde “Metin Tara” kullanabilirsiniz.'
                      );
                    }}
                    className={`w-full text-left px-3 py-2 rounded-lg transition ${
                      settings.autoOcrOnLoad
                        ? 'bg-[var(--surface-hover-strong)]'
                        : 'hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    <p className="text-xs font-semibold text-[var(--ink-primary)] flex items-center justify-between gap-2">
                      <span>{t('autoOcrAuto')}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                          settings.autoOcrOnLoad
                            ? 'bg-emerald-500/20 text-emerald-400'
                            : 'bg-[var(--surface-hover-strong)] text-[var(--ink-muted)]'
                        }`}
                      >
                        {settings.autoOcrOnLoad
                          ? lang === 'en'
                            ? 'On'
                            : 'Açık'
                          : lang === 'en'
                          ? 'Off'
                          : 'Kapalı'}
                      </span>
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)] mt-0.5">
                      {t('ocrAutoToggleDesc')}
                    </p>
                  </button>
                </div>
              </>
            )}
          </div>

          {/* RIGHT SIDEBAR (Desktop) / BOTTOM SHEET (Mobile) FOR TEXT EDITING */}
          {editingRegion && editingStyle && (
            <TextEditSheet
              region={editingRegion}
              text={editingText}
              style={editingStyle}
              strength={inpaintStrength}
              isPickingStyle={toolMode === 'pick-style'}
              busy={actionBusy}
              onTextChange={setEditingText}
              onStyleChange={setEditingStyle}
              onStrengthChange={setInpaintStrength}
              onTogglePickStyle={() =>
                setToolMode((m) => (m === 'pick-style' ? 'select' : 'pick-style'))
              }
              onTogglePreserveBackground={(preserve) =>
                updateActivePage((p) => ({
                  ...p,
                  regions: p.regions.map((r) =>
                    r.id === editingRegion.id ? { ...r, preserveBackground: preserve } : r
                  )
                }))
              }
              onApply={handleApplyTextEdit}
              onDelete={() => handleDeleteRegion(editingRegion, inpaintStrength)}
              onClose={closeEditing}
            />
          )}

          {/* FILTERS / EFFECTS PANEL */}
          {showFiltersPanel && !editingRegion && (
            <AdjustmentsPanel
              adjustments={adjustments}
              angleDeg={angleDeg}
              onChange={setAdjustments}
              onChangeAngle={setAngleDeg}
              onFlip={handleFlipPage}
              onApply={handleApplyAdjustments}
              onCancel={() => {
                setAdjustments(DEFAULT_ADJUSTMENTS);
                setAngleDeg(0);
                setShowFiltersPanel(false);
              }}
              busy={actionBusy}
            />
          )}

          {/* EDITABLE OBJECT LAYERS PANEL */}
          {showLayersPanel && !editingRegion && !showFiltersPanel && (
            <LayersPanel
              layers={activePage.layers ?? []}
              selectedLayerId={selectedLayerId}
              uiLanguage={lang}
              busy={actionBusy}
              onSelectLayer={setSelectedLayerId}
              onUpdateLayer={handleUpdateLayer}
              onMoveLayer={handleMoveLayer}
              onDeleteLayer={handleDeleteLayer}
              onFlattenAll={handleFlattenLayers}
              onClose={() => setShowLayersPanel(false)}
            />
          )}
        </div>
      )}

      {/* MODALS & DRAWERS */}
      <CameraModal
        open={cameraOpen}
        scanMode={settings.autoScanMode}
        onClose={() => {
          setCameraOpen(false);
          setCameraAppendMode(false);
        }}
        onCapture={handleCameraCapture}
        onCaptureMultiPage={handleCameraCaptureMulti}
        onFallbackFilePick={() => nativeCameraInputRef.current?.click()}
      />

      <SaveExportModal
        open={saveModalOpen}
        document={doc}
        storageFolderName={settings.storageFolderName}
        uiLanguage={lang}
        busy={actionBusy}
        onClose={() => setSaveModalOpen(false)}
        onChooseFolder={handleChooseFolder}
        onSave={handleSaveExport}
        onShare={handleShareExport}
        onCopyImageToClipboard={handleCopyImageToClipboard}
        onPrint={handlePrintDocument}
      />

      <ArchiveDrawer
        open={archiveOpen}
        items={archiveItems}
        onClose={() => setArchiveOpen(false)}
        onOpenItem={handleOpenArchivedItem}
        onRenameItem={async (id, newName) => {
          await renameArchivedItem(id, newName);
          setArchiveItems((prev) =>
            prev.map((x) => (x.id === id ? { ...x, name: newName } : x))
          );
          notify('Belge yeniden adlandırıldı.');
        }}
        onUpdateMeta={async (id, meta) => {
          await updateArchivedItemMeta(id, meta);
          const refreshed = await listArchivedItems();
          setArchiveItems(refreshed);
          notify('Arşiv klasör ve etiketleri güncellendi.');
        }}
        onDeleteItem={async (id) => {
          await deleteArchivedItem(id);
          setArchiveItems((prev) => prev.filter((x) => x.id !== id));
          notify('Kayıt arşivden silindi.');
        }}
        onClearAll={async () => {
          await clearAllArchivedItems();
          setArchiveItems([]);
          notify('Tüm arşiv temizlendi.');
        }}
      />

      <IdCardWizardModal
        open={idCardWizardOpen}
        onClose={() => setIdCardWizardOpen(false)}
        onOpenInEditor={(url, fileName) => {
          void openImageDataUrl(url, fileName, 'image/png');
        }}
      />

      <ReceiptExpenseModal
        open={receiptModalOpen}
        activePages={doc?.pages ?? []}
        ocrLanguage={settings.ocrLanguage}
        onClose={() => setReceiptModalOpen(false)}
      />

      <DocCompareModal
        open={compareModalOpen}
        activeDoc={doc}
        archiveItems={archiveItems}
        ocrLanguage={settings.ocrLanguage}
        onClose={() => setCompareModalOpen(false)}
      />

      <SettingsModal
        open={settingsOpen}
        settings={settings}
        canInstallPwa={Boolean(installPrompt)}
        onInstallPwa={handleInstallPwa}
        onChange={setSettings}
        onChooseFolder={handleChooseFolder}
        onClearFolder={handleClearFolder}
        onClose={() => setSettingsOpen(false)}
      />

      <SignatureStampModal
        open={signatureModalOpen}
        savedSignatures={signatures}
        onClose={() => setSignatureModalOpen(false)}
        onPlaceStamp={handlePlaceStamp}
        onDeleteSaved={async (id) => {
          await deleteSignatureItem(id);
          setSignatures((prev) => prev.filter((s) => s.id !== id));
        }}
      />

      <PdfPagesModal
        open={pagesModalOpen}
        pages={doc?.pages ?? []}
        activePageIndex={doc?.activePageIndex ?? 0}
        uiLanguage={lang}
        busy={actionBusy}
        onClose={() => setPagesModalOpen(false)}
        onSelectPage={handleSwitchPdfPage}
        onMovePage={handleMovePage}
        onDeletePage={handleDeletePage}
        onAppendFiles={handleAppendFiles}
        onAppendFromCamera={() => {
          setCameraAppendMode(true);
          setCameraOpen(true);
        }}
        onCombineToA4={handleCombineToA4}
        onAutoFixAllPages={handleAutoFixAllPages}
        onExportSplitPdf={handleExportSplitPdf}
      />

      <TextSearchModal
        open={searchModalOpen}
        pages={doc?.pages ?? []}
        activePageIndex={doc?.activePageIndex ?? 0}
        docName={doc?.name ?? 'belge'}
        uiLanguage={lang}
        busy={actionBusy || ocrLoading}
        onClose={() => setSearchModalOpen(false)}
        onJumpToRegion={handleJumpToRegion}
        onReplaceAll={handleReplaceAll}
        onScanAllPagesOcr={handleScanAllPagesOcr}
        onOpenExcelStudio={() => setExcelModalOpen(true)}
        onOpenWordStudio={() => setWordModalOpen(true)}
      />

      <ExcelConvertModal
        open={excelModalOpen}
        pages={doc?.pages ?? []}
        activePageIndex={doc?.activePageIndex ?? 0}
        docName={doc?.name ?? 'belge'}
        uiLanguage={lang}
        busy={actionBusy || ocrLoading}
        onClose={() => setExcelModalOpen(false)}
        onScanAllPagesOcr={handleScanAllPagesOcr}
        onAppendFiles={handleAppendFiles}
        onNotify={notify}
      />

      <WordConvertModal
        open={wordModalOpen}
        pages={doc?.pages ?? []}
        activePageIndex={doc?.activePageIndex ?? 0}
        docName={doc?.name ?? 'belge'}
        uiLanguage={lang}
        busy={actionBusy || ocrLoading}
        onClose={() => setWordModalOpen(false)}
        onScanAllPagesOcr={handleScanAllPagesOcr}
        onAppendFiles={handleAppendFiles}
        onNotify={notify}
      />

      <WatermarkModal
        open={watermarkModalOpen}
        pageCount={doc?.pages.length ?? 1}
        uiLanguage={lang}
        busy={actionBusy}
        onClose={() => setWatermarkModalOpen(false)}
        onApply={handleApplyWatermark}
      />

      <PiiRedactModal
        open={piiModalOpen}
        pages={doc?.pages ?? []}
        uiLanguage={lang}
        redactStyle={redactStyle}
        busy={actionBusy || ocrLoading}
        onClose={() => setPiiModalOpen(false)}
        onChangeRedactStyle={setRedactStyle}
        onScanAllPagesOcr={handleScanAllPagesOcr}
        onRedactSelected={handleRedactPiiMatches}
      />

      <PdfPasswordModal
        open={Boolean(pdfPasswordPrompt)}
        fileName={pdfPasswordPrompt?.file.name ?? ''}
        incorrect={Boolean(pdfPasswordPrompt?.incorrect)}
        uiLanguage={lang}
        busy={ocrLoading}
        onSubmit={(pwd) => {
          if (pdfPasswordPrompt) {
            handleFileSelected(pdfPasswordPrompt.file, pwd);
          }
        }}
        onClose={() => setPdfPasswordPrompt(null)}
      />

      <BatchModal
        open={batchModalOpen}
        uiLanguage={lang}
        onClose={() => setBatchModalOpen(false)}
        onOpenProcessedInEditor={handleOpenBatchInEditor}
      />

      <QrModal
        open={qrModalOpen}
        pageDataUrl={activePage?.currentDataUrl ?? null}
        uiLanguage={lang}
        onClose={() => setQrModalOpen(false)}
        onRedactCodeBox={handleApplyRedaction}
        onInsertQrLayer={handleInsertQrLayer}
      />

      <FormProfilesModal
        open={formProfilesOpen}
        uiLanguage={lang}
        onClose={() => setFormProfilesOpen(false)}
        onInsertTextLayer={handleInsertFormTextLayer}
      />

      <LocalEnhanceModal
        open={localEnhanceOpen}
        uiLanguage={lang}
        busy={actionBusy}
        onClose={() => setLocalEnhanceOpen(false)}
        onRunSuperResolve={handleRunSuperResolve}
        onRunDenoise={handleRunDenoise}
        onRunAdaptiveShadow={handleRunAdaptiveShadow}
      />

      <ShortcutsModal
        open={shortcutsOpen}
        uiLanguage={lang}
        onClose={() => setShortcutsOpen(false)}
      />

      {/* TOAST NOTIFICATION */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-20 lg:bottom-16 left-1/2 -translate-x-1/2 z-50 max-w-[92vw] sm:max-w-md px-4 py-2.5 rounded-xl text-xs sm:text-[13px] font-medium shadow-[var(--shadow-popover)] border animate-sheet-in ${
            toast.tone === 'error'
              ? 'bg-red-950 border-red-500/40 text-red-100'
              : 'bg-[var(--surface-panel)] border-[var(--border-strong)] text-[var(--ink-primary)]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  );
}
