import { getUser } from '../../scripts/user.js';

const ALLOY_WAIT_MS = 10000; // consent-gated Web SDK can load late; wait generously
const DECISION_TIMEOUT = 2000; // separate budget for the Target decision call

function waitForAlloy(timeout) {
  return new Promise((resolve) => {
    const start = Date.now();
    (function check() {
      if (typeof window.alloy === 'function') {
        resolve(true);
        return;
      }
      if (Date.now() - start >= timeout) {
        resolve(false);
        return;
      }
      window.setTimeout(check, 100);
    }());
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

export default async function decorate(block) {
  console.log('decorate', typeof window.alloy, getUser())
  const user = getUser();
  const nationality = typeof user?.nationality === 'string'
    ? user.nationality.trim().toUpperCase() : '';
  if (!user || !nationality) return;

  // Wait for the (consent-gated, late-loading) Web SDK on its own generous budget,
  // independent of the decision timeout. This is the fix for "the call never fires":
  // the block used to decorate before Alloy was ready and give up within ~1.5s.
 const ready = await waitForAlloy(ALLOY_WAIT_MS);
console.log('nationality-banner: alloy ready?', ready, typeof window.alloy);
if (!ready || typeof window.alloy !== 'function') return;
  // Runs post-login; a brief content swap is possible if the decision arrives after paint.
  block.classList.add('personalization-container');

  let rendered = false;
  try {
    const response = await Promise.race([
      window.alloy('sendEvent', {
        renderDecisions: false,
        decisionScopes: ['nationality-banner'],
        data: { __adobe: { target: { 'profile.nationality': nationality } } },
      }),
      new Promise((_, reject) => {
        setTimeout(() => reject(new Error('decision timeout')), DECISION_TIMEOUT);
      }),
    ]);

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
    console.warn('Nationality banner: no decision applied', error);
  } finally {
    if (!rendered) block.classList.remove('personalization-container');
  }
}
