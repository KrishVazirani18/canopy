import type { ComponentProps } from 'react';
import { defaultRehypePlugins, type Streamdown } from 'streamdown';
import { rehypeLocalFileLinks } from './reply-file-links.ts';

type Plugins = NonNullable<ComponentProps<typeof Streamdown>['rehypePlugins']>;

// Streamdown's safety filter, with one thing more let past its first check: pictures written into the reply itself
// (data:image/…). The check after it allows data: for pictures only.
const [sanitize, schema] = defaultRehypePlugins.sanitize as [Plugins[number], { protocols?: Record<string, string[]> }];
const FILTER = Object.values({
  ...defaultRehypePlugins,
  sanitize: [sanitize, { ...schema, protocols: { ...schema.protocols, src: [...(schema.protocols?.src ?? []), 'data'] } }],
}) as Plugins;

/** What a reply's HTML goes through: local files made readable to the filter, then the filter. */
export const replySafety = (cwd: string | null | undefined): Plugins => [[rehypeLocalFileLinks, { cwd: cwd ?? null }], ...FILTER];
