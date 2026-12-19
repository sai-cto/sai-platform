'use client';

/** "Scan with the camera": reads a shipping label's barcode on any phone. The reader is only downloaded when it is first used; no picture leaves the phone. */
import { useEffect, useRef, useState } from 'react';
import { ScanLine } from 'lucide-react';
import { Button } from '@/ui/button';

export function CameraScan({ onCode, disabled }: { onCode: (code: string) => void; disabled: boolean }) {
  const [open, setOpen] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const found = useRef(onCode);
  useEffect(() => {
    found.current = onCode;
  });

  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let stop = () => {};
    const start = async () => {
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser');
        if (stopped || !video.current) return;
        const controls = await new BrowserMultiFormatReader().decodeFromConstraints({ video: { facingMode: 'environment', width: { ideal: 1920 } } }, video.current, (result) => {
          const code = result?.getText().trim();
          if (!code || stopped) return;
          stopped = true;
          controls.stop();
          navigator.vibrate?.(60);
          setOpen(false);
          found.current(code);
        });
        stop = () => controls.stop();
        if (stopped) controls.stop();
      } catch {
        if (stopped) return;
        setOpen(false);
        setProblem('The camera could not be opened. Allow it in the browser’s settings, or type the number.');
      }
    };
    void start();
    return () => {
      stopped = true;
      stop();
    };
  }, [open]);

  return (
    <>
      <Button type="button" variant="secondary" disabled={disabled} className="h-14 flex-1 text-base" onClick={() => { setProblem(null); setOpen(!open); }}>
        <ScanLine aria-hidden className="size-5" />
        {open ? 'Stop the camera' : 'Scan with the camera'}
      </Button>
      {problem ? <p role="alert" className="w-full text-sm text-red-700">{problem}</p> : null}
      {open ? (
        <div className="relative w-full overflow-hidden rounded-lg bg-black">
          <video ref={video} muted playsInline className="max-h-72 w-full object-cover" aria-label="Camera. Hold the barcode inside the frame." />
          <div aria-hidden className="pointer-events-none absolute inset-x-8 top-1/2 h-20 -translate-y-1/2 rounded border-2 border-white/80" />
        </div>
      ) : null}
    </>
  );
}
