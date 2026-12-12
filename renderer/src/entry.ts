// The dashboard has a limited preload and never initializes a chat renderer or agent session.
if (window.detachedHome) void import('./detached-home');
else void import('./main');
