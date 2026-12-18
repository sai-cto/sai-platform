'use client';

/**
 * Taking a photo on the spot. A phone opens its camera; the picture is made smaller in the browser
 * before it is sent, so it goes through on dorm wifi. If the browser cannot do that, the original
 * is sent as it is.
 */
import { useEffect, useId, useState, type ChangeEvent } from 'react';
import { Camera } from 'lucide-react';

const LONGEST_SIDE = 1600;
const QUALITY = 0.8;

async function smaller(file: File): Promise<File> {
  const picture = await createImageBitmap(file);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d')?.drawImage(picture, 0, 0, canvas.width, canvas.height);
  picture.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', QUALITY));
  return blob && blob.size < file.size ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
}

export function PhotoField({ name = 'photo', label }: { name?: string; label: string }) {
  const id = useId();
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const choose = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return setPreview(null);
    setPreview(URL.createObjectURL(file));
    try {
      const photo = await smaller(file);
      const replaced = new DataTransfer();
      replaced.items.add(photo);
      input.files = replaced.files;
    } catch {
      // An older browser: the original photo goes instead, and the server checks its size.
    }
  };

  return (
    <div>
      <label htmlFor={id} className="flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-md border-2 border-dashed border-zinc-300 bg-zinc-50 px-3 py-2 text-base font-medium text-zinc-900 focus-within:border-zinc-900 hover:border-zinc-500 sm:text-sm">
        {/* eslint-disable-next-line @next/next/no-img-element -- a local preview, never downloaded */}
        {preview ? <img src={preview} alt="The photo to save" className="max-h-40 rounded" /> : <Camera aria-hidden className="size-5" />}
        {preview ? 'Take it again' : label}
      </label>
      <input id={id} type="file" name={name} accept="image/jpeg,image/png,image/webp" capture="environment" onChange={choose} className="sr-only" />
    </div>
  );
}
