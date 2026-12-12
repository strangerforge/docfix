// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraModal } from '../CameraModal';
import { autoEnhanceDocumentDataUrl } from '../../engine/autoScan';
import { shareBlobNative } from '../../storage/archiveDb';

vi.mock('../../engine/autoScan', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../engine/autoScan')>();
  return {
    ...actual,
    autoEnhanceDocumentDataUrl: vi.fn(async (raw: string) => ({
      dataUrl: raw,
      width: 100,
      height: 100,
      cropped: false
    }))
  };
});

describe('CameraModal flash & continuous torch lifecycle', () => {
  let container: HTMLDivElement;
  let root: Root;
  let applyConstraintsMock: ReturnType<typeof vi.fn>;
  let stopMock: ReturnType<typeof vi.fn>;
  let takePhotoMock: ReturnType<typeof vi.fn<(settings?: Record<string, unknown>) => Promise<Blob>>>;
  let grabFrameMock: ReturnType<typeof vi.fn<() => Promise<ImageBitmap>>>;
  let closeFrameMock: ReturnType<typeof vi.fn>;
  let origMediaDevices: MediaDevices | undefined;
  let origImageCapture: unknown;
  let origPlay: typeof HTMLMediaElement.prototype.play;
  let origGetContext: typeof HTMLCanvasElement.prototype.getContext;
  let origToDataURL: typeof HTMLCanvasElement.prototype.toDataURL;

  beforeEach(() => {
    localStorage.clear();
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    const events: string[] = [];
    (globalThis as unknown as { __camEvents: string[] }).__camEvents = events;

    applyConstraintsMock = vi.fn(async (constraints: { advanced?: Array<Record<string, unknown>> }) => {
      const adv = constraints?.advanced?.[0];
      if (adv && 'torch' in adv) {
        events.push(adv.torch ? 'torch:on' : 'torch:off');
      }
    });
    stopMock = vi.fn(() => {
      events.push('track:stop');
    });
    const fakeTrack = {
      kind: 'video',
      applyConstraints: applyConstraintsMock,
      getCapabilities: () => ({ width: { max: 4000 }, height: { max: 3000 } }),
      getSettings: () => ({ width: 1920, height: 1080 }),
      stop: stopMock
    } as unknown as MediaStreamTrack;
    const fakeStream = {
      getTracks: () => [fakeTrack],
      getVideoTracks: () => [fakeTrack]
    } as unknown as MediaStream;

    origMediaDevices = navigator.mediaDevices;
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => fakeStream)
      }
    });

    takePhotoMock = vi.fn(async () => {
      events.push('takePhoto');
      return new Blob(['fake-png'], { type: 'image/png' });
    });
    closeFrameMock = vi.fn();
    grabFrameMock = vi.fn(async () => {
      events.push('grabFrame');
      return {
        width: 1920,
        height: 1440,
        close: closeFrameMock
      } as unknown as ImageBitmap;
    });
    origImageCapture = (window as unknown as { ImageCapture?: unknown }).ImageCapture;
    (window as unknown as { ImageCapture: unknown }).ImageCapture = class {
      async getPhotoCapabilities() {
        return {
          imageWidth: { min: 640, max: 4000, step: 16 },
          imageHeight: { min: 480, max: 3000, step: 16 },
          fillLightMode: ['off', 'auto', 'flash']
        };
      }
      grabFrame() {
        return grabFrameMock();
      }
      takePhoto(settings?: Record<string, unknown>) {
        return takePhotoMock(settings);
      }
    };

    origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
    origGetContext = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = vi.fn(
      () => ({ drawImage: vi.fn() }) as unknown as CanvasRenderingContext2D
    ) as unknown as typeof HTMLCanvasElement.prototype.getContext;
    origToDataURL = HTMLCanvasElement.prototype.toDataURL;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(() => 'data:image/png;base64,ZmFrZQ==');
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    localStorage.clear();
    container.remove();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: origMediaDevices
    });
    (window as unknown as { ImageCapture?: unknown }).ImageCapture = origImageCapture;
    HTMLMediaElement.prototype.play = origPlay;
    HTMLCanvasElement.prototype.getContext = origGetContext;
    HTMLCanvasElement.prototype.toDataURL = origToDataURL;
  });

  it('lifts the live stream to the max sensor resolution and keeps it on every torch/focus constraint update', async () => {
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });
    const flashBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!;
    await act(async () => {
      flashBtn.click();
    });
    const torchOption = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    ).find((el) => el.textContent?.trim() === 'Açık Kal')!;
    await act(async () => {
      torchOption.click();
    });
    expect(applyConstraintsMock.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const [c] of applyConstraintsMock.mock.calls) {
      expect(c).toMatchObject({ width: { ideal: 4000 }, height: { ideal: 3000 } });
    }
  });

  it('captures a steady frame via grabFrame() without invoking takePhoto() strobe in "Açık Kal" mode, then turns torch off', async () => {
    const events = (globalThis as unknown as { __camEvents: string[] }).__camEvents;
    const onCapture = vi.fn(() => {
      events.push('onCapture');
    });

    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={onCapture}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });

    const flashBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!;
    expect(flashBtn).not.toBeNull();
    expect(flashBtn.disabled).toBe(false);

    await act(async () => {
      flashBtn.click();
    });

    const labels = Array.from(container.querySelectorAll('[role="menuitemradio"]')).map((el) =>
      el.textContent?.trim()
    );
    expect(labels).toEqual(['Açık', 'Kapalı', 'Otomatik', 'Açık Kal']);

    const torchOption = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    ).find((el) => el.textContent?.trim() === 'Açık Kal')!;

    await act(async () => {
      torchOption.click();
    });
    expect(container.textContent).toContain('Flaş sürekli açık — çekim sonrası kapanır');

    const snapBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Fotoğraf Çek"]')!;
    await act(async () => {
      snapBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(grabFrameMock).toHaveBeenCalledTimes(1);
    expect(closeFrameMock).toHaveBeenCalledTimes(1);
    expect(takePhotoMock).not.toHaveBeenCalled();
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['torch:on', 'grabFrame', 'torch:off', 'onCapture']);
  });

  it('preserves fillLightMode: "off" on normal non-torch takePhoto captures and retries', async () => {
    takePhotoMock
      .mockRejectedValueOnce(new Error('Unsupported dimensions'))
      .mockResolvedValueOnce(new Blob(['fake-png'], { type: 'image/png' }));
    const onCapture = vi.fn();

    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={onCapture}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });

    const snapBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Fotoğraf Çek"]')!;
    await act(async () => {
      snapBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    expect(takePhotoMock).toHaveBeenNthCalledWith(1, {
      imageWidth: 4000,
      imageHeight: 2992,
      fillLightMode: 'off'
    });
    expect(takePhotoMock).toHaveBeenNthCalledWith(2, { fillLightMode: 'off' });
    expect(onCapture).toHaveBeenCalledTimes(1);
  });

  it('shows a graceful notice when continuous torch is unsupported and resets to off', async () => {
    applyConstraintsMock.mockImplementation(
      async (constraints: { advanced?: Array<Record<string, unknown>> }) => {
        if (constraints?.advanced?.[0]?.torch === true) {
          throw new Error('Torch unsupported');
        }
      }
    );

    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!.click();
    });
    const torchOption = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    ).find((el) => el.textContent?.trim() === 'Açık Kal')!;
    await act(async () => {
      torchOption.click();
    });

    const status = container.querySelector('[role="status"]');
    expect(status?.textContent).toContain('desteklemiyor');
    expect(container.textContent).not.toContain('Flaş sürekli açık');
  });

  it('automatically turns off active torch when the page becomes hidden', async () => {
    const events = (globalThis as unknown as { __camEvents: string[] }).__camEvents;
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!.click();
    });
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
        .find((el) => el.textContent?.trim() === 'Açık Kal')!
        .click();
    });

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });

    expect(events).toEqual(['torch:on', 'torch:off']);

    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(events).toEqual(['torch:on', 'torch:off', 'torch:on']);
  });

  it('persists the last selected flash mode ("Açık Kal") across close and full remount, while turning LED off on close', async () => {
    const events = (globalThis as unknown as { __camEvents: string[] }).__camEvents;
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!.click();
    });
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
        .find((el) => el.textContent?.trim() === 'Açık Kal')!
        .click();
    });
    expect(events).toEqual(['torch:on']);

    // Simulate closing the PWA completely (unmount) and reopening it later (fresh root)
    await act(async () => {
      root.unmount();
    });
    expect(events).toContain('torch:off');

    events.length = 0;
    root = createRoot(container);
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });
    expect(events).toEqual(['torch:on']);
    expect(container.textContent).toContain('Flaş sürekli açık');
  });

  it('persists non-torch flash mode ("Açık") across reopen and stops restoring once changed to "Kapalı"', async () => {
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!.click();
    });
    await act(async () => {
      Array.from(container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]'))
        .find((el) => el.textContent?.trim() === 'Açık')!
        .click();
    });
    await act(async () => {
      root.unmount();
    });

    root = createRoot(container);
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          onClose={vi.fn()}
          onCapture={vi.fn()}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Flaş modu"]')!.click();
    });
    const onRadio = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    ).find((el) => el.textContent?.trim() === 'Açık')!;
    expect(onRadio.getAttribute('aria-checked')).toBe('true');

    // Reset back to "Kapalı"
    const offRadio = Array.from(
      container.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')
    ).find((el) => el.textContent?.trim() === 'Kapalı')!;
    await act(async () => {
      offRadio.click();
    });
    expect(localStorage.getItem('docfix-camera-flash-mode-v1')).toBe('off');
  });

  it('shares only the file payload via Web Share API without any title or DocFix caption text', async () => {
    const shareMock = vi.fn(async () => undefined);
    const canShareMock = vi.fn(() => true);
    const origShare = navigator.share;
    const origCanShare = navigator.canShare;
    Object.defineProperty(navigator, 'share', { configurable: true, value: shareMock });
    Object.defineProperty(navigator, 'canShare', { configurable: true, value: canShareMock });
    try {
      const blob = new Blob(['img'], { type: 'image/png' });
      const res = await shareBlobNative(blob, 'belge.png', 'belge.png');
      expect(res).toBe('shared');
      expect(shareMock).toHaveBeenCalledTimes(1);
      const payload = (shareMock.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0];
      expect(Object.keys(payload)).toEqual(['files']);
      expect(payload.title).toBeUndefined();
      expect(payload.text).toBeUndefined();
    } finally {
      Object.defineProperty(navigator, 'share', { configurable: true, value: origShare });
      Object.defineProperty(navigator, 'canShare', { configurable: true, value: origCanShare });
    }
  });

  it('forwards the active scanMode prop (e.g. "bw") to autoEnhanceDocumentDataUrl on capture', async () => {
    const enhanceMock = vi.mocked(autoEnhanceDocumentDataUrl);
    enhanceMock.mockClear();
    const onCapture = vi.fn();
    await act(async () => {
      root.render(
        <CameraModal
          open={true}
          scanMode="bw"
          onClose={vi.fn()}
          onCapture={onCapture}
          onCaptureMultiPage={vi.fn()}
          onFallbackFilePick={vi.fn()}
        />
      );
    });
    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="Fotoğraf Çek"]')!.click();
      await new Promise((r) => setTimeout(r, 30));
    });
    expect(enhanceMock).toHaveBeenCalledTimes(1);
    expect(enhanceMock.mock.calls[0][1]).toEqual({ mode: 'bw' });
    expect(onCapture).toHaveBeenCalledTimes(1);
  });
});
