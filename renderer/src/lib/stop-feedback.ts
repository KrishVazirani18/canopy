import { toast } from 'sonner';

/** The engine confirms a successful stop through its normal task or turn events. */
export async function reportStop(request: Promise<{ ok: boolean; message?: string }> | undefined, title: string) {
  try {
    const result = await request;
    if (!result?.ok) toast.error(title, { description: result?.message });
  } catch (err) {
    toast.error(title, { description: err instanceof Error ? err.message : undefined });
  }
}
