'use client';

import { AppWindow, Bug, Camera, Droplets, HelpCircle, Microwave, Thermometer, Wifi, X, Zap, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createRequestAction } from '../actions';
import { PortalForm } from './forms';
import { Choice, Choices, Field, inputClass } from './kit';

const ICONS: Record<string, LucideIcon> = { plumbing: Droplets, electrical: Zap, heat: Thermometer, appliance: Microwave, lock: AppWindow, pest: Bug, internet: Wifi, other: HelpCircle };
const MAX_PHOTOS = 5;
const LONGEST_SIDE = 1600;
/** All photos of one request together; the server takes a little more. */
const MAX_TOTAL_BYTES = 10 * 1024 * 1024;

/** A phone photo is often 5 MB or more: drawn again at a sensible size first. It also drops the location in it. */
async function smaller(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  try {
    const image = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, LONGEST_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.82));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, '') + '.jpg', { type: 'image/jpeg' }) : file;
  } catch {
    return file; // the browser cannot draw it: the server decides
  }
}

type Picked = { id: number; file: File; url: string | null };

export function RequestForm({ leases, categories, roommates }: { leases: { id: string; name: string }[]; categories: { key: string; label: string }[]; roommates: boolean }) {
  const [photos, setPhotos] = useState<Picked[]>([]);
  const [problem, setProblem] = useState('');
  const next = useRef(0);
  const urls = useRef<string[]>([]);
  useEffect(() => () => urls.current.forEach((u) => URL.revokeObjectURL(u)), []);

  function add(list: FileList | null) {
    const room = MAX_PHOTOS - photos.length;
    const files = [...(list ?? [])];
    setProblem(files.length > room ? `You can add up to ${MAX_PHOTOS}.` : '');
    const picked = files.slice(0, room).map((file): Picked => {
      const url = file.type.startsWith('image/') ? URL.createObjectURL(file) : null;
      if (url) urls.current.push(url);
      return { id: next.current++, file, url };
    });
    setPhotos((now) => [...now, ...picked]);
  }

  async function prepare(form: FormData): Promise<FormData | string> {
    const small = await Promise.all(photos.map((p) => smaller(p.file)));
    form.delete('photos');
    if (small.reduce((sum, file) => sum + file.size, 0) > MAX_TOTAL_BYTES) return 'Your photos and files are too large together. Remove one and try again.';
    for (const file of small) form.append('photos', file);
    return form;
  }

  return (
    <PortalForm action={createRequestAction} submit="Send request" keep prepare={prepare} className="max-w-2xl space-y-10">
      {leases.length > 1 ? (
        <Choices legend="Where?">
          <div className="space-y-2.5">{leases.map((l, i) => <Choice key={l.id} name="leaseId" value={l.id} defaultChecked={i === 0} title={l.name} />)}</div>
        </Choices>
      ) : (
        <input type="hidden" name="leaseId" value={leases[0].id} />
      )}
      <Choices legend="What’s it about?">
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
          {categories.map(({ key, label }) => {
            const Icon = ICONS[key] ?? HelpCircle;
            return (
              <label key={key} className="flex min-h-24! cursor-pointer flex-col items-start! justify-between rounded-[10px] border border-r-line-2 p-3.5 text-[15px] leading-tight font-medium transition-colors duration-150 hover:border-r-ink-3 has-checked:border-r-ink has-checked:bg-r-ink has-checked:text-r-paper has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-r-ink">
                <input type="radio" name="category" value={key} className="sr-only" required />
                <Icon className="size-[22px]" strokeWidth={1.5} aria-hidden="true" />
                {label}
              </label>
            );
          })}
        </div>
      </Choices>
      <Field label="What’s wrong?" htmlFor="description" hint="Say where it is and when it started.">
        <textarea id="description" name="description" required minLength={10} maxLength={4000} rows={5} placeholder="The bathroom sink drains slowly, since about Monday." className={`${inputClass} h-auto py-3 leading-relaxed`} />
      </Field>
      <div>
        <p className="mb-2 text-[15px] font-medium">Photos <span className="font-normal text-r-ink-2">(optional)</span></p>
        <div className="flex flex-wrap gap-2.5">
          {photos.map((p) => (
            <div key={p.id} className="relative size-24 overflow-hidden rounded-[10px] border border-r-line bg-r-wash">
              {/* eslint-disable-next-line @next/next/no-img-element -- a preview of a file on this device */}
              {p.url ? <img src={p.url} alt={p.file.name} className="size-full object-cover" /> : <span className="flex size-full items-center justify-center p-2 text-center text-xs break-all text-r-ink-2">{p.file.name}</span>}
              <button type="button" aria-label={`Remove ${p.file.name}`} onClick={() => setPhotos((now) => now.filter((x) => x.id !== p.id))} className="absolute top-1 right-1 flex size-7 cursor-pointer items-center justify-center rounded-full bg-[rgb(28_26_25/0.75)] text-on-accent focus-visible:outline-2 focus-visible:outline-white">
                <X className="size-4" strokeWidth={2} aria-hidden="true" />
              </button>
            </div>
          ))}
          {photos.length < MAX_PHOTOS ? (
            <label className="flex size-24 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-[10px] border border-dashed border-r-line-2 text-sm text-r-ink-2 transition-colors duration-150 hover:border-r-ink hover:text-r-ink has-focus-visible:outline-2 has-focus-visible:outline-r-ink">
              <Camera className="size-6" strokeWidth={1.5} aria-hidden="true" />
              Add
              <input type="file" multiple accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" aria-label="Add photos or a PDF" onChange={(e) => { add(e.target.files); e.target.value = ''; }} className="sr-only" />
            </label>
          ) : null}
        </div>
        {problem ? <p role="alert" className="mt-2 text-sm text-r-red-ink">{problem}</p> : null}
      </div>
      <Choices legend="How urgent is it?">
        <div className="space-y-2.5">
          <Choice name="urgency" value="urgent" title="Urgent" sub="It can get worse, or I can’t use something essential" />
          <Choice name="urgency" value="normal" defaultChecked title="Normal" sub="It needs fixing in the next few days" />
          <Choice name="urgency" value="low" title="Whenever you’re nearby" sub="Small thing, no rush" />
        </div>
      </Choices>
      <Choices legend="May we come in if you’re out?">
        <div className="grid gap-2.5 sm:grid-cols-2">
          <Choice name="entry" value="anytime" required title="Yes, come in" sub="Usually the quickest" />
          <Choice name="entry" value="call_first" required title="Contact me first" sub="We’ll agree on a time" />
        </div>
      </Choices>
      <Field label="Anything we should know before coming in? (optional)" htmlFor="entryNotes">
        <input id="entryNotes" name="entryNotes" maxLength={500} placeholder="There’s a cat. Please keep the door closed." className={inputClass} />
      </Field>
      {roommates ? <Choice type="checkbox" name="shared" title="Let my roommates see this request" sub="Otherwise only you and the office can" /> : null}
    </PortalForm>
  );
}
