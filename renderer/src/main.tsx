import { Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App';
import { ThemeProvider } from './themes/theme';
import { ErrorBoundary } from './components/canopy/error-boundary';
import { installRichReplies } from './lib/rich-reply';
import { TourOverlay } from './components/canopy/first-run/tour';

installRichReplies();

// The Playground is a design tool: its code is fetched only when a source run asks for it.
const BareMock = lazy(() => import('./playground/playground').then((m) => ({ default: m.BareMock })));

// No StrictMode: it double-runs effects in dev, which double-starts things like the terminal view.
// From source only (a packaged Canopy ignores it):
// ?mock=<id> shows one Playground mock on its own, filling the window (for looking at a design as it would ship);
// ?mock=tour runs the product tour over the app itself; ?mock=onboarding runs the first run over the app (App shows it), whatever main says.
// Only when Canopy runs from source: the released app has no mocks to show. A workspace mock opens inside the app's
// Playground view (openWorkspaceMock); any other is shown alone. The Playground's code is fetched only then.
const requested = window.canopy?.dev ? new URLSearchParams(location.search).get('mock') : null;
const render = (bare: string | null) => createRoot(document.getElementById('root')!).render(<ErrorBoundary><ThemeProvider>{bare === 'tour' ? <><App /><TourOverlay /></> : bare === 'onboarding' ? <App /> : bare ? <Suspense fallback={null}><BareMock id={bare} /></Suspense> : <App />}</ThemeProvider></ErrorBoundary>);
if (requested) void import('./playground/playground').then((m) => render(m.openWorkspaceMock(requested) ? null : requested)).catch(() => render(null));
else render(null);
