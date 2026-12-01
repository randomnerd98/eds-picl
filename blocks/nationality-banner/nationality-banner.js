import { getUser } from '../../scripts/user.js';

const ALLOY_WAIT_MS = 30000;
const ALLOY_POLL_INTERVAL_MS = 200;
const DECISION_TIMEOUT = 2000; // separate budget for the Target decision call

function waitForAlloy(maxWait) {
  return new Promise((resolve) => {
    const start = Date.now();
    let timerId;
    let settled = false;
    let onConsentUpdate;

    const finish = (ready) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timerId);
      window.removeEventListener('consent.update', onConsentUpdate);
      resolve(ready);
    };

    const poll = () => {
      if (typeof window.alloy === 'function') {
        finish(true);
        return;
      }
      const remaining = maxWait - (Date.now() - start);
      if (remaining <= 0) {
        finish(false);
        return;
      }
      timerId = window.setTimeout(poll, Math.min(ALLOY_POLL_INTERVAL_MS, remaining));
    };

    onConsentUpdate = (event) => {
      if (event.detail?.consented) {
        window.clearTimeout(timerId);
        poll();
      } else if (event.detail?.consented === false) {
        finish(false);
      }
    };

    window.addEventListener('consent.update', onConsentUpdate);
    poll();
  });
}

function safeUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value, window.location.href);
    return ['http:', 'https:'].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function parseBanners(content) {
  let offer = content;
  if (typeof offer === 'string') {
    try {
      offer = JSON.parse(offer);
    } catch {
      return null;
    }
  }
  if (!offer || !Array.isArray(offer.banners) || !offer.banners.length) return null;
  return offer.banners.map((banner) => {
    if (!banner || typeof banner !== 'object') return null;
    const image = safeUrl(banner.image);
    if (!image) return null;
    return {
      image,
      alt: typeof banner.alt === 'string' && banner.alt.trim() ? banner.alt : '',
      href: safeUrl(banner.href),
    };
  }).filter(Boolean);
}

function renderBanners(block, banners) {
  const elements = banners.map((banner) => {
    const image = document.createElement('img');
    image.src = banner.image;
    image.alt = banner.alt;
    image.loading = 'lazy';
    if (!banner.href) return image;
    const link = document.createElement('a');
    link.href = banner.href;
    link.append(image);
    return link;
  });
  block.replaceChildren(...elements);
  block.classList.add('has-personalized-banners');
}

function notifyDisplay(proposition) {
  try {
    Promise.resolve(window.alloy('sendEvent', {
      xdm: {
        eventType: 'decisioning.propositionDisplay',
        _experience: { decisioning: { propositions: [proposition] } },
      },
    })).catch((error) => {
      // eslint-disable-next-line no-console
      console.error('Nationality banner display notification failed', error);
    });
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Nationality banner display notification failed', error);
  }
}

async function personalize(block, nationality) {
  const waitStarted = performance.now();
  const ready = await waitForAlloy(ALLOY_WAIT_MS);
  // eslint-disable-next-line no-console
  console.info('[nationality-banner] Alloy readiness', {
    ready,
    type: typeof window.alloy,
    waitedMs: Math.round(performance.now() - waitStarted),
  });
  if (!ready || typeof window.alloy !== 'function') return;

  // Runs post-login; a brief content swap is possible if the decision arrives after paint.
  block.classList.add('personalization-container');

  let timeoutId;
  let rendered = false;
  try {
    // eslint-disable-next-line no-console
    console.info('[nationality-banner] Requesting Target scope');
    const response = await Promise.race([
      window.alloy('sendEvent', {
        renderDecisions: false,
        decisionScopes: ['nationality-banner'],
        data: { __adobe: { target: { 'profile.nationality': nationality } } },
      }),
      new Promise((_, reject) => {
        timeoutId = window.setTimeout(() => reject(new Error('decision timeout')), DECISION_TIMEOUT);
      }),
    ]);

    // eslint-disable-next-line no-console
    console.info('[nationality-banner] Target response', {
      propositionCount: response?.propositions?.length || 0,
    });
    const proposition = response?.propositions?.find((p) => p.scope === 'nationality-banner')
      || response?.propositions?.[0];
    const banners = parseBanners(proposition?.items?.[0]?.data?.content);
    if (proposition && banners?.length) {
      renderBanners(block, banners);
      rendered = true;
      notifyDisplay(proposition);
    }
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn('[nationality-banner] Target request failed', error);
  } finally {
    window.clearTimeout(timeoutId);
    if (!rendered) block.classList.remove('personalization-container');
  }
}

export default async function decorate(block) {
  const user = getUser();
  const nationality = typeof user?.nationality === 'string'
    ? user.nationality.trim().toUpperCase() : '';
  // eslint-disable-next-line no-console
  console.info('[nationality-banner] Decorate', {
    alloyReady: typeof window.alloy === 'function',
    hasUser: !!user,
    hasNationality: !!nationality,
  });
  if (!user || !nationality) return;

  // loadDelayed() initializes consent and Alloy after block decoration finishes.
  personalize(block, nationality).catch((error) => {
    // eslint-disable-next-line no-console
    console.error('Nationality banner personalization failed', error);
  });
}
