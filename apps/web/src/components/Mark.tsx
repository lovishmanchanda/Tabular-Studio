/** The logo: a T of table cells in the colours of the training, validation and test rows. */
export function Mark({ size }: { size: number }) {
  const cell = (x: number, y: number, part: 'train' | 'validation' | 'test') => (
    <rect x={x} y={y} width="18" height="18" rx="3" className={`mark-${part}`} />
  );
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true">
      {cell(1, 1, 'train')}
      {cell(23, 1, 'train')}
      {cell(45, 1, 'train')}
      {cell(23, 23, 'validation')}
      {cell(23, 45, 'test')}
    </svg>
  );
}
