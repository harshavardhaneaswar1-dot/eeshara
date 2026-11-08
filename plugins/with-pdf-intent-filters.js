const { withAndroidManifest } = require('expo/config-plugins');

const PDF_MIME = 'application/pdf';
const VIEW = 'android.intent.action.VIEW';
const SEND = 'android.intent.action.SEND';

/**
 * Keeps the PDF "Open with" and Share filters usable.
 *
 * `expo-dev-client` appends its generated `exp+<slug>` scheme to every VIEW
 * intent filter on the main activity. A MIME filter that also carries a scheme
 * only matches that scheme, so a `content://` PDF from WhatsApp or a file
 * manager would stop matching. This plugin runs after the dev-client plugin and
 * removes the scheme from MIME-typed PDF filters.
 */
function withPdfIntentFilters(config) {
  return withAndroidManifest(config, (config) => {
    const mainActivity = getMainActivity(config.modResults);
    if (!mainActivity) {
      return config;
    }

    for (const intentFilter of mainActivity['intent-filter'] || []) {
      const actions = (intentFilter.action || [])
        .map((action) => action?.$?.['android:name'])
        .filter(Boolean);
      const handlesFile =
        actions.includes(VIEW) || actions.includes(SEND);
      if (!handlesFile) {
        continue;
      }

      const data = intentFilter.data || [];
      const isPdfFilter = data.some(
        (entry) => entry?.$?.['android:mimeType'] === PDF_MIME
      );
      if (!isPdfFilter) {
        continue;
      }

      // A MIME-typed filter with a scheme only matches content/file URIs on
      // that scheme. Drop scheme entries so any provider can hand us a PDF.
      intentFilter.data = data.filter((entry) => !entry?.$?.['android:scheme']);
    }

    return config;
  });
}

function getMainActivity(androidManifest) {
  const application = androidManifest.manifest.application?.[0];
  if (!application) {
    return null;
  }

  const activities = application.activity || [];
  return (
    activities.find(
      (activity) => activity?.$?.['android:name'] === '.MainActivity'
    ) ||
    activities.find((activity) =>
      (activity?.$?.['android:name'] || '').endsWith('.MainActivity')
    ) ||
    activities[0]
  );
}

module.exports = withPdfIntentFilters;
