// Loaded first in <head>: reports every CSP violation in the composition to the host app.
addEventListener('securitypolicyviolation', (e) => {
  try { parent.postMessage({ type: 'csp', blockedURI: e.blockedURI, directive: e.effectiveDirective }, '*'); } catch { /* no host */ }
});
