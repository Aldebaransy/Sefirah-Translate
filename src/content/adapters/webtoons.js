// webtoons.com okuyucusu (masaüstü ve mobil sayfa).
(() => {
  const W = (globalThis.WTC ??= {});
  (W.adapters ??= []).push({
    id: 'webtoons',
    matches: () => /(^|\.)webtoons\.com$/.test(location.hostname) && !!document.querySelector('#_imageList'),
    container: () => document.querySelector('#_imageList'),
    // Site tembel yükler: gerçek adres data-url'de, ölçü width/height özniteliğinde.
    images: () =>
      [...document.querySelectorAll('#_imageList img._images')].map((el) => ({ el, url: el.dataset.url || el.currentSrc || el.src })),
    chapter: () => new URLSearchParams(location.search).get('title_no') + '/' + new URLSearchParams(location.search).get('episode_no'),
    series: () => document.querySelector('.subj_info .subj')?.textContent.trim() || '',
    textRoots: () => [...document.querySelectorAll('#container')],
    textSkip: '.viewer_ad_area, .episode_area',
  });
})();
