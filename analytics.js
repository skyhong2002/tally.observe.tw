// GA4, shared with live.observe.tw (separate by hostname in reports); no advertising signals.
window.dataLayer = window.dataLayer || [];
window.gtag = function () { window.dataLayer.push(arguments); };
window.gtag('js', new Date());
window.gtag('config', 'G-QFRC3HJE0T', {
  // Map selections live in the query string; measure the path only.
  page_location: window.location.origin + window.location.pathname,
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
});
