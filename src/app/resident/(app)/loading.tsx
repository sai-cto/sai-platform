export default function Loading() {
  return (
    <div role="status" aria-label="Loading" className="space-y-10">
      <div className="r-skeleton h-10 w-56" />
      <div className="space-y-4">
        <div className="r-skeleton h-5 w-full max-w-md" />
        <div className="r-skeleton h-16 w-full max-w-sm" />
      </div>
      <div className="space-y-3">
        {[0, 1, 2].map((i) => <div key={i} className="r-skeleton h-14 w-full" />)}
      </div>
    </div>
  );
}
