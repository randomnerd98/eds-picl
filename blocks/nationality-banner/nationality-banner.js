import { getUser } from '../../scripts/user.js';

const DECISION_TIMEOUT = 1500;

function waitForAlloy(deadline) {
  return new Promise((resolve) => {
    function check() {
      if (typeof window.alloy === 'function') {
        resolve(true);
        return;
      }
      const remaining = deadline - Date.now();
      if (remaining <= 0) {
        resolve(false);
        return;
      }
      window.setTimeout(check, Math.min(50, remaining));
    }
    check();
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
        _experience: {
          decisioning: {
            propositions: [proposition],
          },
        },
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
  const user = getUser();
  const nationality = typeof user?.nationality === 'string' ? user.nationality.trim().toUpperCase() : '';
  if (!user || !nationality) return;

  const deadline = Date.now() + DECISION_TIMEOUT;
  if (!await waitForAlloy(deadline) || typeof window.alloy !== 'function') return;

  // Runs post-login and requires a Target XT activity for the nationality-banner decision scope.
  // The decision may arrive after initial render, so a brief swap is possible.
  block.classList.add('personalization-container');

  let timeoutId;
  let timedOut = false;
  let rendered = false;
  try {
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      timedOut = true;
      return;
    }
    const response = await Promise.race([
      window.alloy('sendEvent', {
        renderDecisions: false,
        decisionScopes: ['nationality-banner'],
        data: { __adobe: { target: { 'profile.nationality': nationality } } },
      }),
      new Promise((resolve) => {
        timeoutId = window.setTimeout(() => {
          timedOut = true;
          resolve(null);
        }, remaining);
      }),
    ]);

    if (timedOut) {
      // eslint-disable-next-line no-console
      console.warn('Nationality banner Target decision timed out');
      return;
    }

    const proposition = response?.propositions?.[0];
    const banners = parseBanners(proposition?.items?.[0]?.data?.content);
    if (!proposition || !banners?.length) return;

    renderBanners(block, banners);
    rendered = true;
    notifyDisplay(proposition);
  } catch (error) {
    // eslint-disable-next-line no-console
    console.error('Nationality banner Target decision failed', error);
  } finally {
    window.clearTimeout(timeoutId);
    if (!rendered) block.classList.remove('personalization-container');
  }
}
