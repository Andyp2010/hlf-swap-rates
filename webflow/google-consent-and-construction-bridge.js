/* Replaces the existing Google tag block in Webflow site footer.
 * Do not run alongside the old tag, another GA bootstrap or an unverified CMP.
 */
(() => {
  "use strict";
  if (window.top !== window || location.origin !== "https://www.homeloanfactory.co.nz" ||
      window.__hlfConsentBridgeV1) return;
  window.__hlfConsentBridgeV1 = true;

  const GA = "G-B06SBXB3B9";
  const DISABLE = "ga-disable-" + GA;
  const PREF = "hlf_analytics_choice_v1";
  const HLF = "https://www.homeloanfactory.co.nz";
  const WIDGET = "https://swap-data.homeloanfactory.co.nz";
  const WIDGET_PATH = "/widgets/construction-loan/";
  const PAGE_PATH = "/tools/new-build-construction-loan-calculator";
  const isCalculator = location.pathname.replace(/\/$/, "") === PAGE_PATH;
  const canonicalPage = HLF + PAGE_PATH;
  const query = new URLSearchParams(location.search);
  const context = query.get("via") === "builder" ? "Builder" : "Calculator";
  const savedPlan = /^#build[3567]=/.test(location.hash);
  // A second tag manager or existing bootstrap must be reconciled before enabling.
  const existingTag = typeof window.gtag === "function" ||
    !!document.querySelector('script[src*="googletagmanager.com/gtag/js"],script[src*="googletagmanager.com/gtm.js"]');
  const events = new Set(["started", "stage_opened", "share_opened", "embed_opened",
    "email_opened", "enquiry_opened", "request_received"]);
  const seenConversions = new Set();
  let storageWriteFailed = false;
  let loaded = false;
  let enabled = false;
  let choicePanel, preferenceButton, status, acceptButton;

  function gpc() { return navigator.globalPrivacyControl === true; }
  function readChoice() {
    try {
      const stored = localStorage.getItem(PREF);
      return stored === "allow" || stored === "deny" ? stored : "";
    } catch { return ""; }
  }
  function allowed() {
    // A suspended page may have missed a change in another tab.
    return !existingTag && !gpc() && !storageWriteFailed && readChoice() === "allow" &&
      !(isCalculator && savedPlan);
  }
  window[DISABLE] = true; // block until explicitly opted in

  // Only this iframe on the exact production calculator page is trusted.
  function frame() {
    if (!isCalculator || savedPlan) return null;
    const f = document.getElementById("hlf-construction-widget");
    if (!f || f.tagName !== "IFRAME") return null;
    try {
      const u = new URL(f.src);
      return u.origin === WIDGET && u.pathname === WIDGET_PATH &&
             !u.username && !u.password && !/^#build[3567]=/.test(u.hash) ? f : null;
    } catch { return null; }
  }
  function sendConsent() {
    const f = frame();
    if (f && f.contentWindow) {
      f.contentWindow.postMessage({kind:"hlf-build-consent-v1", granted:allowed()}, WIDGET);
    }
  }

  function tag() {
    // Basic consent: no Google script or commands before consent.
    if (!allowed() || enabled) return;
    enabled = true;
    window[DISABLE] = false;
    if (loaded) {
      window.gtag("consent", "update", {
        analytics_storage:"granted", ad_storage:"denied",
        ad_user_data:"denied", ad_personalization:"denied"
      });
      return;
    }
    loaded = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("consent", "default", {
      analytics_storage:"denied", ad_storage:"denied",
      ad_user_data:"denied", ad_personalization:"denied"
    });
    window.gtag("consent", "update", {analytics_storage:"granted"});
    window.gtag("js", new Date());
    const config = {allow_google_signals:false, allow_ad_personalization_signals:false};
    // The calculator's outer URL may contain adviser/partner routing or a saved plan.
    // Never include its query, hash or raw referrer in measurement.
    if (isCalculator) Object.assign(config, {
      page_location:canonicalPage, page_referrer:"", send_page_view:false
    });
    // Keep adviser query strings off subsequent HLF page views.
    if (!isCalculator && document.referrer) {
      try {
        const ref = new URL(document.referrer);
        if (ref.origin === HLF && ref.pathname.replace(/\/$/, "") === PAGE_PATH) {
          config.page_referrer = canonicalPage;
        }
      } catch { config.page_referrer = ""; }
    }
    window.gtag("config", GA, config);
    if (isCalculator && !savedPlan) window.gtag("event", "page_view", {
      send_to:GA, page_location:canonicalPage, page_referrer:""
    });
    const script = document.createElement("script");
    script.async = true;
    script.referrerPolicy = "no-referrer";
    script.src = "https://www.googletagmanager.com/gtag/js?id=" + GA;
    document.head.appendChild(script);
  }

  function sync() {
    if (allowed()) tag();
    else {
      // Disable measurement before updating the previously granted tag.
      window[DISABLE] = true;
      const wasEnabled = enabled;
      enabled = false;
      if (wasEnabled && typeof window.gtag === "function") {
        window.gtag("consent", "update", {
          analytics_storage:"denied", ad_storage:"denied",
          ad_user_data:"denied", ad_personalization:"denied"
        });
      }
    }
    sendConsent();
    if (acceptButton) acceptButton.disabled = gpc() || existingTag;
    if (status) status.textContent = gpc() ?
      "Your browser's Global Privacy Control is on. Analytics is off." : existingTag ?
      "Analytics is unavailable because another tag is already installed." :
      "Optional Google Analytics uses cookies and receives usage information to help HLF improve its website. It is not needed to use the calculator or contact us.";
  }

  window.addEventListener("message", event => {
    const f = frame();
    if (!f || event.origin !== WIDGET || event.source !== f.contentWindow) return;
    if (!allowed()) { if (enabled) sync(); return; }
    if (!enabled || !loaded || typeof window.gtag !== "function") return;
    const d = event.data;
    if (!d || typeof d !== "object" || Array.isArray(d) ||
        d.kind !== "hlf-build-analytics-v1" || !events.has(d.event)) return;
    const conversion = d.event === "request_received";
    const keys = Object.keys(d);
    if (conversion) {
      if (keys.length !== 3 || !keys.includes("conversionToken") ||
          typeof d.conversionToken !== "string" ||
          !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(d.conversionToken) ||
          seenConversions.has(d.conversionToken)) return;
      // The random token exists for this page lifetime only; never forward it.
      seenConversions.add(d.conversionToken);
    } else if (keys.length !== 2) return;
    window.gtag("event", "hlf_build_" + d.event, {
      send_to:GA, context, page_location:canonicalPage, page_referrer:""
    });
  });

  function setChoice(value) {
    if (value === "allow" && (gpc() || existingTag)) return;
    try {
      localStorage.setItem(PREF, value);
      storageWriteFailed = false;
    } catch {
      storageWriteFailed = true;
      try { localStorage.removeItem(PREF); } catch {}
    }
    sync();
    choicePanel.hidden = true;
    preferenceButton.hidden = false;
  }
  function init() {
    if (isCalculator) {
      const f = frame();
      if (f) f.addEventListener("load", sendConsent);
    }
    // If a production CMP is discovered, adapt its authoritative analytics
    // category to this gate instead of deploying a second preferences UI.
    choicePanel = document.createElement("section");
    choicePanel.setAttribute("aria-label", "Analytics preferences");
    choicePanel.style.cssText = "position:fixed;z-index:1000;bottom:12px;right:12px;width:min(360px,calc(100% - 24px));padding:16px;border:1px solid #c9d5df;border-radius:12px;background:#fff;color:#102f50;box-shadow:0 4px 22px #102f5022;font:14px/1.45 system-ui,sans-serif;text-align:left";
    const heading = document.createElement("strong");
    heading.textContent = "Analytics preferences";
    status = document.createElement("p");
    const buttons = document.createElement("div");
    buttons.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
    function button(label, action) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = label;
      b.style.cssText = "padding:8px 12px;color:#102f50;background:#fff;border:1px solid #102f50;border-radius:6px;cursor:pointer;font:inherit";
      b.addEventListener("click", action);
      return b;
    }
    acceptButton = button("Allow analytics", () => setChoice("allow"));
    const decline = button("Keep analytics off", () => setChoice("deny"));
    buttons.append(acceptButton, decline);
    const privacy = document.createElement("a");
    privacy.href = HLF + "/privacy-policies";
    privacy.textContent = "Privacy policies";
    privacy.style.cssText = "display:inline-block;margin-top:8px";
    choicePanel.append(heading, status, buttons, privacy);
    preferenceButton = button("Analytics preferences", () => {
      choicePanel.hidden = false; preferenceButton.hidden = true;
      (gpc() || existingTag ? decline : acceptButton).focus();
    });
    preferenceButton.style.cssText += ";position:fixed;bottom:12px;right:12px;z-index:999";
    document.body.append(choicePanel, preferenceButton);
    choicePanel.hidden = !!readChoice() || gpc();
    preferenceButton.hidden = !choicePanel.hidden;
    sync();
  }
  window.addEventListener("storage", event => {
    if (event.key !== PREF && event.key !== null) return;
    sync();
  });
  window.addEventListener("focus", sync);
  window.addEventListener("pageshow", sync);
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init, {once:true});
  else init();
})();
