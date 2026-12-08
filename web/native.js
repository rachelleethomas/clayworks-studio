/* ---------- Clayworks iOS app glue (only in the native build: web/build.py --native) ----------
   Runs inside Capacitor's WKWebView. Things Safari does for free that a web view doesn't:
   - links to other sites: open in an in-app Safari sheet (Browser plugin) instead of replacing the app
   - window.print(): the app's own ClayworksPrint plugin (ios/App/App/PrintPlugin.swift) shows the iOS print panel;
     without it, the Share sheet (which also offers Print) gets the page's text
   Plugins are reached through window.Capacitor.Plugins, so no bundler is needed. */
(() => {
  const P = () => (window.Capacitor && window.Capacitor.Plugins) || {};
  document.documentElement.classList.add("native");

  // External links (store pages, Glazy credits, Pinterest pins…): in-app browser sheet.
  document.addEventListener("click", e => {
    if (e.defaultPrevented || e.button) return;
    const a = e.target.closest && e.target.closest("a[href]");
    if (!a) return;
    let u; try { u = new URL(a.getAttribute("href"), location.href); } catch { return; }
    if (!/^https?:$/.test(u.protocol) || u.origin === location.origin) return; // in-app hashes and mailto: stay as they are
    const B = P().Browser;
    if (!B) return; // let Capacitor hand it to Safari
    e.preventDefault();
    B.open({ url: u.href, presentationStyle: "popover" }).catch(() => { location.href = u.href; });
  }, true);

  // Print (recipe page): the page's @media print rules still apply.
  const webPrint = window.print && window.print.bind(window);
  window.print = async () => {
    const p = P();
    try { if (p.ClayworksPrint) return await p.ClayworksPrint.printPage({ name: document.title }); } catch {}
    try {
      const main = document.querySelector("[role=tabpanel]:not([hidden])") || document.body;
      if (p.Share) return await p.Share.share({ title: document.title, text: main.innerText.slice(0, 20000) });
    } catch {}
    if (webPrint) webPrint();
  };
})();
