export function Spinner({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const dims =
    size === 'sm' ? 'h-4 w-4 border-2' : size === 'lg' ? 'h-8 w-8 border-[3px]' : 'h-6 w-6 border-2';

  return (
    <span
      className={`inline-block animate-spin rounded-full border-[#22C55E] border-t-transparent ${dims}`}
      role="status"
      aria-label="Loading"
    />
  );
}
