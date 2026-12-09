import { useEffect, useState } from 'react';
import { CompactedLine, CompactingLine } from '@/components/canopy/transcript';

export const title = 'Compacting Line';
export const note = 'The live status and the summary saved in the chat.';

function useSecs(from: number) {
  const [n, setN] = useState(from);
  useEffect(() => { const id = setInterval(() => setN((x) => x + 1), 1000); return () => clearInterval(id); }, []);
  return n;
}

export default function CompactingLineMock() {
  const secs = useSecs(31);
  return (
    <div className="mx-auto flex max-w-[720px] flex-col gap-10 p-10">
      <section className="flex flex-col gap-3">
        <div className="text-small text-faint">While it runs</div>
        <CompactingLine elapsed={secs} />
      </section>
      <section className="flex flex-col gap-3">
        <div className="text-small text-faint">In the transcript</div>
        <CompactedLine summary="The theme picker now keeps each card in place. The next step is to check keyboard navigation." />
      </section>
    </div>
  );
}
