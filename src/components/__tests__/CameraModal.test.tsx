// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CameraModal } from '../CameraModal';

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
  let origMediaDevices: MediaDevices | undefined;
  let origImageCapture: unknown;
  let origPlay: typeof HTMLMediaElement.prototype.play;

  beforeEach(() => {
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
    origImageCapture = (window as unknown as { ImageCapture?: unknown }).ImageCapture;
    (window as unknown as { ImageCapture: unknown }).ImageCapture = class {
      async getPhotoCapabilities() {
        return {
          imageWidth: { min: 640, max: 4000, step: 16 },
          imageHeight: { min: 480, max: 3000, step: 16 },
          fillLightMode: ['off', 'auto', 'flash']
        };
      }
      takePhoto(settings?: Record<string, unknown>) {
        return takePhotoMock(settings);
      }
    };

    origPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: origMediaDevices
    });
    (window as unknown as { ImageCapture?: unknown }).ImageCapture = origImageCapture;
    HTMLMediaElement.prototype.play = origPlay;
  });

  it('enables continuous torch via "Açık Kal" and automatically turns it off right after capturing', async () => {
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

    expect(takePhotoMock).toHaveBeenCalledWith({ imageWidth: 4000, imageHeight: 2992 });
    expect(onCapture).toHaveBeenCalledTimes(1);
    expect(events).toEqual(['torch:on', 'takePhoto', 'torch:off', 'onCapture']);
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
  });
});
