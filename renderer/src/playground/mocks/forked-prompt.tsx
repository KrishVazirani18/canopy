import { WidgetFrame } from '@/components/canopy/widget-frame';
import code from './assets/forked-prompt.html?raw';

export const title = 'Forked prompt';

export default function ForkedPrompt() {
  return <div className="h-full overflow-auto px-4 py-10">
    <div className="mx-auto max-w-[740px]">
      <WidgetFrame callId="playground-forked-prompt" title={title} code={code} streaming={false} live={false} />
    </div>
  </div>;
}
