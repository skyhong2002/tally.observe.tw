// GA4 property 開票畫面觀測站 (tally.observe.tw), its own web stream; no advertising signals.
window.dataLayer = window.dataLayer || [];
window.gtag = function () { window.dataLayer.push(arguments); };
window.gtag('js', new Date());
window.gtag('config', 'G-C7BRK1SZMG', {
  // Map selections live in the query string; measure the path only.
  page_location: window.location.origin + window.location.pathname,
  allow_google_signals: false,
  allow_ad_personalization_signals: false,
});
