// Where you place chats in the sidebar and the order you give each list. A list sorts by last message until you
// drag a chat in it, then new chats show up above the ones you placed. A placement never changes a chat's folder.
import { useSyncExternalStore } from 'react';
import { isRecord, readStored } from './stored.ts';

const KEY = 'canopy.chatOrder';
type Layout = { orders: Record<string, string[]>; locations: Record<string, string> };
let layout: Layout = readStored(KEY, (saved) => {
  if (!isRecord(saved)) return undefined;
  // Older versions saved just the lists and their order.
  const orders = saved.orders ?? saved;
  const locations = saved.locations ?? {};
  return isRecord(orders) && isRecord(locations) ? { orders: orders as Layout['orders'], locations: locations as Layout['locations'] } : undefined;
}, () => ({ orders: {}, locations: {} }));
const subs = new Set<() => void>();
const save = (next: Layout) => {
  layout = next;
  try { localStorage.setItem(KEY, JSON.stringify(layout)); } catch { /* storage full or blocked: kept for this run */ }
  subs.forEach((f) => f());
};

/** Keep this order for the list (its chat ids, top first). */
export const setChatOrder = (list: string, ids: string[]) => save({ ...layout, orders: { ...layout.orders, [list]: [...new Set(ids)] } });
/** Give an unpinned chat a place in a specific sidebar list. */
export const placeChat = (id: string, list: string, ids: string[]) => save({
  orders: { ...layout.orders, [list]: ids }, locations: { ...layout.locations, [id]: list },
});
/** The chat carries on under a new id (its first message was edited): it keeps its place in every list. */
export const reorderAs = (from: string, to: string) => {
  const { orders, locations: { [from]: where, ...locations } } = layout;
  if (!where && !Object.values(orders).some((ids) => ids.includes(from))) return;
  save({
    orders: Object.fromEntries(Object.entries(orders).map(([list, ids]) => [list, ids.map((x) => (x === from ? to : x))])),
    locations: where ? { ...locations, [to]: where } : locations,
  });
};
/** Back to sorting itself by your last message. */
export const clearChatOrder = (list: string) => {
  const { [list]: _, ...orders } = layout.orders;
  save({ ...layout, orders });
};

export function useChatLayout(): Layout {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => layout);
}

/** The list's chats in your order, if you gave it one: chats you haven't placed (new ones) first, newest first, then
 *  the rest where you put them. `sorted` is already newest first. */
export function arrange<T extends { id: string }>(sorted: T[], order: string[] | undefined): T[] {
  if (!order?.length) return sorted;
  const at = new Map(order.map((id, i) => [id, i]));
  return [...sorted.filter((x) => !at.has(x.id)), ...sorted.filter((x) => at.has(x.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!)];
}
