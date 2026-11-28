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

// ---- interaction events ----
// Page scripts call tallyTrack(name, params); shared homepage widgets are measured here by delegation.
window.tallyTrack = function (name, params) { window.gtag('event', name, params || {}); };
(function () {
  var seen = new Set();
  var once = function (key, name, params) { if (seen.has(key)) return; seen.add(key); window.tallyTrack(name, params); };
  var text = function (node) { return (node && node.textContent || '').trim().slice(0, 100); };
  var cardOf = function (node) { var card = node.closest('.lb-card'); return card ? text(card.querySelector('.lb-city')) : undefined; };
  document.addEventListener('click', function (event) {
    var target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    var hit;
    if ((hit = target.closest('[data-map-mode]'))) window.tallyTrack('map_mode', { mode: hit.getAttribute('data-map-mode') });
    else if ((hit = target.closest('.cb-city'))) window.tallyTrack('council_city', { city: text(hit), page: location.pathname });
    else if ((hit = target.closest('.lb-official, a.lb-votes'))) window.tallyTrack('cec_link', { race: cardOf(hit), link_url: hit.href });
    else if ((hit = target.closest('.lb-person, .lb-avatar'))) window.tallyTrack('candidate_profile', { candidate: text(hit) || hit.title, race: cardOf(hit) });
    else if ((hit = target.closest('.lb-pace-link'))) window.tallyTrack('channel_stream', { channel: text(hit.querySelector('.lb-pace-name')), link_url: hit.href });
    else if ((hit = target.closest('.map-shortcuts button'))) window.tallyTrack('map_shortcut', { county: text(hit) });
    else if ((hit = target.closest('#map-zoom-in, #map-zoom-out, #map-reset'))) window.tallyTrack('map_zoom', { control: hit.id.replace('map-', '') });
    else if ((hit = target.closest('details.m26-archive > summary'))) window.tallyTrack('archive_2022_toggle', {});
  }, true);
  // Hovering a box plot opens every channel's count: count each candidate once per page view.
  var distribution = function (event) {
    var box = event.target instanceof Element ? event.target.closest('.lb-box') : null;
    if (!box) return;
    var row = box.closest('.lb-row');
    var candidate = row ? text(row.querySelector('.lb-person')) : '';
    once('dist:' + cardOf(box) + ':' + candidate, 'channel_distribution', { race: cardOf(box), candidate: candidate });
  };
  document.addEventListener('mouseover', distribution, true);
  document.addEventListener('focusin', distribution, true);
  document.addEventListener('change', function (event) {
    var target = event.target;
    if (target && /^map-(county|town|village)$/.test(target.id)) {
      var option = target.selectedOptions && target.selectedOptions[0];
      window.tallyTrack('map_select', { level: target.id.replace('map-', ''), area: option ? option.textContent : target.value });
    }
  }, true);
})();
