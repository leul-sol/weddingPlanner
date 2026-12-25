'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

type CameraState =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'running' }
  | { kind: 'error'; message: string };

/** The parts of qr/dom.js used here, loaded only in the browser on demand. */
interface Camera {
  readFrame(canvas: unknown): Promise<string | unknown[] | undefined>;
  stop(): void;
}

/**
 * Camera QR scanner. Decoding runs on the device (qr/dom.js); nothing but the
 * decoded text leaves it. While `paused` (a result is on screen) frames are
 * ignored, and the same code is not reported twice within a few seconds.
 * Also accepts input from handheld scanners, which type the code and Enter.
 */
export function Scanner({ onCode, paused }: { onCode: (code: string) => void; paused: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<CameraState>({ kind: 'idle' });
  const [typed, setTyped] = useState('');
  const pausedRef = useRef(paused);
  const onCodeRef = useRef(onCode);
  const stopRef = useRef<() => void>(() => {});
  const last = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  pausedRef.current = paused;
  onCodeRef.current = onCode;

  const report = useCallback((code: string) => {
    const now = Date.now();
    if (code === last.current.code && now - last.current.at < 3000) return;
    last.current = { code, at: now };
    onCodeRef.current(code);
  }, []);

  const stop = useCallback(() => {
    stopRef.current();
    stopRef.current = () => {};
    setState({ kind: 'idle' });
  }, []);

  const start = useCallback(async () => {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      setState({
        kind: 'error',
        message:
          'The camera only works when WedLink is opened over HTTPS (or on localhost). Use manual search or a handheld scanner.',
      });
      return;
    }
    setState({ kind: 'starting' });
    try {
      const { QRCanvas, frameLoop, rearCamera } = await import('qr/dom.js');
      const camera = (await rearCamera(video.current!)) as unknown as Camera;
      const canvas = new QRCanvas();
      let reading = false;
      const cancel = frameLoop(() => {
        if (reading || pausedRef.current) return;
        reading = true;
        camera
          .readFrame(canvas)
          .then((res) => {
            if (typeof res === 'string' && res) report(res);
          })
          .catch(() => {
            /* a bad frame; try the next one */
          })
          .finally(() => {
            reading = false;
          });
      }, video.current!);
      stopRef.current = () => {
        cancel();
        camera.stop();
      };
      setState({ kind: 'running' });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      setState({
        kind: 'error',
        message:
          name === 'NotAllowedError'
            ? 'Camera access was refused. Allow the camera for this site in the browser settings, then try again.'
            : name === 'NotFoundError' || name === 'OverconstrainedError'
              ? 'No camera was found on this device.'
              : name === 'NotReadableError'
                ? 'The camera is in use by another app.'
                : 'The camera could not be started.',
      });
    }
  }, [report]);

  useEffect(() => () => stopRef.current(), []);

  return (
    <div>
      <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-xl bg-ink">
        <video
          ref={video}
          className={`h-full w-full object-cover ${state.kind === 'running' ? '' : 'hidden'}`}
          muted
          playsInline
        />
        {state.kind === 'running' && (
          <div
            className={`pointer-events-none absolute inset-8 rounded-lg border-4 ${
              paused ? 'border-white/30' : 'border-gold'
            }`}
            aria-hidden
          />
        )}
        {state.kind !== 'running' && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6 text-center text-ivory">
            {state.kind === 'error' && <p className="text-sm">{state.message}</p>}
            {state.kind === 'starting' ? (
              <p className="text-sm">Starting camera…</p>
            ) : (
              <button className="btn-gold" onClick={() => void start()}>
                {state.kind === 'error' ? 'Try again' : 'Start camera'}
              </button>
            )}
          </div>
        )}
      </div>
      {state.kind === 'running' && (
        <div className="mt-2 flex items-center justify-between text-sm text-ink/60">
          <span>{paused ? 'Paused while a result is shown' : 'Point the camera at the QR code'}</span>
          <button className="text-gold-dark hover:underline" onClick={stop}>
            Stop camera
          </button>
        </div>
      )}

      <form
        className="mx-auto mt-4 flex max-w-sm gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (typed.trim()) report(typed.trim());
          setTyped('');
        }}
      >
        <input
          className="input"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="Handheld scanner or pasted link"
          aria-label="Invitation code or link"
          autoComplete="off"
          disabled={paused}
        />
        <button className="btn-outline shrink-0" disabled={paused || !typed.trim()}>
          Check
        </button>
      </form>
    </div>
  );
}
