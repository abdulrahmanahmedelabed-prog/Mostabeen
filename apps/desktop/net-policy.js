// Network policy for the desktop app (pure; tested by apps/desktop/test-policy.js).
// Local schemes are always allowed. http(s) is allowed only for requests the page's own scripts make with fetch/XHR,
// which the app does only after a user action: the optional AI model download (Hugging Face) and the web-page
// analysis of a URL the user typed. Everything a document could pull in by itself (images, scripts, styles,
// frames, fonts, media, beacons) is blocked, so opening a file never contacts the internet.
const LOCAL = /^(file|data|blob|devtools|chrome-extension|about):/i;
function decide(url, resourceType){
  if (LOCAL.test(url)) return { allow: true, why: 'local' };
  if (!/^https?:/i.test(url)) return { allow: false, why: 'scheme' };
  if (resourceType === 'xhr' || resourceType === 'fetch') return { allow: true, why: 'user-fetch' };
  return { allow: false, why: 'auto-load:' + resourceType };
}
module.exports = { decide };
