import { memo, useId, type CSSProperties, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import kettleSketch from './assets/kettle-sketch.png';
import './turn-activity.css';

type Scene = { object: string; label: string; detail: string; art: ReactNode };

// The outer contours carry the silhouette at chat size. Fine seams and hatching describe the materials.
export const activityScenes = {
  kettle: { object: 'Kettle', label: 'Putting the kettle on', detail: 'Working', art: <>
    <image className="line-kettle-ink" href={kettleSketch} width="100" height="100" />
    <path className="motion-kettle-steam" pathLength="1" strokeWidth="3"
      d="M11.3 35.6c-4.8-3.5 3.7-6.4 1.5-10.6-1.1-2.9 1.4-6.2 4.2-8.7 1.3-1.2 1.8-2.7 1.4-4.8" />
  </> },
  fan: { object: 'Desk fan', label: 'Spinning up', detail: 'In progress', art: <>
    <path className="line-surface" d="m14.4 21.4-.7 5.4c-2.1.1-4.4.5-5.6 1.3 1 1.7 13.2 2.1 15.7.1-.6-.9-2.9-1.4-5.7-1.5l-.5-5.3" />
    <path className="line-pencil" d="M10 28.4c3.7.6 8.5.7 11.6-.2m-6.7-5.3-.3 3.6" />
    <path className="line-surface" d="M6 14.1C5 7.2 10.2 3.3 15 3c6.3-.7 11.2 3.2 11.6 9.4.5 6.5-4.3 10.4-10.5 10.4S6.8 19.4 6 14.1Z" />
    <path className="line-detail" d="M7.2 13.6c-.5-5.2 3.2-9 8.4-9.3 5.3-.4 9.7 3.4 9.7 8.4.1 5-3.9 8.7-9.2 8.8-5 .1-8.6-3.5-8.9-7.9Z" />
    <g className="motion-fan">
      <path className="line-shade" d="M15 12.4c-3.7-2.8-1.6-6.3.6-6 2 .4 2.4 2.5 1.2 5.5Zm2.5.5c4.2-2.1 6.6.8 5.5 2.9-1 1.6-3.7.8-5.7-1.1Zm-1.3 2.3c-.4 4.1-3.9 5.2-5.3 3.5-1.1-1.6.6-3.7 3.7-4.7Z" />
    </g>
    <path className="line-pencil" d="M7.7 12.1c4-2 12.8-2.1 16.8-.2m-16.3 4.2c3.6 1.5 12.3 1.7 15.4-.4m-11-10.5c-1.4 5.2-1.3 11.4.9 15.6m5.2-16.2c1.6 4.8 1.9 11.2-.1 16.2m-2.9-15.9.4 16.3m-5.8-.7 1.6 1m1.6.3 2 .4" />
    <circle className="line-surface" cx="16" cy="13.5" r="1.55" />
  </> },
  clock: { object: 'Alarm clock', label: 'Watching the clock', detail: 'Still working', art: <>
    <path className="line-surface" d="m9.8 23.4-2.9 4.5.8.6 3.5-3.4m10.2-1.5 3.7 4.7 1-.7-2.8-5M15 6.4V3.9h2.1v2.2" />
    <path className="line-surface" d="M5.5 15.8c.3-6.2 4.5-10.4 10.7-10.4 5.2 0 10 4.5 10.2 10.1.2 6.3-4.7 11.1-10.6 11.1-5.8 0-10.6-4.5-10.3-10.8Z" />
    <path className="line-detail" d="M7.2 15.7a8.8 9 0 1 1 17.6.3 8.8 9 0 1 1-17.6-.3Z" />
    <path className="line-pencil" d="M8 20.2c1.9 3.9 5.9 5.8 10.4 4.8m4.2-2.2-1.9 1.5m3.4-3.6-1.1 1.7M9 11.4l2.6-2.5m-3 4.9 3.1-3.1" />
    <path className="line-detail" d="M16 8.9v1.2m3.3-.2-.4.8m3 1.3-.8.5m2 3.4h-1.1m.1 3.2-.8-.4m-1.7 3.2-.5-.8M16 23v-1.2m-3.3.3.4-.8m-3.3-1.8.9-.4m-1.7-3h1.1m-.1-3.3.8.4M13 10l.4.7" />
    <path d="M14.1 12.2 16 16l3.8 1.9" />
    <path className="line-detail motion-clock" d="M15.1 16h6.1" />
    <circle className="line-point" cx="16" cy="16" r=".32" />
    <path className="line-surface" d="M3.4 9c-.8-3.7 2.7-6.3 6.2-5.2-1.2 2.6-3.1 4.7-5.4 5.9Zm25.2.1c.8-3.6-2.4-6.5-6-5.4 1.2 2.6 3.1 4.7 5.4 6Z" />
    <path className="line-pencil" d="M4 7.1c.8-1.5 1.9-2.3 3.1-2.5m17.2.3 2.7 2.7" />
  </> },
  hourglass: { object: 'Hourglass', label: 'Letting the sand run', detail: 'Working', art: <>
    <path className="line-surface" d="M7.1 5.8c-.9-.2-1-1.3 0-1.8 5.1-.3 13.9-.3 17.7.1.9.3.9 1.5 0 1.7-5.9.3-12.7.4-17.7 0Zm.2 21.4c4.3-.5 13.8-.5 17.2-.1 1.2.2 1.1 1.5.2 1.7-4.8.4-13.8.4-17.6.1-.9-.2-.8-1.4.2-1.7Z" />
    <path d="M9.2 6.1c-.1 5 2.6 6.4 5.9 9.4.7.6.6 1.3 0 1.8-3.6 2.9-6.1 4.6-5.9 9.8m13.6-21c.2 5.1-2.3 6.6-5.8 9.4-.7.6-.6 1.3 0 1.8 3.5 2.8 5.9 4.7 5.8 9.7" />
    <path className="line-pencil" d="M10.3 7.3c.2 2.4 1.2 3.9 2.7 5.2m6.8 6.2c1.2 1.6 1.9 3.3 2.2 5.6M8.1 4.8l5.9.1m4.2 23.2 5.1-.1" />
    <path className="line-detail" d="M11.1 10.5c2.2 1.1 4.9-.3 9.7.1m-8.7 14.9c1.4-.7 2.9-2.5 3.9-2.7 1.3.6 2.1 1.9 4.2 2.7Z" />
    <path className="line-pencil" d="M12.8 11.8l1 .9m.6-.8.9 1m2.6-1.1-.9 1.1m-3 11.5.5-.6m2.7.2.6.6m.6-.9.8.7" />
    <path className="line-detail motion-sand" d="M16 16.5v5" />
  </> },
  abacus: { object: 'Abacus', label: 'Counting it up', detail: 'Thinking', art: <>
    <path className="line-surface" d="M3.6 5.3 26.3 4l2.9 2.1-.3 20.6-23.4.8-2.2-1.6Z" />
    <path d="m3.6 5.3 23.2.3 2.4.5M26.8 5.6l-.3 19.5 2.4 1.6M3.3 25.9l23.2-.8M5.6 7.2l19.4.1-.1 16.1-19.4.7Z" />
    <path className="line-detail" d="M5.8 10.2 25 10m-19.1 4.6 19.1-.2m-19.4 5 19.2-.5" />
    <path className="line-pencil" d="M4.9 6.4 23 6.5M4.4 9l-.1 14.9m2.6 2.4 16-.5m4.9-5-.1 4.1" />
    <g className="line-surface motion-beads-top">
      <path d="M7.3 8.3q1.4-.7 2.5-.1l.2 3.4q-1.1.8-2.5.2Zm4 .1q1.3-.8 2.6-.2l.2 3.4q-1.2.8-2.7.3Z" />
      <path className="line-pencil" d="m8.4 9.3.1 1.3m4-1.4.2 1.4" />
    </g>
    <path className="line-surface" d="M17.5 12.7q1.4-.7 2.6-.1l.2 3.3q-1.2.9-2.7.3Zm4.2-.1q1.3-.7 2.4-.1l.1 3.4q-1.3.7-2.4.2ZM8.3 17.3q1.4-.7 2.6-.1l.2 3.6q-1.2.8-2.7.2Zm4.2 0q1.3-.7 2.5-.2l.1 3.6q-1.2.7-2.6.2Z" />
    <path className="line-pencil" d="m18.6 13.7.1 1.4m4.1-1.4.1 1.3M9.5 18.5v1.2m4.2-1.3.1 1.2" />
  </> },
  puzzle: { object: 'Jigsaw puzzle', label: 'Fitting the pieces', detail: 'Reasoning', art: <>
    <path className="line-surface" d="m3.9 9 4.8-.1c-1.4-2.1.3-4.3 1.9-4.3 2.1 0 3.3 2.3 2 4.2l4.5-.1v5c4.9-1.5 5.1 5.9 0 4.7l-.1 6.1-4.8.1c1.1-2.3-.3-4.1-2.2-4.2-1.8 0-3 2.2-1.8 4.3l-4.3-.1Z" />
    <path className="line-detail" d="m3.9 24.6 1 1.1h3.2l.1-1.1m3.9 0 1.1 1 3.8-.1m-7.4-16c-.8-1.1-1-2.6.1-3.4" />
    <path className="line-pencil" d="M5.1 22.9v-7m.8 6.3v-3.7m7.9 4.6 1.9-.1m.3-3.5-.1 1.9" />
    <g className="motion-puzzle">
      <path className="line-surface" d="m17 8.7 9.8.1-.2 15.7-9.6.1.1-6.2c5.1 1.2 4.9-6.1 0-4.7Z" />
      <path className="line-detail" d="m17 24.6 1.1 1 7.8-.1.7-1m-.9-13.4-.2 11.8" />
      <path className="line-pencil" d="m24.4 18.5-.1 4.6m-.8-2.5-.1 2.5m-2.5.4 2-.1" />
    </g>
  </> },
  scale: { object: 'Balance scale', label: 'Weighing the options', detail: 'Thinking it through', art: <>
    <path className="line-surface" d="M14.8 25.9 15 7.3q1-2 2 .1l.3 18.5m-7.6 2.6c.6-2.2 2.8-2.7 6.2-2.7 3.9-.1 5.8.7 6.4 2.7-3.4.6-9.2.7-12.6 0Z" />
    <path className="line-pencil" d="m15.8 13-.1 11.3m-4.2 3.5 8.4-.1" />
    <path className="motion-balance" d="M4.2 10.4c3.9.1 7.4.5 11.8-.7 4 1.1 8.1.8 11.7.6" />
    <g className="motion-pan-left">
      <path className="line-detail" d="M8 10.3 3.9 19m4.1-8.7v8m0-8 4.3 8.7" />
      <path className="line-surface" d="M2.8 19.3c.5 4.4 9.4 5.9 10.6.1-.7-1.6-9.8-1.7-10.6-.1Z" />
      <path className="line-detail" d="M3.4 19.7c2 1.1 7.2 1.4 9.6-.1" />
      <path className="line-pencil" d="m4.9 20.9.8 1m.5-.8 1 .9m.4-.7 1.2.9" />
    </g>
    <g className="motion-pan-right">
      <path className="line-detail" d="m24 10.3-4.1 8.7m4.1-8.7v8m0-8 4.3 8.7" />
      <path className="line-surface" d="M18.6 19.3c.7 5 9.6 5.4 10.7-.1-.7-1.3-9.8-1.4-10.7.1Z" />
      <path className="line-detail" d="M19 19.7c2 1.1 7.2 1.4 9.6-.1" />
      <path className="line-pencil" d="m20.9 20.9.8 1m.5-.8 1 .9m.4-.7 1.2.9" />
    </g>
    <circle className="line-surface" cx="16" cy="10" r="1.35" />
  </> },
  lamp: { object: 'Reading lamp', label: 'Reading under the lamp', detail: 'Reading a file', art: <>
    <path className="line-surface" d="m9.7 24.7-3.6-5.9 5.4-9.4 4.7-2.5 1.1 1.6-4.3 2.4-4.4 8 3.5 5.7" />
    <path className="line-pencil" d="m7.2 18.6 5.2-8.6 3-1.6m-7.7 12.3 2.4 3.7" />
    <path className="line-surface" d="M4.2 26.4c1.1-2.1 11.2-2.6 14.6-.5l.2 1.6c-4.6 1.3-10.7 1.1-14.9.1Z" />
    <path className="line-detail" d="M5.1 26.5c3.3.8 8.9.8 12.8-.1" />
    <circle className="line-surface" cx="7.4" cy="18.9" r="1.3" />
    <path className="line-surface" d="M15.3 8.2c-.7-1.8 1.1-3.1 2.4-2.8l1.4 1c2.7-1 4.9-.6 6.2.8l4.4 4.7c-.3 1.7-6.9 6.2-8.9 6.3l-3.7-5.8c-.6-1.2-.6-2.1 0-3Z" />
    <path className="line-detail" d="M20.9 17.9c1-2.4 5.2-5.5 8.7-5.9m-6.9 4.6c.8.4 2.8-.8 2.8-2.1" />
    <path className="line-pencil" d="M18 10.5c.8-1.2 2.1-2 3.9-2.6m-3.6 4.8c1.7-2.2 2.9-2.7 4.7-3.6m-3.7 5c1.5-1.5 2.5-2.3 3.7-2.7m-17 16 2.9.3" />
    <path className="line-detail motion-lamp" d="m24 19.1-.1 3.7m2.9-5.3 1.5 3.6m.7-5.3 2.1 2.6" />
  </> },
  drawer: { object: 'Filing cabinet', label: 'Rifling through drawers', detail: 'Finding files', art: <>
    <path className="line-surface" d="m7.8 6.7 15.4-.9 4.7 2.7.1 17.5-4.3 2-16.1-1Zm15.4-.9.5 22.2m.1-18.5 2.9 1.3.1 13.6-2.8 1.5M9.7 27.1l-.1 1.5m15.7-1.4v1.1" />
    <path className="line-detail" d="m9 18.1 12.9.4.1 6.6-13-.5Zm4.6 2 4.1.2v1l-4-.1Z" />
    <path className="line-pencil" d="m24.6 23.3 1.5-1.8m-1.8 3 1.6-1m-15.9.3 10.7.4m-10.4-4.2 2.4.1" />
    <g className="motion-drawer">
      <path className="line-surface" d="m8.1 9 13.8.1-2.4 2.6-15.2.2Zm-3.8 2.9 15.2-.2.3 5.7-15.6-.3Zm15.2-.2 2.4-2.6.1 5.5-2.2 2.8" />
      <path className="line-detail" d="M8 11V8.6l2.2-.1.8-1.2 4.2-.1.1 3.6m-5.8-.7 4.1-.1m-4.6 4.1h5.6l-.1 1.3-5.5-.1Z" />
      <path className="line-pencil" d="m5.6 16.3 12.7.2m-12.5-3.5v2.4m15.2-3.9v2.7" />
    </g>
  </> },
  flashlight: { object: 'Flashlight', label: 'Shining a light on it', detail: 'Searching files', art: <>
    <g className="motion-flashlight">
      <path className="line-surface" d="M6.4 27.1c-1-1-2.1-2.5-1.9-3.7l8.6-9.2 1.3-3.6 4.1-3.4c2.5-.4 6.3 3.8 6.5 6.7l-4.2 4.4-3 .6-8.2 8.6c-.9.8-2.4.4-3.2-.4Z" />
      <path className="line-detail" d="M18.5 7.2c-1.1 1.4 3.1 6.6 6.4 6.7m-5.7-5.1c.7-.5 4.4 2.7 4.3 3.5-.8.2-4.2-2.7-4.3-3.5Zm-5.8 5.3c0 1.4 2.5 4.1 4.1 4.8m-5.2-3.7c-.2 1.1 2.8 4.1 4.1 4.8m-7.9-.9 4 4.2m-5.5-2.7 4 4.2m-5.4-2.5 3.6 4.1" />
      <path className="line-pencil" d="m16 12.6 4.4 4.5m-6.4 3.3-6 6m9.2-15.9.9 1.3m2.9 2.9 1.2.8" />
      <path className="line-detail" d="m23.3 7.1 3.2-3.3m-1.6 5.1 5.1-2.4m-3 4.4 3.9-.3" />
    </g>
  </> },
  radio: { object: 'Radio', label: 'Tuning in', detail: 'Searching the web', art: <>
    <path d="M5.6 12.4 21.9 3.8m.3-.4.9-.4M6.7 26.3v1.3m20.1-2.9v1.3" />
    <path className="line-surface" d="m3.5 12.4 3.1-2.2 19.4-.3 3 1.5.5 13.2-2.6 1.5-22.7.4-1.1-1.9Z" />
    <path d="m3.5 12.4 23.2-.6.2 14.3m.1-14.3 2-.4" />
    <path className="line-detail" d="m5.8 13.9 18.7-.4.1 4.8-18.8.4Zm1.1 2.5 16.5-.3m-15.4-.9v2m2.8-2v1.5m2.7-1.6v2m2.9-2v1.4m2.5-1.5v1.9m2.8-2v1.5m-15.6 3.9 9.9-.3m-10 1.7 10-.3m-9.9 1.6 9.9-.3" />
    <path className="line-accent motion-tuner" d="M8.6 14.7v3" />
    <ellipse className="line-surface" cx="21.4" cy="22.3" rx="2.15" ry="1.9" />
    <path className="line-pencil" d="m21.4 22.2.8-.8m5.6-8.1.2 10.7M5.9 25.5l9.5-.2" />
  </> },
  book: { object: 'Open book', label: 'Turning the page', detail: 'Reading a web page', art: <>
    <path className="line-surface" d="M2.7 8.1c4.9-1.7 10.2-.9 13.3 2 3.2-2.6 8.2-3.9 13.2-2.5l.9 16.9c-5.3-.8-10.4.3-14 2.7-4.8-2.4-9.4-2.9-14.3-1.9Z" />
    <path d="M16 10.1v17m-12.1-19L3 23.1c4.5-.8 8.6-.2 13.1 3.1 3.5-2.8 8.1-3.7 12.4-3.1l-.6-15.5" />
    <path className="line-pencil" d="M3 24c4.3-.7 8.5 0 11.7 1.8m3-.2c3.3-2 7.4-2.5 11.1-1.9M4.3 21.8c3.6-.9 7.3 0 9.6 1.5m-8.8-13c3.5-.3 6.2.4 8.6 1.9m-8.7.8c3.2-.2 6.5.4 8.5 1.7m-8.8 1.2c3-.5 6.8.5 8.8 1.7m-8.4.9c3.2-.2 5.4.4 7.2 1.5m6-7.1c2.4-1.2 4.9-1.6 7.3-1.7m-7.3 4.9c2.2-1.1 5.2-1.6 7.4-1.7m-7.6 4.9c2.4-1.4 4.9-1.4 7.3-1.6m-6.9 4.4c1.9-1 4.8-1.4 6.2-1.3" />
    <g className="motion-page">
      <path className="line-surface" d="M16 26.1c3.5-3.2 6.5-4.7 10.4-5.1l-.3-14.2c-3.9.4-7.1 1.2-10.1 3.4Z" />
      <path className="line-pencil" d="M18.2 12.7c2-1.6 3.8-2 6-2.5m-6 5.6c1.6-1.2 3.7-2.1 6.1-2.5m-6.1 5.8c1.8-1.3 3.4-2 6.1-2.6m-6.1 5.6c1.8-1.3 3.2-2 4.6-2.2" />
    </g>
  </> },
  typewriter: { object: 'Typewriter', label: 'Typing it up', detail: 'Writing a file', art: <>
    <g className="motion-carriage">
      <path className="line-surface" d="M9.5 11.7 9.3 3.7l13.2.2-.4 8.1M5.9 11V9.9h20.6V12Z" />
      <path className="line-pencil" d="m11.4 5.5 8.7.1m-8.6 1.4h5.3M7.5 11h16.1" />
      <path d="M5.9 10H4.5m22 0h1.6" />
    </g>
    <path className="line-surface" d="M7.2 12.4c4.8-.9 13.3-1 18.4-.1l3.5 8.6-.1 5.8c-2.3 1.5-21.6 1.9-26 .4v-6Z" />
    <path className="line-detail" d="M3.5 21.2c6 .9 19.5.8 25.2-.3m-22.8-1 20.1-.1M7 15.3l18-.1m-5.5-2.6v1.2m-7.1-1.2v1.2M7.1 17.4h2.2m1.5 0h2m1.6 0h2m1.7 0h2m1.7 0h2.2" />
    <path d="M11.9 20.1h8.6" />
    <path className="line-pencil" d="m4.6 26.3 1.2-2.5m0 2.7 1.3-2.2m.1 2.3.9-1.6m15.9 1.6 1.2-2.6m.1 2.5 1.3-2.9m.1 2.7.9-2.1M9.8 27l8 .1" />
  </> },
  sewing: { object: 'Sewing machine', label: 'Stitching up a change', detail: 'Editing a file', art: <>
    <path className="line-surface" d="M6.4 7.4c2.1-.8 13.7-.7 17.4-.5 2.8.2 4 2 4.1 4.7l-.3 12.7h-6.4l.3-9.2c-3-.3-7.1-.3-10.6-.1l-.3 3.3-4.4-.1c-.9-2.3-1.3-8.5.2-10.8Z" />
    <path className="line-surface" d="M3 23.5c3.1-.7 22.1-.7 26 .2l-.2 3.4c-5.9 1.1-20.9 1.2-25.8.1Z" />
    <ellipse className="line-detail" cx="24.1" cy="11.4" rx="2" ry="2.45" />
    <path className="line-detail" d="M16 7V3m-2.9 0c1.4-.5 4.1-.6 5.7 0l-.1 2.1-5.7.1ZM8.5 9.4c3.6-.3 9.6-.4 13-.1m-13 1.8c3.6-.3 8.7-.3 12-.2m2.8 7h2.8m-2.8 1.6H26m-21.6 6.2c6.2.5 16.2.5 22.7-.1" />
    <path className="line-pencil" d="M15.4 4.9c-4.5.9-8.1 1.1-7.6 8.2l.2 4.6m-.5-3.8.1 2.8m18.2 4.6-.8 1.5m-.6-1.5-.9 1.4" />
    <path className="line-accent motion-needle" d="M8 17.2v4.5" />
    <path className="line-detail motion-fabric" d="M3 23.3c3.6-.7 7.6-.8 11.1-.4l1.2 1.2-11.7.2Zm2.4.2h1m1.7 0h1m1.6-.1h1.2" />
  </> },
  scissors: { object: 'Scissors', label: 'Making the cut', detail: 'Deleting a file', art: <>
    <path className="line-surface" d="M2.7 11.1c2.2-.3 4.2-.2 5.6-.1l3.2 4.7-8.5.1Z" />
    <path className="line-pencil" d="M4.2 13.2h3.1" />
    <path className="line-surface motion-offcut" d="M2.9 15.7h8.6l-1.4 4.5-7.2-.3Z" />
    <g className="motion-scissors-up">
      <path className="line-surface" d="M22.2 20.7 4.8 5.2c3.2-.5 5.8.6 8 2.9l10.7 11.3Z" />
      <path className="line-pencil" d="M7 6.3c2.4 1 4.7 3 7.1 5.2l5.6 5.7" />
      <path className="line-surface" fillRule="evenodd" d="M21.1 19.2c2.4-1.3 6.5-.6 8 2.8 1.1 2.5.4 4.3-1.9 4.9-3.2.8-7.6-2.7-7.9-4.5-.2-1.4.5-2.5 1.8-3.2Zm1.4 1.9c-1.8.8.6 3.7 2.9 4.1 2.5.5 2.9-1 .9-3-1.2-1.2-2.7-1.6-3.8-1.1Z" />
    </g>
    <g className="motion-scissors-down">
      <path className="line-surface" d="M22 10.7 4.9 26.3c3.3.4 5.6-.9 7.8-3.3l10.8-11.1Z" />
      <path className="line-pencil" d="M7 25c2.7-1 4.4-2.9 6.6-5.3l6.7-6.4" />
      <path className="line-surface" fillRule="evenodd" d="M21 12.8c2.4 1.3 6.8.2 8.2-3.2 1-2.6-.2-4.4-2.4-4.8-3.3-.5-7.4 2.8-7.6 4.6-.2 1.5.5 2.7 1.8 3.4Zm1.5-2c-1.7-.8.6-3.8 2.9-4.3 2.3-.4 2.6 1.1.9 3-1.2 1.2-2.8 1.7-3.8 1.3Z" />
    </g>
    <circle className="line-surface" cx="16" cy="16" r="1.04" />
    <path className="line-pencil" d="m15.7 16.3.6-.7" />
  </> },
  bicycle: { object: 'Bicycle', label: 'Pedaling away', detail: 'Running a command', art: <>
    <path d="M1.4 21.5c-.1-3.2 2.3-5.8 5.8-5.8 3.4 0 6 2.7 6 5.8-.1 3.4-2.6 6.1-5.9 6.1-3.5 0-5.9-2.4-5.9-6.1Zm17.4 0c0-3.1 2.7-5.8 6-5.8 3.4 0 6 2.4 6 5.7 0 3.6-2.5 6.2-6 6.2-3.4 0-6.1-2.5-6-6.1Z" />
    <path className="line-pencil" d="M2.6 21.5a4.6 4.8 0 1 0 9.2 0 4.6 4.8 0 1 0-9.2 0Zm17.6 0a4.6 4.8 0 1 0 9.2 0 4.6 4.8 0 1 0-9.2 0Z" />
    <path className="line-detail motion-wheel-one" d="m7.2 17.1.1 4.5m3-3.2-3 3.2m4.4.1-4.4-.1m3 3-3-3m.1 4.6-.1-4.6m-3.2 3.1 3.2-3.1m-4.4-.1 4.4.1m-3.2-3.3 3.2 3.3" />
    <path className="line-detail motion-wheel-two" d="m24.8 17.1.1 4.5m3.1-3.2-3.1 3.2m4.2.1-4.2-.1m3.1 3-3.1-3m0 4.6v-4.6m-3.2 3.1 3.2-3.1m-4.4-.1 4.4.1m-3.2-3.3 3.2 3.3" />
    <path d="m7.2 21.6 4.8-8.5 8.7.2-5 8.3Zm8.5 0-5.2-11.5m8.2-1.5c1.4-1.1 2.5-.8 3.1 0l3 13m-16-11.5c1.4.1 3.4-.5 4.7-.1m-5.3 11.9 7.4 2" />
    <circle className="line-surface" cx="15.7" cy="21.6" r="1.8" />
    <path className="line-accent motion-pedal" d="m15.7 21.6 1.4 2.4h1.7" />
  </> },
  mixer: { object: 'Stand mixer', label: 'Mixing things up', detail: 'Running a script', art: <>
    <path className="line-surface" d="M6 6.6c4.4-.4 11.9-.6 16.6-.1 2.8.3 4.1 2 4.1 4.8l-.3 13.2 2.6.5.1 2.5c-4.2 1.2-19.4 1.3-25.4.1v-2.3c4.4-.8 12.4-.6 17.4-.6l.1-12.7-14.7.3c-3.4 0-4.3-4.8-.5-5.7Z" />
    <path className="line-detail" d="M7.2 8.8c3.7-.3 9.2-.4 13.2-.1m3 6.2 2.6-.1m-2.7 2 2.6-.1M5.5 26.4c5.4.6 15 .6 21.9-.3" />
    <path className="line-pencil" d="m23 22.8 1.8-2.1m-1.6 3.6 1.9-1.8m.2 1.3.6-.8m-18.8-15 .3 2.6" />
    <path className="line-detail motion-whisk" d="M12 12v6.2m-2.9-3.6c-.7 1.2-.1 4.9 2.9 5.1 2.8-.3 3.3-3.4 2.8-5m-4.5.3c-.3 1.5.4 3.7 1.7 4.6 1.6-1.4 1.8-3 1.5-4.7" />
    <path className="line-surface" d="M5 19.4c.4-1.6 13.2-1.6 14-.1-.3 3.7-2.3 6.3-7 6.4-4.2-.1-6.6-2.2-7-6.3Z" />
    <path className="line-detail" d="M5.2 19.6c2.1 1.2 11 1.3 13.6-.1M8 22.1c1 1.8 2.7 2.2 4.8 2.2" />
    <path className="line-pencil" d="m16.1 21.6-.8 2.3m.1-2.6-.9 2.6m2.8-2.9-1.1 2.7" />
  </> },
  walkie: { object: 'Walkie-talkie', label: 'Calling for backup', detail: 'Running an agent', art: <>
    <path d="M9 10V3m3 7V6m9 4V7h2v3" />
    <path className="line-surface" d="M7.1 12.7 8.8 10l14.9-.2 2.4 2.1-.2 13.7-2.1 2.4-14.7-.1-2.3-2.2Z" />
    <rect x="10" y="13" width="13" height="5" rx="1" className="line-surface" />
    <path className="line-detail" d="M10 21h13m-13 2.5h13m-13 2.5h9" />
    <path className="line-accent" d="M12 16v-.7m3 .7v-1.5m3 1.5v-2m3 2v-1" />
    <path className="line-accent motion-walkie-wave" d="M20 5c2-.5 3.5-2 4-3.5m-.2 5c2-.5 3.5-2 4-3.8" />
    <path className="line-pencil" d="M8 13.4v11.3m1.2 1.6 13.7.2m1.7-13.7-.1 11.8M8.4 9.4l-.1-5.5m11.1 19.9 2.4-.1m-11.4 1.6 2.3-.1" />
  </> },
  clipboard: { object: 'Checklist', label: 'Ticking boxes', detail: 'Updating the to-do list', art: <>
    <path className="line-surface" d="M12 5.5 6.5 5.3 5.3 7.1l.2 19.3 1.4 1.7 18.2-.2 1.4-1.5-.3-19.6-1.5-1.4-4.7.1" />
    <path className="line-surface" d="M12 4h2a2 2 0 0 1 4 0h2v4h-8Z" />
    <path className="line-detail" d="M17 12h5m-5 6h5m-5 6h5" />
    <path className="line-accent motion-check-one" d="m9.5 12 1.5 1.5 3-3" />
    <path className="line-accent motion-check-two" d="m9.5 18 1.5 1.5 3-3" />
    <path className="line-accent motion-check-three" d="m9.5 24 1.5 1.5 3-3" />
    <path className="line-pencil" d="M7.5 8.7 7.4 25.7l15.3.1 1.3-2.2-.1-15.5M7.5 25.7l.4.9 16.5-.1.7-1.2m-2.4.6v-2l1.3-.2M14 5.3h4" />
  </> },
  camera: { object: 'Camera', label: 'Snapping a picture', detail: 'Taking a screenshot', art: <>
    <path className="line-surface" d="M3.2 11.4 8.5 11l2.2-3.2 8.6-.3 2.6 3.2 5.4-.1 2 2.1-.2 12.6-2 1.3-22.9.2-2-1.5V13.2Z" />
    <path className="line-detail" d="m3.2 11.4 1.9 1.5 21.9-.2 2.3.1m-2.3-.1-.2 13.9M12 9.6l6.4-.2m-12.1 5h2.8l.1 2.3-3-.1Z" />
    <path d="M7 11V9.6l2.7-.1m13.5 1.2.2-1.5h2.4l.2 1.4" />
    <path className="line-pencil" d="M3.1 15.3v8.9m.7-7 .1 6.4m.7 1.7 5-.1m13.7-.1 2.5-.1m2.1-11v9.2" />
    <circle className="line-surface" cx="16" cy="18.5" r="6.1" />
    <circle className="line-detail" cx="16" cy="18.5" r="4.85" />
    <path className="line-pencil" d="M11.5 17c.5-1.7 2.5-3.2 4.8-3.2m-4.9 5.7c.2 1.8 1.8 3.4 3.3 3.6m3.5-.5 1.6-1.2" />
    <g className="motion-shutter">
      <circle className="line-shade" cx="16" cy="18.5" r="3.5" />
      <path className="line-pencil" d="m14.5 15.6 2.6 2.1 1.7-.7m-1.6.8-.6 2.2 1.2 1.3m-.9-1.3-2.2-.1-1.1 1.1m1.1-1.3.3-1.8-1.8-1.1m2 1.1 1.9-.2" />
    </g>
  </> },
  picture: { object: 'Framed picture', label: 'Studying the picture', detail: 'Viewing an image', art: <>
    <path className="line-surface" d="M3.1 5.4 29 5.7l-.3 20.8-25.9.2Z" />
    <rect className="line-surface" x="6" y="8.5" width="20" height="15" rx=".5" />
    <path className="line-pencil" d="m5 24.7 1.8 1m1.1-1 1.8 1m13-1 1.8 1m1.1-1 1.8 1" />
    <path d="m6 20 6-6 5.2 5.2 3.1-2.6 5.7 4.7" />
    <circle className="line-accent" cx="21.5" cy="12.3" r="1.6" />
    <path className="line-detail motion-picture-glint" d="m9 10-2 2m5-2-4 4" />
    <path className="line-pencil" d="M4.1 6.6l23.5.1-.2 18.6-23.3.2ZM3.1 5.4 6 8.5m23-2.8-3 2.8m2.7 18-2.7-3m-23.2 3.2L6 23.5m.9-2.4 3.1-2.6 1.1.8 1.3-1.3m6.9 3.6c1.6-.5 3.1-.5 5.9-.5" />
  </> },
  brush: { object: 'Paintbrush', label: 'Putting brush to canvas', detail: 'Making an image', art: <>
    <path className="line-detail motion-paint" pathLength="1" d="M3.3 25.1c2.4-1.1 5.8-.7 8.2.1 2.1.7 4.3.8 6.8-.1" />
    <g className="motion-brush">
      <path className="line-surface" d="M11.5 16.1C15.7 11.7 21 5.8 24.4 3.5c2.4-1.6 4.5.7 2.9 2.7-3 3.8-8.8 9-12.8 12.8ZM11.5 16.1c-3.3-.4-5 1.8-5 4.3-.1 1.2-1.4 2.3-3 3.2 4.5.9 9-1 11-4.6Z" />
      <path className="line-detail" d="m13 14.5 3.4 3m-1.5-5.1 3.8 3.1m-.8-4.1c2.4-2.3 4.3-4.4 6.9-6.4" />
      <path className="line-pencil" d="M10.8 17.2c-.4 3.2-2.5 4.4-4.4 5.2m5.9-4.2c-.6 2.3-2.1 3.7-3.9 4.3m1.5-4.8c-1.1.6-1.6 2.6-2.6 3.5m12.2-9.7L26 5.4" />
    </g>
  </> },
  blocks: { object: 'Building blocks', label: 'Stacking the pieces', detail: 'Drawing a widget', art: <>
    <path className="line-surface" d="m2.8 20.4 3-2.3 20.4-.4 3.2 2.5-.2 6.5-26.2.3Z" />
    <path d="m2.8 20.4 26.6-.2m-13.2.2v6.3" />
    <path className="line-detail" d="M6.3 18.1v-1.3c0-1 3-1 3 0v1.2m3 .1v-1.3c0-.9 3-.9 3 0v1.2m2.8-.1v-1.2c0-.9 3.1-.9 3.1 0v1.2m2.4-.2v-1.3c0-.8 2.8-.9 2.8 0v1.4" />
    <path className="line-pencil" d="m4.1 25.8 11.1-.1m2.1 0 10-.1m-22.8-4.4.1 3.6m13.6-3.5-.1 3.7" />
    <g className="motion-block">
      <path className="line-surface" d="m8 8.1 3-2 10-.2 3.4 2.2-.2 6.2-16.1.4Z" />
      <path d="m8 8.1 16.4-.1" />
      <path className="line-detail" d="M12 6V4.8c0-.8 3-.9 3 0V6m2.7 0V4.7c0-.9 3-.9 3 0V6" />
      <path className="line-pencil" d="m9.1 13.6 13.8-.2m-13.4-4 .1 3m12.7-3.2.2 2.5" />
    </g>
  </> },
  phone: { object: 'Phone', label: 'Sending a text', detail: 'Messaging another chat', art: <>
    <path className="line-surface" d="M5.3 6.1c0-1.7 1.3-2.9 3.3-3.1l9.2.1c1.9 0 3.3 1.4 3.3 3.1l-.1 19.4c0 1.9-1.3 3.2-3.1 3.3l-9.5-.1c-2-.1-3.2-1.4-3.2-3.2Z" />
    <path className="line-detail" d="M10 6h6m-5 20h4m-7-17v14" />
    <g className="motion-chat">
      <path className="line-surface" d="M12 10h15a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-6l-4 3v-3h-5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2Z" />
      <path className="line-point" d="M15.5 14.5h.1m4.4 0h.1m4.4 0h.1" />
    </g>
    <path className="line-pencil" d="M6.8 7.6 6.7 24.8l12.9-.1V7.5ZM6.2 9.7 6 23.5M9 27.8l8.1.1m-8.6-1.5h2.4m4.6 0h2.6m-8-9.2 1.6-1.6" />
  </> },
  plug: { object: 'Plug and socket', label: 'Plugging in', detail: 'Using a connector', art: <>
    <path className="line-surface" d="m22 8.6 1.4-1.5 5-.1 1.5 1.4v15.9l-1.4 1.7-5.2.1-1.3-1.4Z" />
    <path className="line-detail" d="M27 11v3m0 5v3M24 9h4m-4 15h4" />
    <path d="M3 28v-2a4 4 0 0 1 4-4h5" />
    <g className="motion-plug">
      <path className="line-surface" d="M9 12h9v9H9a2.5 2.5 0 0 1-2.5-2.5v-4A2.5 2.5 0 0 1 9 12Z" />
      <path d="M18 14h4m-4 5h4" />
      <path className="line-detail" d="M11 14v5m3-5v5" />
    </g>
    <path className="line-pencil" d="M23.2 9.7v13.8m5.6-14v13.9m-4.8 1.4 3.8-.1M5.2 23.4c1.1-.7 2.1-.8 3.4-.6" />
  </> },
  jar: { object: 'Storage jar', label: 'Saving it in a jar', detail: 'Saving to memory', art: <>
    <path className="line-surface" d="M10.1 9.2 22 9.1l.1 3.5c.1 2.2 4.3 2.4 4.4 6.6l-.1 5.2c-.2 2.8-2.6 3.1-5.2 3.2l-10.9.1c-3-.1-4.7-.9-4.8-3.4l.2-5.2c.2-4.2 4.4-4.6 4.4-7Z" />
    <path className="line-accent motion-jar-piece" d="M14.5 13h3v3h-3Z" />
    <path className="line-pencil" d="M8.3 19v4m1-5.2c0-1.6 1.4-2.2 2.3-2.8m-1 8h5v2h-5Zm7-2h4v3h-4Z" />
    <g className="motion-jar-lid">
      <rect className="line-surface" x="8.5" y="5" width="15" height="4.5" rx="1" />
      <path className="line-detail" d="M12 6.1v2m4-2v2m4-2v2" />
    </g>
    <path className="line-pencil" d="M7.1 25.3c2.7 1.1 14.2 1.2 17.9-.1m-13.3-14c1.9.9 6.2 1 8.7 0m3 6.4c1.1 1.6 1.1 4 .7 6.1m-16-2.3.2 3" />
  </> },
  keys: { object: 'Key ring', label: 'Trying the keys', detail: 'Checking memory', art: <>
    <g className="motion-keys">
      <path className="line-shade" d="M12.5 11a3.8 3.8 0 1 1 6.1 4.4l7.7 7.8-.3 3.2-3.1-.3-1.8-1.8.2-1.9h-2l-3.1-3.3a3.8 3.8 0 0 1-3.7-8.1Z" />
      <path className="line-shade" d="M6 13a3.6 3.6 0 1 1 5 5l-1.6 8H6.8l-.6-2 1.1-1-.7-1.3.5-3.6A3.6 3.6 0 0 1 6 13Z" />
      <path className="line-detail" d="m19.8 19.1 4.8 4.6m-14-8.7h.2m4.7-.7h.2" />
    </g>
    <circle className="line-surface" cx="11" cy="8.5" r="4.1" />
    <path className="line-pencil" d="M20.6 23.1l3.3 3.1M7.5 18.6l.2 4.3m.5.6-.1 1.1m.4 1 .9-.2m3-11.4a2.3 2.3 0 0 1 2-2.1m-6.6 2a2 2 0 0 1 1.2-.7M7.2 7.2a4 4 0 0 1 3.9-2.2m1.4 6.7a3.5 3.5 0 0 0 2-2.6" />
  </> },
  suitcase: { object: 'Suitcase', label: 'Packing up the context', detail: 'Summarizing context', art: <>
    <path d="M12 10V7.5A1.5 1.5 0 0 1 13.5 6h5A1.5 1.5 0 0 1 20 7.5V10" />
    <path className="line-surface" d="M3.8 13c.1-1.3 1.3-2 2.6-2.1 4.9-.5 15.4-.4 19.7.1 1.3.1 2.4.9 2.4 2.2v10.6c0 1.5-.8 2.4-2.3 2.6-5.4.7-15.4.8-20.2.1-1.6-.2-2.4-.9-2.4-2.3Z" />
    <path className="line-detail" d="M8 16v9m16-9v9m-12-6h6v3h-6Z" />
    <path className="line-pencil" d="m4.8 24 2-1.3m-.3 2.8 1.2-.9m16.8 1 1.9-1.3m-.5 1.4 1.4-1" />
    <g className="motion-suitcase">
      <path className="line-surface" d="M3.5 16v-3.5a1.5 1.5 0 0 1 1.5-1.5h22a1.5 1.5 0 0 1 1.5 1.5V16Z" />
      <path className="line-detail" d="M7 13.5h18" />
    </g>
    <path className="line-accent" d="M8 15v3m16-3v3" />
    <path className="line-pencil" d="M5 17.5v5.9q.1 1.6 1.9 1.8m18.4.1q1.8-.5 1.9-1.8v-5.8m-17.8 1.5v5.7m13.3-5.6v5.6m-9.1-3.9h2.9" />
  </> },
  tape: { object: 'Tape measure', label: 'Measuring up', detail: 'Reviewing', art: <>
    <g className="motion-tape">
      <path className="line-surface" d="M13 20h16v4.5H13Z" />
      <path className="line-detail" d="M19 20v2.8m3-2.8v1.8m3-1.8v2.8m3-2.8v1.8" />
    </g>
    <path className="line-shade" d="M5.5 25.5A2.5 2.5 0 0 1 3 23v-8a7.5 7.5 0 0 1 15 0v10.5Z" />
    <circle className="line-surface" cx="10.5" cy="15" r="3.5" />
    <path className="line-detail" d="M7 23h8m-3-10 .8 1.6" />
    <path className="line-pencil" d="M4.2 21.8v-6.6c0-2.9 1.8-5.3 4.7-5.9m4.4.3c2.4 1 3.2 3 3.5 5.4m-12.5 8.2c.2 1.2.9 1.4 2.4 1.5m7.2-4.7.5-.5h2.8" />
  </> },
  lock: { object: 'Padlock', label: 'Checking the lock', detail: 'Waiting for approval', art: <>
    <g className="motion-shackle">
      <path className="line-surface" d="M9.5 15V9a6.5 6.5 0 0 1 13 0v6h-3V9a3.5 3.5 0 0 0-7 0v6Z" />
      <path className="line-detail" d="M11 9a5 5 0 0 1 5-5" />
    </g>
    <path className="line-surface" d="M6.1 16.4c0-1.5 1.2-2.4 2.5-2.4l14.8-.1c1.6.1 2.5 1.2 2.5 2.7l.2 8.6c-.1 1.5-1 2.5-2.2 2.6l-15 .2c-1.6-.1-2.8-1-2.8-2.6Z" />
    <path className="line-detail" d="M8.5 24.5h15m-15-8h15" />
    <path className="line-accent" d="M16 23v-2m.1 0a1 .9 0 1 1 0-1.8 1 .9 0 0 1 0 1.8Z" />
    <path className="line-pencil" d="M7.4 17.4v7.3c.1 1.3.5 1.8 1.6 1.8l14.7-.1m.9-7.9.1 6.1m-14.7 1-.8-2m2.1 2-.9-1.6m11.9 1.5 1.1-1.8" />
  </> },
  doorbell: { object: 'Doorbell', label: 'Ringing the doorbell', detail: 'Waiting for your answer', art: <>
    <path className="line-surface" d="M8.5 7.1c.2-1.8 1.5-3.2 3.3-3.2h8.4c1.9.1 3.2 1.5 3.3 3.1l.1 17.7c-.1 2-1.3 3.1-3.1 3.2l-8.9.1c-1.7-.1-3.1-1.4-3.1-3.1Z" />
    <path className="line-detail" d="M12 9h8m-8 2.5h8M14 25h4" />
    <g className="motion-doorbell">
      <circle className="line-surface" cx="16" cy="18" r="3.8" />
      <path className="line-detail" d="M14.5 18a1.5 1.5 0 0 1 1.5-1.5" />
    </g>
    <path className="line-accent motion-chime" d="M5.5 14a5.8 5.8 0 0 0 0 7m21-7a5.8 5.8 0 0 1 0 7M3.5 12a9 9 0 0 0 0 11m25-11a9 9 0 0 1 0 11" />
    <path className="line-pencil" d="M10 8c.1-1.7 1.1-2.7 2.4-2.7h7.3m1.5 1.1c.4.4.8 1 .8 2l.1 15.2c0 1.5-.7 2.7-2.3 2.9h-7.8m1.3-12.2a4.8 4.8 0 0 1 5.8-.2m-7.6 4.9a4.6 4.6 0 0 0 2.8 3.6" />
  </> },
  keyboard: { object: 'Keyboard', label: 'Typing a reply', detail: 'Writing a reply', art: <>
    <path d="M16 10V8a1.8 1.8 0 0 1 1.8-1.8h2.5" />
    <path className="line-surface" d="M4.6 10.1 26.2 9.8l2.7 2.4.7 10.7-2 2.1-23.8.2-1.7-2.1.5-10.8Z" />
    <path className="line-detail" d="M3.5 23.2h25M6 14h1m2.5 0h1m2.5 0h1m2.5 0h1m2.5 0h1m2.5 0h2.5M6 17h2m2.5 0h1m2.5 0h1m2.5 0h1m2.5 0h1m2.5 0h1.5M6 20h2m2.8 0h11m2.9 0h1.2" />
    <path className="line-accent motion-key-left" d="M9.5 14h1m3.5 3h1" />
    <path className="line-accent motion-key-right" d="M20 14h1.5m2 3h2" />
    <path className="line-pencil" d="M3.6 12.4 27.8 12m-23.4 12 22.6-.1m1.2-.7-.4-8.3m-23.9 8.3.4-8.7m3.4 6.8 3.7-.1m2.2.1 8.4-.1" />
  </> },
  monitor: { object: 'Desktop monitor', label: 'Checking the monitor', detail: 'Checking a window', art: <>
    <path className="line-surface" d="M3.1 6.4 5 4.5l21.2-.2 2.8 2.1.1 14.5-2 2.1-22.4.2-1.6-1.9Z" />
    <path className="line-surface" d="M5.5 7h21v13h-21Z" />
    <path d="M13 23v4m6-4v4m-9 0h12" />
    <path className="line-detail" d="M8 10h10m-10 3h5m-5 3h8m6 2 2-2m-2.5-1.4 2.5-2.5" />
    <path className="line-accent motion-scanline" d="M6.5 9h19" />
    <path className="line-pencil" d="M4.4 7.3v13.2l1.1 1.1 20.8-.1m.7-16.1 1 2m-.2 2.5.1 10.7m-12.9 3.6v2.4m-4.3.8h10.1m.5-19.3-3 3.4m3.3-1.9-1.9 2" />
  </> },
  album: { object: 'Address book', label: 'Flipping through contacts', detail: 'Listing chats', art: <>
    <path className="line-shade" d="M7.5 5h15a1.5 1.5 0 0 1 1.5 1.5v19a1.5 1.5 0 0 1-1.5 1.5h-15Zm3 0v22" />
    <path d="M5.5 9h4m-4 5h4m-4 5h4m-4 5h4m14.5-13h3v4h-3" />
    <path className="line-accent motion-album-tab" d="M24 17h3v4h-3" />
    <g className="line-detail">
      <circle cx="17" cy="12" r="2" />
      <path d="M13.5 18c.2-3.4 6.8-3.4 7 0m-7 3.5h7m-7 2h5" />
    </g>
    <path className="line-pencil" d="M11.7 6.5 21.9 6.5q.9 0 .9 1.1m-1.1 17.5-9.4.1m11.6-1.1-.6 2.1m-15.2-.7.1-19m4.8 13.1h8.7m-5.8-6 .9.2" />
  </> },
  envelope: { object: 'Letterbox', label: 'Checking the mail', detail: 'Reading another chat', art: <>
    <path className="line-shade" d="M3.5 15H28.5v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 25Z" />
    <g className="motion-envelope">
      <rect className="line-surface" x="7" y="5.5" width="18" height="12" rx="1.4" />
      <path d="m7.5 7 8.5 6 8.5-6" />
      <path className="line-detail" d="m9.5 15 3.5-2.5m9.5 2.5L19 12.5" />
    </g>
    <path className="line-surface" d="M3.5 18.5h25V26H3.5Z" />
    <path className="line-detail" d="M6 21h20m-13.5 2.5h7" />
    <path className="line-pencil" d="M4.9 24.6c5.8.2 16.4.1 22-.1m-22-4.8-.1 3.9m22.6-4 .1 4.4M4.7 17.1l2.2-.1m18.3.1h2.3" />
  </> },
  pager: { object: 'Pager', label: 'Waiting for a page', detail: 'Waiting for another chat', art: <>
    <g className="motion-pager">
      <path d="M10 10V7.5h12V10" />
      <path className="line-surface" d="M3.5 13.3c.1-1.8 1.4-3.2 3.3-3.3l18 .1c2.1.1 3.7 1.4 3.7 3.2l.1 8.9c0 1.9-1.4 3.3-3.4 3.4l-18.2.1c-2.2 0-3.6-1.3-3.6-3.3Z" />
      <rect className="line-surface" x="6.5" y="13" width="19" height="6.5" rx="1.4" />
      <path className="line-detail" d="M8.5 22.5h3m3 0h3m3 0h3" />
      <path className="line-point" d="M11.5 16.2h.1m4.4 0h.1m4.4 0h.1" />
      <path className="line-pencil" d="M5.1 13.1v8.7c0 1.4 1 2.3 2.2 2.3m18.8-.2c.6-.3.9-1 .9-2l-.1-8.8M8 14.5l-.1 3.5m1.1-3.7 5.8-.1" />
    </g>
  </> },
  eraser: { object: 'Eraser', label: 'Rubbing it out', detail: 'Removing from memory', art: <>
    <path className="line-surface" d="M4 11h24v16H4Z" />
    <path className="line-detail motion-pencil-marks" d="M7 15h15m-15 3h13m-13 3h14m-14 3h9" />
    <g className="motion-eraser">
      <path className="line-shade" d="m13.1 12.2 9-9a2.3 2.3 0 0 1 3.2 0l4 4a2.3 2.3 0 0 1 0 3.3l-9 9a2.3 2.3 0 0 1-3.3 0l-3.9-4a2.3 2.3 0 0 1 0-3.3Z" />
      <path d="m16.5 9 7.5 7.5" />
      <path className="line-detail" d="m19 7.5 3.6-3.4" />
    </g>
    <path className="line-point motion-crumbs" d="M9 21h.1m3.7 2.2h.1m2.8 1.5h.1" />
    <path className="line-pencil" d="M5.1 25.9c8.7.2 14.8.1 21.7-.1m-21-.8 7.6.1m10.1-1.3 2.4.2m-9.2-6.8 2.5 2.7-1.8 1.9" />
  </> },
  notebook: { object: 'Spiral notebook', label: 'Penciling it in', detail: 'Editing a notebook', art: <>
    <path className="line-surface" d="M6.7 5.2 8.1 4l13.5.3 1.9 1.1-.1 20.2-1.4 1.9-15.4.2Zm1.4 22.4 1.4 1.2 13.3-.3 1.5-1.5.1-18.1-.9-2.6" />
    <path d="M5 8h4m-4 4h4m-4 4h4m-4 4h4m-4 4h4" />
    <path className="line-detail" d="M11 8v16m2-13h6m-6 4h4m-4 4h5" />
    <path className="line-accent motion-notebook-ink" d="M13 22.5h6" />
    <g className="motion-pencil">
      <path className="line-surface" d="m19 18 6.2-13.2a1.8 1.8 0 0 1 3.3 1.4L22 19.6l-3.7 2.8Z" />
      <path className="line-detail" d="m24 7.2 3.3 1.4m-8.2 9.8 2.8 1.2" />
    </g>
    <path className="line-pencil" d="M8.1 6.2c4.3-.3 9-.2 13.4-.1m-12.6 20 12.5-.2m.5 1.8-12.3.3" />
  </> },
  wrench: { object: 'Wrench', label: 'Tightening things up', detail: 'Making several edits', art: <>
    <g className="motion-nut">
      <path className="line-shade" d="M21 20.5h5.3l2.6 4.4-2.6 4.4H21l-2.6-4.4Z" />
      <circle className="line-detail" cx="23.6" cy="24.9" r="1.9" />
    </g>
    <g className="motion-wrench">
      <path className="line-surface" d="M4 5.5 8 9.7l3.8-3.8-4.1-4.2a6.5 6.5 0 0 1 7.6 9.2l11 11a2.5 2.5 0 0 1-3.5 3.5l-11-11A6.5 6.5 0 0 1 4 5.5Z" />
      <path className="line-detail" d="m15 14 7.5 7.6" />
      <circle cx="24.4" cy="23.8" r=".7" className="line-detail" />
    </g>
    <path className="line-pencil" d="m26.2 23.1.7 1.1m-1.5-.3.7 1.6" />
    <path className="line-pencil" d="M5.5 9.1c.5 2.6 2.2 3.9 4.5 4.4m-3.7-1.1 1.6 1.3m-.7-2 2 1.3m3.6 2.1 8.7 8.7" />
  </> },
  recipe: { object: 'Recipe cards', label: 'Pulling the recipe', detail: 'Loading a skill', art: <>
    <path className="line-surface" d="m4.4 16.3 23.2.1-.4 9.4-22.7.2Z" />
    <path className="line-detail" d="M7.5 16V7.5h17V16m-17-6h16" />
    <g className="motion-recipe">
      <path className="line-surface" d="M10 15.5V5h12v10.5" />
      <path d="M12.5 8h7" />
      <path className="line-detail" d="M12.5 10.5h5m-5 2.5h7" />
    </g>
    <path className="line-surface" d="M4.5 16.5h23V26h-23Z" />
    <rect className="line-detail" x="12" y="19.5" width="8" height="3.5" rx=".7" />
    <path className="line-pencil" d="M5.7 17.7l20.2.1m-20 6.8 20-.3m-20.5-5 .2 3.2m20.3-3.3-.2 3.2m-13.9-.5h7.6" />
  </> },
  toolbox: { object: 'Toolbox', label: 'Opening the toolbox', detail: 'Updating a task', art: <>
    <path d="M11 12V8a1.5 1.5 0 0 1 1.5-1.5h7A1.5 1.5 0 0 1 21 8v4" />
    <path className="line-shade" d="M3.5 15h25v10a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 25Z" />
    <path className="line-detail" d="M7 20v4m18-4v4M10 24h12" />
    <g className="motion-toolbox-lid">
      <path className="line-surface" d="M3.5 17v-3A1.5 1.5 0 0 1 5 12.5h22a1.5 1.5 0 0 1 1.5 1.5v3Z" />
      <path className="line-detail" d="M6.5 14.5h19" />
    </g>
    <rect className="line-surface" x="14" y="16.3" width="4" height="4" rx=".7" />
    <path className="line-pencil" d="M5 18.2v5.5l1.1 1.1 18.8.1 1.9-.9.2-5.5m-15.2-7.5V8.6h8.1v2.6m-7.3 9.7 1.2-1.1m4.9 1.4 1.1-1.1" />
  </> },
  shelf: { object: 'Bookshelf', label: 'Browsing the shelf', detail: 'Listing resources', art: <>
    <path className="line-surface" d="m4.3 4.6 21.9-.2 1.8 1.7-.2 20.6-1.5 1.1-21.9.1Zm21.9-.2.1 23.4" />
    <path d="M5 15.5h22M7 15V8h4v7m1 0V9h3v6m1 0V7.5h3.5V15M7 26.7v-8h4v8m1 0v-7.5h4v7.5m4 0L18.5 20l3.5-.7 1.5 7.4" />
    <path className="line-detail" d="M8 9.8h2m-2 2h2m-2 9.5h2m3 .2h2" />
    <g className="motion-shelf-book">
      <path className="line-surface" d="M21 15V7.5h3.5V15Z" />
      <path className="line-detail" d="M22 9.8h1.5" />
    </g>
    <path className="line-pencil" d="M5.9 6.1 24.7 6m-19 10.9 19-.1m-18.3 9.6 18.3-.1m2.4-18.2-.1 16.2M8 13.2h1.8m3.3-.4h1m2.7.1h1.7m-2.4 11.5h1" />
  </> },
  receipt: { object: 'Receipt printer', label: 'Printing the receipt', detail: 'Reading a resource', art: <>
    <path className="line-shade" d="M5 6h22a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z" />
    <path d="M7 14h18" />
    <path className="line-detail" d="M6 9h10" />
    <path className="line-point" d="M24.5 9.5h.1" />
    <g className="motion-receipt">
      <path className="line-surface" d="M9.5 14.5h13v13L20 26l-2 1.5-2-1.5-2 1.5-2-1.5-2.5 1.5Z" />
      <path className="line-detail" d="M12 18h8m-8 2.5h6m-6 2.5h7" />
    </g>
    <path className="line-pencil" d="M4.1 10v6.6c0 .7.4 1.2 1.2 1.2h2.2m16.7.1 2.1-.1c.9-.1 1.4-.4 1.4-1.3l.1-6.5m-21.3 2.6 18.9-.2m-18-4.8 13.1-.1" />
  </> },
  scanner: { object: 'Barcode scanner', label: 'Scanning the barcode', detail: 'Checking command output', art: <>
    <path className="line-surface" d="M3 16h17v11H3Z" />
    <path className="line-detail" d="M6 18.5v6m2.3-6v6m2-6v6m3-6v6m2-6v6m2.3-6v6" />
    <path className="line-accent motion-barcode" d="M5 21.5h13" />
    <path className="line-shade" d="m16 6 8-2.5 4 3v6l-2.5 2v9h-4v-8.5l-3-1.5Z" />
    <path className="line-detail" d="m19 7.5 6-1.8m-1.5 11v4.5" />
    <path className="line-pencil" d="m19.5 9.3 5.6-1.7m-2.7 8.4v5.2m3.8-13.1.1 3.2m-5.7 1.4 1.6 1.1m-18.1 2.4 13.9-.1m-14 8.6h14.7" />
  </> },
  switch: { object: 'Power switch', label: 'Switching it off', detail: 'Stopping a command', art: <>
    <path className="line-surface" d="M7 6.4c0-1.1 1-1.9 2-1.9l13.8-.1c1.2 0 2.2 1 2.2 2.2l.1 18.5c0 1.3-.7 2.2-2 2.4l-13.8.2c-1.3 0-2.2-.8-2.3-2Z" />
    <rect x="10.5" y="9.5" width="11" height="13" rx="1.2" />
    <path className="line-detail" d="M15 7h2m-2 18h2m-4.3-4.2h6.6" />
    <g className="motion-power">
      <path className="line-surface" d="M12 11h8v7h-8Z" />
      <path className="line-detail" d="M16 12.5v3" />
    </g>
    <path className="line-accent motion-power-led" d="M4 15v3m24-3v3" />
    <path className="line-pencil" d="M8.4 7.6v17.1c0 .8.4 1.2 1.1 1.3m13.7-18.7.2 18.2m-8.7-18.3.5-.7m1.8 18.5-.8.7m-4.5-5.3 7.9-.1" />
  </> },
  calculator: { object: 'Calculator', label: 'Crunching the numbers', detail: 'Running tests', art: <>
    <path className="line-surface" d="m6.4 5.1 1.8-1.6 15.3-.2 1.8 1.4.3 20.9-1.8 2.6-15.5.2-1.7-1.7Z" />
    <rect className="line-surface" x="9" y="6.5" width="14" height="6" rx=".8" />
    <path className="line-detail" d="M10 16h2.5m2.3 0h2.5m2.3 0H22m-12 4h2.5m2.3 0h2.5m2.3 0H22m-12 4h2.5m2.3 0h2.5m2.3 0H22" />
    <path className="line-accent" d="M19.5 24H22" />
    <path className="line-accent motion-calc-screen" d="M11.5 9.5h1.3m2 0h1.3m2 0h2.7" />
    <path className="line-pencil" d="M7.6 5.7 7.8 25.7l1 1.4m15-22.2.4 20.6-1.1 1.2m-13.5-.1 12.8-.1m-12.6-13h12.3m-11.5-5.8 9.7-.1" />
  </> },
  oven: { object: 'Countertop oven', label: 'Baking the build', detail: 'Building the project', art: <>
    <path className="line-surface" d="m3.1 8.5 2-2.3 21-.1 2.7 2 .2 16.7-2.1 1.5-21.6.4-2.2-1.5Z" />
    <path d="M6 26.5V28m20-1.5V28M5.5 11h21m-21 2h21v10h-21Z" />
    <path className="line-detail" d="M8 9h7m7 0h1m2 0h1M7.5 21h17" />
    <path className="line-detail" d="M9 16.5c.6-1 .6-1.9 0-2.5m7 2.5c.6-1 .6-1.9 0-2.5m7 2.5c.6-1 .6-1.9 0-2.5" />
    <path className="line-surface motion-oven-rise" d="M10 20.7c0-1.7 1.5-3.1 3.4-3.1 1 0 1.9.4 2.6 1.1.7-.7 1.6-1.1 2.6-1.1 1.9 0 3.4 1.4 3.4 3.1Z" />
    <path className="line-pencil" d="M5 8.3 26.6 8m-22 1.4-.1 15.4m22.8-15.5.3 15.8m-21.7-.5 19.8-.2m-18.8-8.4 2.4-2.4m-2.4 4.7 3.5-3.5m13.6 6.2 1.8-1.9" />
  </> },
  packages: { object: 'Parcel conveyor', label: 'Rolling in the packages', detail: 'Installing packages', art: <>
    <path className="line-surface" d="M2.7 22.5c0-1.5 1.1-2.7 2.6-2.7l21.3-.2c1.7 0 2.9 1 3 2.6.1 1.6-.9 2.9-2.5 3l-21.7.3c-1.5 0-2.7-1.4-2.7-3Z" />
    <path d="M6.5 25.5 5 28m20.5-2.5L27 28" />
    <path className="line-detail motion-conveyor" d="M5 22.8h.7m3 0h.7m3 0h.7m3 0h.7m3 0h.7m3 0h.7" />
    <g className="motion-parcel">
      <path className="line-surface" d="M5.5 11h11v8h-11Zm0 0 2.5-2.2h7l1.5 2.2" />
      <path className="line-detail" d="M9.5 11v3h3v-3m.3 5.2h2" />
    </g>
    <path className="line-pencil" d="M5 23.9l21.7-.2m-22.3-.9a.8.8 0 0 1 1.5 0m21.4-.2a.8.8 0 0 1 1.5 0m-20.2 3.1-1.2 1.6m17.2-1.5 1 1.7" />
  </> },
  switchboard: { object: 'Railway switch', label: 'Checking the tracks', detail: 'Checking Git changes', art: <>
    <path d="M3 21h7.5c5.4 0 7.4 4.5 13.5 4.5h5m-26 1h26M10.5 21c5.3 0 8.2-7 14-7H29" />
    <path className="line-detail" d="M5.5 19.5v8m4.5-8v8m4.5-6v6m4.5-5v5m4.5-4v4m4.5-4v4" />
    <path className="line-accent motion-rail" d="M10.5 21c5.3 0 8.2-7 14-7H29" />
    <path d="M9 18v-5" />
    <rect className="line-shade" x="6.2" y="5" width="5.6" height="8" rx="1" />
    <circle className="line-accent" cx="9" cy="8.6" r="1.2" />
    <path className="line-pencil" d="M3 19.8c3.5 0 7-.5 10.5.8 3.5 1.3 5.8 3.3 10.2 3.7m.6-11.5 4.8-.1m-23.4-6.3-.2 5.1m.6 4.4 2.9-.1m-3.8 6.8 1.1-.7m7.7-.2 1.1.9m8.2 1.6.9-.8" />
  </> },
  keycard: { object: 'Keycard reader', label: 'Tapping the keycard', detail: 'Requesting more access', art: <>
    <path className="line-surface" d="m17 7 1.7-1.9 8.5-.2 1.7 1.8.1 18.3-1.5 1.7-9.1.2-1.4-1.6Z" />
    <path className="line-detail" d="M20 8h6v5h-6Zm0 14h6m-6 2.5h6" />
    <path className="line-accent motion-reader" d="M21.5 10.5h3" />
    <g className="motion-keycard">
      <rect className="line-surface" x="2.5" y="15" width="17.5" height="10" rx="1.3" />
      <path d="M3 18h16.5" />
      <path className="line-detail" d="M6 21h4v2H6Zm7 1h4" />
    </g>
    <path className="line-pencil" d="M18.4 8v5.2m9.1-5.4.1 17-1 .9m-7 .1 6.1-.1m-5-11.4 4.4-.1" />
  </> },
} satisfies Record<string, Scene>;

export type ActivityScene = keyof typeof activityScenes;

export const ActivityMark = memo(function ActivityMark({ scene, still, sketch, className }: {
  scene: ActivityScene; still?: boolean; sketch?: boolean; className?: string;
}) {
  const id = useId();
  const wash = `${id}-wash`;
  const ink = `${id}-ink`;
  const grain = `${id}-grain`;
  const enlargedInk = sketch && scene !== 'kettle';
  return (
    <svg aria-hidden="true" viewBox={scene === 'kettle' ? '2 8 96 80' : '0 1 32 30'} fill="none"
      stroke={scene === 'kettle' ? 'currentColor' : `url("#${ink}")`} strokeWidth="1.02"
      strokeLinecap="round" strokeLinejoin="round" data-scene={scene} data-live={still ? undefined : ''} data-sketch={sketch ? '' : undefined}
      style={{ '--line-wash': `url("#${wash}")` } as CSSProperties}
      className={cn('turn-activity-mark h-[19px] w-[22px] shrink-0', className)}>
      <defs>
        {enlargedInk && (
          <filter id={grain} x="-2" y="-1" width="36" height="34" filterUnits="userSpaceOnUse">
            <feTurbulence type="fractalNoise" baseFrequency=".19 .31" numOctaves="1" seed="7" result="paper" />
            <feDisplacementMap in="SourceGraphic" in2="paper" scale=".7" xChannelSelector="R" yChannelSelector="G" />
          </filter>
        )}
        <pattern id={ink} width="5.3" height="4.7" patternUnits="userSpaceOnUse" patternTransform="rotate(-13)">
          <rect width="5.3" height="4.7" fill="currentColor" stroke="none" />
          <path d="M.5 1.1h.17m1.7 2.4h.6m1.1-2.7h.22m.4 2.8h.12M1.3 2.3h.2" className="line-grain" />
        </pattern>
        <linearGradient id={wash} x1="24%" x2="74%" y1="2%" y2="108%">
          <stop stopColor="currentColor" stopOpacity="0" />
          <stop offset=".7" stopColor="currentColor" stopOpacity=".02" />
          <stop offset="1" stopColor="currentColor" stopOpacity=".08" />
        </linearGradient>
      </defs>
      {enlargedInk ? <g filter={`url("#${grain}")`}>{activityScenes[scene].art}</g> : activityScenes[scene].art}
    </svg>
  );
});

export function ActivityLine({ scene, elapsed, detail, label }: {
  scene: ActivityScene; elapsed?: string; detail?: string; label?: string;
}) {
  const copy = activityScenes[scene];
  return (
    <div className="flex h-6 min-w-0 items-center gap-2 text-ui tabular-nums" data-turn-activity>
      <ActivityMark scene={scene} className="text-muted-foreground" />
      <span className="min-w-0 truncate text-muted-foreground" title={detail ?? copy.detail}>{label ?? copy.label}</span>
      {elapsed && <span className="shrink-0 whitespace-nowrap text-faint">{elapsed}</span>}
    </div>
  );
}
